const express = require('express');
const router = express.Router();
const { authenticate, requireAdmin } = require("../middleware/auth");
const { PrismaClient } = require("@prisma/client");
const archiverModule = require('archiver');
const archiver = typeof archiverModule === 'function' ? archiverModule : archiverModule.default;
const axios = require('axios');
const { generateLeaderCertificate } = require('../services/semesterReportService');

const prisma = new PrismaClient();

// --- SINGLE CERTIFICATE ---
router.get("/generate/:userId", authenticate, requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { customPosition, customYear } = req.query; // Added customYear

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

    // Pass customYear to the PDF generator
    const pdfBuffer = await generateLeaderCertificate(user, positionTitle, null, customYear);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${user.fullName.replace(/\s+/g, '_')}_Certificate.pdf"`);
    res.send(pdfBuffer);

  } catch (error) {
    console.error("Single cert error:", error);
    res.status(500).json({ success: false, error: "Failed to generate certificate" });
  }
});

// --- BULK CERTIFICATES (ZIP) - FAST GET ROUTE (For Active Executives) ---
router.get("/bulk-generate", authenticate, requireAdmin, async (req, res) => {
  try {
    const assignments = await prisma.executive.findMany({
      where: { isActive: true },
      include: { user: true, position: true }
    });

    if (assignments.length === 0) {
      return res.status(404).json({ success: false, error: "No active executives found" });
    }

    console.log(`📦 Starting FAST bulk ZIP generation for ${assignments.length} executives...`);

    let cachedBgBuffer = null;
    try {
      const imgRes = await axios.get('https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/certificates/LEADERS%20CERTIFICATE.png', { responseType: 'arraybuffer' });
      cachedBgBuffer = Buffer.from(imgRes.data);
      console.log("✅ Background image cached.");
    } catch (err) {
      console.warn("⚠️ Could not pre-download image.");
    }

    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ZUCA LEADERSHIP CERTIFICATES.zip"`);
    
    const archive = archiver.create ? archiver.create('zip', { zlib: { level: 9 } }) : archiver('zip', { zlib: { level: 9 } });
    
    archive.on('error', (err) => {
      console.error("❌ Archiver error:", err);
      if (!res.headersSent) res.status(500).end();
    });

    archive.pipe(res);

    for (const assignment of assignments) {
      if (!assignment.user) continue;
      
      try {
        // Pass null for year, it will default to current year in the service
        const pdfBuffer = await generateLeaderCertificate(assignment.user, assignment.position.title, cachedBgBuffer, null);
        const safeName = assignment.user.fullName.replace(/[^a-zA-Z0-9]/g, '_');
        
        archive.append(pdfBuffer, { name: `${safeName} LEADERSHIP CERTIFICATE.pdf` });
        console.log(`✅ Added: ${safeName}`);
        
        await new Promise(resolve => setImmediate(resolve));
      } catch (err) {
        console.error(`❌ Failed for ${assignment.user.fullName}:`, err.message);
      }
    }

    await archive.finalize();
    console.log("✅ FAST ZIP generation complete.");
    
    res.on('finish', () => {
      console.log("✅ ZIP response sent to client successfully.");
    });
    
  } catch (error) {
    console.error("Bulk cert error:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: "Failed to generate bulk certificates" });
    }
  }
});

// --- BULK CERTIFICATES (ZIP) - POST ROUTE (For Custom Roles / All Members) ---
router.post("/bulk-generate", authenticate, requireAdmin, async (req, res) => {
  try {
    const { users } = req.body;

    if (!users || users.length === 0) {
      return res.status(400).json({ success: false, error: "No users selected" });
    }

    console.log(`📦 Starting CUSTOM bulk ZIP generation for ${users.length} users...`);

    let cachedBgBuffer = null;
    try {
      const imgRes = await axios.get('https://dcxuxitorpfujfbtyhhn.supabase.co/storage/v1/object/public/certificates/LEADERS%20CERTIFICATE.png', { responseType: 'arraybuffer', timeout: 15000 });
      cachedBgBuffer = Buffer.from(imgRes.data);
      console.log("✅ Background image cached.");
    } catch (err) {
      console.warn("⚠️ Could not pre-download background image.");
    }

    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="ZUCA LEADERSHIP CERTIFICATES.zip"`);
    
    const archive = archiver.create ? archiver.create('zip', { zlib: { level: 9 } }) : archiver('zip', { zlib: { level: 9 } });
    
    archive.on('error', (err) => {
      console.error("❌ Archiver stream error:", err);
      if (!res.headersSent) res.status(500).end();
    });

    archive.pipe(res);

    for (const u of users) {
      try {
        console.log(`⏳ Processing: ${u.role} (${u.year || new Date().getFullYear()})`);
        
        const user = await prisma.user.findUnique({ where: { id: u.id } });
        if (!user) continue;

        // Pass u.year from the frontend payload
        const pdfBuffer = await generateLeaderCertificate(user, u.role || 'MEMBER', cachedBgBuffer, u.year);
        const safeName = user.fullName.replace(/[^a-zA-Z0-9]/g, '_');
        
        archive.append(pdfBuffer, { name: `${safeName} LEADERSHIP CERTIFICATE.pdf` });
        console.log(`✅ Added: ${safeName}`);
        
        await new Promise(resolve => setImmediate(resolve));
      } catch (err) {
        console.error(`❌ Failed for ${u.id}:`, err.message);
      }
    }

    console.log("📦 Finalizing ZIP...");
    await archive.finalize();
    console.log("✅ CUSTOM ZIP generation complete.");
    
    res.on('finish', () => {
      console.log("✅ ZIP response sent to client successfully.");
    });
    
  } catch (error) {
    console.error("❌ Bulk cert fatal error:", error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: "Failed to generate bulk certificates" });
    }
  }
});

module.exports = router;