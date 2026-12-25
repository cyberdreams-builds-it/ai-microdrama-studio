import fs from "node:fs";
import path from "node:path";
import { isRealApiKey } from "./types";

export interface OpenRouterModelOption {
  id: string;
  label: string;
  tier: "free" | "paid";
  provider: string;
}

export const OPENROUTER_MODELS: OpenRouterModelOption[] = [
  {
    id: "google/gemini-2.0-flash-exp:free",
    label: "Gemini 2.0 Flash (Free)",
    tier: "free",
    provider: "Google",
  },
  {
    id: "deepseek/deepseek-chat-v3-0324:free",
    label: "DeepSeek V3 (Free)",
    tier: "free",
    provider: "DeepSeek",
  },
  {
    id: "meta-llama/llama-3.3-70b-instruct:free",
    label: "Llama 3.3 70B (Free)",
    tier: "free",
    provider: "Meta",
  },
  {
    id: "anthropic/claude-3.7-sonnet",
    label: "Claude 3.7 Sonnet (Flagship)",
    tier: "paid",
    provider: "Anthropic",
  },
  {
    id: "openai/gpt-4.1",
    label: "GPT-4.1 (Flagship)",
    tier: "paid",
    provider: "OpenAI",
  },
  {
    id: "google/gemini-2.5-pro-preview",
    label: "Gemini 2.5 Pro (Flagship)",
    tier: "paid",
    provider: "Google",
  },
];

export interface CoDirectorChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

export interface CoDirectorProjectContext {
  projectTitle: string;
  activeStage: number;
  aspectRatio: string;
  videoModel: string;
  imageModel: string;
  queueTier: string;
  episodeTitle?: string;
  castLabels?: string[];
  locationLandmarks?: string[];
  spendSummary?: string;
}

let cachedEngine1Prompt: string | null = null;

export function loadEngine1SystemPrompt(): string {
  if (cachedEngine1Prompt) return cachedEngine1Prompt;
  const enginePath = path.join(
    process.cwd(),
    "engines",
    "engine-1-literary-to-microdrama.md"
  );
  cachedEngine1Prompt = fs.readFileSync(enginePath, "utf-8");
  return cachedEngine1Prompt;
}

export async function chatWithCoDirector(params: {
  model: string;
  messages: CoDirectorChatMessage[];
  context?: CoDirectorProjectContext;
}): Promise<{
  reply: string;
  model: string;
  liveApiUsed: boolean;
}> {
  const engine1Prompt = loadEngine1SystemPrompt();
  const contextBlock = params.context
    ? `\n\n---\n## LIVE STUDIO WORKSPACE STATE\n- Project: ${params.context.projectTitle}\n- Current Studio Stage: Stage ${params.context.activeStage} of 4\n- Active Aspect Ratio: ${params.context.aspectRatio}\n- Active Video Model: ${params.context.videoModel} (${params.context.queueTier.toUpperCase()} queue)\n- Active Image Model: ${params.context.imageModel}\n- Current Episode: ${params.context.episodeTitle ?? "Episode 1"}\n- Cast & Props: ${(params.context.castLabels ?? []).join(", ") || "None yet"}\n- Asymmetric Locations: ${(params.context.locationLandmarks ?? []).join(" | ") || "None yet"}\n- Spend Guard: ${params.context.spendSummary ?? "$0.00 / $5.00"}\n`
    : "";

  const systemPrompt = `${engine1Prompt}${contextBlock}`;
  const apiKey = process.env.OPENROUTER_API_KEY;
  const baseUrl =
    process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";

  if (!isRealApiKey(apiKey)) {
    const lastUserMsg =
      [...params.messages].reverse().find((m) => m.role === "user")?.content ??
      "";
    return {
      reply: buildLocalCoDirectorFallback(lastUserMsg, params.context),
      model: params.model,
      liveApiUsed: false,
    };
  }

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer":
        process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
      "X-Title": "AI Microdrama Studio",
    },
    body: JSON.stringify({
      model: params.model,
      messages: [
        { role: "system", content: systemPrompt },
        ...params.messages.filter((m) => m.role !== "system"),
      ],
      temperature: 0.55,
    }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(
      `OpenRouter error (${response.status}): ${errBody.slice(0, 300)}`
    );
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const reply =
    data.choices?.[0]?.message?.content?.trim() ||
    "No response returned by OpenRouter model.";

  return {
    reply,
    model: params.model,
    liveApiUsed: true,
  };
}

