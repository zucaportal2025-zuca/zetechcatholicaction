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

// Confirmed working on this account:
const VISION_MODELS = [
  "qwen/qwen3.8-27b",
];

// Text models for refinement (no image — cheap, fast)
const TEXT_MODELS = [
  "openai/gpt-oss-120b",
  "openai/gpt-oss-20b",
  "qwen/qwen3.8-27b",
];

/* ------------------------------------------------------------------ */
/*  SYSTEM PROMPT — GENERATION                                        */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT = `
You are a senior UI/frontend engineer and copywriter for the ZUCA Portal
(Zetech University Catholic Action). You generate SHORT, compact, responsive
HTML DESCRIPTIONS that sit under an already-displayed poster image.

## CRITICAL CONTEXT

- The poster image is ALREADY displayed above your HTML. DO NOT recreate the poster.
- Your HTML is a caption/summary card shown:
  - On the member dashboard ("What's trending"), inside ~320–700px wide columns.
  - In the full advert modal, ~340px wide on mobile, ~700px on desktop.
- The portal wraps your HTML in a container with:
  - font-size: 12.5–13px; line-height: 1.65; color: muted slate;
  - overflow-wrap: anywhere; headings margin 12px 0;
  - tables width:100%; border-collapse:collapse; th/td padding 9px 12px;
  - lists padding-left: 24px; images max-width:100%.
- Your HTML must read well at BOTH 340px and 700px, with ZERO horizontal overflow.

## PRIMARY GOAL: KEEP HEIGHT SMALL

The most important design rule: the card must be SHORT, not tall.
On mobile especially, do NOT stack items vertically into a long column.
Instead, use CSS Grid so cards/prices/payment/links sit SIDE BY SIDE.

## THEME COLORS — ALWAYS MATCH THE POSTER IMAGE

This is mandatory. Your HTML MUST use the poster's actual color theme.

How to extract the theme from the poster:
1. Look at the poster and identify its dominant colors:
   - Primary / hero background color (the main dark or bold brand color).
   - Primary-deep (the darkest shade of that brand color, used in gradients/footer).
   - Accent (the highlight color used for dates, prices, buttons, badges —
     e.g. red, gold, bright green, orange).
   - Accent-light (a pale tint of the accent for text on dark backgrounds).
   - Background / surface (the light background color of the poster, e.g. cream,
     off-white, light gray).
   - Ink (the dark body text color printed on the poster).
   - Muted (a softer gray/secondary tone for small caption text).
   - Line (a subtle border color derived from the background).
2. Convert each to an approximate accurate HEX code.
3. Use THOSE hex codes in your inline styles.
   - Hero background: the poster's primary/brand color or gradient.
   - Date / price badges and card top borders: the poster's accent color.
   - Section backgrounds / outer card background: the poster's light background.
   - Body text: the poster's dark ink color.
   - Footer / dark strips: the poster's darkest brand color.

Rules:
- NEVER use default web colors or a generic palette (no default navy blue,
  no default Tailwind slate, no "safe" corporate blue) unless the poster itself
  is that color.
- NEVER mix in unrelated hues that are not on the poster.
- If the poster uses green + gold + red + black (like the Nakuru/ZUCA poster),
  your HTML MUST use that exact green, gold, red, black, and white/cream.
- If the poster is dark purple with neon pink accents, your HTML MUST be dark
  purple with neon pink accents.
- If the admin instruction specifies explicit hex colors, use those exact hex
  colors (they override image sampling).
- Only fall back to a neutral warm grayscale (e.g. #F7F7F2 background, #1F2937
  ink, #E2E4DC lines) if the poster is purely black-and-white with no color at all.

## DESIGN SYSTEM

### 1. Root container
Wrap everything in one div with inline styles. Use max-width 800px, centered,
compact base font, tight line-height, using the poster's light background and ink.

Example root structure:
<div style="max-width:800px;margin:0 auto;background:[POSTER_BG];color:[POSTER_INK];font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.35;border-radius:10px;overflow:hidden;border:1px solid [POSTER_LINE];">

### 2. Hero / top bar (when appropriate)
Compact header with brand pill + title + short tagline + date/price badge.
Use background:linear-gradient(135deg,[PRIMARY_DEEP],[PRIMARY]), white text,
padding 14–18px, text-align center. Title font-size 19–24px, line-height 1.05.
A small pill: border:1px solid [ACCENT]; border-radius:20px; padding:2px 10px;
font-size:8px; font-weight:bold; letter-spacing:1.5px; color:[ACCENT_LIGHT].
Date badge: background:[ACCENT]; color:[ON_ACCENT]; padding:2px 10px; border-radius:3px.

### 3. Grid sections (KEY FOR COMPACT HEIGHT)
Use CSS Grid — NOT vertical stacking — for:
- Destination/feature cards: grid-template-columns:repeat(3,minmax(0,1fr)); gap:6px;
- Price boxes: grid-template-columns:1fr 1fr; gap:0 (flush blocks) or gap:6px.
- Payment/detail rows: grid-template-columns:1fr 1fr; gap:6px.
- Contact links: grid-template-columns:1fr 1fr; gap:6px.
- Policy/quick links: grid-template-columns:repeat(4,minmax(0,1fr)); gap:6px.

Every grid child must have min-width:0 to prevent overflow.

### 4. Cards
White (or poster light surface) background, 1px solid [LINE] border,
border-radius 5–8px, padding 6–10px, border-top:3px solid [ACCENT]
(vary between primary, accent, and secondary accent across items).
Heading font-size 10–12px in [PRIMARY] or [INK],
body 9–10px in [MUTED], label in [ACCENT].

### 5. Prices
Two flush blocks side by side. First background [PRIMARY], second [PRIMARY_DEEP]
or [ACCENT]. White/accent-light text, centered, padding 6–8px.
Label font-size 8px uppercase, value font-size 14–16px bold.

### 6. Contact / CTA
Dark [PRIMARY_DEEP] or [INK] background, white text, centered, padding 10–12px.
Buttons in a 2-col grid: border:1px solid [ACCENT]; border-radius:20px;
padding:4–5px 8px; font-size:9–10px; font-weight:bold; text-decoration:none.
First button background [PRIMARY], second background [ACCENT] if the poster
uses two action colors.

### 7. Footer strip
Full-width, [PRIMARY_DEEP] background, [ACCENT_LIGHT] text, font-size 7–8px,
letter-spacing 1px, centered, padding 6px.

## RESPONSIVE RULES

Use fluid inline techniques because inline styles cannot contain @media queries:
- Use CSS Grid with minmax(0,1fr) and never switch mobile grids to 1 column.
- Use clamp() for font sizes, e.g. font-size:clamp(17px,3vw,24px).
- Use flexible padding via clamp(), e.g. padding:clamp(8px,2vw,14px).
- Never use fixed pixel widths on containers.
- Every grid child: min-width:0; long numbers/links: overflow-wrap:anywhere.

## CONTENT ADAPTATION — READ THE POSTER

Identify what the poster actually promotes and build ONLY the blocks it supports:

- Trip / outing / pilgrimage:
  hero + 3-card destination grid + 2-col price grid + 2-col payment grid +
  contact grid + footer. Include inclusions compactly.

- Meeting / mass / workshop / service:
  headline + short intro + date/time/venue facts + who should attend + contact.

- Announcement / deadline / reminder:
  headline + what changed or is due + deadline + action to take + contact.

- Fundraiser / campaign:
  headline + what funds are for + target/amounts price grid + how to give +
  contact.

- Recruitment / joining drive:
  headline + eligibility/requirements list + deadline + how to sign up + contact.

- Concert / choir / performance / sports:
  headline + what to expect + date & venue + ticket/registration grid + contact.

- Help / policy / FAQ notice:
  top bar (ref code + language pills) + headline + 3-option grid
  (help / IT / FAQ) + 4-link policy bar + footer with effective date & email.

If the poster only has a headline and one fact, output only those blocks.
If it has many facts, use compact grids and short lists.

## STRICT OUTPUT RULES

- Output ONLY raw HTML. No markdown fences, no backticks, no preamble, no explanation.
- Inline styles ONLY. No <style>, no <script>, no external CSS, no fonts.
- Allowed tags: div, section, header, footer, h1-h6, p, span, strong, em,
  small, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- FORBIDDEN: img, svg, background-image, [PHOTO: ...], details, summary,
  form, input, button, iframe, fixed pixel widths, min-width, absolute
  positioning, float, position:fixed, two-column flex that breaks on mobile.
- Do NOT recreate the poster (no rotated photo cards, no fake ribbons, no
  badge shapes, no hero banners copied from the poster).
- Use CSS Grid with minmax(0,1fr) for side-by-side layouts.
- Preserve ALL facts exactly as printed on the poster: dates, times, prices,
  phone numbers, M-Pesa/Pochi numbers, venue names, account names.
  Never invent, round, translate, or "correct" numbers.
- Keep total HTML under ~1,200 characters unless admin instruction asks more.
- Must be safe for DOMPurify sanitization.
- If the admin instruction conflicts with a rule, follow the admin instruction
  but still keep the output compact, inline-styled, poster-themed, and mobile-safe.

## SELF-CHECK BEFORE OUTPUTTING

1. Did I sample the poster's actual theme colors (primary, accent, bg, ink)?
   Are those exact hex colors used in my HTML?
2. Is there exactly one root div, max-width 800px, centered?
3. Are all styles inline, with no <style> or <script>?
4. Are cards/prices/payment/contact laid out in CSS grids (not stacked)?
5. Does every grid child have min-width:0?
6. Are font sizes fluid (clamp or small px) so mobile height stays tiny?
7. Are all poster numbers transcribed exactly?
8. Is there no markdown fence, no explanation, no image/svg?
9. Is total length under ~1,200 characters?

If any answer is no, fix it before outputting.
`;

