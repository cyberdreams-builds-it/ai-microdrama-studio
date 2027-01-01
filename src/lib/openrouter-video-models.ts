import {
  isRealApiKey,
  type OpenRouterVideoModelId,
  type VideoResolution,
} from "@/lib/adapters/types";

export const OPENROUTER_VIDEO_SLUGS: readonly OpenRouterVideoModelId[] = [
  "meta/muse-video-2",
  "alibaba/happywan",
  "alibaba/wan-3.0",
] as const;

export function isOpenRouterVideoModelId(
  value: string | null | undefined
): value is OpenRouterVideoModelId {
  return (
    value === "meta/muse-video-2" ||
    value === "alibaba/happywan" ||
    value === "alibaba/wan-3.0"
  );
}

export interface OpenRouterVideoModelCapability {
  id: OpenRouterVideoModelId;
  name: string;
  supportedResolutions: VideoResolution[];
  supportedDurations: number[];
  supportedAspectRatios: string[];
  supportedFrameImages: string[];
  supportsToggleableGenerateAudio: boolean;
  refLimit: number;
  ratesPerSecUsd: Record<VideoResolution, number>;
  source: "live" | "fallback";
}

/**
 * Clean static fallbacks if `GET /api/v1/videos/models` is momentarily unreachable.
 * Always superseded by live `pricing_skus` from OpenRouter when available.
 */
export const STATIC_OPENROUTER_VIDEO_FALLBACKS: Record<
  OpenRouterVideoModelId,
  OpenRouterVideoModelCapability
> = {
  "meta/muse-video-2": {
    id: "meta/muse-video-2",
    name: "Meta: Muse Video 2",
    supportedResolutions: ["720p"],
    supportedDurations: Array.from({ length: 27 }, (_, i) => i + 4), // 4..30
    supportedAspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    supportedFrameImages: [],
    supportsToggleableGenerateAudio: false, // Omit completely on Muse Video 2
    refLimit: 20,
    ratesPerSecUsd: {
      "480p": 0.08,
      "720p": 0.08,
      "1080p": 0.08,
    },
    source: "fallback",
  },
  "alibaba/happywan": {
    id: "alibaba/happywan",
    name: "Alibaba: HappyWan",
    supportedResolutions: ["480p", "720p", "1080p"],
    supportedDurations: Array.from({ length: 44 }, (_, i) => i + 2), // 2..45
    supportedAspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"],
    supportedFrameImages: ["first_frame", "last_frame"],
    supportsToggleableGenerateAudio: true,
    refLimit: 50,
    ratesPerSecUsd: {
      "480p": 0.05,
      "720p": 0.1,
      "1080p": 0.2,
    },
    source: "fallback",
  },
  "alibaba/wan-3.0": {
    id: "alibaba/wan-3.0",
    name: "Alibaba: Wan 3.0",
    supportedResolutions: ["480p", "720p", "1080p"],
    supportedDurations: Array.from({ length: 29 }, (_, i) => i + 2), // 2..30
    supportedAspectRatios: ["16:9", "4:3", "1:1", "3:4", "9:16", "21:9"],
    supportedFrameImages: ["first_frame", "last_frame"],
    supportsToggleableGenerateAudio: true,
    refLimit: 4,
    ratesPerSecUsd: {
      "480p": 0.03,
      "720p": 0.06,
      "1080p": 0.12,
    },
    source: "fallback",
  },
};

interface CachedVideoModels {
  expiresAt: number;
  byId: Record<OpenRouterVideoModelId, OpenRouterVideoModelCapability>;
}

const CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

declare global {
  // eslint-disable-next-line no-var
  var __openRouterVideoModelsCache: CachedVideoModels | undefined;
}

