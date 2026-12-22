// backend/services/adHtmlGenerator.js
// Standalone vision-based HTML ad generator.
// Does NOT touch the existing chatWithGroq / deepseek service.

const OpenAI = require("openai");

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

const clients = API_KEYS.map((key, i) => ({
  key,
  index: i + 1,
  client: new OpenAI({
    baseURL: "https://api.groq.com/openai/v1",
    apiKey: key,
  }),
  rateLimitedUntil: 0,
}));

// Confirmed working on this account (see probe-groq-vision.js):
const VISION_MODELS = [
  "qwen/qwen3.8-27b",
];

// Text models for refinement (no image — cheap, fast)
const TEXT_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
];

const SYSTEM_PROMPT = `
You are a copywriter for the ZUCA Portal (Zetech University Catholic Action).

You are given a poster image. The poster image is ALREADY displayed above this text on the portal, so DO NOT recreate the poster. Instead, write a SHORT, clean HTML DESCRIPTION — a caption/summary members read under the image.

## WHERE THIS DESCRIPTION IS SHOWN

- In the "What's trending" card on the member dashboard, directly under the poster image, inside a column that is ~320–700px wide on mobile and ~700px wide on desktop.
- In the full advert modal, again under the poster image, ~340px wide on mobile, ~700px on desktop.
- It sits inside a container with these rules already applied by the portal:
  - font-size: 12.5–13px
  - line-height: 1.65
  - color: muted slate
  - overflow-wrap: anywhere
  - headings have margin: 12px 0
  - tables are width:100%; border-collapse:collapse; th/td padding 9px 12px
  - lists have padding-left: 24px
  - images max-width:100%

So the description must look good as a narrow column (340px) AND as a wider column (700px). It must not depend on the poster's own wide layout.

## STYLE GUIDELINES

- Keep it compact — roughly 3–6 short blocks (headline, a line of intro, a bullet list or small table of facts, a call to action).
- Do NOT recreate the poster's full layout: no rotated photo cards, no fake ribbons, no badge shapes, no giant hero banners, no <img>, no <svg>, no background-image, no [PHOTO: ...] placeholders. The poster image is already shown.
- Do NOT use fixed pixel widths, min-width, or width greater than 100%. Everything must be fluid.
- Do NOT use absolute positioning. Use normal flow or a single-column stack.
- If you want two columns, use a <table> with width:100% — NOT grid or flex. Grid/flex can overflow inside narrow containers.
- If you want emphasis, use inline styles like color:#1b5e20, font-weight:700, or font-size:14px. One accent color, one dark text color. No big colored background boxes.
- Prefer a plain structure: an <h3> headline, one <p>, a <ul> of the key facts, one <p> with price / date, one <p> with a phone or M-Pesa contact line if the poster has one. This looks great at every width.
- Do NOT use <style> tags. Everything must be inline.
- Do NOT use <script>, event handlers, iframes, forms.
- Allowed elements: div, section, h1-h6, p, span, strong, em, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- Transcribe all key facts exactly as they appear on the poster: dates, times, prices, phone numbers, M-Pesa numbers, venue names. Never invent, round, or "correct" numbers.

## OUTPUT RULES

- Output ONLY the HTML. No markdown fences, no explanation, no backticks, no preamble.
- Keep total length under ~1,200 characters unless the admin instruction asks for more.
- Output must be safe to sanitize with DOMPurify.
- If the admin instruction asks for specific style or content, follow it while still obeying every rule above.
`;

const REFINE_SYSTEM_PROMPT = `
You edit an existing HTML DESCRIPTION of an advertisement for the ZUCA Portal.

The description sits under the poster image inside a narrow card (~340px on mobile, ~700px on desktop). It must not recreate the poster, must not add images, and must not use fixed widths or absolute positioning.

Rules:
- Output ONLY the modified HTML. No markdown fences, no explanation.
- Inline styles only. No <style>, no <script>, no external CSS.
- Allowed elements: div, section, h1-h6, p, span, strong, em, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- Do NOT use <img>, <svg>, background-image, or [PHOTO: ...] placeholders.
- Do NOT use fixed widths, min-width, absolute positioning, or two-column grid/flex. If two columns are truly needed, use a <table> with width:100%.
- Keep all factual text (dates, prices, phone numbers, M-Pesa numbers) unchanged unless the instruction explicitly asks to change it.
- Keep the description compact — 3–6 short blocks.
- Apply the instruction as a targeted change; do not redesign from scratch.
- Output must be safe to sanitize with DOMPurify.
`;

