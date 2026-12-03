const express = require("express");
const router = express.Router();
const { authenticate, requireAdmin } = require("../middleware/auth");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

const USER_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  profileImage: true,
};

async function notifyUser(userId, type, title, message, data) {
  try {
    await prisma.notification.create({
      data: { userId, type, title, message, data: data || null },
    });
  } catch (error) {
    console.error("notifyUser failed:", error);
  }
}

async function wouldCreateCycle(positionId, newParentId) {
  if (!newParentId) return false;
  if (positionId === newParentId) return true;
  let cursor = newParentId;
  const seen = new Set();
  while (cursor) {
    if (cursor === positionId) return true;
    if (seen.has(cursor)) return true;
    seen.add(cursor);
    const parent = await prisma.executivePosition.findUnique({
      where: { id: cursor },
      select: { parentId: true },
    });
    if (!parent) return false;
    cursor = parent.parentId;
  }
  return false;
}

router.get("/tree", async (req, res) => {
  try {
    const [positions, assignments] = await Promise.all([
      prisma.executivePosition.findMany({
        where: { isHidden: false },
        orderBy: [{ sortOrder: "asc" }, { level: "asc" }, { title: "asc" }],
      }),
      prisma.executive.findMany({
        where: { isActive: true },
        include: { user: { select: USER_SELECT } },
      }),
    ]);

    const assignmentByPosition = {};
    for (const a of assignments) {
      assignmentByPosition[a.positionId] = {
        id: a.id,
        userId: a.userId,
        customPhone: a.customPhone,
        customEmail: a.customEmail,
        assignedAt: a.assignedAt,
        user: a.user,
      };
    }

    const nodesById = {};
    for (const p of positions) {
      nodesById[p.id] = {
        id: p.id,
        title: p.title,
        category: p.category,
        level: p.level,
        description: p.description,
        parentId: p.parentId,
        sortOrder: p.sortOrder,
        isDefault: p.isDefault,
        isHidden: p.isHidden,
        assignment: assignmentByPosition[p.id] || null,
        children: [],
      };
    }

    const roots = [];
    for (const node of Object.values(nodesById)) {
      if (node.parentId && nodesById[node.parentId]) {
        nodesById[node.parentId].children.push(node);
      } else {
        roots.push(node);
      }
    }

    const sortRecursive = (list) => {
      list.sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.level - b.level ||
          a.title.localeCompare(b.title)
      );
      for (const n of list) sortRecursive(n.children);
    };
    sortRecursive(roots);

    res.json({ success: true, tree: roots });
  } catch (error) {
    console.error("GET /api/executive/tree failed:", error);
    res.status(500).json({ success: false, error: "Failed to load executive tree" });
  }
});

router.get("/positions", async (req, res) => {
  try {
    const positions = await prisma.executivePosition.findMany({
      orderBy: [{ sortOrder: "asc" }, { level: "asc" }, { title: "asc" }],
    });
    res.json({ success: true, positions });
  } catch (error) {
    console.error("GET /api/executive/positions failed:", error);
    res.status(500).json({ success: false, error: "Failed to load positions" });
  }
});

router.post("/positions", authenticate, requireAdmin, async (req, res) => {
  try {
    const {
      title,
      category,
      level,
      description = null,
      parentId = null,
      sortOrder = 0,
      isDefault = false,
      isHidden = false,
    } = req.body || {};

    if (!title || !category || level === undefined || level === null) {
      return res.status(400).json({ success: false, error: "title, category, and level are required" });
    }

    if (parentId) {
      const parent = await prisma.executivePosition.findUnique({ where: { id: parentId } });
      if (!parent) return res.status(400).json({ success: false, error: "Parent position not found" });
    }

    const position = await prisma.executivePosition.create({
      data: {
        title: String(title).trim(),
        category,
        level: Number(level),
        description,
        parentId,
        sortOrder: Number(sortOrder) || 0,
        isDefault: Boolean(isDefault),
        isHidden: Boolean(isHidden),
      },
    });

    res.status(201).json({ success: true, position });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, error: "A position with that title already exists" });
    }
    console.error("POST /api/executive/positions failed:", error);
    res.status(500).json({ success: false, error: "Failed to create position" });
  }
});

