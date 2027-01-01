import fs from "node:fs";
import path from "node:path";

const OUT_DIR = path.resolve(process.cwd(), "public", "styles");

function loadOpenRouterKey() {
  if (process.env.OPENROUTER_API_KEY) return process.env.OPENROUTER_API_KEY.trim();
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) {
    throw new Error(".env.local not found and OPENROUTER_API_KEY is not set.");
  }
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === "OPENROUTER_API_KEY") {
      return trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
    }
  }
  throw new Error("OPENROUTER_API_KEY not found in .env.local.");
}

const STYLE_PROMPTS = [
  // 1. Cinematic Film Realism
  {
    filename: "cinematic-film-realism-1.jpg",
    prompt:
      "35mm anamorphic cinema film still of a tense night confrontation between an impeccably dressed man in a charcoal wool overcoat and a woman in an ivory silk blouse standing on a rain-slicked stone terrace overlooking dark water, deep controlled shadows, warm 3200K wrought-iron wall sconces contrasting against cool steel-blue evening mist, subtle oval anamorphic bokeh, fine Kodak Vision3 film grain, natural skin texture, high-end prestige drama cinematography, no text, no watermark.",
  },
  {
    filename: "cinematic-film-realism-2.jpg",
    prompt:
      "35mm anamorphic close-up film still of a composed woman inside the dimly lit backseat of a luxury sedan at night holding a sealed cream envelope, glowing amber streetlamp reflections gliding across rain-beaded window glass, sculpted key light across her cheekbones, deep slate-blue shadows, shallow anamorphic depth of field, prestige theatrical film look, natural skin detail, no text, no watermark.",
  },
  // 2. Raw Documentary
  {
    filename: "raw-documentary-1.jpg",
    prompt:
      "Candid handheld documentary film still captured inside a narrow hospital corridor under overhead fluorescent practical lights, two people caught mid-argument in tense naturalistic body language, slightly off-center authentic framing, unpolished skin texture, realistic everyday wardrobe, subtle handheld motion immediacy, raw available-light indie cinematography, muted true-to-life color grade, no text, no watermark.",
  },
  {
    filename: "raw-documentary-2.jpg",
    prompt:
      "Raw handheld over-the-shoulder documentary still of a stressed man standing outside a rain-damp urban corner store at night, lit solely by cool storefront interior tubes and warm sodium streetlights, natural shadows, authentic candid posture, subtle 16mm-style organic grain, unvarnished cinema verite realism, no posed lighting, no text, no watermark.",
  },
  // 3. K-Drama
  {
    filename: "k-drama-1.jpg",
    prompt:
      "High-budget Korean television drama still, intimate 85mm telephoto two-shot of a stylish young couple facing each other under soft evening streetlamps and drifting cherry blossom petals in Seoul, luminous crystal-clear eye catchlights, dreamy creamy background bokeh, soft warm rim lighting outlining hair and tailored coats, tender restrained romantic tension, glossy refined K-drama color grading, no text, no watermark.",
  },
  {
    filename: "k-drama-2.jpg",
    prompt:
      "Cinematic K-drama medium close-up on a modern city footbridge at blue hour in gentle rain, a man holding a clear umbrella over a woman as they lock eyes, sparkling backlit raindrops, crisp telephoto compression, glowing city bokeh behind them, luminous skin highlights and crisp eye catchlights, emotional prestige Seoul romance aesthetic, no text, no watermark.",
  },
  // 4. Romantic Comedy
  {
    filename: "romantic-comedy-1.jpg",
    prompt:
      "Bright modern romantic comedy film still inside a sunlit artisan coffee shop with large glass windows, expressive playful two-shot of a charming couple laughing mid-conversation over scattered sketches and espresso cups, airy natural daylight bounce fill, clean warm color palette with lively pastel accents, crisp cinematic lens clarity, buoyant heartfelt energy, no text, no watermark.",
  },
  {
    filename: "romantic-comedy-2.jpg",
    prompt:
      "Upbeat contemporary romantic comedy still of a stylish woman giving a playful amused side-eye to a smiling man during a golden-hour walk-and-talk along a breezy tree-lined city sidewalk, radiant soft bounce sunlight, crisp vibrant wardrobe, airy open composition with soft background bokeh, polished theatrical rom-com cinematography, no text, no watermark.",
  },
  // 5. Dark Academia
  {
    filename: "dark-academia-1.jpg",
    prompt:
      "Moody Dark Academia film still inside a towering mahogany-paneled historic library during a storm, heavy rain streaking down tall arched leaded-glass windows, two intense figures in structured tweed and wool coats examining an antique leather-bound ledger under the sculpted pool of a green-shaded brass banker's lamp, rich chiaroscuro shadows, warm sepia-amber practicals against cold slate rainlight, atmospheric dust motes, no text, no watermark.",
  },
  {
    filename: "dark-academia-2.jpg",
    prompt:
      "Atmospheric Dark Academia medium shot in a candlelit gothic stone hallway at dusk, a young scholar in a dark turtleneck and blazer turning sharply while clutching folded parchment, dramatic chiaroscuro sidelight, deep espresso and charcoal shadows, rain-misted Gothic window light, painterly theatrical film contrast, no text, no watermark.",
  },
  // 6. Coming of Age
  {
    filename: "coming-of-age-1.jpg",
    prompt:
      "Intimate Coming of Age indie film still, close-up of two young friends sitting side by side near an open window at twilight, soft lavender-and-amber dusk light grazing their profiles, quiet bittersweet nostalgia, gentle 35mm film grain, shallow focus on eyes and hands, warm nostalgic indie drama color palette, no text, no watermark.",
  },
  {
    filename: "coming-of-age-2.jpg",
    prompt:
      "Nostalgic Coming of Age cinema still captured on a quiet suburban porch at dusk, a young woman in an oversized denim jacket looking back over her shoulder with conflicted emotion as twilight sky glows soft violet and gold behind blurred neighborhood trees, delicate natural lens flare, intimate handheld 35mm warmth, no text, no watermark.",
  },
  // 7. Anime
  {
    filename: "anime-1.jpg",
    prompt:
      "High-budget theatrical Japanese anime film still, dramatic windswept school rooftop confrontation at sunset, sharp high-detail cel shading, brilliant golden-orange rim light tracing billowing hair and dark coats, towering sculpted clouds with drifting light particles, expressive intense eyes, razor-clean linework, feature-film anime cinematography, no text, no watermark.",
  },
  {
    filename: "anime-2.jpg",
    prompt:
      "Dynamic feature-film Japanese anime still in a rain-drenched neon alleyway at night, a sharp-eyed protagonist turning dramatically mid-stride as kinetic diagonal rain streaks catch vivid cyan and crimson reflections on wet pavement, crisp cel shading, dramatic rim lighting, atmospheric mist, ultra-polished modern anime art direction, no text, no watermark.",
  },
  // 8. Noir 3D
  {
    filename: "noir-3d-1.jpg",
    prompt:
      "Stylized high-end 3D animated neo-noir film still, a lone silhouette in a sharp tailored trench coat standing beneath a glowing streetlamp in heavy volumetric rain, crisp specular highlights gleaming off wet cobblestones and coat lapels, deep midnight-blue shadows cut by a stark silver rim light and a distant crimson neon reflection, sculptural stylized 3D character shading, dramatic noir atmosphere, no text, no watermark.",
  },
  {
    filename: "noir-3d-2.jpg",
    prompt:
      "Stylized 3D animated neo-noir interior still of a brooding character seated in a dark detective office, razor-sharp Venetian blind shadow stripes slicing across stylized facial planes and floating atmospheric haze, glossy specular highlights on a dark glass desk, moody monochrome midnight-blue and steel-silver palette, cinematic stylized 3D rendering, no text, no watermark.",
  },
];

