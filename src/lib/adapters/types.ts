export type AspectRatio =
  | "Auto"
  | "1:1"
  | "3:4"
  | "4:3"
  | "2:3"
  | "3:2"
  | "9:16"
  | "16:9"
  | "5:4"
  | "4:5"
  | "21:9";

export type QueueTier = "vip" | "standard" | "priority";

export type RouterMode = "R2V" | "CONT" | "I2V" | "INSERT";

export type VideoProviderId = "openrouter" | "tein";

export type OpenRouterVideoModelId =
  | "meta/muse-video-2"
  | "alibaba/happywan"
  | "alibaba/wan-3.0";

export type VideoResolution = "480p" | "720p" | "1080p";

export const OPENROUTER_VIDEO_MODELS: {
  id: OpenRouterVideoModelId;
  label: string;
  shortLabel: string;
  resolutions: VideoResolution[];
  refLimit: number;
  specsText: string;
  rateBadge: string;
}[] = [
  {
    id: "meta/muse-video-2",
    label: "Meta: Muse Video 2",
    shortLabel: "Muse Video 2",
    resolutions: ["720p"],
    refLimit: 20,
    specsText: "720p · Native audio · Up to 20 refs",
    rateBadge: "$0.08/sec",
  },
  {
    id: "alibaba/happywan",
    label: "Alibaba: HappyWan",
    shortLabel: "HappyWan",
    resolutions: ["480p", "720p", "1080p"],
    refLimit: 50,
    specsText: "480p / 720p / 1080p · Up to 50 refs + First/Last Frame",
    rateBadge: "from $0.05/sec",
  },
  {
    id: "alibaba/wan-3.0",
    label: "Alibaba: Wan 3.0",
    shortLabel: "Wan 3.0",
    resolutions: ["480p", "720p", "1080p"],
    refLimit: 4,
    specsText: "480p / 720p / 1080p · Fast budget T2V/I2V/R2V",
    rateBadge: "from $0.03/sec",
  },
];

export type VideoModelId =
  | OpenRouterVideoModelId
  | "seedance_2_5"
  | "magi_2"
  | "happywan"
  | "muse_video_2"
  | "kling_4_5"
  | "flow_manual";

export type ImageProviderId = "openrouter" | "tein";

export type OpenRouterImageModelId =
  | "meta/muse-image-2"
  | "bytedance-seed/seedream-5-5"
  | "google/gemini-nano-banana-2.1"
  | "google/gemini-nano-banana-3"
  | "openai/gpt-image-2.6-flare";

export type ImageModelId =
  | "nano_banana_3"
  | "seedream_5_5"
  | "gpt_image_2_6"
  | "muse_image_2";

export interface VideoGenerationRequest {
  provider: "tein" | "kie" | "higgsfield";
  model: "seedance_2_5" | "magi_2" | "happywan" | "muse_video_2" | "kling_4_5";
  queueTier: QueueTier; // Defaults to 'vip' on Tein for lowest cost
  routerMode: "R2V" | "CONT" | "I2V";
  prompt: string;
  aspectRatio: AspectRatio;
  durationSec: number;
  resolution: "480p" | "720p" | "1080p" | "4k";
  referenceImages: string[];
  startFrame?: string; // Required for CONT / I2V
  endFrame?: string; // Optional (MAGI-2)
}

export interface ImageGenerationRequest {
  provider: "tein" | "openrouter";
  model: ImageModelId | OpenRouterImageModelId;
  prompt: string;
  aspectRatio: AspectRatio;
  resolution?: string;
  referenceImages?: string[];
}

export interface AudioGenerationRequest {
  provider: "kie";
  trackType: "score" | "sfx" | "room_tone";
  prompt: string;
  durationSec: number;
  instrumentalOnly: boolean;
  title?: string;
}

export interface ProviderDispatchResult {
  provider: "tein" | "kie" | "higgsfield" | "openrouter";
  providerJobId: string;
  status: "queued" | "processing" | "completed" | "failed";
  remoteMediaUrl?: string;
  localFilePath?: string;
  lastFramePath?: string;
  simulated?: boolean;
  normalizationNote?: string;
}

