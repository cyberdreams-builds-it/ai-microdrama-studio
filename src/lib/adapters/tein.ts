import crypto from "node:crypto";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateImageCostUsd,
  estimateVideoCostUsd,
} from "@/lib/spend-guard";
import {
  centerCropEditorialVideo,
  downloadMediaToVault,
  extractLastFrame,
  generateLocalReferencePng,
  generateLocalSlateVideo,
} from "@/lib/media/ffmpeg";
import {
  GPT_IMAGE_PIXEL_MATRIX,
  type ImageGenerationRequest,
  isRealApiKey,
  normalizeImageAspectRatio,
  normalizeVideoAspectRatio,
  type ProviderDispatchResult,
  type QueueTier,
  type VideoGenerationRequest,
} from "./types";

const TEIN_VIDEO_MODEL_MAP: Record<
  VideoGenerationRequest["model"],
  { vip: string; standard: string; priority: string }
> = {
  seedance_2_5: {
    vip: "seedance-2.5-vip",
    standard: "seedance-2.5",
    priority: "seedance-2.5-priority",
  },
  kling_4_5: {
    vip: "kling-4.5-vip",
    standard: "kling-4.5",
    priority: "kling-4.5-priority",
  },
  magi_2: {
    vip: "magi-2",
    standard: "magi-2",
    priority: "magi-2-priority",
  },
  happywan: {
    vip: "happywan",
    standard: "happywan",
    priority: "happywan",
  },
  muse_video_2: {
    vip: "muse-video-2",
    standard: "muse-video-2",
    priority: "muse-video-2",
  },
};

const TEIN_IMAGE_MODEL_MAP: Record<string, string> = {
  nano_banana_3: "nano-banana-3",
  seedream_5_5: "seedream-5.5",
  gpt_image_2_6: "gpt-image-2.6",
  muse_image_2: "muse-image-2",
};

export function resolveDefaultTeinQueueTier(
  model: VideoGenerationRequest["model"],
  requested?: QueueTier
): QueueTier {
  if (requested) return requested;
  // Default to 'vip' slow-queue on Seedance 2.5 / Kling 4.5 for lowest render cost
  if (model === "seedance_2_5" || model === "kling_4_5") return "vip";
  return "vip";
}

