import fs from "node:fs";
import path from "node:path";
import { isRealApiKey } from "./types";

export {
  AmbiguousInterruptedRequestError,
  buildModelReasoningConfig,
  callOpenRouterStructured,
  DEFAULT_NARRATIVE_MODEL,
  detectModelEndpointCapabilities,
  extractOpenRouterUsage,
  lookupOpenRouterGenerationCost,
  NARRATIVE_MODEL_BENCHMARK_POOL,
  SchemaValidationFailedError,
  StructuredOutputUnsupportedError,
  validateOpenRouterUsageRecord,
} from "@/lib/narrative/openrouter-intelligence";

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
  systemPromptOverride?: string;
  temperature?: number;
  jsonMode?: boolean;
}): Promise<{
  reply: string;
  model: string;
  liveApiUsed: boolean;
}> {
  const systemPrompt =
    params.systemPromptOverride ??
    (() => {
      const engine1Prompt = loadEngine1SystemPrompt();
      const contextBlock = params.context
        ? `\n\n---\n## LIVE STUDIO WORKSPACE STATE\n- Project: ${params.context.projectTitle}\n- Current Studio Stage: Stage ${params.context.activeStage} of 4\n- Active Aspect Ratio: ${params.context.aspectRatio}\n- Active Video Model: ${params.context.videoModel} (${params.context.queueTier.toUpperCase()} queue)\n- Active Image Model: ${params.context.imageModel}\n- Current Episode: ${params.context.episodeTitle ?? "Unassigned"}\n- Cast & Props: ${(params.context.castLabels ?? []).join(", ") || "None locked yet"}\n- Asymmetric Locations: ${(params.context.locationLandmarks ?? []).join(" | ") || "None locked yet"}\n- Spend Guard: ${params.context.spendSummary ?? "$0.00 / $5.00"}\n`
        : "";
      return `${engine1Prompt}${contextBlock}`;
    })();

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

  const requestedModel = params.model || "z-ai/glm-5.3:free";
  const temperature = params.temperature ?? (params.jsonMode ? 0.15 : 0.55);

  const dispatchChat = async (modelId: string, useJsonFormat: boolean) => {
    const payload: Record<string, unknown> = {
      model: modelId,
      messages: [
        { role: "system", content: systemPrompt },
        ...params.messages.filter((m) => m.role !== "system"),
      ],
      temperature,
    };
    if (useJsonFormat) {
      payload.response_format = { type: "json_object" };
    }
    return fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer":
          process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
        "X-Title": "AI Microdrama Studio",
      },
      body: JSON.stringify(payload),
    });
  };

  let activeModel = requestedModel;
  let useJsonFormat = Boolean(params.jsonMode);
  let response = await dispatchChat(activeModel, useJsonFormat);

  // If a specific model rejects response_format: json_object (400/422), retry cleanly without it
  if (
    useJsonFormat &&
    (response.status === 400 || response.status === 422)
  ) {
    useJsonFormat = false;
    response = await dispatchChat(activeModel, false);
  }

  // Automatic fallback to OpenRouter Free Router if a specific :free model hits upstream 429 rate limits
  if (
    response.status === 429 &&
    activeModel.endsWith(":free") &&
    activeModel !== "openrouter/free"
  ) {
    activeModel = "openrouter/free";
    response = await dispatchChat(activeModel, useJsonFormat);
  }

  if (!response.ok) {
    const errBody = await response.text();
    throw new Error(
      `OpenRouter error (${response.status}): ${errBody.slice(0, 300)}`
    );
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    model?: string;
  };
  const reply =
    data.choices?.[0]?.message?.content?.trim() ||
    "No response returned by OpenRouter model.";

  return {
    reply,
    model: data.model || activeModel,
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
  const title = ctx?.projectTitle ?? "Current Project";

  if (lower.includes("insert") || lower.includes("patch")) {
    return `**[Engine 1 v3.0 · Local Preview]** *(Set \`OPENROUTER_API_KEY\` in \`.env.local\` for live LLM calls)*

Rescue the flawed beat locally with a **4-second standalone Insert Clip (\`I2V\`)** instead of re-rolling the full take:

\`\`\`text
ATTACHMENT MANIFEST: Hero Prop Sheet | Active Location Plate
SETTINGS: ${model} (VIP) | I2V | ${ratio} | 4s | 1080p

SCENE CONTEXT & ACTIVE REFERENCES: Tight cutaway insert matching active location plate lighting and surface texture. Explicit handedness lock on prop contact; silent 0.9s physical action beat. ZERO DIALOGUE — COMPLETELY SILENT SHOT.
\`\`\``;
  }

  if (lower.includes("audit") || lower.includes("manuscript") || lower.includes("analyze")) {
    return `**[Engine 1 v3.0 · Local Preview]** *(Set \`OPENROUTER_API_KEY\` in \`.env.local\` for live LLM calls)*

**Gate 2 Check — Adaptation Audit Guidelines for *${title}*:**
1. Compress speaking leads to **2–4 characters** and **1–3 asymmetric locations** per episode.
2. Translate internal monologue into observable physical posture, eye saccades, and hand-locked prop beats.
3. End every 60s episode on a **1.5–3.5s silent extreme reaction close-up** followed by an immediate hard cut to black.`;
  }

  return `**[Engine 1 v3.0 · Local Preview]** *(Set \`OPENROUTER_API_KEY\` in \`.env.local\` for live OpenRouter inference)*

Tracking **${title}** on **Stage ${ctx?.activeStage ?? 1}** (\`${ratio}\` · \`${model}\` · \`${(ctx?.queueTier ?? "vip").toUpperCase()}\`).

- Strict one-step-at-a-time gating is active.
- Lock Cast Sheets and Asymmetric Left/Right Landmarks on Stage 2 before generating video clips on Stage 3.
- Tell me what scene beat, character sheet, or shot prompt you want to refine.`;
}
