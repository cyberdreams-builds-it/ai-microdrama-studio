import fs from "node:fs";
import path from "node:path";

const ENV_PATH = path.join(process.cwd(), ".env.local");
const OUT_DIR = path.join(process.cwd(), "public", "hero");
const OUT_FILE = path.join(OUT_DIR, "launch-backdrop.jpg");

const BACKDROP_PROMPT =
  "Wide cinematic prestige streaming drama banner background, deep royal midnight-blue and cobalt twilight night sky with soft misty atmospheric horizon glow in the center, framed on the far left and far right outer edges by dark navy-black dramatic story silhouettes (left edge: shadowy cloaked figures, standing dramatic characters, and an ominous lone figure; right edge: a silhouetted embracing couple and a dramatic lupine/werewolf silhouette facing inward). Keep the entire center 45% of the frame open, uncluttered misty deep blue twilight sky so UI typography and a centered upload card sit cleanly over it. Smooth dark ground line fading cleanly into pure black at the bottom edge. Pure atmospheric key-art backdrop: zero text, zero logos, zero watermarks.";

function readOpenRouterKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  if (!fs.existsSync(ENV_PATH)) return "";
  const lines = fs.readFileSync(ENV_PATH, "utf-8").split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s*OPENROUTER_API_KEY\s*=\s*(.+)\s*$/);
    if (match) return match[1].trim().replace(/^["']|["']$/g, "");
  }
  return "";
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  if (fs.existsSync(OUT_FILE) && fs.statSync(OUT_FILE).size > 1024) {
    console.log(`[skip] ${OUT_FILE} already exists.`);
    return;
  }

  const apiKey = readOpenRouterKey();
  if (!apiKey) {
    console.error("Missing OPENROUTER_API_KEY in .env.local");
    process.exit(1);
  }

  console.log("[generate] Calling OpenRouter meta/muse-image-2 (21:9, 1K)...");
  const res = await fetch("https://openrouter.ai/api/v1/images", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "AI Microdrama Studio",
    },
    body: JSON.stringify({
      model: "meta/muse-image-2",
      prompt: BACKDROP_PROMPT,
      aspect_ratio: "21:9",
      resolution: "1K",
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`OpenRouter Image API failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  const entry = data?.data?.[0] || data?.images?.[0];
  let buf = null;

  if (entry?.b64_json) {
    buf = Buffer.from(entry.b64_json, "base64");
  } else if (entry?.url) {
    const imgRes = await fetch(entry.url);
    if (!imgRes.ok) throw new Error(`Download failed (${imgRes.status})`);
    buf = Buffer.from(await imgRes.arrayBuffer());
  }

  if (!buf || buf.length < 1024) {
    throw new Error("OpenRouter returned empty image payload.");
  }

  fs.writeFileSync(OUT_FILE, buf);
  console.log(`[done] Saved ${OUT_FILE} (${buf.length} bytes)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