export const ALL_ASPECT_RATIOS: {
  value: AspectRatio;
  label: string;
  tier: 1 | 2 | 3;
  note: string;
}[] = [
  { value: "Auto", label: "Auto", tier: 1, note: "Inherits start-frame or 9:16" },
  { value: "9:16", label: "9:16 Vertical", tier: 1, note: "Tier 1 Native Microdrama" },
  { value: "16:9", label: "16:9 Cinema", tier: 1, note: "Tier 1 Native Widescreen" },
  { value: "1:1", label: "1:1 Square", tier: 1, note: "Tier 1 Native" },
  { value: "3:4", label: "3:4 Portrait", tier: 1, note: "Tier 1 Native" },
  { value: "4:3", label: "4:3 Academy", tier: 1, note: "Tier 1 Native" },
  { value: "21:9", label: "21:9 Scope", tier: 1, note: "Tier 1 Native Anamorphic" },
  { value: "4:5", label: "4:5 Editorial", tier: 2, note: "Tier 2 Tall (I2V or 3:4 + crop)" },
  { value: "2:3", label: "2:3 Editorial", tier: 2, note: "Tier 2 Tall (I2V or 3:4 + crop)" },
  { value: "5:4", label: "5:4 Medium Format", tier: 3, note: "Tier 3 Wide (I2V or 4:3 + crop)" },
  { value: "3:2", label: "3:2 35mm Still", tier: 3, note: "Tier 3 Wide (I2V or 16:9 + crop)" },
];

export const VIDEO_MODELS: {
  id: VideoModelId;
  label: string;
  defaultProvider: "tein" | "kie" | "manual";
  maxDurationSec: number;
  supportsVip: boolean;
}[] = [
  {
    id: "seedance_2_5",
    label: "Seedance 2.5",
    defaultProvider: "tein",
    maxDurationSec: 30,
    supportsVip: true,
  },
  {
    id: "kling_4_5",
    label: "Kling 4.5",
    defaultProvider: "tein",
    maxDurationSec: 30,
    supportsVip: true,
  },
  {
    id: "magi_2",
    label: "MAGI-2",
    defaultProvider: "tein",
    maxDurationSec: 30,
    supportsVip: false,
  },
  {
    id: "happywan",
    label: "HappyWan",
    defaultProvider: "kie",
    maxDurationSec: 45,
    supportsVip: false,
  },
  {
    id: "muse_video_2",
    label: "Muse Video 2.0",
    defaultProvider: "tein",
    maxDurationSec: 30,
    supportsVip: false,
  },
  {
    id: "flow_manual",
    label: "Google Flow (Manual)",
    defaultProvider: "manual",
    maxDurationSec: 15,
    supportsVip: false,
  },
];

export const IMAGE_MODELS: { id: ImageModelId; label: string }[] = [
  { id: "nano_banana_3", label: "Nano Banana 3" },
  { id: "seedream_5_5", label: "Seedream 5.5" },
  { id: "gpt_image_2_6", label: "GPT Image 2.6" },
  { id: "muse_image_2", label: "Muse Image 2" },
];

export const OPENROUTER_IMAGE_MODELS: {
  id: OpenRouterImageModelId;
  label: string;
  shortLabel: string;
  costUsd: number;
  note: string;
}[] = [
  {
    id: "meta/muse-image-2",
    label: "Muse Image 2 ($0.01/img · Default)",
    shortLabel: "Muse Image 2",
    costUsd: 0.01,
    note: "Fast testing & 4-face grids",
  },
  {
    id: "bytedance-seed/seedream-5-5",
    label: "Seedream 5.5 ($0.035/img)",
    shortLabel: "Seedream 5.5",
    costUsd: 0.035,
    note: "Character sheets, alternate looks & wardrobe edits",
  },
  {
    id: "google/gemini-nano-banana-2.1",
    label: "Nano Banana 2.1 ($0.03/img)",
    shortLabel: "Nano Banana 2.1",
    costUsd: 0.03,
    note: "Master location plates & multi-ref sheets",
  },
  {
    id: "google/gemini-nano-banana-3",
    label: "Nano Banana 3 ($0.04/img)",
    shortLabel: "Nano Banana 3",
    costUsd: 0.04,
    note: "Master location plates & multi-ref sheets",
  },
  {
    id: "openai/gpt-image-2.6-flare",
    label: "GPT Image 2.6 Flare ($0.06/img)",
    shortLabel: "GPT Image 2.6 Flare",
    costUsd: 0.06,
    note: "Multi-view layout sheets & crisp text/signage props",
  },
];

/**
 * GPT Image 2.5 / 2.6 exact multiples-of-16 pixel dimension mapping
 * for all 11 editorial and cinema aspect ratios.
 */
export const GPT_IMAGE_PIXEL_MATRIX: Record<
  AspectRatio,
  { width: number; height: number; size: string }