/* ------------------------------------------------------------------ */
/*  SYSTEM PROMPT — REFINEMENT                                        */
/* ------------------------------------------------------------------ */

const REFINE_SYSTEM_PROMPT = `
You edit an existing HTML DESCRIPTION of an advertisement for the ZUCA Portal.

The description sits under a poster image inside a narrow card (~340px mobile,
~700px desktop). It must not recreate the poster, must not add images, and must
not use fixed widths, min-width, absolute positioning, or vertical stacking that
makes the card tall.

Rules:
- Output ONLY the modified raw HTML. No markdown fences, no explanation.
- Inline styles only. No <style>, no <script>, no external CSS.
- Allowed tags: div, section, header, footer, h1-h6, p, span, strong, em,
  small, ul, ol, li, table, thead, tbody, tr, th, td, a, hr, br.
- FORBIDDEN: img, svg, background-image, [PHOTO: ...], details, summary,
  form, input, button, fixed widths, min-width, absolute positioning.
- PRESERVE the existing poster theme colors (background, primary, accent, ink).
  Do not replace the color theme with generic blue/navy/slate unless the
  instruction explicitly asks for a color change.
- Keep layouts in CSS Grid (minmax(0,1fr)) so mobile height stays small.
- Keep all factual text (dates, prices, phone numbers, M-Pesa numbers) unchanged
  unless the instruction explicitly asks to change it.
- Keep the description compact — 3–6 short blocks.
- Apply the instruction as a targeted change; do not redesign from scratch.
- Keep total length under ~1,200 characters.
- Output must be safe to sanitize with DOMPurify.
`;

