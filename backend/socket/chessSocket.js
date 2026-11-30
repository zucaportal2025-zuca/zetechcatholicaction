
// backend/socket/chessSocket.js
// Complete Chess Online Socket.IO Handler

const { PrismaClient } = require("@prisma/client");
const { randomUUID } = require("crypto");

const prisma = new PrismaClient();

// Active games stored in memory.
// For multi-server deployments, move this state to Redis or a database.
const activeChessGames = new Map();

// Pending invitations: invitationId -> invitation data
const pendingChessInvites = new Map();

module.exports = function registerChessSocket(io, socket, onlineUsers, userSocketMap) {
  const getUserId = () => userSocketMap.get(socket.id);

  const getSocketId = (userId) => onlineUsers.get(userId);

  const emitToUser = (userId, event, payload) => {
    const socketId = getSocketId(userId);

    if (!socketId) return false;

    io.to(socketId).emit(event, payload);
    return true;
  };

  const getGamePlayer = (game, userId) => {
    if (game.player1Id === userId) return "white";
    if (game.player2Id === userId) return "black";
    return null;
  };

  const getOpponentId = (game, userId) => {
    if (game.player1Id === userId) return game.player2Id;
    if (game.player2Id === userId) return game.player1Id;
    return null;
  };

  const validBoard = (board) => {
    return (
      Array.isArray(board) &&
      board.length === 8 &&
      board.every(
        (row) =>
          Array.isArray(row) &&
          row.length === 8 &&
          row.every((piece) => piece === null || typeof piece === "string")
      )
    );
  };

  // =========================================================
  // GET ONLINE PLAYERS
  // =========================================================

  socket.on("chess_get_online", async () => {
    try {
      const currentUserId = getUserId();

      const onlineIds = [...onlineUsers.keys()].filter(
        (userId) => userId !== currentUserId
      );

      if (!onlineIds.length) {
        socket.emit("chess_online_list", []);
        return;
      }

      const users = await prisma.user.findMany({
        where: {
          id: { in: onlineIds }
        },
        select: {
          id: true,
          fullName: true,
          profileImage: true,
          membership_number: true
        }
      });

      const userMap = new Map(users.map((user) => [user.id, user]));

      const onlineList = onlineIds
        .map((userId) => {
          const user = userMap.get(userId);

          if (!user) return null;

          return {
            userId: user.id,
            socketId: getSocketId(userId),
            fullName: user.fullName || "Unknown Player",
            profileImage: user.profileImage || null,
            membership: user.membership_number || ""
          };
        })
        .filter(Boolean);

      socket.emit("chess_online_list", onlineList);
    } catch (error) {
      console.error("Chess online players error:", error);
      socket.emit("chess_error", {
        message: "Unable to load online players."
      });
    }
  });

  // =========================================================
  // SEND INVITATION
  // =========================================================

  socket.on("chess_invite", async (data = {}) => {
    try {
      const fromUserId = getUserId();
      const { toUserId, fromName } = data;

      if (!fromUserId || !toUserId) {
        socket.emit("chess_invite_error", {
          message: "Invalid invitation."
        });
        return;
      }

      if (fromUserId === toUserId) {
        socket.emit("chess_invite_error", {
          message: "You cannot invite yourself."
        });
        return;
      }

      const targetSocketId = getSocketId(toUserId);

      if (!targetSocketId) {
        socket.emit("chess_invite_error", {
          message: "That player is no longer online."
        });
        return;
      }

      const sender = await prisma.user.findUnique({
        where: { id: fromUserId },
        select: { id: true, fullName: true }
      });

      if (!sender) {
        socket.emit("chess_invite_error", {
          message: "Your account could not be verified."
        });
        return;
      }

      // Prevent duplicate invitations from the same player.
      const existingInvite = [...pendingChessInvites.values()].find(
        (invite) =>
          invite.fromUserId === fromUserId &&
          invite.toUserId === toUserId
      );

      if (existingInvite) {
        socket.emit("chess_invite_sent", {
          invitationId: existingInvite.invitationId,
          toUserId
        });
        return;
      }

      const invitationId = randomUUID();

      const invitation = {
        invitationId,
        fromUserId,
        toUserId,
        fromName: sender.fullName || fromName || "Chess Player",
        createdAt: Date.now()
      };

      pendingChessInvites.set(invitationId, invitation);

      io.to(targetSocketId).emit("chess_invite_received", {
        invitationId,
        fromUserId,
        fromName: invitation.fromName,
        gameType: "chess",
        timestamp: new Date().toISOString()
      });

      socket.emit("chess_invite_sent", {
        invitationId,
        toUserId
      });

      console.log(
        `[CHESS] Invitation: ${invitation.fromName} -> ${toUserId}`
      );
    } catch (error) {
      console.error("Chess invitation error:", error);

      socket.emit("chess_invite_error", {
        message: "Could not send the invitation."
      });
    }
  });

  // =========================================================
  // ACCEPT INVITATION AND START GAME
  // =========================================================

  socket.on("chess_accept", async (data = {}) => {
    try {
      const player2Id = getUserId();

      const {
        invitationId,
        player1Id: requestedPlayer1Id
      } = data;

      if (!player2Id) {
        socket.emit("chess_error", {
          message: "Your account could not be verified."
        });
        return;
      }

      let invitation = invitationId
        ? pendingChessInvites.get(invitationId)
        : null;

      // Backward compatibility with clients that only send player1Id.
      if (!invitation && requestedPlayer1Id) {
        invitation = [...pendingChessInvites.values()].find(
          (item) =>
            item.fromUserId === requestedPlayer1Id &&
            item.toUserId === player2Id
        );
      }

      if (!invitation || invitation.toUserId !== player2Id) {
        socket.emit("chess_error", {
          message: "This chess invitation is invalid or has expired."
        });
        return;
      }

      const player1Id = invitation.fromUserId;

      if (!getSocketId(player1Id)) {
        pendingChessInvites.delete(invitation.invitationId);

        socket.emit("chess_error", {
          message: "The inviting player is no longer online."
        });
        return;
      }

      const users = await prisma.user.findMany({
        where: {
          id: { in: [player1Id, player2Id] }
        },
        select: {
          id: true,
          fullName: true
        }
      });

      const userMap = new Map(users.map((user) => [user.id, user]));

      const player1 = userMap.get(player1Id);
      const player2 = userMap.get(player2Id);

      if (!player1 || !player2) {
        socket.emit("chess_error", {
          message: "Unable to verify both players."
        });
        return;
      }

      const gameId = randomUUID();

      const game = {
        gameId,
        player1Id,
        player2Id,
        player1Name: player1.fullName || "Player 1",
        player2Name: player2.fullName || "Player 2",
        board: null,
        currentTurn: "white",
        status: "active",
        createdAt: Date.now(),
        rematchRequestedBy: null
      };

      activeChessGames.set(gameId, game);
      pendingChessInvites.delete(invitation.invitationId);

      emitToUser(player1Id, "chess_start", {
        gameId,
        color: "white",
        opponent: game.player2Name,
        opponentId: player2Id
      });

      emitToUser(player2Id, "chess_start", {
        gameId,
        color: "black",
        opponent: game.player1Name,
        opponentId: player1Id
      });

      console.log(
        `[CHESS] Game started: ${game.player1Name} vs ${game.player2Name}`
      );
    } catch (error) {
      console.error("Chess acceptance error:", error);

      socket.emit("chess_error", {
        message: "Unable to start the chess game."
      });
    }
  });

  // =========================================================
  // SYNCHRONIZE CHESS MOVES
  // =========================================================

  socket.on("chess_move", (data = {}) => {
    try {
      const userId = getUserId();

      const { gameId, board, captured } = data;

      if (!userId || !gameId || !validBoard(board)) {
        socket.emit("chess_error", {
          message: "Invalid chess move data."
        });
        return;
      }

      const game = activeChessGames.get(gameId);

      if (!game || game.status !== "active") {
        socket.emit("chess_error", {
          message: "This chess game is no longer active."
        });
        return;
      }

      const playerColor = getGamePlayer(game, userId);

      if (!playerColor) {
        socket.emit("chess_error", {
          message: "You are not a player in this game."
        });
        return;
      }

      if (game.currentTurn !== playerColor) {
        socket.emit("chess_error", {
          message: "It is not your turn."
        });
        return;
      }

      const opponentId = getOpponentId(game, userId);
      const opponentSocketId = getSocketId(opponentId);

      if (!opponentSocketId) {
        socket.emit("chess_error", {
          message: "Your opponent is no longer connected."
        });

        return;
      }

      // Store the latest board for synchronization.
      // Note: This checks the board structure and turn order, but does
      // not independently verify the legality of individual chess moves.
      game.board = board;
      game.currentTurn = playerColor === "white" ? "black" : "white";
      game.updatedAt = Date.now();

      io.to(opponentSocketId).emit("chess_opponent_move", {
        gameId,
        board,
        captured: Array.isArray(captured) ? captured : [],
        currentTurn: game.currentTurn,
        lastMovedBy: userId
      });

      socket.emit("chess_move_confirmed", {
        gameId,
        currentTurn: game.currentTurn
      });
    } catch (error) {
      console.error("Chess move error:", error);

      socket.emit("chess_error", {
        message: "Unable to synchronize your move."
      });
    }
  });

  // =========================================================
  // GAME OVER
  // =========================================================

  socket.on("chess_game_over", (data = {}) => {
    try {
      const userId = getUserId();
      const { gameId, winner, reason } = data;

      const game = activeChessGames.get(gameId);

      if (!game || game.status !== "active") return;

      if (!getGamePlayer(game, userId)) {
        socket.emit("chess_error", {
          message: "You are not part of this game."
        });
        return;
      }

      const opponentId = getOpponentId(game, userId);

      game.status = "finished";
      game.result = {
        winner: winner || "Draw",
        reason: reason || "Game finished",
        finishedAt: Date.now()
      };

      emitToUser(opponentId, "chess_game_over", {
        gameId,
        winner: game.result.winner,
        reason: game.result.reason
      });

      socket.emit("chess_game_over_confirmed", { gameId });
    } catch (error) {
      console.error("Chess game-over error:", error);
    }
  });

  // =========================================================
  // FORFEIT / RESIGN
  // =========================================================

  socket.on("chess_forfeit", (data = {}) => {
    try {
      const userId = getUserId();
      const { gameId } = data;

      const game = activeChessGames.get(gameId);

      if (!game || game.status !== "active") return;

      const playerColor = getGamePlayer(game, userId);

      if (!playerColor) {
        socket.emit("chess_error", {
          message: "You are not part of this game."
        });
        return;
      }

      const opponentId = getOpponentId(game, userId);

      const winner =
        playerColor === "white" ? game.player2Name : game.player1Name;

      game.status = "finished";
      game.result = {
        winner,
        reason: "Opponent resigned",
        finishedAt: Date.now()
      };

      emitToUser(opponentId, "chess_game_over", {
        gameId,
        winner,
        reason: "Opponent resigned"
      });

      socket.emit("chess_forfeit_confirmed", {
        gameId,
        winner,
        reason: "You resigned"
      });
    } catch (error) {
      console.error("Chess forfeit error:", error);
    }
  });

  // =========================================================
  // REQUEST REMATCH
  // =========================================================

  socket.on("chess_rematch", (data = {}) => {
    try {
      const userId = getUserId();
      const { gameId, fromName } = data;

      const game = activeChessGames.get(gameId);

      if (!game || game.status !== "finished") {
        socket.emit("chess_error", {
          message: "A rematch is only available after the game ends."
        });
        return;
      }

      if (!getGamePlayer(game, userId)) {
        socket.emit("chess_error", {
          message: "You are not part of this game."
        });
        return;
      }

      const opponentId = getOpponentId(game, userId);

      if (!getSocketId(opponentId)) {
        socket.emit("chess_error", {
          message: "Your opponent is no longer online."
        });
        return;
      }

      game.rematchRequestedBy = userId;

      emitToUser(opponentId, "chess_rematch_requested", {
        gameId,
        fromName:
          fromName ||
          (userId === game.player1Id
            ? game.player1Name
            : game.player2Name)
      });

      socket.emit("chess_rematch_sent", { gameId });
    } catch (error) {
      console.error("Chess rematch request error:", error);
    }
  });

  // =========================================================
  // ACCEPT REMATCH
  // =========================================================

  socket.on("chess_rematch_accept", async (data = {}) => {
    try {
      const userId = getUserId();

      const {
        gameId,
        player1Id: requestedPlayer1Id,
        player2Id: requestedPlayer2Id
      } = data;

      const oldGame = activeChessGames.get(gameId);

      if (!oldGame || oldGame.status !== "finished") {
        socket.emit("chess_error", {
          message: "The previous game cannot be restarted."
        });
        return;
      }

      if (!getGamePlayer(oldGame, userId)) {
        socket.emit("chess_error", {
          message: "You are not part of this game."
        });
        return;
      }

      if (
        !oldGame.rematchRequestedBy ||
        oldGame.rematchRequestedBy === userId
      ) {
        socket.emit("chess_error", {
          message: "There is no rematch request waiting for your acceptance."
        });
        return;
      }

      const player1Id = oldGame.player1Id;
      const player2Id = oldGame.player2Id;

      // If the client supplied player IDs, ensure they match the original game.
      if (
        (requestedPlayer1Id && requestedPlayer1Id !== player1Id) ||
        (requestedPlayer2Id && requestedPlayer2Id !== player2Id)
      ) {
        socket.emit("chess_error", {
          message: "The rematch player details are invalid."
        });
        return;
      }

      if (!getSocketId(player1Id) || !getSocketId(player2Id)) {
        socket.emit("chess_error", {
          message: "Both players must be online to start a rematch."
        });
        return;
      }

      const newGameId = randomUUID();

      const newGame = {
        gameId: newGameId,
        player1Id,
        player2Id,
        player1Name: oldGame.player1Name,
        player2Name: oldGame.player2Name,
        board: null,
        currentTurn: "white",
        status: "active",
        createdAt: Date.now(),
        rematchRequestedBy: null
      };

      activeChessGames.set(newGameId, newGame);

      emitToUser(player1Id, "chess_start", {
        gameId: newGameId,
        color: "white",
        opponent: newGame.player2Name,
        opponentId: player2Id,
        isRematch: true
      });

      emitToUser(player2Id, "chess_start", {
        gameId: newGameId,
        color: "black",
        opponent: newGame.player1Name,
        opponentId: player1Id,
        isRematch: true
      });

      console.log(`[CHESS] Rematch started: ${newGameId}`);
    } catch (error) {
      console.error("Chess rematch acceptance error:", error);

      socket.emit("chess_error", {
        message: "Unable to start the rematch."
      });
    }
  });

  // =========================================================
  // DECLINE REMATCH
  // =========================================================

  socket.on("chess_rematch_declined", (data = {}) => {
    const userId = getUserId();
    const { gameId } = data;

    const game = activeChessGames.get(gameId);

    if (!game || !getGamePlayer(game, userId)) return;

    const opponentId = getOpponentId(game, userId);

    game.rematchRequestedBy = null;

    emitToUser(opponentId, "chess_rematch_declined", {
      gameId
    });
  });

  // =========================================================
  // DISCONNECT HANDLING
  // =========================================================

  // Capture the user ID now because the main socket handler may remove
  // the mapping before this disconnect callback runs.
  const connectedUserId = getUserId();

  socket.on("disconnect", () => {
    try {
      // Remove invitations involving the disconnected player.
      for (const [inviteId, invite] of pendingChessInvites.entries()) {
        if (
          invite.fromUserId === connectedUserId ||
          invite.toUserId === connectedUserId
        ) {
          pendingChessInvites.delete(inviteId);
        }
      }

      // Notify opponents in active games.
      for (const game of activeChessGames.values()) {
        if (
          game.status !== "active" ||
          !getGamePlayer(game, connectedUserId)
        ) {
          continue;
        }

        const opponentId = getOpponentId(game, connectedUserId);

        emitToUser(opponentId, "chess_opponent_disconnected", {
          gameId: game.gameId,
          opponentId: connectedUserId,
          message: "Your opponent disconnected."
        });
      }
    } catch (error) {
      console.error("Chess disconnect error:", error);
    }
  });
};