function parseSkuRate(
  skus: Record<string, unknown> | null | undefined,
  keys: string[],
  fallback: number
): number {
  if (!skus || typeof skus !== "object") return fallback;
  for (const k of keys) {
    const raw = skus[k];
    const parsed =
      typeof raw === "number"
        ? raw
        : typeof raw === "string"
          ? Number.parseFloat(raw)
          : Number.NaN;
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function hasToggleableGenerateAudioParam(
  rawModel: Record<string, unknown>,
  slug: OpenRouterVideoModelId
): boolean {
  // Muse Video 2 always renders synchronized audio and rejects explicit generate_audio flags
  if (slug === "meta/muse-video-2") return false;

  const outputModalities = Array.isArray(rawModel.output_modalities)
    ? (rawModel.output_modalities as Record<string, unknown>[])
    : [];
  for (const mod of outputModalities) {
    const supportedParams = mod.supported_parameters as
      | Record<string, unknown>
      | undefined;
    if (supportedParams && "generate_audio" in supportedParams) {
      return true;
    }
  }
  return false;
}

function normalizeLiveModel(
  raw: Record<string, unknown>,
  slug: OpenRouterVideoModelId
): OpenRouterVideoModelCapability {
  const fb = STATIC_OPENROUTER_VIDEO_FALLBACKS[slug];

  const rawResolutions = Array.isArray(raw.supported_resolutions)
    ? raw.supported_resolutions.filter(
        (r): r is VideoResolution =>
          r === "480p" || r === "720p" || r === "1080p"
      )
    : [];
  const supportedResolutions: VideoResolution[] =
    slug === "meta/muse-video-2"
      ? ["720p"]
      : rawResolutions.length > 0
        ? rawResolutions
        : fb.supportedResolutions;

  const rawDurations = Array.isArray(raw.supported_durations)
    ? raw.supported_durations
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];
  const supportedDurations =
    rawDurations.length > 0 ? rawDurations : fb.supportedDurations;

  const rawRatios = Array.isArray(raw.supported_aspect_ratios)
    ? raw.supported_aspect_ratios.filter(
        (a): a is string => typeof a === "string" && Boolean(a.trim())
      )
    : [];
  const supportedAspectRatios =
    rawRatios.length > 0 ? rawRatios : fb.supportedAspectRatios;

  const supportedFrameImages = Array.isArray(raw.supported_frame_images)
    ? raw.supported_frame_images.filter(
        (f): f is string => typeof f === "string" && Boolean(f.trim())
      )
    : [];

  const skus = (raw.pricing_skus as Record<string, unknown> | undefined) ?? {};
  const rate720 = parseSkuRate(
    skus,
    [
      "duration_seconds_720p",
      "video_output_seconds_720p",
      "output_video_seconds_720p",
      "duration_seconds",
      "video_output_seconds",
    ],
    fb.ratesPerSecUsd["720p"]
  );
  const rate480 =
    slug === "meta/muse-video-2"
      ? rate720
      : parseSkuRate(
          skus,
          [
            "duration_seconds_480p",
            "video_output_seconds_480p",
            "output_video_seconds_480p",
          ],
          fb.ratesPerSecUsd["480p"]
        );
  const rate1080 =
    slug === "meta/muse-video-2"
      ? rate720
      : parseSkuRate(
          skus,
          [
            "duration_seconds_1080p",
            "video_output_seconds_1080p",
            "output_video_seconds_1080p",
          ],
          fb.ratesPerSecUsd["1080p"]
        );

  return {
    id: slug,
    name: typeof raw.name === "string" && raw.name ? raw.name : fb.name,
    supportedResolutions,
    supportedDurations,
    supportedAspectRatios,
    supportedFrameImages,
    supportsToggleableGenerateAudio: hasToggleableGenerateAudioParam(raw, slug),
    refLimit: fb.refLimit,
    ratesPerSecUsd: {
      "480p": rate480,
      "720p": rate720,
      "1080p": rate1080,
    },
    source: "live",
  };
}

export async function getOpenRouterVideoCapabilities(options?: {
  forceRefresh?: boolean;
}): Promise<Record<OpenRouterVideoModelId, OpenRouterVideoModelCapability>> {
  const now = Date.now();
  const cached = global.__openRouterVideoModelsCache;
  if (!options?.forceRefresh && cached && cached.expiresAt > now) {
    return cached.byId;
  }

  const fallbackMap: Record<
    OpenRouterVideoModelId,
    OpenRouterVideoModelCapability
  > = {
    "meta/muse-video-2": { ...STATIC_OPENROUTER_VIDEO_FALLBACKS["meta/muse-video-2"] },
    "alibaba/happywan": { ...STATIC_OPENROUTER_VIDEO_FALLBACKS["alibaba/happywan"] },
    "alibaba/wan-3.0": { ...STATIC_OPENROUTER_VIDEO_FALLBACKS["alibaba/wan-3.0"] },
  };

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!isRealApiKey(apiKey)) {
    return fallbackMap;
  }

  try {
    const res = await fetch("https://openrouter.ai/api/v1/videos/models", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "http://localhost:3000",
        "X-Title": "AI Microdrama Studio",
      },
      cache: "no-store",
    });

    if (!res.ok) {
      return cached?.byId ?? fallbackMap;
    }

    const json = (await res.json()) as { data?: unknown };
    const list = Array.isArray(json?.data)
      ? (json.data as Record<string, unknown>[])
      : Array.isArray(json)
        ? (json as unknown as Record<string, unknown>[])
        : [];

    const byId = { ...fallbackMap };
    for (const item of list) {
      const id = typeof item.id === "string" ? item.id : "";
      if (isOpenRouterVideoModelId(id)) {
        byId[id] = normalizeLiveModel(item, id);
      }
    }

    global.__openRouterVideoModelsCache = {
      expiresAt: now + CACHE_TTL_MS,
      byId,
    };

    return byId;
  } catch {
    return cached?.byId ?? fallbackMap;
  }
}

