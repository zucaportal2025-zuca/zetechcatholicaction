const express = require("express");
const router = express.Router();
const { authenticate } = require("../middleware/auth");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

// GET all notes for the logged-in user → { noteKey: text }
router.get("/song-notes", authenticate, async (req, res) => {
  try {
    const userId = req.user.userId;
    const notes = await prisma.songNote.findMany({
      where: { userId },
      select: { noteKey: true, text: true },
    });

    const map = {};
    for (const n of notes) map[n.noteKey] = n.text;

    res.json(map);
  } catch (error) {
    console.error("Get song notes error:", error);
    res.status(500).json({ error: error.message });
  }
});

// POST — upsert or delete one note
router.post("/song-notes", authenticate, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { noteKey, text } = req.body || {};

    if (!noteKey || typeof noteKey !== "string") {
      return res.status(400).json({ error: "noteKey required" });
    }

    if (!text || !String(text).trim()) {
      await prisma.songNote.deleteMany({
        where: { userId, noteKey },
      });
      return res.json({ success: true, deleted: true });
    }

    const note = await prisma.songNote.upsert({
      where: { userId_noteKey: { userId, noteKey } },
      update: { text: String(text).trim() },
      create: {
        userId,
        noteKey,
        text: String(text).trim(),
      },
    });

    res.json({ success: true, note });
  } catch (error) {
    console.error("Save song note error:", error);
    res.status(500).json({ error: error.message });
  }
});

// DELETE — explicit delete (optional)
router.delete("/song-notes/:noteKey", authenticate, async (req, res) => {
  try {
    const userId = req.user.userId;
    const { noteKey } = req.params;

    const result = await prisma.songNote.deleteMany({
      where: { userId, noteKey },
    });

    res.json({ success: true, deleted: result.count });
  } catch (error) {
    console.error("Delete song note error:", error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;