function extractImagePayload(data) {
  const dataArr = Array.isArray(data?.data) ? data.data : [];
  if (dataArr[0]?.b64_json) return { b64: dataArr[0].b64_json };
  if (dataArr[0]?.url) return { url: dataArr[0].url };

  const imagesArr = Array.isArray(data?.images) ? data.images : [];
  if (imagesArr[0]?.b64_json) return { b64: imagesArr[0].b64_json };
  if (imagesArr[0]?.url) return { url: imagesArr[0].url };
  if (typeof imagesArr[0]?.image_url === "string") return { url: imagesArr[0].image_url };
  if (imagesArr[0]?.image_url?.url) return { url: imagesArr[0].image_url.url };

  if (typeof data?.url === "string") return { url: data.url };
  if (typeof data?.output_url === "string") return { url: data.output_url };
  return {};
}

async function generateOne(apiKey, entry) {
  const dest = path.join(OUT_DIR, entry.filename);
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) {
    console.log(`[SKIP] ${entry.filename} already exists (${fs.statSync(dest).size} bytes)`);
    return { filename: entry.filename, skipped: true, cost: 0 };
  }

  const res = await fetch("https://openrouter.ai/api/v1/images", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": "http://localhost:3000",
      "X-Title": "AI Microdrama Studio Style Previews",
    },
    body: JSON.stringify({
      model: "meta/muse-image-2",
      prompt: entry.prompt,
      aspect_ratio: "3:2",
      resolution: "1K",
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`${entry.filename} failed (${res.status}): ${errText.slice(0, 240)}`);
  }

  const data = await res.json();
  const payload = extractImagePayload(data);
  if (payload.b64) {
    const clean = payload.b64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    fs.writeFileSync(dest, Buffer.from(clean, "base64"));
  } else if (payload.url?.startsWith("data:image/")) {
    const clean = payload.url.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    fs.writeFileSync(dest, Buffer.from(clean, "base64"));
  } else if (payload.url) {
    const imgRes = await fetch(payload.url);
    if (!imgRes.ok) throw new Error(`Download failed for ${entry.filename}: ${imgRes.status}`);
    fs.writeFileSync(dest, Buffer.from(await imgRes.arrayBuffer()));
  } else {
    throw new Error(`No image payload returned for ${entry.filename}`);
  }

  const cost = typeof data?.usage?.cost === "number" ? data.usage.cost : 0.01;
  const size = fs.statSync(dest).size;
  console.log(`[DONE] ${entry.filename} (${size} bytes, $${cost.toFixed(4)})`);
  return { filename: entry.filename, skipped: false, cost };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const apiKey = loadOpenRouterKey();
  console.log(`Generating up to ${STYLE_PROMPTS.length} style preview images into ${OUT_DIR}...`);

  let totalCost = 0;
  // Run in batches of 4 for fast, gentle concurrency
  for (let i = 0; i < STYLE_PROMPTS.length; i += 4) {
    const batch = STYLE_PROMPTS.slice(i, i + 4);
    const results = await Promise.all(batch.map((entry) => generateOne(apiKey, entry)));
    for (const r of results) totalCost += r.cost;
  }

  console.log(`Complete! Total reported cost: $${totalCost.toFixed(4)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