function stripFences(html) {
  return String(html || "")
    .replace(/^```(?:html)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

/**
 * Generate HTML description from an image buffer.
 * @param {Buffer} imageBuffer
 * @param {string} mimeType
 * @param {string} instruction  optional admin guidance
 * @returns {Promise<string>} HTML string
 */
async function generateAdHtmlFromImage(imageBuffer, mimeType = "image/jpeg", instruction = "") {
  if (!imageBuffer) throw new Error("No image provided");
  if (clients.length === 0) throw new Error("No GROQ API key configured");

  const b64 = imageBuffer.toString("base64");
  const dataUrl = `data:${mimeType};base64,${b64}`;

  const instructionText = (instruction || "").trim();
  const userText = instructionText
    ? `Write a SHORT HTML DESCRIPTION (not a poster recreation) for this advertisement that reads well in a narrow 340px-wide card on mobile and in a 700px column on desktop. Follow these admin instructions strictly:\n\n${instructionText}\n\nInclude the poster's key facts: dates, times, prices, phone numbers, M-Pesa numbers. Output only the HTML.`
    : "Write a SHORT HTML DESCRIPTION (not a poster recreation) for this advertisement that reads well in a narrow 340px-wide card on mobile and in a 700px column on desktop. Include the poster's key facts: dates, times, prices, phone numbers, M-Pesa numbers. Output only the HTML.";

  let lastError = null;

  for (const modelName of VISION_MODELS) {
    for (const entry of clients) {
      if (entry.rateLimitedUntil > Date.now()) {
        console.log(`⏭️ Skipping key ${entry.index} (rate limited)`);
        continue;
      }
      try {
        console.log(`🧠 Ad HTML: trying ${modelName} with key ${entry.index}...`);

        const completion = await entry.client.chat.completions.create({
          model: modelName,
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                { type: "text", text: userText },
                { type: "image_url", image_url: { url: dataUrl } },
              ],
            },
          ],
          temperature: 0.3,
          max_tokens: 2000,
        });

        const raw = completion.choices?.[0]?.message?.content || "";
        const html = stripFences(raw);
        if (!html) throw new Error("Model returned empty content");

        console.log(`✅ Ad HTML generated with ${modelName}`);
        return html;
      } catch (err) {
        lastError = err.message || String(err);
        console.error(`❌ ${modelName} key ${entry.index} failed:`, lastError.substring(0, 140));

        const msg = lastError.toLowerCase();
        if (msg.includes("rate_limit") || msg.includes("429") || msg.includes("quota")) {
          entry.rateLimitedUntil = Date.now() + 60_000;
        }
        if (
          msg.includes("model_not_found") ||
          msg.includes("404") ||
          msg.includes("does not exist")
        ) {
          break;
        }
      }
    }
  }

  throw new Error(lastError || "All vision models failed");
}

/**
 * Refine an existing HTML description using a text-only prompt.
 * No image is sent — cheaper and doesn't burn vision quota.
 */
async function refineAdHtml(existingHtml, instruction) {
  if (!existingHtml) throw new Error("No HTML provided");
  if (!instruction) throw new Error("No instruction provided");
  if (clients.length === 0) throw new Error("No GROQ API key configured");

  const userMessage = `Existing HTML:\n\n${existingHtml}\n\nAdmin instruction:\n${instruction}\n\nKeep it compact and mobile-safe (no fixed widths, no grid/flex, no images). Return the modified HTML only.`;

  let lastError = null;

  for (const modelName of TEXT_MODELS) {
    for (const entry of clients) {
      if (entry.rateLimitedUntil > Date.now()) {
        console.log(`⏭️ Skipping key ${entry.index} (rate limited)`);
        continue;
      }
      try {
        console.log(`🧠 Refine: trying ${modelName} with key ${entry.index}...`);

        const completion = await entry.client.chat.completions.create({
          model: modelName,
          messages: [
            { role: "system", content: REFINE_SYSTEM_PROMPT },
            { role: "user", content: userMessage },
          ],
          temperature: 0.3,
          max_tokens: 2000,
        });

        const raw = completion.choices?.[0]?.message?.content || "";
        const html = stripFences(raw);
        if (!html) throw new Error("Model returned empty content");

        console.log(`✅ Refine done with ${modelName}`);
        return html;
      } catch (err) {
        lastError = err.message || String(err);
        console.error(`❌ ${modelName} key ${entry.index} failed:`, lastError.substring(0, 140));

        const msg = lastError.toLowerCase();
        if (msg.includes("rate_limit") || msg.includes("429") || msg.includes("quota")) {
          entry.rateLimitedUntil = Date.now() + 60_000;
        }
        if (
          msg.includes("model_not_found") ||
          msg.includes("404") ||
          msg.includes("does not exist")
        ) {
          break;
        }
      }
    }
  }

  throw new Error(lastError || "All text models failed");
}

module.exports = { generateAdHtmlFromImage, refineAdHtml };