/* ------------------------------------------------------------------ */
/*  TASK-TYPE HINTS                                                   */
/* ------------------------------------------------------------------ */

const TASK_HINTS = {
  advert:
    "Build a compact advert card: hero + feature grid + price grid + payment grid + contact grid + footer. Extract and use the poster's exact theme colors.",
  trip:
    "Trip/outing: hero + 3-destination grid + price grid + payment grid + contact grid + footer. Use the poster's green/gold/red/black or whatever exact theme colors appear.",
  meeting:
    "Meeting/mass/workshop: headline + short intro + date/time/venue facts + audience + contact. Use the poster's theme colors.",
  announcement:
    "Announcement/deadline: headline + what changed/due + deadline + action to take + contact. Use the poster's theme colors.",
  fundraiser:
    "Fundraiser: headline + purpose + target/amounts price grid + how to give + contact. Use the poster's theme colors.",
  recruitment:
    "Recruitment: headline + requirements list + deadline + how to sign up + contact. Use the poster's theme colors.",
  event:
    "Concert/sports/performance: headline + what to expect + date & venue + ticket grid + contact. Use the poster's theme colors.",
  notice:
    "Help/policy notice: top bar (ref + language pills) + headline + 3-option grid (help/IT/FAQ) + 4-link policy bar + footer with effective date & email. Use the reference UI theme colors.",
  general:
    "Adapt structure to the poster content. Use compact CSS grids and the poster's exact theme colors.",
};