router.put("/positions/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      category,
      level,
      description,
      parentId,
      sortOrder,
      isDefault,
      isHidden,
    } = req.body || {};

    const existing = await prisma.executivePosition.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, error: "Position not found" });

    if (parentId !== undefined && parentId !== null) {
      if (parentId === id) {
        return res.status(400).json({ success: false, error: "A position cannot be its own parent" });
      }
      const parent = await prisma.executivePosition.findUnique({ where: { id: parentId } });
      if (!parent) return res.status(400).json({ success: false, error: "Parent position not found" });
      const cycle = await wouldCreateCycle(id, parentId);
      if (cycle) {
        return res.status(400).json({ success: false, error: "This move would create a cycle" });
      }
    }

    const data = {};
    if (title !== undefined) data.title = String(title).trim();
    if (category !== undefined) data.category = category;
    if (level !== undefined) data.level = Number(level);
    if (description !== undefined) data.description = description || null;
    if (parentId !== undefined) data.parentId = parentId;
    if (sortOrder !== undefined) data.sortOrder = Number(sortOrder) || 0;
    if (isDefault !== undefined) data.isDefault = Boolean(isDefault);
    if (isHidden !== undefined) data.isHidden = Boolean(isHidden);

    const position = await prisma.executivePosition.update({ where: { id }, data });
    res.json({ success: true, position });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, error: "A position with that title already exists" });
    }
    console.error("PUT /api/executive/positions/:id failed:", error);
    res.status(500).json({ success: false, error: "Failed to update position" });
  }
});

router.delete("/positions/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const force = String(req.query.force || "").toLowerCase() === "true";

    const existing = await prisma.executivePosition.findUnique({
      where: { id },
      include: { _count: { select: { executives: { where: { isActive: true } } } } },
    });
    if (!existing) return res.status(404).json({ success: false, error: "Position not found" });

    if (existing._count.executives > 0) {
      return res.status(400).json({
        success: false,
        error: "This position has active executives. Remove them first or pass ?force=true.",
      });
    }

    if (existing.isDefault && !force) {
      return res.status(400).json({
        success: false,
        error: "This is a default position. Pass ?force=true to delete.",
      });
    }

    await prisma.executivePosition.delete({ where: { id } });

   

    res.json({ success: true, message: "Position deleted" });
  } catch (error) {
    console.error("DELETE /api/executive/positions/:id failed:", error);
    res.status(500).json({ success: false, error: "Failed to delete position" });
  }
});

router.get("/assignments", authenticate, requireAdmin, async (req, res) => {
  try {
    const assignments = await prisma.executive.findMany({
      where: { isActive: true },
      orderBy: { assignedAt: "desc" },
      include: {
        user: { select: USER_SELECT },
        position: {
          select: { id: true, title: true, category: true, level: true, parentId: true },
        },
      },
    });
    res.json({ success: true, assignments });
  } catch (error) {
    console.error("GET /api/executive/assignments failed:", error);
    res.status(500).json({ success: false, error: "Failed to load assignments" });
  }
});

router.post("/assignments", authenticate, requireAdmin, async (req, res) => {
  try {
    const { userId, positionId, customPhone = null, customEmail = null } = req.body || {};
    if (!userId || !positionId) {
      return res.status(400).json({ success: false, error: "userId and positionId are required" });
    }

    const [user, position, existing] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true } }),
      prisma.executivePosition.findUnique({ where: { id: positionId }, select: { id: true, title: true } }),
      prisma.executive.findFirst({ where: { positionId, isActive: true }, select: { id: true } }),
    ]);

    if (!user) return res.status(404).json({ success: false, error: "User not found" });
    if (!position) return res.status(404).json({ success: false, error: "Position not found" });
    if (existing) {
      return res.status(409).json({ success: false, error: "Position is already filled" });
    }

    const assignment = await prisma.executive.create({
      data: {
        userId,
        positionId,
        assignedBy: req.user.userId,
        customPhone,
        customEmail,
      },
      include: {
        user: { select: USER_SELECT },
        position: { select: { id: true, title: true, category: true, level: true } },
      },
    });

    notifyUser(
      userId,
      "executive_assigned",
      "New executive position",
      `You have been assigned as ${position.title}.`,
      { positionId, title: position.title, assignmentId: assignment.id }
    );

    res.status(201).json({ success: true, assignment });
  } catch (error) {
    if (error.code === "P2002") {
      return res.status(409).json({ success: false, error: "This user already holds this position" });
    }
    console.error("POST /api/executive/assignments failed:", error);
    res.status(500).json({ success: false, error: "Failed to create assignment" });
  }
});

