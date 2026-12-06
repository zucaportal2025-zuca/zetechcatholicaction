const express = require('express');
const router = express.Router();
const { authenticate, requireAdmin } = require("../middleware/auth");
const { PrismaClient } = require("@prisma/client");
const archiverModule = require('archiver');
const archiver = typeof archiverModule === 'function' ? archiverModule : archiverModule.default;
const axios = require('axios'); // <-- Added for image download
const { generateLeaderCertificate } = require('../services/semesterReportService');

const prisma = new PrismaClient();

// --- SINGLE CERTIFICATE ---
router.get("/generate/:userId", authenticate, requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { customPosition } = req.query;

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return res.status(404).json({ success: false, error: "User not found" });

    let positionTitle = customPosition;

    if (!positionTitle) {
      const currentExec = await prisma.executive.findFirst({
        where: { userId, isActive: true },
        include: { position: true }
      });
      if (currentExec) positionTitle = currentExec.position.title;
      else {
        const history = await prisma.executiveHistory.findFirst({
          where: { userId },
          orderBy: { removedAt: 'desc' },
          include: { position: true }
        });
        positionTitle = history ? history.position.title : 'MEMBER';
      }
    }

    const pdfBuffer = await generateLeaderCertificate(user, positionTitle);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${user.fullName.replace(/\s+/g, '_')}_Certificate.pdf"`);
    res.send(pdfBuffer);

  } catch (error) {
    console.error("Single cert error:", error);
    res.status(500).json({ success: false, error: "Failed to generate certificate" });
  }
});

// --- BULK CERTIFICATES (ZIP) ---
router.post("/bulk-generate", authenticate, requireAdmin, async (req, res) => {
  try {
    const { users } = req.body;

    if (!users || users.length === 0) {
      return res.status(400).json({ success: false, error: "No users selected" });
    }

    console.log(`📦 Starting bulk ZIP generation for ${users.length} users...`);

    // 1. PRE-DOWNLOAD THE IMAGE ONCE TO SPEED UP
    const CERT_URL = 'https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/certificates/LEADERS%20CERTIFICATE.png';
    let cachedBgBuffer = null;
    try {
      const imgRes = await axios.get(CERT_URL, { responseType: 'arraybuffer', timeout: 15000 });
      cachedBgBuffer = Buffer.from(imgRes.data);
      console.log("✅ Background image cached successfully.");
    } catch (err) {
      console.warn("⚠️ Could not pre-download background image:", err.message);
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ZUCA LEADERS CERTIFICATES.zip"`);
    
    const archive = archiver.create ? archiver.create('zip', { zlib: { level: 9 } }) : archiver('zip', { zlib: { level: 9 } });
    
    archive.on('error', (err) => {
      console.error("❌ Archiver stream error:", err);
      if (!res.headersSent) res.status(500).end();
    });

    archive.pipe(res);

    for (const u of users) {
      try {
        console.log(`⏳ Processing: ${u.role}`);
        
        const user = await prisma.user.findUnique({ where: { id: u.id } });
        if (!user) continue;

        // 2. PASS THE CACHED IMAGE TO THE FUNCTION
        const pdfBuffer = await generateLeaderCertificate(user, u.role || 'MEMBER', cachedBgBuffer);
        const safeName = user.fullName.replace(/[^a-zA-Z0-9]/g, '_');
        
        archive.append(pdfBuffer, { name: `${safeName} LEADERSHIP CERTIFICATE.pdf` });
        console.log(`✅ Added: ${safeName}`);
      } catch (err) {
        console.error(`❌ Failed for ${u.id}:`, err.message);
      }
    }

    console.log("📦 Finalizing ZIP...");
    await archive.finalize();
    
// Ensure the response is fully closed and sent
res.on('finish', () => {
  console.log("✅ ZIP response sent to client successfully.");
});
    console.log("✅ ZIP generation complete.");
    
  } catch (error) {
    console.error("❌ Bulk cert fatal error:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: "Failed to generate bulk certificates" });
    }
  }
});

module.exports = router;