export async function dispatchTeinImage(
  req: ImageGenerationRequest,
  meta: { projectId: string; assetId: string }
): Promise<ProviderDispatchResult & { costUsd: number }> {
  const estimatedCost = estimateImageCostUsd(req.model);
  // Mandatory Spend Guard check BEFORE any API dispatch
  enforceSpendGuard(estimatedCost);

  const normalized = normalizeImageAspectRatio(
    req.aspectRatio,
    req.model as Parameters<typeof normalizeImageAspectRatio>[1]
  );
  const apiKey = process.env.TEIN_API_KEY;
  const baseUrl = process.env.TEIN_BASE_URL || "https://api.tein.ai/v1";

  if (!isRealApiKey(apiKey)) {
    const localFilePath = await generateLocalReferencePng({
      projectId: meta.projectId,
      assetId: meta.assetId,
      width: Math.min(1024, normalized.width),
      height: Math.min(1024, normalized.height),
      tintHex: "0x1b2333",
    });
    commitSessionSpend(estimatedCost);
    return {
      provider: "tein",
      providerJobId: `tein_sim_img_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath,
      simulated: true,
      costUsd: estimatedCost,
      normalizationNote: normalized.pixelSize
        ? `GPT Image 2.6 pixel preset ${normalized.pixelSize}`
        : `Native ${normalized.aspectRatioParam}`,
    };
  }

  const payload: Record<string, unknown> = {
    model: TEIN_IMAGE_MODEL_MAP[req.model],
    prompt: req.prompt,
    reference_images: req.referenceImages ?? [],
  };
  if (normalized.pixelSize) {
    payload.size = normalized.pixelSize;
  } else {
    payload.aspect_ratio = normalized.aspectRatioParam;
  }

  const response = await fetch(`${baseUrl}/generate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Tein Image API failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as {
    id?: string;
    job_id?: string;
    status?: string;
    output_url?: string;
    url?: string;
  };

  commitSessionSpend(estimatedCost);

  const remoteUrl = data.output_url || data.url;
  let localFilePath: string | undefined;
  if (remoteUrl) {
    localFilePath = await downloadMediaToVault({
      url: remoteUrl,
      projectId: meta.projectId,
      category: "assets",
      filename: `${meta.assetId}.png`,
    });
  }

  return {
    provider: "tein",
    providerJobId: data.id || data.job_id || `tein_${Date.now()}`,
    status: localFilePath ? "completed" : "processing",
    remoteMediaUrl: remoteUrl,
    localFilePath,
    costUsd: estimatedCost,
  };
}

export async function dispatchTeinVideo(
  req: VideoGenerationRequest,
  meta: { projectId: string; clipId: string }
): Promise<ProviderDispatchResult & { costUsd: number }> {
  const queueTier = resolveDefaultTeinQueueTier(req.model, req.queueTier);
  const { costUsd, warning } = estimateVideoCostUsd({
    model: req.model,
    queueTier,
    durationSec: req.durationSec,
    resolution: req.resolution,
  });

  // Mandatory Spend Guard check BEFORE any API dispatch
  enforceSpendGuard(costUsd, { warning });

  const aspectPlan = normalizeVideoAspectRatio(
    req.aspectRatio,
    req.routerMode,
    Boolean(req.startFrame)
  );

  const finalPrompt = aspectPlan.safeZonePromptInstruction
    ? `${req.prompt}\n\n${aspectPlan.safeZonePromptInstruction}`
    : req.prompt;

  const apiKey = process.env.TEIN_API_KEY;
  const baseUrl = process.env.TEIN_BASE_URL || "https://api.tein.ai/v1";

  if (!isRealApiKey(apiKey)) {
    const baseDims =
      GPT_IMAGE_PIXEL_MATRIX[aspectPlan.providerRatio] ??
      GPT_IMAGE_PIXEL_MATRIX["9:16"];
    let localVideoPath = await generateLocalSlateVideo({
      projectId: meta.projectId,
      clipId: meta.clipId,
      durationSec: Math.min(8, req.durationSec),
      width: Math.round(baseDims.width * 0.5),
      height: Math.round(baseDims.height * 0.5),
      tintHex: req.routerMode === "CONT" ? "0x182534" : "0x141b29",
    });

    // Apply Tier 2 / Tier 3 safe-zone center-crop if required by the 11-ratio matrix
    if (aspectPlan.requiresFfmpegCenterCrop && aspectPlan.cropTargetRatio) {
      localVideoPath = await centerCropEditorialVideo({
        inputVideoPath: localVideoPath,
        projectId: meta.projectId,
        clipId: meta.clipId,
        targetRatio: aspectPlan.cropTargetRatio,
      });
    }

    // Automatically extract tack-sharp last frame via FFmpeg for CONT handoffs
    const lastFramePath = await extractLastFrame({
      videoPath: localVideoPath,
      projectId: meta.projectId,
      clipId: meta.clipId,
    });

    commitSessionSpend(costUsd);

    return {
      provider: "tein",
      providerJobId: `tein_sim_vid_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath: localVideoPath,
      lastFramePath,
      simulated: true,
      costUsd,
      normalizationNote: `${aspectPlan.strategy} (sent ${aspectPlan.providerRatio}${aspectPlan.cropTargetRatio ? ` -> FFmpeg center-cropped to ${aspectPlan.cropTargetRatio}` : ""})`,
    };
  }

  const endpointModel =
    TEIN_VIDEO_MODEL_MAP[req.model]?.[queueTier] ?? "seedance-2.5-vip";

  const response = await fetch(`${baseUrl}/generate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: endpointModel,
      queue_tier: queueTier,
      mode: req.routerMode.toLowerCase(),
      prompt: finalPrompt,
      aspect_ratio: aspectPlan.providerRatio,
      duration: req.durationSec,
      resolution: req.resolution,
      reference_images: req.referenceImages,
      start_frame: req.startFrame,
      end_frame: req.endFrame,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Tein Video API failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as {
    id?: string;
    job_id?: string;
    status?: string;
    output_url?: string;
    video_url?: string;
  };

  commitSessionSpend(costUsd);

  const remoteUrl = data.output_url || data.video_url;
  let localFilePath: string | undefined;
  let lastFramePath: string | undefined;

  if (remoteUrl) {
    localFilePath = await downloadMediaToVault({
      url: remoteUrl,
      projectId: meta.projectId,
      category: "clips",
      filename: `${meta.clipId}.mp4`,
    });

    if (aspectPlan.requiresFfmpegCenterCrop && aspectPlan.cropTargetRatio) {
      localFilePath = await centerCropEditorialVideo({
        inputVideoPath: localFilePath,
        projectId: meta.projectId,
        clipId: meta.clipId,
        targetRatio: aspectPlan.cropTargetRatio,
      });
    }

    lastFramePath = await extractLastFrame({
      videoPath: localFilePath,
      projectId: meta.projectId,
      clipId: meta.clipId,
    });
  }

  return {
    provider: "tein",
    providerJobId: data.id || data.job_id || `tein_${Date.now()}`,
    status: localFilePath ? "completed" : "processing",
    remoteMediaUrl: remoteUrl,
    localFilePath,
    lastFramePath,
    costUsd,
    normalizationNote: `${aspectPlan.strategy} (${aspectPlan.providerRatio})`,
  };
}

export async function pollTeinJob(providerJobId: string): Promise<{
  status: "queued" | "processing" | "completed" | "failed";
  outputUrl?: string;
  errorMessage?: string;
}> {
  if (providerJobId.startsWith("tein_sim_")) {
    return { status: "completed" };
  }
  const apiKey = process.env.TEIN_API_KEY;
  const baseUrl = process.env.TEIN_BASE_URL || "https://api.tein.ai/v1";

  const response = await fetch(`${baseUrl}/jobs/${providerJobId}`, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    throw new Error(`Tein job poll failed (${response.status})`);
  }

  const data = (await response.json()) as {
    status?: string;
    output_url?: string;
    video_url?: string;
    url?: string;
    error?: string;
  };

  const rawStatus = (data.status || "processing").toLowerCase();
  const status =
    rawStatus === "succeeded" || rawStatus === "completed"
      ? "completed"
      : rawStatus === "failed" || rawStatus === "error"
        ? "failed"
        : rawStatus === "queued"
          ? "queued"
          : "processing";

  return {
    status,
    outputUrl: data.output_url || data.video_url || data.url,
    errorMessage: data.error,
  };
}