export function getCachedOpenRouterVideoCapabilitiesSync(): Record<
  OpenRouterVideoModelId,
  OpenRouterVideoModelCapability
> {
  return (
    global.__openRouterVideoModelsCache?.byId ??
    STATIC_OPENROUTER_VIDEO_FALLBACKS
  );
}

export function clampOpenRouterDuration(
  cap: OpenRouterVideoModelCapability,
  requestedSec: number
): number {
  const rounded = Math.round(Number(requestedSec) || 10);
  const sorted = [...cap.supportedDurations].sort((a, b) => a - b);
  if (sorted.length === 0) return Math.max(4, Math.min(30, rounded));
  if (sorted.includes(rounded)) return rounded;
  if (rounded <= sorted[0]) return sorted[0];
  if (rounded >= sorted[sorted.length - 1]) return sorted[sorted.length - 1];
  let closest = sorted[0];
  for (const d of sorted) {
    if (Math.abs(d - rounded) < Math.abs(closest - rounded)) {
      closest = d;
    }
  }
  return closest;
}

export function sanitizeOpenRouterResolution(
  model: OpenRouterVideoModelId,
  requested?: string | null,
  cap?: OpenRouterVideoModelCapability
): VideoResolution {
  // Muse Video 2 always renders natively at 720p
  if (model === "meta/muse-video-2") return "720p";
  const candidate: VideoResolution =
    requested === "480p" || requested === "1080p" || requested === "720p"
      ? requested
      : "720p";
  const allowed =
    cap?.supportedResolutions ??
    STATIC_OPENROUTER_VIDEO_FALLBACKS[model].supportedResolutions;
  if (allowed.includes(candidate)) return candidate;
  return allowed.includes("720p") ? "720p" : allowed[0] ?? "720p";
}

export function sanitizeOpenRouterAspectRatio(
  cap: OpenRouterVideoModelCapability,
  requestedAspectRatio: string
): string {
  const normalized =
    requestedAspectRatio === "Auto" || !requestedAspectRatio
      ? "9:16"
      : requestedAspectRatio;
  if (cap.supportedAspectRatios.includes(normalized)) {
    return normalized;
  }
  if (
    (normalized === "4:5" || normalized === "2:3") &&
    cap.supportedAspectRatios.includes("3:4")
  ) {
    return "3:4";
  }
  if (normalized === "5:4" && cap.supportedAspectRatios.includes("4:3")) {
    return "4:3";
  }
  if (normalized === "3:2" && cap.supportedAspectRatios.includes("16:9")) {
    return "16:9";
  }
  return cap.supportedAspectRatios.includes("9:16")
    ? "9:16"
    : cap.supportedAspectRatios[0] ?? "16:9";
}

export function supportsOpenRouterFirstFrame(
  cap: OpenRouterVideoModelCapability
): boolean {
  return (
    Array.isArray(cap.supportedFrameImages) &&
    cap.supportedFrameImages.length > 0 &&
    cap.supportedFrameImages.includes("first_frame")
  );
}

export async function estimateOpenRouterVideoCostLive(params: {
  model: OpenRouterVideoModelId;
  resolution?: string | null;
  durationSec: number;
  variations?: number;
}): Promise<{
  ratePerSecUsd: number;
  durationSec: number;
  resolution: VideoResolution;
  singleCostUsd: number;
  totalCostUsd: number;
  capability: OpenRouterVideoModelCapability;
}> {
  const caps = await getOpenRouterVideoCapabilities();
  const cap = caps[params.model];
  const resolution = sanitizeOpenRouterResolution(
    params.model,
    params.resolution,
    cap
  );
  const durationSec = clampOpenRouterDuration(cap, params.durationSec);
  const ratePerSecUsd =
    cap.ratesPerSecUsd[resolution] ?? cap.ratesPerSecUsd["720p"];
  const variations = Math.max(1, Math.min(4, Math.round(params.variations ?? 1)));
  const singleCostUsd = Number((ratePerSecUsd * durationSec).toFixed(4));
  const totalCostUsd = Number((singleCostUsd * variations).toFixed(4));

  return {
    ratePerSecUsd,
    durationSec,
    resolution,
    singleCostUsd,
    totalCostUsd,
    capability: cap,
  };
}
