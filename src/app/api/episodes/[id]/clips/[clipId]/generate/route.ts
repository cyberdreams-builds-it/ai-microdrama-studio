import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  assets,
  clips,
  clipTakes,
  episodes,
  jobs,
  projects,
} from "@/db/schema";
import { dispatchOpenRouterImage } from "@/lib/adapters/openrouter-image";
import { dispatchTeinImage } from "@/lib/adapters/tein";
import {
  type AspectRatio,
  type ImageModelId,
  type ImageProviderId,
  isRealApiKey,
  normalizeVideoAspectRatio,
  type OpenRouterImageModelId,
  type OpenRouterVideoModelId,
  type QueueTier,
  type VideoModelId,
  type VideoProviderId,
  type VideoResolution,
} from "@/lib/adapters/types";
import {
  extractLastFrame,
  extractLastFrameToPublicFrames,
} from "@/lib/media/ffmpeg";
import {
  estimateOpenRouterVideoCostLive,
  isOpenRouterVideoModelId,
  sanitizeOpenRouterAspectRatio,
  supportsOpenRouterFirstFrame,
} from "@/lib/openrouter-video-models";
import {
  ensureMandatoryAudioDirective,
  getStage3StyleTokens,
} from "@/lib/prompts/stage-3-planning";
import {
  commitSessionSpend,
  enforceSpendGuard,
  estimateImageCostUsd,
  estimateVideoCostUsd,
  getStudioSettings,
  SpendGuardError,
} from "@/lib/spend-guard";
import { parseProjectMeta } from "@/types/studio";

const TEIN_VIDEO_MODEL_SLUGS: Record<
  string,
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

function fileToDataUrl(relPath: string): string | null {
  try {
    const normalized = relPath.startsWith("/assets/")
      ? path.join("public", relPath.slice(1))
      : relPath;
    const abs = path.resolve(process.cwd(), normalized);
    if (!fs.existsSync(abs)) return null;
    const ext = path.extname(abs).toLowerCase();
    const mime =
      ext === ".jpg" || ext === ".jpeg"
        ? "image/jpeg"
        : ext === ".webp"
          ? "image/webp"
          : "image/png";
    return `data:${mime};base64,${fs.readFileSync(abs).toString("base64")}`;
  } catch {
    return null;
  }
}

