// backend/test-ad-ai.js
require("dotenv").config();
const fs = require("fs");
const path = require("path");
const { generateAdHtmlFromImage } = require("./services/adHtmlGenerator");

async function main() {
  const imagePath = process.argv[2];
  if (!imagePath) {
    console.error("Usage: node test-ad-ai.js path/to/poster.jpg");
    process.exit(1);
  }

  const fullPath = path.resolve(imagePath);
  if (!fs.existsSync(fullPath)) {
    console.error("File not found:", fullPath);
    process.exit(1);
  }

  const buf = fs.readFileSync(fullPath);
  const mime = fullPath.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";

  console.log("📤 Sending image:", fullPath, "(", buf.length, "bytes )");

  const t0 = Date.now();
  try {
    const html = await generateAdHtmlFromImage(buf, mime);
    const ms = Date.now() - t0;
    console.log(`✅ Success in ${ms}ms`);
    console.log("----- HTML START -----");
    console.log(html);
    console.log("----- HTML END -----");
    console.log("Length:", html.length, "chars");
  } catch (err) {
    console.error("❌ Failed:", err.message);
  }
}

main();