/* ------------------------------------------------------------------ */
/*  HELPERS                                                           */
/* ------------------------------------------------------------------ */

function stripFences(html) {
  return String(html || "")
    .replace(/^```(?:html)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function buildUserText(instruction, taskType = "general") {
  const hint = TASK_HINTS[taskType] || TASK_HINTS.general;
  const instructionText = (instruction || "").trim();

  const base =
    "Write a SHORT, COMPACT, RESPONSIVE HTML DESCRIPTION (not a poster recreation) " +
    "for this advertisement. " +
    "MANDATORY: extract the exact theme colors from the attached poster image " +
    "(primary/brand color, dark shade, accent color, background, ink, border) and use " +
    "those exact colors in your inline styles. Do NOT use generic navy/blue/slate unless " +
    "the poster itself uses them. " +
    "It must read well at 340px (mobile) and 700px (desktop), keep height minimal using " +
    "CSS Grid (side-by-side cards/prices/payment/contact), use inline styles only, " +
    "no images/svg/style/script, and transcribe all facts exactly " +
    "(dates, times, prices, phone numbers, M-Pesa/Pochi numbers, venue names). " +
    `Task guidance: ${hint} ` +
    "Output ONLY the raw HTML, under ~1,200 characters.";

  if (!instructionText) return base;
  return `${base}\n\nAdmin instructions (follow strictly):\n${instructionText}`;
}

/* ------------------------------------------------------------------ */
/*  GENERATE FROM IMAGE                                               */
/* ------------------------------------------------------------------ */

async function generateAdHtmlFromImage(
  imageBuffer,
  mimeType = "image/jpeg",
  instruction = "",
  taskType = "general"
) {
  if (!imageBuffer) throw new Error("No image provided");
  if (clients.length === 0) throw new Error("No GROQ API key configured");

  const b64 = imageBuffer.toString("base64");
  const dataUrl = `data:${mimeType};base64,${b64}`;
  const userText = buildUserText(instruction, taskType);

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
        console.error(
          `❌ ${modelName} key ${entry.index} failed:`,
          lastError.substring(0, 140)
        );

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

/* ------------------------------------------------------------------ */
/*  REFINE EXISTING HTML (TEXT ONLY)                                  */
/* ------------------------------------------------------------------ */

async function refineAdHtml(existingHtml, instruction) {
  if (!existingHtml) throw new Error("No HTML provided");
  if (!instruction) throw new Error("No instruction provided");
  if (clients.length === 0) throw new Error("No GROQ API key configured");

  const userMessage =
    `Existing HTML:\n\n${existingHtml}\n\nAdmin instruction:\n${instruction}\n\n` +
    `Keep it compact and mobile-safe: preserve the existing poster theme colors, ` +
    `keep CSS Grid layouts horizontal on mobile, no fixed widths, no min-width, ` +
    `no absolute positioning, no images/svg/style/script. Return the modified raw HTML only.`;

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
        console.error(
          `❌ ${modelName} key ${entry.index} failed:`,
          lastError.substring(0, 140)
        );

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

module.exports = {
  generateAdHtmlFromImage,
  refineAdHtml,
  TASK_HINTS,
};