async function pollTeinJob(params: {
  baseUrl: string;
  apiKey: string;
  jobId: string;
}): Promise<{ outputUrl: string; usageCost?: number }> {
  const maxAttempts = 90;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${params.baseUrl}/jobs/${params.jobId}`, {
      headers: { Authorization: `Bearer ${params.apiKey}` },
    });
    if (!res.ok) continue;
    const data = (await res.json()) as {
      status?: string;
      output_url?: string;
      video_url?: string;
      url?: string;
      error?: string;
      usage?: { cost?: number };
    };
    const status = (data.status || "").toLowerCase();
    if (status === "succeeded" || status === "completed") {
      const url = data.output_url || data.video_url || data.url;
      if (!url) throw new Error("Tein job succeeded but returned no video URL.");
      return { outputUrl: url, usageCost: data.usage?.cost };
    }
    if (status === "failed" || status === "error" || status === "cancelled") {
      throw new Error(data.error || `Tein job ${params.jobId} failed.`);
    }
  }
  throw new Error(`Tein job ${params.jobId} timed out while polling.`);
}

async function downloadVideoToPublicAssets(params: {
  url: string;
  projectId: string;
  filename: string;
}): Promise<string> {
  const dir = path.join(
    process.cwd(),
    "public",
    "assets",
    "videos",
    params.projectId
  );
  fs.mkdirSync(dir, { recursive: true });
  const absPath = path.join(dir, params.filename);
  const res = await fetch(params.url);
  if (!res.ok) {
    throw new Error(`Failed to download Tein video (${res.status})`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(absPath, buf);
  return `/assets/videos/${params.projectId}/${params.filename}`;
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string; clipId: string }> }
) {
  try {
    const { id: episodeId, clipId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      action?: "generate_video" | "generate_start_frame" | "extract_last_frame";
      provider?: VideoProviderId;
      videoModel?: VideoModelId;
      resolution?: VideoResolution;
      durationSec?: number;
      queueTier?: QueueTier;
      variations?: number;
      frameDataUrl?: string;
    };

    const clip = db.select().from(clips).where(eq(clips.id, clipId)).get();
    if (!clip || clip.episodeId !== episodeId) {
      return NextResponse.json({ error: "Clip not found" }, { status: 404 });
    }

    const episode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episodeId))
      .get();
    if (!episode) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, episode.projectId))
      .get();
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const settings = getStudioSettings();
    const meta = parseProjectMeta(project.paletteJson);
    const projectAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();
    const assetMap = new Map(projectAssets.map((a) => [a.id, a]));

    const boundIds: string[] = (() => {
      try {
        return JSON.parse(clip.attachmentAssetIdsJson || "[]");
      } catch {
        return [];
      }
    })();
    const inactiveSet = new Set<string>(
      (() => {
        try {
          return JSON.parse(clip.inactiveAssetIdsJson || "[]");
        } catch {
          return [];
        }
      })()
    );
    const activeAssets = boundIds
      .filter((id) => !inactiveSet.has(id))
      .map((id) => assetMap.get(id))
      .filter((a): a is NonNullable<typeof a> => Boolean(a));

    // Action A: Extract Last Frame (client canvas data URL or server FFmpeg)
    if (body.action === "extract_last_frame") {
      if (body.frameDataUrl && body.frameDataUrl.startsWith("data:image/")) {
        const match = body.frameDataUrl.match(
          /^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/
        );
        if (!match) {
          return NextResponse.json(
            { error: "Invalid frame data URL" },
            { status: 400 }
          );
        }
        const ext = match[1] === "png" ? "png" : "jpg";
        const dir = path.join(process.cwd(), "public", "assets", "frames");
        fs.mkdirSync(dir, { recursive: true });
        const safeClip = clip.id.replace(/[^a-zA-Z0-9_-]/g, "_");
        const filename = `${safeClip}_${Date.now().toString().slice(-5)}_last.${ext}`;
        fs.writeFileSync(
          path.join(dir, filename),
          Buffer.from(match[2], "base64")
        );
        const publicPath = `/assets/frames/${filename}`;
        db.update(clips)
          .set({ lastFramePath: publicPath })
          .where(eq(clips.id, clip.id))
          .run();

        // Also update the active take if it matches clip.localVideoPath
        if (clip.localVideoPath) {
          const matchingTake = db
            .select()
            .from(clipTakes)
            .where(eq(clipTakes.clipId, clip.id))
            .all()
            .find((t) => t.videoPath === clip.localVideoPath);
          if (matchingTake) {
            db.update(clipTakes)
              .set({ lastFramePath: publicPath })
              .where(eq(clipTakes.id, matchingTake.id))
              .run();
          }
        }

        return NextResponse.json({
          ok: true,
          lastFramePath: publicPath,
          clip: db.select().from(clips).where(eq(clips.id, clip.id)).get(),
        });
      }

      if (!clip.localVideoPath) {
        return NextResponse.json(
          { error: "Generate a video take before extracting its last frame." },
          { status: 400 }
        );
      }

      const extracted = await extractLastFrameToPublicFrames({
        videoPath: clip.localVideoPath,
        frameName: `${clip.id}_${Date.now().toString().slice(-5)}`,
      });
      db.update(clips)
        .set({ lastFramePath: extracted })
        .where(eq(clips.id, clip.id))
        .run();

      return NextResponse.json({
        ok: true,
        lastFramePath: extracted,
        clip: db.select().from(clips).where(eq(clips.id, clip.id)).get(),
      });
    }

    // Action B: Generate Vertical / Project-Ratio Start Frame from 16:9 Location + Active Refs
    if (body.action === "generate_start_frame") {
      const imageProvider: ImageProviderId = meta.imageProvider ?? "openrouter";
      const openrouterModel: OpenRouterImageModelId =
        meta.openrouterImageModel ?? "meta/muse-image-2";
      const teinImageModel: ImageModelId =
        (project.defaultImageModel as ImageModelId) ?? "nano_banana_3";

      const targetRatio = (
        project.defaultAspectRatio === "Auto"
          ? "9:16"
          : project.defaultAspectRatio || "9:16"
      ) as AspectRatio;

      const refPaths = activeAssets
        .map((a) => a.localFilePath)
        .filter((p): p is string => Boolean(p));

      const styleTokens = getStage3StyleTokens(meta.stylePreset);
      const startFramePrompt = `${styleTokens} cinematic film still keyframe in ${targetRatio} aspect ratio establishing the exact opening frame of the shot: ${clip.storyBeat || clip.title || "dramatic opening beat"}. Maintain exact architectural landmarks, lighting, and character likeness from the reference images. Pure film frame only: zero text, zero borders, zero split panels, zero watermarks.`;

      const estCost = estimateImageCostUsd(
        imageProvider === "openrouter" ? openrouterModel : teinImageModel
      );
      enforceSpendGuard(estCost);

      const frameAssetId = `${clip.id}_start_${Date.now().toString().slice(-5)}`;
      const dispatch =
        imageProvider === "openrouter"
          ? await dispatchOpenRouterImage(
              {
                model: openrouterModel,
                prompt: startFramePrompt,
                aspectRatio: targetRatio,
                inputReferences: refPaths,
              },
              { projectId: project.id, assetId: frameAssetId }
            )
          : await dispatchTeinImage(
              {
                provider: "tein",
                model: teinImageModel,
                prompt: startFramePrompt,
                aspectRatio: targetRatio,
                referenceImages: refPaths,
              },
              { projectId: project.id, assetId: frameAssetId }
            );

      if (dispatch.localFilePath) {
        db.update(clips)
          .set({
            startFramePath: dispatch.localFilePath,
            continuityMode: "i2v_start_frame",
            routerMode: "I2V",
          })
          .where(eq(clips.id, clip.id))
          .run();
      }

      return NextResponse.json({
        ok: true,
        startFramePath: dispatch.localFilePath,
        costUsd: dispatch.costUsd,
        clip: db.select().from(clips).where(eq(clips.id, clip.id)).get(),
      });
    }

    // Resolve optional start frame (Prev Clip last frame for Chain Last Frame, or I2V start frame)
    let resolvedStartFramePath: string | null = null;
    if (clip.continuityMode === "last_frame_continuation") {
      const epClips = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, episode.id))
        .all()
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      const myIdx = epClips.findIndex((c) => c.id === clip.id);
      const prevClip = myIdx > 0 ? epClips[myIdx - 1] : null;
      resolvedStartFramePath =
        prevClip?.lastFramePath || clip.startFramePath || null;
    } else if (clip.continuityMode === "i2v_start_frame") {
      resolvedStartFramePath = clip.startFramePath || null;
    }

    const activeRefDataUrls = activeAssets
      .map((a) => (a.localFilePath ? fileToDataUrl(a.localFilePath) : null))
      .filter((u): u is string => Boolean(u));
    const startFrameDataUrl = resolvedStartFramePath
      ? fileToDataUrl(resolvedStartFramePath)
      : null;

    const routerMode =
      clip.continuityMode === "last_frame_continuation"
        ? "CONT"
        : clip.continuityMode === "i2v_start_frame"
          ? "I2V"
          : "R2V";

    const activeProvider: VideoProviderId =
      body.provider === "tein" || body.provider === "openrouter"
        ? body.provider
        : settings.videoProvider === "tein"
          ? "tein"
          : "openrouter";

    const variations = Math.min(4, Math.max(1, Number(body.variations ?? 1)));

    // =========================================================================
    // Action C1: OpenRouter Async Video Generation (`POST /api/v1/videos`)
    // =========================================================================
    if (activeProvider === "openrouter") {
      const requestedModel = body.videoModel || clip.videoModel;
      const openrouterModel: OpenRouterVideoModelId = isOpenRouterVideoModelId(
        requestedModel
      )
        ? requestedModel
        : isOpenRouterVideoModelId(settings.openrouterVideoModel)
          ? settings.openrouterVideoModel
          : "meta/muse-video-2";

      const requestedRes =
        body.resolution ||
        (clip.resolution as VideoResolution | undefined) ||
        (settings.defaultVideoResolution as VideoResolution | undefined) ||
        "720p";

      const requestedDur = body.durationSec ?? clip.durationSec ?? 10;

      // Live capability validation & upfront pricing estimate
      const liveEstimate = await estimateOpenRouterVideoCostLive({
        model: openrouterModel,
        resolution: requestedRes,
        durationSec: requestedDur,
        variations,
      });

      const {
        durationSec,
        resolution,
        singleCostUsd,
        totalCostUsd,
        capability,
      } = liveEstimate;

      // Persist chosen per-clip settings
      db.update(clips)
        .set({
          provider: "openrouter",
          videoModel: openrouterModel,
          resolution,
          durationSec,
          estimatedCostUsd: singleCostUsd,
        })
        .where(eq(clips.id, clip.id))
        .run();

      // Mandatory Session Spend Cap guardrail check BEFORE calling OpenRouter
      enforceSpendGuard(totalCostUsd);

      const apiKey = process.env.OPENROUTER_API_KEY;
      if (!isRealApiKey(apiKey)) {
        return NextResponse.json({
          ok: false,
          missingOpenRouterKey: true,
          message:
            "OpenRouter API key not configured — add OPENROUTER_API_KEY in .env.local to generate videos.",
        });
      }

      const aspectPlan = normalizeVideoAspectRatio(
        (clip.aspectRatio || project.defaultAspectRatio || "9:16") as AspectRatio,
        routerMode,
        Boolean(startFrameDataUrl)
      );
      const sanitizedAspectRatio = sanitizeOpenRouterAspectRatio(
        capability,
        aspectPlan.providerRatio === "Auto"
          ? project.defaultAspectRatio || "9:16"
          : aspectPlan.providerRatio
      );

      const compiledPrompt = ensureMandatoryAudioDirective(
        clip.compiledPrompt || clip.storyBeat || clip.title || ""
      );
      const finalPrompt = aspectPlan.safeZonePromptInstruction
        ? `${compiledPrompt}\n\n${aspectPlan.safeZonePromptInstruction}`
        : compiledPrompt;

      // Step A — Strict Per-Model Payload Sanitization
      const openrouterPayload: Record<string, unknown> = {
        model: openrouterModel,
        prompt: finalPrompt,
        duration: durationSec,
        aspect_ratio: sanitizedAspectRatio,
        // ALWAYS send resolution explicitly so HappyWan/Wan 3.0 never silently default to 1080p;
        // Muse Video 2 is always forced to "720p".
        resolution,
      };

      // OMIT generate_audio completely for meta/muse-video-2 (prevents HTTP 400).
      // For HappyWan & Wan 3.0, only include if advertised as toggleable in /api/v1/videos/models.
      if (
        openrouterModel !== "meta/muse-video-2" &&
        capability.supportsToggleableGenerateAudio
      ) {
        openrouterPayload.generate_audio = true;
      }

      // Strict Visual Input Separation (NEVER send both input_references and frame_images)
      const isFrameContinuationMode =
        clip.continuityMode === "last_frame_continuation" ||
        clip.continuityMode === "i2v_start_frame";

      if (isFrameContinuationMode && startFrameDataUrl) {
        if (supportsOpenRouterFirstFrame(capability)) {
          openrouterPayload.frame_images = [
            {
              type: "image_url",
              image_url: { url: startFrameDataUrl },
              frame_type: "first_frame",
            },
          ];
        } else {
          // Automatic fallback guard when model doesn't advertise frame_images (e.g. meta/muse-video-2)
          console.info(
            `[OpenRouter Video] Model ${openrouterModel} does not advertise frame_images; falling back to input_references with start/last frame first.`
          );
          const mergedRefs = [startFrameDataUrl, ...activeRefDataUrls].slice(
            0,
            capability.refLimit
          );
          if (mergedRefs.length > 0) {
            openrouterPayload.input_references = mergedRefs.map((url) => ({
              type: "image_url",
              image_url: { url },
            }));
          }
        }
      } else if (activeRefDataUrls.length > 0) {
        const cappedRefs = activeRefDataUrls.slice(0, capability.refLimit);
        openrouterPayload.input_references = cappedRefs.map((url) => ({
          type: "image_url",
          image_url: { url },
        }));
      }

      const existingTakes = db
        .select()
        .from(clipTakes)
        .where(eq(clipTakes.clipId, clip.id))
        .all();
      let nextTakeNumber =
        existingTakes.reduce((m, t) => Math.max(m, t.takeNumber), 0) + 1;

      const createdTakes = [];

      for (let v = 0; v < variations; v++) {
        const submitRes = await fetch("https://openrouter.ai/api/v1/videos", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer": "http://localhost:3000",
            "X-Title": "AI Microdrama Studio",
          },
          body: JSON.stringify(openrouterPayload),
        });

        const rawText = await submitRes.text();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          // rawText handled below
        }

        if (!submitRes.ok && submitRes.status !== 202) {
          const errObj = parsed.error as
            | { message?: string }
            | string
            | undefined;
          const errMsg =
            typeof errObj === "string"
              ? errObj
              : errObj?.message ||
                rawText.slice(0, 400) ||
                `OpenRouter Video API returned HTTP ${submitRes.status}`;

          // Surface verbatim OpenRouter error on clip without auto-retrying
          db.update(clips)
            .set({
              status: clip.localVideoPath ? "passed" : "failed",
              errorMessage: errMsg,
            })
            .where(eq(clips.id, clip.id))
            .run();

          return NextResponse.json({ error: errMsg }, { status: submitRes.status });
        }

        const externalJobId =
          typeof parsed.id === "string" && parsed.id
            ? parsed.id
            : `or_vid_${crypto.randomUUID().slice(0, 8)}`;

        const rawPollingUrl =
          typeof parsed.polling_url === "string" && parsed.polling_url
            ? parsed.polling_url
            : `https://openrouter.ai/api/v1/videos/${externalJobId}`;

        const pollingUrl = rawPollingUrl.startsWith("http")
          ? rawPollingUrl
          : `https://openrouter.ai${rawPollingUrl.startsWith("/") ? "" : "/"}${rawPollingUrl}`;

        const initialStatus =
          typeof parsed.status === "string" && parsed.status
            ? parsed.status.toLowerCase()
            : "pending";

        const takeId = `take_${crypto.randomUUID().slice(0, 8)}`;
        const takeNum = nextTakeNumber++;

        // Step B — Crash-Safe SQLite Job Persistence immediately upon 202 Accepted
        db.insert(clipTakes)
          .values({
            id: takeId,
            clipId: clip.id,
            takeNumber: takeNum,
            videoPath: "",
            lastFramePath: null,
            provider: "openrouter",
            model: openrouterModel,
            videoModel: openrouterModel,
            resolution,
            externalJobId,
            pollingUrl,
            jobStatus:
              initialStatus === "in_progress" ? "in_progress" : "pending",
            errorMessage: null,
            queueTier: "standard",
            durationSec,
            costUsd: singleCostUsd,
            createdAt: Date.now(),
          })
          .run();

        db.insert(jobs)
          .values({
            id: `job_${crypto.randomUUID().slice(0, 8)}`,
            provider: "openrouter",
            providerJobId: externalJobId,
            queueTier: "standard",
            targetType: "clip",
            targetId: clip.id,
            status: "queued",
            errorMessage: null,
            createdAt: Date.now(),
          })
          .run();

        const takeRow = db
          .select()
          .from(clipTakes)
          .where(eq(clipTakes.id, takeId))
          .get();
        if (takeRow) createdTakes.push(takeRow);
      }

      db.update(clips)
        .set({
          status: "generating",
          errorMessage: null,
        })
        .where(eq(clips.id, clip.id))
        .run();

      return NextResponse.json(
        {
          ok: true,
          asyncPolling: true,
          takes: createdTakes,
          clip: db.select().from(clips).where(eq(clips.id, clip.id)).get(),
        },
        { status: 202 }
      );
    }

    // =========================================================================
    // Action C2: Optional Secondary Provider — Tein Async Adapter
    // =========================================================================
    const videoModel =
      body.videoModel || (clip.videoModel as VideoModelId) || "seedance_2_5";
    const durationSec = body.durationSec ?? clip.durationSec ?? 10;
    const queueTier: QueueTier =
      body.queueTier || (clip.queueTier as QueueTier) || "vip";

    const singleEstimate = estimateVideoCostUsd({
      model: videoModel,
      queueTier,
      durationSec,
      resolution: "720p",
    });
    const totalEstimatedCost = Number(
      (singleEstimate.costUsd * variations).toFixed(4)
    );

    db.update(clips)
      .set({
        provider: "tein",
        videoModel,
        durationSec,
        queueTier,
        estimatedCostUsd: singleEstimate.costUsd,
      })
      .where(eq(clips.id, clip.id))
      .run();

    // Spend Cap guardrail check BEFORE checking or hitting provider
    enforceSpendGuard(totalEstimatedCost);

    const apiKey = process.env.TEIN_API_KEY;
    if (!isRealApiKey(apiKey)) {
      return NextResponse.json({
        ok: false,
        missingTeinKey: true,
        message:
          "Tein API key not connected yet — switch to OpenRouter in Settings or add TEIN_API_KEY.",
      });
    }

    const aspectPlan = normalizeVideoAspectRatio(
      (clip.aspectRatio || project.defaultAspectRatio || "9:16") as AspectRatio,
      routerMode,
      Boolean(startFrameDataUrl)
    );

    const compiledPrompt = ensureMandatoryAudioDirective(
      clip.compiledPrompt || clip.storyBeat || clip.title || ""
    );
    const finalPrompt = aspectPlan.safeZonePromptInstruction
      ? `${compiledPrompt}\n\n${aspectPlan.safeZonePromptInstruction}`
      : compiledPrompt;

    const baseUrl = process.env.TEIN_BASE_URL || "https://api.tein.ai/v1";
    const modelSlug =
      TEIN_VIDEO_MODEL_SLUGS[videoModel]?.[queueTier] ??
      TEIN_VIDEO_MODEL_SLUGS.seedance_2_5.vip;

    db.update(clips)
      .set({ status: "generating", errorMessage: null })
      .where(eq(clips.id, clip.id))
      .run();

    const existingTakes = db
      .select()
      .from(clipTakes)
      .where(eq(clipTakes.clipId, clip.id))
      .all();
    let nextTakeNumber =
      existingTakes.reduce((m, t) => Math.max(m, t.takeNumber), 0) + 1;

    const createdTakes = [];
    let latestVideoPath: string | null = null;
    let latestLastFramePath: string | null = null;
    let totalActualCost = 0;

    try {
      for (let v = 0; v < variations; v++) {
        const submitPayload: Record<string, unknown> = {
          model: modelSlug,
          prompt: finalPrompt,
          aspect_ratio: aspectPlan.providerRatio,
          duration: durationSec,
          reference_images: activeRefDataUrls,
        };
        if (startFrameDataUrl) {
          submitPayload.start_frame = startFrameDataUrl;
        }

        const res = await fetch(`${baseUrl}/generate`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(submitPayload),
        });

        if (!res.ok && res.status !== 202) {
          const errText = await res.text();
          throw new Error(
            `Tein Video API failed (${res.status}): ${errText.slice(0, 300)}`
          );
        }

        const data = (await res.json()) as {
          id?: string;
          job_id?: string;
          status?: string;
          output_url?: string;
          video_url?: string;
          url?: string;
          usage?: { cost?: number };
        };

        const providerJobId = data.id || data.job_id || `tein_${Date.now()}`;
        let outputUrl = data.output_url || data.video_url || data.url;
        let billedCost =
          typeof data.usage?.cost === "number"
            ? data.usage.cost
            : singleEstimate.costUsd;

        if (!outputUrl && (res.status === 202 || providerJobId)) {
          const polled = await pollTeinJob({
            baseUrl,
            apiKey: apiKey!,
            jobId: providerJobId,
          });
          outputUrl = polled.outputUrl;
          if (typeof polled.usageCost === "number") {
            billedCost = polled.usageCost;
          }
        }

        if (!outputUrl) {
          throw new Error("Tein returned no output video URL.");
        }

        const takeNum = nextTakeNumber++;
        const publicVideoPath = await downloadVideoToPublicAssets({
          url: outputUrl,
          projectId: project.id,
          filename: `${clip.id}_take${takeNum}_${Date.now().toString().slice(-4)}.mp4`,
        });

        let extractedLastFrame: string | null = null;
        try {
          const absRel = path.join("public", publicVideoPath.slice(1));
          const framePath = await extractLastFrame({
            videoPath: absRel,
            projectId: project.id,
            clipId: `${clip.id}_take${takeNum}`,
          });
          extractedLastFrame = framePath;
        } catch {
          // Non-fatal if ffmpeg is unavailable
        }

        commitSessionSpend(billedCost);
        totalActualCost += billedCost;

        const takeId = `take_${crypto.randomUUID().slice(0, 8)}`;
        db.insert(clipTakes)
          .values({
            id: takeId,
            clipId: clip.id,
            takeNumber: takeNum,
            videoPath: publicVideoPath,
            lastFramePath: extractedLastFrame,
            provider: "tein",
            model: videoModel,
            videoModel,
            resolution: "720p",
            externalJobId: providerJobId,
            pollingUrl: null,
            jobStatus: "completed",
            errorMessage: null,
            queueTier,
            durationSec,
            costUsd: billedCost,
            createdAt: Date.now(),
          })
          .run();

        db.insert(jobs)
          .values({
            id: `job_${crypto.randomUUID().slice(0, 8)}`,
            provider: "tein",
            providerJobId,
            queueTier,
            targetType: "clip",
            targetId: clip.id,
            status: "completed",
            errorMessage: null,
            createdAt: Date.now(),
          })
          .run();

        const takeRow = db
          .select()
          .from(clipTakes)
          .where(eq(clipTakes.id, takeId))
          .get();
        if (takeRow) createdTakes.push(takeRow);

        latestVideoPath = publicVideoPath;
        latestLastFramePath = extractedLastFrame;
      }

      db.update(clips)
        .set({
          status: "passed",
          errorMessage: null,
          localVideoPath: latestVideoPath,
          lastFramePath: latestLastFramePath,
          actualCostUsd: Number(
            ((clip.actualCostUsd ?? 0) + totalActualCost).toFixed(4)
          ),
        })
        .where(eq(clips.id, clip.id))
        .run();

      return NextResponse.json({
        ok: true,
        takes: createdTakes,
        clip: db.select().from(clips).where(eq(clips.id, clip.id)).get(),
      });
    } catch (genErr) {
      const msg =
        genErr instanceof Error ? genErr.message : "Tein generation failed";
      db.update(clips)
        .set({
          status: clip.localVideoPath ? "passed" : "failed",
          errorMessage: msg,
        })
        .where(eq(clips.id, clip.id))
        .run();
      throw genErr;
    }
  } catch (err) {
    if (err instanceof SpendGuardError) {
      return NextResponse.json(
        { error: err.message, spendGuard: err.check },
        { status: 402 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Clip generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
