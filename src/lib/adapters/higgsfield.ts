import crypto from "node:crypto";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateVideoCostUsd,
} from "@/lib/spend-guard";
import {
  centerCropEditorialVideo,
  downloadMediaToVault,
  extractLastFrame,
  generateLocalSlateVideo,
} from "@/lib/media/ffmpeg";
import {
  GPT_IMAGE_PIXEL_MATRIX,
  isRealApiKey,
  normalizeVideoAspectRatio,
  type ProviderDispatchResult,
  type VideoGenerationRequest,
} from "./types";

/**
 * Optional Promotional Video Override (Higgsfield API)
 */
export async function dispatchHiggsfieldVideo(
  req: VideoGenerationRequest,
  meta: { projectId: string; clipId: string }
): Promise<ProviderDispatchResult & { costUsd: number }> {
  const { costUsd, warning } = estimateVideoCostUsd({
    model: req.model,
    queueTier: req.queueTier,
    durationSec: req.durationSec,
    resolution: req.resolution,
  });

  enforceSpendGuard(costUsd, { warning });

  const aspectPlan = normalizeVideoAspectRatio(
    req.aspectRatio,
    req.routerMode,
    Boolean(req.startFrame)
  );

  const apiKey = process.env.HIGGSFIELD_API_KEY;
  const baseUrl =
    process.env.HIGGSFIELD_BASE_URL || "https://platform.higgsfield.ai/v1";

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
      tintHex: "0x241d17",
    });

    if (aspectPlan.requiresFfmpegCenterCrop && aspectPlan.cropTargetRatio) {
      localVideoPath = await centerCropEditorialVideo({
        inputVideoPath: localVideoPath,
        projectId: meta.projectId,
        clipId: meta.clipId,
        targetRatio: aspectPlan.cropTargetRatio,
      });
    }

    const lastFramePath = await extractLastFrame({
      videoPath: localVideoPath,
      projectId: meta.projectId,
      clipId: meta.clipId,
    });

    commitSessionSpend(costUsd);

    return {
      provider: "higgsfield",
      providerJobId: `hf_sim_vid_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath: localVideoPath,
      lastFramePath,
      simulated: true,
      costUsd,
      normalizationNote: `Higgsfield promo override (${aspectPlan.strategy})`,
    };
  }

  const response = await fetch(`${baseUrl}/generations`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: req.model,
      prompt: aspectPlan.safeZonePromptInstruction
        ? `${req.prompt}\n\n${aspectPlan.safeZonePromptInstruction}`
        : req.prompt,
      aspect_ratio: aspectPlan.providerRatio,
      duration: req.durationSec,
      resolution: req.resolution,
      reference_images: req.referenceImages,
      start_frame: req.startFrame,
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(
      `Higgsfield API failed (${response.status}): ${errText}`
    );
  }

  const data = (await response.json()) as {
    id?: string;
    video_url?: string;
  };

  commitSessionSpend(costUsd);

  let localFilePath: string | undefined;
  let lastFramePath: string | undefined;

  if (data.video_url) {
    localFilePath = await downloadMediaToVault({
      url: data.video_url,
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
    provider: "higgsfield",
    providerJobId: data.id || `hf_${Date.now()}`,
    status: localFilePath ? "completed" : "processing",
    remoteMediaUrl: data.video_url,
    localFilePath,
    lastFramePath,
    costUsd,
  };
}
