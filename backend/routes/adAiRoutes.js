// backend/routes/adAiRoutes.js
const express = require("express");
const multer = require("multer");
const jwt = require("jsonwebtoken");
const { generateAdHtmlFromImage, refineAdHtml } = require("../services/adHtmlGenerator");

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || "zuca_super_secret_key";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// Self-contained admin guard — mirrors authenticateAI + role check from deepseek routes
function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.split(" ")[1] : null;

  if (!token) {
    return res.status(401).json({ success: false, error: "No token provided" });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET);
  } catch (e) {
    return res.status(401).json({ success: false, error: "Invalid token" });
  }

  req.user = decoded;

  const role = (decoded.role || "").toLowerCase();
  const specialRole = (decoded.specialRole || "").toLowerCase();

  const isAdmin =
    role === "admin" ||
    role === "president" ||
    role === "secretary" ||
    role === "treasurer" ||
    specialRole === "admin" ||
    specialRole === "media_moderator";

  if (!isAdmin) {
    return res.status(403).json({ success: false, error: "Admin access required" });
  }

  next();
}

router.post(
  "/generate-ad-html",
  requireAdmin,
  upload.single("image"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ success: false, error: "No image provided" });
      }
      const instruction = (req.body?.instruction || "").toString().slice(0, 2000);
      const html = await generateAdHtmlFromImage(req.file.buffer, req.file.mimetype, instruction);
      res.json({ success: true, html });
    } catch (err) {
      console.error("Ad HTML generation failed:", err);
      res.status(500).json({ success: false, error: err.message || "Failed to generate HTML" });
    }
  }
);

// Text-only refine — no image re-sent, so it doesn't consume vision quota
router.post(
  "/refine-ad-html",
  requireAdmin,
  async (req, res) => {
    try {
      const { html, instruction } = req.body || {};
      if (!html || !instruction) {
        return res.status(400).json({ success: false, error: "html and instruction are required" });
      }
      const refined = await refineAdHtml(
        String(html).slice(0, 20000),
        String(instruction).slice(0, 2000)
      );
      res.json({ success: true, html: refined });
    } catch (err) {
      console.error("Ad HTML refine failed:", err);
      res.status(500).json({ success: false, error: err.message || "Failed to refine HTML" });
    }
  }
);

module.exports = router;