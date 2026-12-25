import crypto from "node:crypto";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateAudioCostUsd,
  estimateVideoCostUsd,
} from "@/lib/spend-guard";
import {
  centerCropEditorialVideo,
  downloadMediaToVault,
  extractLastFrame,
  generateLocalAudioCue,
  generateLocalSlateVideo,
} from "@/lib/media/ffmpeg";
import {
  type AudioGenerationRequest,
  GPT_IMAGE_PIXEL_MATRIX,
  isRealApiKey,
  normalizeVideoAspectRatio,
  type ProviderDispatchResult,
  type VideoGenerationRequest,
} from "./types";

/**
 * Primary Music & SFX Adapter (Kie.ai):
 * Handles Multi-Act Episode Scores ($0.06/song), SFX, and looping Room Tone.
 */
export async function dispatchKieAudio(
  req: AudioGenerationRequest,
  meta: { projectId: string; trackId: string }
): Promise<ProviderDispatchResult & { costUsd: number }> {
  const costUsd = estimateAudioCostUsd(req.trackType);
  // Mandatory Spend Guard check BEFORE dispatching to Kie.ai
  enforceSpendGuard(costUsd);

  const apiKey = process.env.KIE_API_KEY;
  const baseUrl = process.env.KIE_BASE_URL || "https://api.kie.ai";

  if (!isRealApiKey(apiKey)) {
    const localFilePath = await generateLocalAudioCue({
      projectId: meta.projectId,
      trackId: meta.trackId,
      trackType: req.trackType,
      durationSec: req.durationSec,
    });
    commitSessionSpend(costUsd);
    return {
      provider: "kie",
      providerJobId: `kie_sim_aud_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath,
      simulated: true,
      costUsd,
    };
  }

  const endpoint =
    req.trackType === "score"
      ? `${baseUrl}/api/v1/generate`
      : `${baseUrl}/api/v1/jobs/createTask`;

  const payload =
    req.trackType === "score"
      ? {
          prompt: req.prompt,
          title: req.title || "Episode Score",
          customMode: false,
          instrumental: req.instrumentalOnly,
          model: "V6",
        }
      : {
          prompt: req.prompt,
          model: "V6",
          soundLoop: req.trackType === "room_tone",
          grabLyrics: false,
        };

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Kie.ai Audio API failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as {
    data?: { taskId?: string; audioUrl?: string };
    taskId?: string;
    audio_url?: string;
  };

  commitSessionSpend(costUsd);

  const remoteUrl = data.data?.audioUrl || data.audio_url;
  let localFilePath: string | undefined;
  if (remoteUrl) {
    localFilePath = await downloadMediaToVault({
      url: remoteUrl,
      projectId: meta.projectId,
      category: "audio",
      filename: `${meta.trackId}.mp3`,
    });
  }

  return {
    provider: "kie",
    providerJobId:
      data.data?.taskId || data.taskId || `kie_audio_${Date.now()}`,
    status: localFilePath ? "completed" : "processing",
    remoteMediaUrl: remoteUrl,
    localFilePath,
    costUsd,
  };
}

/**
 * Secondary Video Fallback Adapter on Kie.ai (e.g., HappyWan 2-45s or Tein failover).
 */
export async function dispatchKieVideoFallback(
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

  const apiKey = process.env.KIE_API_KEY;
  const baseUrl = process.env.KIE_BASE_URL || "https://api.kie.ai";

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
      tintHex: "0x1f192e",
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
      provider: "kie",
      providerJobId: `kie_sim_vid_${crypto.randomUUID().slice(0, 8)}`,
      status: "completed",
      localFilePath: localVideoPath,
      lastFramePath,
      simulated: true,
      costUsd,
      normalizationNote: `Kie.ai secondary video (${aspectPlan.strategy})`,
    };
  }

  const response = await fetch(`${baseUrl}/api/v1/jobs/createTask`, {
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
    throw new Error(`Kie.ai Video Fallback failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as {
    data?: { taskId?: string; videoUrl?: string };
    taskId?: string;
  };

  commitSessionSpend(costUsd);

  const remoteUrl = data.data?.videoUrl;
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
    provider: "kie",
    providerJobId: data.data?.taskId || data.taskId || `kie_vid_${Date.now()}`,
    status: localFilePath ? "completed" : "processing",
    remoteMediaUrl: remoteUrl,
    localFilePath,
    lastFramePath,
    costUsd,
  };
}
