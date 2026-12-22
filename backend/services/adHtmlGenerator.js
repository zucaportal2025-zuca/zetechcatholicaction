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

You will be given a photo of an advertisement poster. The poster image is ALREADY displayed above this text in the portal, so DO NOT recreate the poster as HTML. Instead, write a SHORT, clean HTML DESCRIPTION of what the poster is advertising — a caption / summary a member would read under the image.

Think of it like the text a social media caption or event card would have: the headline, the key facts (date, time, venue, price, contacts), and one short call to action. Keep it concise — around 3–6 short blocks, not a full-page design.

Rules:
- Output ONLY the HTML. No markdown fences, no explanation, no backticks, no preamble.
- Use inline styles only. No external CSS, no <style> tags, no <script>.
- Allowed elements: div, section, h1-h6, p, span, strong, em, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- Do NOT use <img>, <svg>, background-image, or [PHOTO: ...] placeholders — the poster image is already shown separately.
- Do NOT try to reproduce the poster's full layout (no rotated photo cards, no fake ribbons, no badge shapes, no giant hero banner). Just describe it.
- Use a clean structure like: a headline (h3), 1–3 paragraphs or bullet points, a small price/date line if relevant, and a contact line if relevant.
- Colors: restrained — use one accent (e.g. #1b5e20 green) for headings, dark text #1a1a1a for body. No heavy backgrounds.
- Transcribe all key facts exactly as they appear on the poster: dates, times, prices, phone numbers, M-Pesa numbers, venue names. Never invent, round or "correct" numbers.
- Keep it mobile-friendly: max-width:100%, no fixed width over 640px.
- Output must be safe to sanitize with DOMPurify.
- If the user message includes extra admin instructions, follow them strictly while still obeying every rule above.
`;

const REFINE_SYSTEM_PROMPT = `
You edit an existing HTML DESCRIPTION of an advertisement for the ZUCA Portal.

The description is short caption-like text shown under the poster image. Do NOT turn it into a full poster recreation or add images/hero banners.

Rules:
- Output ONLY the modified HTML. No markdown fences, no explanation.
- Keep inline styles only. No <style>, no <script>, no external CSS.
- Allowed elements: div, section, h1-h6, p, span, strong, em, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- Do NOT use <img>, <svg>, background-image, or [PHOTO: ...] placeholders.
- Keep all factual text (dates, prices, phone numbers, M-Pesa numbers) unchanged unless the instruction explicitly asks to change it.
- Apply the admin's instruction to the existing HTML. Do not redesign everything if the instruction is a small tweak.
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
    ? `Write a short HTML DESCRIPTION (not a poster recreation) for this advertisement, following these admin instructions strictly:\n\n${instructionText}\n\nInclude the poster's key facts: dates, times, prices, phone numbers, M-Pesa numbers. Output only the HTML.`
    : "Write a short HTML DESCRIPTION (not a poster recreation) for this advertisement. Include the poster's key facts: dates, times, prices, phone numbers, M-Pesa numbers. Output only the HTML.";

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

  const userMessage = `Existing HTML:\n\n${existingHtml}\n\nAdmin instruction:\n${instruction}\n\nReturn the modified HTML only.`;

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