function buildLocalCoDirectorFallback(
  userMessage: string,
  ctx?: CoDirectorProjectContext
): string {
  const lower = userMessage.toLowerCase();
  const ratio = ctx?.aspectRatio ?? "9:16";
  const model = ctx?.videoModel ?? "seedance_2_5";

  if (lower.includes("insert") || lower.includes("patch")) {
    return `**[Engine 1 v3.0 — Local Co-Director Preview]** *(Add \`OPENROUTER_API_KEY\` in \`.env.local\` for live OpenRouter LLM calls)*

Let's rescue that beat locally with a **4-second standalone Insert Clip (\`I2V\`)** instead of re-rolling the full dialogue take:

\`\`\`text
ATTACHMENT MANIFEST: Engraved Silver Pocket Watch | Lakehouse Slate Terrace (Night)
SETTINGS: ${model} (VIP) | I2V | ${ratio} | 4s | 1080p

SCENE CONTEXT & ACTIVE REFERENCES: Tight tabletop insert on wet dark stone balustrade matching Lakehouse Slate Terrace (Night). Male RIGHT hand in charcoal cashmere cuff sets the Engraved Silver Pocket Watch face-up onto wet slate; SAME right thumb presses crown latch. Silent 0.9s mechanical spring click as silver lid opens to 95°, catching warm 3200K sconce light across 'H.M. / J.M. — 14.10'. ZERO DIALOGUE — COMPLETELY SILENT SHOT.
\`\`\`

Approve this Insert Clip to add it to **Stage 3**, or tell me which prop/hand side to adjust.`;
  }

  if (lower.includes("audit") || lower.includes("manuscript") || lower.includes("step 2")) {
    return `**[Engine 1 v3.0 — Local Co-Director Preview]** *(Add \`OPENROUTER_API_KEY\` in \`.env.local\` for live OpenRouter LLM calls)*

**Gate 2 Check — Literary Adaptation Audit Ready:**
1. **Core Spine:** High-restraint confrontation turning on a single tactile prop reversal rather than exposition.
2. **Triage:** Locked to **2 speaking leads** and **2 asymmetric locations** to stay well under multi-reference drift limits on \`${model}\`.
3. **Anti-Flip Geography:** Left landmark = cool 6500K wrought-iron lake railing; Right landmark = warm 3200K limestone French doors & sconce.

Reply **"Approve Audit"** to advance to **Stage 2 (Cast & Asymmetric Sets)**, or tell me what to restore or cut.`;
  }

  return `**[Engine 1 v3.0 — Local Co-Director Preview]** *(Loaded \`engines/engine-1-literary-to-microdrama.md\` v3.0 — add \`OPENROUTER_API_KEY\` in \`.env.local\` for live LLM streaming)*

Locked onto **${ctx?.projectTitle ?? "Active Project"}** at **Stage ${ctx?.activeStage ?? 1}** (\`${ratio}\` · \`${model}\` · \`${(ctx?.queueTier ?? "vip").toUpperCase()}\`).

Following **Engine 1 Non-Negotiable Rules**:
- **One-step-at-a-time gating** active.
- **World-Side Landmark Lock** & **Explicit Handedness Lock** enforced on every clip prompt.
- **Actual Footage Overrides Script:** Remember to mark winning takes **Passed** in Stage 3 so I update the Continuity Ledger before your next \`CONT\` chain (capped at 2–3 clips max before resetting to \`R2V\`).

What beat, asset sheet, or clip prompt should we lock next?`;
}
