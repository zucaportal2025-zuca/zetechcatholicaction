// backend/routes/users.js
const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");

const { authenticate, requireAdmin, requireLeaderOrAdmin } = require("../middleware/auth");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();

/* =========================================================
   UPLOAD CONFIG (profile image)
   ========================================================= */
const uploadDir = path.join(__dirname, "..", "uploads", "profiles");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const safe = (file.originalname || "image").replace(/[^a-zA-Z0-9.]/g, "_");
    cb(null, `${req.params.id || req.user?.userId || "user"}_${Date.now()}_${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype?.startsWith("image/")) return cb(new Error("Only image files allowed"));
    cb(null, true);
  },
});

/* =========================================================
   HELPERS
   ========================================================= */
const SAFE_USER_SELECT = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
  role: true,
  specialRole: true,
  membership_number: true,
  admissionNumber: true,
  profileImage: true,
  coverImage: true,
  jumuiaId: true,
  assignedJumuiaId: true,
  isOnline: true,
  lastActive: true,
  lastSeen: true,
  createdAt: true,
  updatedAt: true,
  homeJumuia: { select: { id: true, name: true } },
  leadingJumuia: { select: { id: true, name: true } },
};

function normalizeUser(u) {
  if (!u) return u;
  return { ...u, online: u.isOnline ?? false };
}

/* =========================================================
   GET /api/users — full list (admin)
   ========================================================= */
router.get("/", authenticate, requireAdmin, async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      select: SAFE_USER_SELECT,
      orderBy: { fullName: "asc" },
    });
    res.json(users);
  } catch (err) {
    console.error("GET /api/users error:", err);
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   GET /api/users/light — light list for pickers
   ========================================================= */
router.get("/light", authenticate, requireLeaderOrAdmin, async (req, res) => {
  try {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        membership_number: true,
        profileImage: true,
        role: true,
        specialRole: true,
        jumuiaId: true,
      },
      orderBy: { fullName: "asc" },
    });
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   PUT /api/users/profile — self-update (MUST be before /:id)
   ========================================================= */
router.put("/profile", authenticate, async (req, res) => {
  try {
    const { fullName, email, phone, admissionNumber } = req.body;
    const data = {};
    if (fullName !== undefined) data.fullName = fullName;
    if (email !== undefined) data.email = email;
    if (phone !== undefined) data.phone = phone;
    if (admissionNumber !== undefined) data.admissionNumber = admissionNumber;

    const user = await prisma.user.update({
      where: { id: req.user.userId },
      data,
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user });
  } catch (err) {
    console.error("PUT /api/users/profile error:", err);
    res.status(500).json({ error: err.message || "Update failed" });
  }
});

/* =========================================================
   PUT /api/users/profile-theme — self theme
   ========================================================= */
router.put("/profile-theme", authenticate, async (req, res) => {
  try {
    const { theme } = req.body;
    const user = await prisma.user.update({
      where: { id: req.user.userId },
      data: { profileTheme: theme },
      select: SAFE_USER_SELECT,
    });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   PUT /api/users/:id — ADMIN update any user
   ── THIS IS THE MISSING ENDPOINT ──
   ========================================================= */
router.put("/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      fullName,
      email,
      phone,
      membership_number,
      role,
      specialRole,
      homeJumuiaId,
      admissionNumber,
      profileImage,
    } = req.body;

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "User not found" });

    const data = {};
    if (fullName !== undefined) data.fullName = fullName;
    if (email !== undefined) data.email = email;
    if (phone !== undefined) data.phone = phone;
    if (membership_number !== undefined) data.membership_number = membership_number;
    if (role !== undefined) data.role = role;
    if (specialRole !== undefined) data.specialRole = specialRole || null;
    if (homeJumuiaId !== undefined) data.jumuiaId = homeJumuiaId || null;
    if (admissionNumber !== undefined) data.admissionNumber = admissionNumber;
    if (profileImage !== undefined) data.profileImage = profileImage || null;

    const updated = await prisma.user.update({
      where: { id },
      data,
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    console.error("PUT /api/users/:id error:", err);
    res.status(500).json({ error: err.message || "Failed to update user" });
  }
});

/* =========================================================
   PUT /api/users/:id/role — change role / special role
   ========================================================= */
router.put("/:id/role", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { role, specialRole, assignedJumuiaId } = req.body;

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "User not found" });

    const data = {};
    if (role !== undefined) data.role = role;
    if (specialRole !== undefined) data.specialRole = specialRole || null;
    if (assignedJumuiaId !== undefined) {
      data.assignedJumuiaId = specialRole === "jumuia_leader" ? assignedJumuiaId : null;
    }

    const updated = await prisma.user.update({
      where: { id },
      data,
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    console.error("PUT /api/users/:id/role error:", err);
    res.status(500).json({ error: err.message || "Role update failed" });
  }
});

/* =========================================================
   PATCH /api/users/:id/home-jumuia — move to jumuia
   ========================================================= */
router.patch("/:id/home-jumuia", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { jumuiaId } = req.body;

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "User not found" });

    const updated = await prisma.user.update({
      where: { id },
      data: { jumuiaId: jumuiaId || null },
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    console.error("PATCH /api/users/:id/home-jumuia error:", err);
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   POST /api/users/:id/upload-profile — admin OR self upload
   ========================================================= */
router.post("/:id/upload-profile", authenticate, upload.single("profile"), async (req, res) => {
  try {
    const { id } = req.params;
    const isSelf = String(req.user.userId) === String(id);
    const isAdmin = req.user.role === "admin";
    if (!isSelf && !isAdmin) return res.status(403).json({ error: "Not authorized" });

    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "User not found" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });

    const profilePath = `/uploads/profiles/${req.file.filename}`;
    const updated = await prisma.user.update({
      where: { id },
      data: { profileImage: profilePath },
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user: updated, profileImage: profilePath });
  } catch (err) {
    console.error("POST /api/users/:id/upload-profile error:", err);
    res.status(500).json({ error: "Upload failed" });
  }
});

/* =========================================================
   DELETE /api/users/:id/delete-profile — remove profile image
   ========================================================= */
router.delete("/:id/delete-profile", authenticate, async (req, res) => {
  try {
    const { id } = req.params;
    const isSelf = String(req.user.userId) === String(id);
    const isAdmin = req.user.role === "admin";
    if (!isSelf && !isAdmin) return res.status(403).json({ error: "Not authorized" });

    const updated = await prisma.user.update({
      where: { id },
      data: { profileImage: null },
      select: SAFE_USER_SELECT,
    });

    res.json({ success: true, user: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* =========================================================
   DELETE /api/users/:id — admin delete user
   ========================================================= */
router.delete("/:id", authenticate, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const existing = await prisma.user.findUnique({ where: { id } });
    if (!existing) return res.status(404).json({ error: "User not found" });

    await prisma.user.delete({ where: { id } });
    res.json({ success: true, message: "User deleted" });
  } catch (err) {
    console.error("DELETE /api/users/:id error:", err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;