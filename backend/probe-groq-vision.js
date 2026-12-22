// backend/probe-groq-vision.js
require("dotenv").config();
const OpenAI = require("openai");

const client = new OpenAI({
  baseURL: "https://api.groq.com/openai/v1",
  apiKey: process.env.GROQ_API_KEY || process.env.GROQ_API_KEY_1,
});

(async () => {
  // 1. List all models
  const models = await client.models.list();
  const ids = models.data.map(m => m.id);
  console.log("All models:", ids.join("\n"));

  // 2. Filter candidates that might support vision
  const candidates = ids.filter(id =>
    /vision|vl|qwen3\.8|llama-4/i.test(id)
  );
  console.log("\nVision candidates:", candidates);

  // 3. Test one by one with a tiny image
  for (const id of candidates) {
    try {
      const r = await client.chat.completions.create({
        model: id,
        messages: [{
          role: "user",
          content: [
            { type: "text", text: "Say OK" },
            { type: "image_url", image_url: { url: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } }
          ]
        }],
        max_tokens: 10,
      });
      console.log(`✅ ${id} works:`, r.choices[0].message.content);
    } catch (e) {
      console.log(`❌ ${id}:`, e.message.substring(0, 80));
    }
  }
})();