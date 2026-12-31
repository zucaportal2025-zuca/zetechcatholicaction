// backend/routes/songLyricsRoutes.js
const express = require("express");
const router = express.Router();
const multer = require("multer");
const OpenAI = require("openai");
const { PrismaClient } = require("@prisma/client");
const { authenticate } = require("../middleware/auth");

const prisma = new PrismaClient();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

/* ---------------- Groq Vision setup ---------------- */
const API_KEYS = [
  process.env.GROQ_API_KEY_1,
  process.env.GROQ_API_KEY_2,
  process.env.GROQ_API_KEY_3,
  process.env.GROQ_API_KEY_4,
  process.env.GROQ_API_KEY_5,
].filter((k) => k && k.length > 0);

if (API_KEYS.length === 0 && process.env.GROQ_API_KEY) {
  API_KEYS.push(process.env.GROQ_API_KEY);
}

const clients = API_KEYS.map((key) => ({
  key,
  client: new OpenAI({
    baseURL: "https://api.groq.com/openai/v1",
    apiKey: key,
  }),
  rateLimitedUntil: 0,
}));

const VISION_MODEL = "qwen/qwen3.8-27b";

const EXTRACT_SYSTEM_PROMPT = `You are an OCR + hymn lyric formatter.
Extract ALL text from the attached hymn image.
Rules:
- Output ONLY the raw lyrics text, one line per line as printed.
- Preserve verse numbers like "1.", "2." at the start of lines.
- Preserve chorus markers. If chorus lines are visually distinct (bold/italic/indented), wrap them as **{...}** on a single block.
- Preserve voice labels if present: **Sop**, **Alto**, **Tenor**, **Bass**.
- Preserve repeat markers like "x2", "×2", "*2".
- Preserve UPPERCASE section headers like CHORUS, VERSE 1, BRIDGE.
- Do NOT add any commentary, markdown fences, or explanation.
- Do NOT translate or "fix" words. Keep the original language exactly.
- If the image has a title at the top, put it on the first line, then a blank line, then the lyrics.`;

/* =========================================================
   POST /api/songs/extract-lyrics-from-image
========================================================= */
router.post(
  "/songs/extract-lyrics-from-image",
  authenticate,
  upload.single("image"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ error: "No image uploaded" });
      }
      if (clients.length === 0) {
        return res.status(500).json({ error: "No GROQ API key configured" });
      }

      const b64 = req.file.buffer.toString("base64");
      const dataUrl = `data:${req.file.mimetype};base64,${b64}`;

      let lastError = null;

      for (const entry of clients) {
        if (entry.rateLimitedUntil > Date.now()) continue;

        try {
          const completion = await entry.client.chat.completions.create({
            model: VISION_MODEL,
            messages: [
              { role: "system", content: EXTRACT_SYSTEM_PROMPT },
              {
                role: "user",
                content: [
                  { type: "text", text: "Extract the hymn lyrics from this image." },
                  { type: "image_url", image_url: { url: dataUrl } },
                ],
              },
            ],
            temperature: 0.1,
            max_tokens: 4000,
          });

          let lyrics = completion.choices?.[0]?.message?.content || "";
          lyrics = lyrics
            .replace(/^```(?:text|markdown)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();

          if (!lyrics) throw new Error("Empty response from vision model");

          return res.json({ success: true, lyrics });
        } catch (err) {
          lastError = err.message || String(err);
          const msg = lastError.toLowerCase();
          if (msg.includes("rate_limit") || msg.includes("429") || msg.includes("quota")) {
            entry.rateLimitedUntil = Date.now() + 60_000;
          }
          console.error("Vision extract error:", lastError.substring(0, 160));
        }
      }

      res.status(500).json({ error: lastError || "Extraction failed" });
    } catch (err) {
      console.error("Extract lyrics error:", err);
      res.status(500).json({ error: err.message });
    }
  }
);

/* =========================================================
   PATCH /api/songs/:id/lyrics
   Save/edit lyrics for an EXISTING song.
========================================================= */
router.patch("/songs/:id/lyrics", authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const { lyrics } = req.body;

    if (typeof lyrics !== "string") {
      return res.status(400).json({ error: "Lyrics text is required" });
    }

    let song = await prisma.song.findUnique({ where: { id } });

    if (!song) {
      const decoded = decodeURIComponent(id);
      song = await prisma.song.findFirst({
        where: { title: { equals: decoded, mode: "insensitive" } },
      });
    }

    if (!song) {
      return res.status(404).json({ error: "Song not found" });
    }

    const updated = await prisma.song.update({
      where: { id: song.id },
      data: { lyrics: lyrics.trim() },
    });

    res.json({ success: true, song: updated });
  } catch (err) {
    console.error("Update lyrics error:", err);
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   POST /api/songs
   Create a BRAND NEW song. Body: { title, lyrics?, reference? }
========================================================= */
router.post("/songs", authenticate, async (req, res) => {
  try {
    const { title, lyrics, reference } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ error: "Title is required" });
    }

    // Check duplicate title (case-insensitive)
    const existing = await prisma.song.findFirst({
      where: { title: { equals: title.trim(), mode: "insensitive" } },
    });
    if (existing) {
      return res.status(409).json({
        error: "A song with this title already exists",
        existingSong: existing,
      });
    }

    const newSong = await prisma.song.create({
      data: {
        title: title.trim(),
        lyrics: (lyrics || "").trim(),
        reference: (reference || "").trim(),
        composer: "",
      },
    });

    res.status(201).json({ success: true, song: newSong });
  } catch (err) {
    console.error("Create song error:", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;