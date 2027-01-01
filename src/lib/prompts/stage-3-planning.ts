import { getStyleModifier } from "@/lib/prompts/stage-2-visual-prompts";

export const MANDATORY_AUDIO_DIRECTIVE =
  "STRICT RULE: Absolutely no background music. Only natural diegetic environmental sounds and native character dialogue matching room acoustics.";

export const STAGE3_JSON_SYSTEM_PROMPT =
  "You are a fast, strict JSON microdrama storyboard planner for an AI film studio. Output ONLY one valid raw JSON object matching the requested schema. Zero markdown code fences, zero commentary, zero trailing commas.";

export const TEIN_MODEL_REF_LIMITS: Record<string, number> = {
  "meta/muse-video-2": 20,
  "alibaba/happywan": 50,
  "alibaba/wan-3.0": 4,
  seedance_2_5: 4,
  kling_4_5: 4,
  magi_2: 3,
  happywan: 3,
  muse_video_2: 4,
  flow_manual: 3,
};

export function getTeinModelRefLimit(modelId: string): number {
  return TEIN_MODEL_REF_LIMITS[modelId] ?? 4;
}

export function ensureMandatoryAudioDirective(prompt: string): string {
  const trimmed = (prompt || "").trim();
  if (!trimmed) return MANDATORY_AUDIO_DIRECTIVE;
  if (
    trimmed
      .toLowerCase()
      .startsWith("strict rule: absolutely no background music")
  ) {
    return trimmed;
  }
  const stripped = trimmed
    .replace(
      /^strict rule:\s*absolutely no background music[^\n]*\n*/i,
      ""
    )
    .trim();
  return `${MANDATORY_AUDIO_DIRECTIVE}\n\n${stripped}`;
}

export function getStage3StyleTokens(stylePreset?: string): string {
  return getStyleModifier(stylePreset);
}

export function tryParseStage3Json(
  reply: string
): Record<string, unknown> | null {
  const attempt = (raw: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
    return null;
  };

  const candidates: string[] = [];
  for (const m of reply.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (m[1]) candidates.push(m[1].trim());
  }
  const firstBrace = reply.indexOf("{");
  const lastBrace = reply.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(reply.slice(firstBrace, lastBrace + 1).trim());
  } else if (firstBrace !== -1) {
    candidates.push(reply.slice(firstBrace).trim());
  }

  for (const raw of candidates) {
    const direct = attempt(raw);
    if (direct) return direct;

    const repaired = raw
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/^\s*\/\/.*$/gm, "")
      .replace(/,\s*([}\]])/g, "$1")
      .trim();

    const afterRepair = attempt(repaired);
    if (afterRepair) return afterRepair;

    // Salvage truncated clips/prompts array
    const arrMatch = repaired.match(/\{\s*"(clips|prompts)"\s*:\s*\[/i);
    if (arrMatch) {
      let cursor = repaired.lastIndexOf("}");
      while (cursor > arrMatch[0].length) {
        const salvaged = attempt(
          `${repaired.slice(0, cursor + 1)}]}`.replace(/,\s*([}\]])/g, "$1")
        );
        if (salvaged) return salvaged;
        cursor = repaired.lastIndexOf("}", cursor - 1);
      }
    }
  }

  return null;
}