router.post("/assignments/bulk", authenticate, requireAdmin, async (req, res) => {
  try {
    const { items } = req.body || {};
    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: "items array is required" });
    }

    const positionIds = [...new Set(items.map((i) => i.positionId).filter(Boolean))];
    const userIds = [...new Set(items.map((i) => i.userId).filter(Boolean))];

    const [existingFilled, validUsers, validPositions] = await Promise.all([
      prisma.executive.findMany({
        where: { isActive: true, positionId: { in: positionIds } },
        select: { positionId: true },
      }),
      prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true } }),
      prisma.executivePosition.findMany({
        where: { id: { in: positionIds } },
        select: { id: true, title: true },
      }),
    ]);

    const filledSet = new Set(existingFilled.map((e) => e.positionId));
    const validUsersSet = new Set(validUsers.map((u) => u.id));
    const positionTitleById = new Map(validPositions.map((p) => [p.id, p.title]));
    const validPositionsSet = new Set(validPositions.map((p) => p.id));

    const toCreate = [];
    const skipped = [];
    const seenPositions = new Set();

    for (const item of items) {
      const { userId, positionId, customPhone = null, customEmail = null } = item || {};
      if (!userId || !positionId) {
        skipped.push({ userId, positionId, reason: "missing userId or positionId" });
        continue;
      }
      if (!validUsersSet.has(userId)) {
        skipped.push({ userId, positionId, reason: "user not found" });
        continue;
      }
      if (!validPositionsSet.has(positionId)) {
        skipped.push({ userId, positionId, reason: "position not found" });
        continue;
      }
      if (filledSet.has(positionId) || seenPositions.has(positionId)) {
        skipped.push({ userId, positionId, reason: "position already filled" });
        continue;
      }
      seenPositions.add(positionId);
      toCreate.push({
        userId,
        positionId,
        assignedBy: req.user.userId,
        customPhone,
        customEmail,
      });
    }

    let created = 0;
    if (toCreate.length > 0) {
      const result = await prisma.executive.createMany({ data: toCreate });
      created = result.count;

      setImmediate(() => {
        prisma.notification
          .createMany({
            data: toCreate.map((row) => ({
              userId: row.userId,
              type: "executive_assigned",
              title: "New executive position",
              message: `You have been assigned as ${positionTitleById.get(row.positionId) || "a new position"}.`,
              data: { positionId: row.positionId, bulk: true },
            })),
          })
          .catch((err) => console.error("bulk notify failed:", err));
      });
    }

    res.json({ success: true, created, skipped: skipped.length, errors: skipped });
  } catch (error) {
    console.error("POST /api/executive/assignments/bulk failed:", error);
    res.status(500).json({ success: false, error: "Bulk assignment failed" });
  }
});

router.put("/assignments/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { customPhone, customEmail } = req.body || {};

    const existing = await prisma.executive.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ success: false, error: "Assignment not found" });

    const data = {};
    if (customPhone !== undefined) data.customPhone = customPhone || null;
    if (customEmail !== undefined) data.customEmail = customEmail || null;

    const assignment = await prisma.executive.update({
      where: { id },
      data,
      include: {
        user: { select: USER_SELECT },
        position: { select: { id: true, title: true, category: true, level: true } },
      },
    });

    res.json({ success: true, assignment });
  } catch (error) {
    console.error("PUT /api/executive/assignments/:id failed:", error);
    res.status(500).json({ success: false, error: "Failed to update assignment" });
  }
});

router.delete("/assignments/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const assignment = await prisma.executive.findUnique({
      where: { id },
      include: {
        user: { select: { fullName: true } },
        position: { select: { title: true } },
      },
    });
    if (!assignment) return res.status(404).json({ success: false, error: "Assignment not found" });

    await prisma.$transaction([
      prisma.executiveHistory.create({
        data: {
          userId: assignment.userId,
          positionId: assignment.positionId,
          assignedBy: assignment.assignedBy,
          assignedAt: assignment.assignedAt,
          removedAt: new Date(),
          removedBy: req.user.userId,
        },
      }),
      prisma.executive.delete({ where: { id } }),
    ]);

    notifyUser(
      assignment.userId,
      "executive_removed",
      "Executive position ended",
      `You have been removed from ${assignment.position.title}.`,
      { positionId: assignment.positionId, title: assignment.position.title }
    );

    res.json({
      success: true,
      message: `Removed ${assignment.user.fullName} from ${assignment.position.title}`,
    });
  } catch (error) {
    console.error("DELETE /api/executive/assignments/:id failed:", error);
    res.status(500).json({ success: false, error: "Failed to remove assignment" });
  }
});

