import type {
  OpenRouterVideoModelId,
  QueueTier,
  VideoResolution,
} from "@/lib/adapters/types";

export interface OpenRouterModelOption {
  id: string;
  label: string;
  tier: "free" | "paid";
  provider: string;
}

export const DEFAULT_OPENROUTER_MODELS: OpenRouterModelOption[] = [
  {
    id: "openrouter/free",
    label: "Free Models Router · Free",
    tier: "free",
    provider: "OpenRouter",
  },
  {
    id: "z-ai/glm-5.3:free",
    label: "Z.ai: GLM 5.3 · Free",
    tier: "free",
    provider: "Z.ai",
  },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    label: "NVIDIA Nemotron 3 Ultra 550B · Free",
    tier: "free",
    provider: "NVIDIA",
  },
  {
    id: "google/gemma-4-31b-it:free",
    label: "Google Gemma 4 31B · Free",
    tier: "free",
    provider: "Google",
  },
  {
    id: "prime-intellect/intellect-4:free",
    label: "Prime Intellect 4 · Free",
    tier: "free",
    provider: "Prime Intellect",
  },
  {
    id: "openrouter/auto",
    label: "Auto (OpenRouter Best Match)",
    tier: "paid",
    provider: "OpenRouter",
  },
  {
    id: "anthropic/claude-3.7-sonnet",
    label: "Claude 3.7 Sonnet",
    tier: "paid",
    provider: "Anthropic",
  },
  {
    id: "openai/gpt-4.1",
    label: "GPT-4.1",
    tier: "paid",
    provider: "OpenAI",
  },
  {
    id: "google/gemini-2.5-pro-preview",
    label: "Gemini 2.5 Pro",
    tier: "paid",
    provider: "Google",
  },
];

const OPENROUTER_STATIC_VIDEO_RATES: Record<
  OpenRouterVideoModelId,
  Record<VideoResolution, number>
> = {
  "meta/muse-video-2": { "480p": 0.08, "720p": 0.08, "1080p": 0.08 },
  "alibaba/happywan": { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
  "alibaba/wan-3.0": { "480p": 0.03, "720p": 0.06, "1080p": 0.12 },
};

const VIDEO_RATE_PER_SEC_USD: Record<
  string,
  { vip: number; standard: number; priority: number }
> = {
  seedance_2_5: { vip: 0.02, standard: 0.045, priority: 0.065 },
  kling_4_5: { vip: 0.03, standard: 0.06, priority: 0.085 },
  magi_2: { vip: 0.035, standard: 0.065, priority: 0.09 },
  happywan: { vip: 0.015, standard: 0.03, priority: 0.045 },
  muse_video_2: { vip: 0.025, standard: 0.05, priority: 0.07 },
  flow_manual: { vip: 0, standard: 0, priority: 0 },
};

const IMAGE_RATE_USD: Record<string, number> = {
  // Tein production IDs
  nano_banana_3: 0.04,
  seedream_5_5: 0.035,
  gpt_image_2_6: 0.06,
  muse_image_2: 0.04,
  // OpenRouter testing IDs (POST /api/v1/images)
  "meta/muse-image-2": 0.01,
  "bytedance-seed/seedream-5-5": 0.035,
  "google/gemini-nano-banana-2.1": 0.03,
  "google/gemini-nano-banana-3": 0.04,
  "openai/gpt-image-2.6-flare": 0.06,
};

const AUDIO_RATE_USD: Record<
  "score" | "sfx" | "room_tone" | "stem_vocal",
  number
> = {
  score: 0.06,
  sfx: 0.02,
  room_tone: 0.02,
  stem_vocal: 0.03,
};

export function estimateVideoCostUsd(params: {
  model: string;
  queueTier: QueueTier;
  durationSec: number;
  resolution?: "480p" | "720p" | "1080p" | "4k";
  referenceVideoSec?: number;
  liveOpenRouterRates?: Partial<
    Record<OpenRouterVideoModelId, Record<VideoResolution, number>>
  >;
}): { costUsd: number; ratePerSecUsd: number; warning?: string } {
  if (
    params.model === "meta/muse-video-2" ||
    params.model === "alibaba/happywan" ||
    params.model === "alibaba/wan-3.0"
  ) {
    const resKey: VideoResolution =
      params.model === "meta/muse-video-2"
        ? "720p"
        : params.resolution === "480p" || params.resolution === "1080p"
          ? params.resolution
          : "720p";
    const rateMap =
      params.liveOpenRouterRates?.[params.model] ??
      OPENROUTER_STATIC_VIDEO_RATES[params.model];
    const ratePerSec = rateMap[resKey] ?? rateMap["720p"];
    const minDur = params.model === "meta/muse-video-2" ? 4 : 2;
    const maxDur = params.model === "alibaba/happywan" ? 45 : 30;
    const clampedSec = Math.min(
      maxDur,
      Math.max(minDur, Math.round(params.durationSec || 10))
    );
    const costUsd = Number((clampedSec * ratePerSec).toFixed(4));
    return { costUsd, ratePerSecUsd: ratePerSec };
  }

  const rates = VIDEO_RATE_PER_SEC_USD[params.model] ?? {
    vip: 0.025,
    standard: 0.05,
    priority: 0.075,
  };
  const basePerSec = rates[params.queueTier] ?? rates.vip;
  const resMultiplier =
    params.resolution === "4k"
      ? 1.8
      : params.resolution === "1080p"
        ? 1.25
        : params.resolution === "480p"
          ? 0.65
          : 1.0;

  const billableSec =
    Math.max(1, params.durationSec) + Math.max(0, params.referenceVideoSec ?? 0);
  const effectiveRate = Number((basePerSec * resMultiplier).toFixed(4));
  const costUsd = Number((billableSec * basePerSec * resMultiplier).toFixed(4));

  const warning =
    params.referenceVideoSec && params.referenceVideoSec > 0
      ? `Reference-video billing active: charging ${params.referenceVideoSec}s input + ${params.durationSec}s output (${billableSec}s total).`
      : undefined;

  return { costUsd, ratePerSecUsd: effectiveRate, warning };
}

export function estimateImageCostUsd(model: string): number {
  return IMAGE_RATE_USD[model] ?? 0.04;
}

export function estimateAudioCostUsd(
  trackType: "score" | "sfx" | "room_tone" | "stem_vocal"
): number {
  return AUDIO_RATE_USD[trackType] ?? 0.04;
}