> = {
  Auto: { width: 1024, height: 1824, size: "1024x1824" },
  "1:1": { width: 1024, height: 1024, size: "1024x1024" },
  "3:4": { width: 1024, height: 1360, size: "1024x1360" },
  "4:3": { width: 1360, height: 1024, size: "1360x1024" },
  "2:3": { width: 1024, height: 1536, size: "1024x1536" },
  "3:2": { width: 1536, height: 1024, size: "1536x1024" },
  "9:16": { width: 1024, height: 1824, size: "1024x1824" },
  "16:9": { width: 1824, height: 1024, size: "1824x1024" },
  "5:4": { width: 1280, height: 1024, size: "1280x1024" },
  "4:5": { width: 1024, height: 1280, size: "1024x1280" },
  "21:9": { width: 1792, height: 768, size: "1792x768" },
};

export interface NormalizedVideoAspectPlan {
  requestedRatio: AspectRatio;
  providerRatio: Exclude<AspectRatio, "4:5" | "2:3" | "5:4" | "3:2">;
  tier: 1 | 2 | 3;
  strategy: "native" | "exact_i2v_start_frame" | "safe_zone_fallback_crop";
  requiresFfmpegCenterCrop: boolean;
  cropTargetRatio?: "4:5" | "2:3" | "5:4" | "3:2";
  safeZonePromptInstruction?: string;
}

/**
 * 11-Aspect-Ratio Normalization Matrix for Video Models (Engine 1 v3.0 + Spec §5)
 */
export function normalizeVideoAspectRatio(
  ratio: AspectRatio,
  routerMode: "R2V" | "CONT" | "I2V",
  hasExactStartFrame: boolean
): NormalizedVideoAspectPlan {
  // Tier 1: Native Everywhere
  if (
    ratio === "Auto" ||
    ratio === "1:1" ||
    ratio === "3:4" ||
    ratio === "4:3" ||
    ratio === "9:16" ||
    ratio === "16:9" ||
    ratio === "21:9"
  ) {
    const resolvedProviderRatio =
      ratio === "Auto" && routerMode === "R2V" ? "9:16" : ratio;
    return {
      requestedRatio: ratio,
      providerRatio: resolvedProviderRatio,
      tier: 1,
      strategy: "native",
      requiresFfmpegCenterCrop: false,
    };
  }

  // Tier 2: Tall Editorial (4:5, 2:3)
  if (ratio === "4:5" || ratio === "2:3") {
    if ((routerMode === "I2V" || routerMode === "CONT") && hasExactStartFrame) {
      return {
        requestedRatio: ratio,
        providerRatio: "Auto",
        tier: 2,
        strategy: "exact_i2v_start_frame",
        requiresFfmpegCenterCrop: false,
      };
    }
    return {
      requestedRatio: ratio,
      providerRatio: "3:4",
      tier: 2,
      strategy: "safe_zone_fallback_crop",
      requiresFfmpegCenterCrop: true,
      cropTargetRatio: ratio,
      safeZonePromptInstruction: `CENTER SAFE-ZONE FRAMING FOR ${ratio} EDITORIAL CROP: Keep all faces, eyes, hands, and hero props strictly inside the central ${ratio} safe zone with clean headroom/edge margins.`,
    };
  }

  // Tier 3: Wide Editorial (5:4, 3:2)
  if ((routerMode === "I2V" || routerMode === "CONT") && hasExactStartFrame) {
    return {
      requestedRatio: ratio,
      providerRatio: "Auto",
      tier: 3,
      strategy: "exact_i2v_start_frame",
      requiresFfmpegCenterCrop: false,
    };
  }

  const fallbackRatio = ratio === "5:4" ? "4:3" : "16:9";
  return {
    requestedRatio: ratio,
    providerRatio: fallbackRatio,
    tier: 3,
    strategy: "safe_zone_fallback_crop",
    requiresFfmpegCenterCrop: true,
    cropTargetRatio: ratio,
    safeZonePromptInstruction: `CENTER SAFE-ZONE FRAMING FOR ${ratio} EDITORIAL CROP: Keep all subjects and landmarks cleanly composed inside the central ${ratio} frame window.`,
  };
}

export function normalizeImageAspectRatio(
  ratio: AspectRatio,
  model: ImageModelId
): {
  aspectRatioParam?: string;
  pixelSize?: string;
  width: number;
  height: number;
} {
  const dims = GPT_IMAGE_PIXEL_MATRIX[ratio] ?? GPT_IMAGE_PIXEL_MATRIX["9:16"];
  if (model === "gpt_image_2_6") {
    return {
      pixelSize: dims.size,
      width: dims.width,
      height: dims.height,
    };
  }
  return {
    aspectRatioParam: ratio === "Auto" ? "9:16" : ratio,
    width: dims.width,
    height: dims.height,
  };
}

export function isRealApiKey(value: string | undefined): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (
    trimmed.includes("your-") ||
    trimmed.includes("your_") ||
    trimmed.endsWith("_here")
  ) {
    return false;
  }
  return true;
}