router.post("/assignments/bulk-remove", authenticate, requireAdmin, async (req, res) => {
  try {
    const { ids } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: "ids array is required" });
    }

    const assignments = await prisma.executive.findMany({
      where: { id: { in: ids } },
      include: { position: { select: { title: true } } },
    });

    if (assignments.length === 0) {
      return res.json({ success: true, removed: 0, notFound: ids.length });
    }

    const now = new Date();
    const historyRows = assignments.map((a) => ({
      userId: a.userId,
      positionId: a.positionId,
      assignedBy: a.assignedBy,
      assignedAt: a.assignedAt,
      removedAt: now,
      removedBy: req.user.userId,
    }));

    await prisma.$transaction([
      prisma.executiveHistory.createMany({ data: historyRows }),
      prisma.executive.deleteMany({ where: { id: { in: assignments.map((a) => a.id) } } }),
    ]);

    setImmediate(() => {
      prisma.notification
        .createMany({
          data: assignments.map((a) => ({
            userId: a.userId,
            type: "executive_removed",
            title: "Executive position ended",
            message: `You have been removed from ${a.position?.title || "a position"}.`,
            data: { positionId: a.positionId, bulk: true },
          })),
        })
        .catch((err) => console.error("bulk remove notify failed:", err));
    });

    res.json({
      success: true,
      removed: assignments.length,
      notFound: ids.length - assignments.length,
    });
  } catch (error) {
    console.error("POST /api/executive/assignments/bulk-remove failed:", error);
    res.status(500).json({ success: false, error: "Bulk removal failed" });
  }
});

router.get("/stats", authenticate, requireAdmin, async (req, res) => {
  try {
    const [positions, activeAssignments, recentAssignments, recentHistory] = await Promise.all([
      prisma.executivePosition.findMany({ select: { id: true, category: true, isHidden: true } }),
      prisma.executive.findMany({ where: { isActive: true }, select: { positionId: true } }),
      prisma.executive.findMany({
        take: 10,
        orderBy: { assignedAt: "desc" },
        include: {
          user: { select: { fullName: true, profileImage: true } },
          position: { select: { title: true, category: true } },
        },
      }),
      prisma.executiveHistory.findMany({
        take: 10,
        orderBy: { removedAt: "desc" },
        include: {
          user: { select: { fullName: true, profileImage: true } },
          position: { select: { title: true, category: true } },
        },
      }),
    ]);

    const filledIds = new Set(activeAssignments.map((a) => a.positionId));
    const visible = positions.filter((p) => !p.isHidden);
    const total = visible.length;
    const filled = visible.filter((p) => filledIds.has(p.id)).length;
    const vacant = total - filled;

    const byCategoryMap = {};
    for (const p of visible) {
      if (!byCategoryMap[p.category]) {
        byCategoryMap[p.category] = { category: p.category, total: 0, filled: 0 };
      }
      byCategoryMap[p.category].total += 1;
      if (filledIds.has(p.id)) byCategoryMap[p.category].filled += 1;
    }

    res.json({
      success: true,
      stats: {
        totalPositions: total,
        filledPositions: filled,
        vacantPositions: vacant,
        completionRate: total === 0 ? 0 : Math.round((filled / total) * 100),
        byCategory: Object.values(byCategoryMap),
        recentAssignments,
        recentHistory,
      },
    });
  } catch (error) {
    console.error("GET /api/executive/stats failed:", error);
    res.status(500).json({ success: false, error: "Failed to load stats" });
  }
});

router.get("/users", authenticate, requireAdmin, async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const where = q
      ? {
          OR: [
            { fullName: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
            { phone: { contains: q, mode: "insensitive" } },
            { membership_number: { contains: q, mode: "insensitive" } },
          ],
        }
      : {};

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: USER_SELECT,
        orderBy: { fullName: "asc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      success: true,
      users,
      total,
      page,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (error) {
    console.error("GET /api/executive/users failed:", error);
    res.status(500).json({ success: false, error: "Failed to load users" });
  }
});



router.get("/public-team", async (req, res) => {
  try {
    const assignments = await prisma.executive.findMany({
      where: { isActive: true },
      include: {
        user: { select: { fullName: true, profileImage: true, phone: true, email: true } },        position: { select: { id: true, title: true, category: true, level: true, parentId: true } },
      },
    });

    const team = assignments.map((a) => ({
      id: a.id,
      positionId: a.positionId,
      name: a.user?.fullName || "Unknown",
      role: a.position?.title || "Member",
      category: a.position?.category || "general",
      level: a.position?.level ?? 0,
            profileImage: a.user?.profileImage || null,
      phone: a.customPhone || a.user?.phone || null,
      email: a.customEmail || a.user?.email || null,
    }));

    res.json({ success: true, team, total: team.length });
  } catch (error) {
    console.error("GET /api/executive/public-team failed:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;