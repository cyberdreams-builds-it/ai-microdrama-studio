import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, clips, clipTakes, episodes, jobs, projects } from "@/db/schema";
import { dispatchHiggsfieldVideo } from "@/lib/adapters/higgsfield";
import { dispatchKieVideoFallback } from "@/lib/adapters/kie";
import { dispatchTeinVideo } from "@/lib/adapters/tein";
import type {
  AspectRatio,
  QueueTier,
  VideoGenerationRequest,
} from "@/lib/adapters/types";
import { extractLastFrame } from "@/lib/media/ffmpeg";
import {
  enforceSpendGuard,
  estimateVideoCostUsd,
  getStudioSettings,
  SpendGuardError,
} from "@/lib/spend-guard";
import {
  isOpenRouterVideoModelId,
  sanitizeOpenRouterResolution,
} from "@/lib/openrouter-video-models";
import { ensureMandatoryAudioDirective } from "@/lib/prompts/stage-3-planning";
import { type ClipDraftTake, parseProjectMeta } from "@/types/studio";

function renumberEpisodeClips(episodeId: string) {
  const ep = db.select().from(episodes).where(eq(episodes.id, episodeId)).get();
  const epNum = ep?.episodeNumber ?? 1;
  const rows = db
    .select()
    .from(clips)
    .where(eq(clips.episodeId, episodeId))
    .all()
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

  rows.forEach((row, idx) => {
    const code = `${epNum}.${idx + 1}`;
    db.update(clips)
      .set({ sortOrder: idx, clipNumber: code, sceneCode: code })
      .where(eq(clips.id, row.id))
      .run();
  });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      episodeId: string;
      sceneCode?: string;
      title?: string;
      storyBeat?: string;
      scriptDirection?: string;
      dialogueLines?: string;
      locationAssetId?: string | null;
      continuityMode?: "r2v" | "last_frame_continuation" | "i2v_start_frame";
      routerMode?: string;
      provider?: string;
      videoModel?: string;
      queueTier?: QueueTier;
      aspectRatio?: AspectRatio;
      durationSec?: number;
      worldSideLock?: string;
      attachmentAssetIds?: string[];
      startFramePath?: string;
      compiledPrompt?: string;
    };

    if (!body.episodeId) {
      return NextResponse.json(
        { error: "episodeId is required" },
        { status: 400 }
      );
    }

    const ep = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, body.episodeId))
      .get();
    const existingClips = db
      .select()
      .from(clips)
      .where(eq(clips.episodeId, body.episodeId))
      .all();

    const nextSortOrder = existingClips.length;
    const clipNumber =
      body.sceneCode?.trim() || `${ep?.episodeNumber ?? 1}.${nextSortOrder + 1}`;

    const settings = getStudioSettings();
    const defaultProvider =
      settings.videoProvider === "tein" ? "tein" : "openrouter";
    const resolvedProvider = body.provider || defaultProvider;
    const id = `clip_${crypto.randomUUID().slice(0, 8)}`;
    const videoModel =
      body.videoModel ||
      (resolvedProvider === "openrouter"
        ? settings.openrouterVideoModel || "meta/muse-video-2"
        : "seedance_2_5");
    const resolution =
      resolvedProvider === "openrouter" && isOpenRouterVideoModelId(videoModel)
        ? sanitizeOpenRouterResolution(
            videoModel,
            settings.defaultVideoResolution
          )
        : "720p";
    const queueTier: QueueTier = body.queueTier || "vip";
    const durationSec = body.durationSec ?? 10;
    const { costUsd } = estimateVideoCostUsd({
      model: videoModel,
      queueTier,
      durationSec,
      resolution,
    });

    const continuityMode = body.continuityMode || "r2v";
    const routerMode =
      body.routerMode ||
      (continuityMode === "last_frame_continuation"
        ? "CONT"
        : continuityMode === "i2v_start_frame"
          ? "I2V"
          : "R2V");

    db.insert(clips)
      .values({
        id,
        episodeId: body.episodeId,
        sceneCode: clipNumber,
        clipNumber,
        title: body.title?.trim() || `Shot ${clipNumber}`,
        storyBeat: body.storyBeat || "",
        scriptDirection: body.scriptDirection || "",
        dialogueLines: body.dialogueLines || "",
        locationAssetId: body.locationAssetId ?? null,
        routerMode,
        continuityMode,
        provider: resolvedProvider,
        videoModel,
        resolution,
        queueTier,
        aspectRatio: body.aspectRatio || "9:16",
        durationSec,
        sortOrder: nextSortOrder,
        worldSideLock: body.worldSideLock || "",
        attachmentAssetIdsJson: JSON.stringify(body.attachmentAssetIds ?? []),
        inactiveAssetIdsJson: JSON.stringify([]),
        startFramePath: body.startFramePath || null,
        compiledPrompt: ensureMandatoryAudioDirective(
          body.compiledPrompt ||
            "Describe concrete camera framing, motion, character blocking anchored to left/right landmarks, natural diegetic sound, and spoken dialogue calibrated to clip duration."
        ),
        status: "draft",
        localVideoPath: null,
        lastFramePath: null,
        estimatedCostUsd: costUsd,
        actualCostUsd: 0,
      })
      .run();

    if (ep && ep.planStatus === "not_planned") {
      db.update(episodes)
        .set({ planStatus: "planned" })
        .where(eq(episodes.id, ep.id))
        .run();
    }

    const created = db.select().from(clips).where(eq(clips.id, id)).get();
    return NextResponse.json({ ok: true, clip: created });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create clip";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      action?:
        | "generate"
        | "upscale_1080p"
        | "select_take"
        | "extract_last_frame"
        | "split_clip"
        | "merge_next"
        | "clear_takes";
      draftCount?: number;
      takeId?: string;
      resolution?: "480p" | "720p" | "1080p" | "4k";
      sceneCode?: string;
      clipNumber?: string;
      title?: string;
      storyBeat?: string;
      scriptDirection?: string;
      dialogueLines?: string;
      locationAssetId?: string | null;
      continuityMode?: "r2v" | "last_frame_continuation" | "i2v_start_frame";
      routerMode?: string;
      provider?: string;
      videoModel?: string;
      queueTier?: QueueTier;
      aspectRatio?: AspectRatio;
      durationSec?: number;
      sortOrder?: number;
      worldSideLock?: string;
      attachmentAssetIdsJson?: string;
      inactiveAssetIdsJson?: string;
      startFramePath?: string | null;
      localVideoPath?: string | null;
      lastFramePath?: string | null;
      compiledPrompt?: string;
      status?: string;
      errorMessage?: string | null;
    };

    if (!body.id) {
      return NextResponse.json({ error: "Missing clip id" }, { status: 400 });
    }

    const existing = db
      .select()
      .from(clips)
      .where(eq(clips.id, body.id))
      .get();

    if (!existing) {
      return NextResponse.json({ error: "Clip not found" }, { status: 404 });
    }

    const updateFields: Record<string, unknown> = {};
    for (const key of [
      "sceneCode",
      "clipNumber",
      "title",
      "storyBeat",
      "scriptDirection",
      "dialogueLines",
      "locationAssetId",
      "continuityMode",
      "routerMode",
      "provider",
      "videoModel",
      "resolution",
      "queueTier",
      "aspectRatio",
      "durationSec",
      "sortOrder",
      "worldSideLock",
      "attachmentAssetIdsJson",
      "inactiveAssetIdsJson",
      "startFramePath",
      "localVideoPath",
      "lastFramePath",
      "compiledPrompt",
      "status",
      "errorMessage",
    ] as const) {
      if (body[key] !== undefined) {
        updateFields[key] = body[key];
      }
    }

    if (
      typeof updateFields.videoModel === "string" &&
      updateFields.videoModel === "meta/muse-video-2"
    ) {
      updateFields.resolution = "720p";
    }

    if (body.continuityMode && !body.routerMode) {
      updateFields.routerMode =
        body.continuityMode === "last_frame_continuation"
          ? "CONT"
          : body.continuityMode === "i2v_start_frame"
            ? "I2V"
            : "R2V";
    }

    if (
      body.videoModel !== undefined ||
      body.resolution !== undefined ||
      body.queueTier !== undefined ||
      body.durationSec !== undefined
    ) {
      const nextModel = (updateFields.videoModel as string) ?? existing.videoModel;
      const nextRes = ((updateFields.resolution as string) ??
        existing.resolution ??
        "720p") as "480p" | "720p" | "1080p" | "4k";
      const { costUsd } = estimateVideoCostUsd({
        model: nextModel,
        queueTier: (body.queueTier ?? existing.queueTier) as QueueTier,
        durationSec: body.durationSec ?? existing.durationSec,
        resolution: nextRes,
      });
      updateFields.estimatedCostUsd = costUsd;
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(clips).set(updateFields).where(eq(clips.id, body.id)).run();
    }

    const ep = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, existing.episodeId))
      .get()!;

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, ep.projectId))
      .get()!;

    const meta = parseProjectMeta(project.paletteJson);
    const clipMeta = meta.clipMeta?.[existing.id] ?? {
      draftCount: 2,
      takes: [],
      winningTakeId: null,
    };

    const saveClipMeta = (nextClipMeta: typeof clipMeta) => {
      meta.clipMeta = {
        ...(meta.clipMeta ?? {}),
        [existing.id]: nextClipMeta,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, project.id))
        .run();
    };

    if (body.action === "select_take" && body.takeId) {
      const sqlTake = db
        .select()
        .from(clipTakes)
        .where(eq(clipTakes.id, body.takeId))
        .get();
      if (sqlTake) {
        db.update(clips)
          .set({
            localVideoPath: sqlTake.videoPath,
            lastFramePath: sqlTake.lastFramePath ?? existing.lastFramePath,
            status: "passed",
          })
          .where(eq(clips.id, existing.id))
          .run();
      } else {
        const chosen = (clipMeta.takes ?? []).find(
          (t) => t.id === body.takeId
        );
        if (chosen) {
          saveClipMeta({
            ...clipMeta,
            winningTakeId: chosen.id,
          });
          db.update(clips)
            .set({
              localVideoPath: chosen.path,
              lastFramePath: chosen.lastFramePath ?? existing.lastFramePath,
              status: "passed",
            })
            .where(eq(clips.id, existing.id))
            .run();
        }
      }
      const updated = db
        .select()
        .from(clips)
        .where(eq(clips.id, existing.id))
        .get();
      return NextResponse.json({ ok: true, clip: updated });
    }

    if (body.action === "split_clip") {
      const siblings = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, existing.episodeId))
        .all()
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      const idx = siblings.findIndex((c) => c.id === existing.id);
      const nextDur = existing.durationSec >= 14 ? 10 : 5;

      for (let i = siblings.length - 1; i > idx; i--) {
        db.update(clips)
          .set({ sortOrder: (siblings[i].sortOrder ?? i) + 1 })
          .where(eq(clips.id, siblings[i].id))
          .run();
      }

      const newId = `clip_${crypto.randomUUID().slice(0, 8)}`;
      const baseTitle = (existing.title || `Clip ${existing.sceneCode}`).replace(
        /\s*\(Part \d+\)$/i,
        ""
      );

      db.update(clips)
        .set({ title: `${baseTitle} (Part 1)`, durationSec: nextDur })
        .where(eq(clips.id, existing.id))
        .run();

      db.insert(clips)
        .values({
          id: newId,
          episodeId: existing.episodeId,
          sceneCode: "temp",
          clipNumber: "temp",
          title: `${baseTitle} (Part 2)`,
          storyBeat: existing.storyBeat || "",
          scriptDirection: existing.scriptDirection || "",
          dialogueLines: "",
          locationAssetId: existing.locationAssetId,
          routerMode: "CONT",
          continuityMode: "last_frame_continuation",
          provider: existing.provider,
          videoModel: existing.videoModel,
          resolution: existing.resolution ?? "720p",
          queueTier: existing.queueTier,
          aspectRatio: existing.aspectRatio,
          durationSec: nextDur,
          sortOrder: (existing.sortOrder ?? idx) + 1,
          worldSideLock: existing.worldSideLock,
          attachmentAssetIdsJson: existing.attachmentAssetIdsJson,
          inactiveAssetIdsJson: existing.inactiveAssetIdsJson,
          startFramePath: null,
          compiledPrompt: existing.compiledPrompt,
          status: "draft",
          localVideoPath: null,
          lastFramePath: null,
          estimatedCostUsd: existing.estimatedCostUsd,
          actualCostUsd: 0,
        })
        .run();

      renumberEpisodeClips(existing.episodeId);
      return NextResponse.json({ ok: true, newClipId: newId });
    }

    if (body.action === "merge_next") {
      const siblings = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, existing.episodeId))
        .all()
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      const idx = siblings.findIndex((c) => c.id === existing.id);
      const nextClip = idx >= 0 ? siblings[idx + 1] : null;
      if (!nextClip) {
        return NextResponse.json(
          { error: "No next clip to merge with." },
          { status: 400 }
        );
      }

      const combinedBeat = [existing.storyBeat, nextClip.storyBeat]
        .filter(Boolean)
        .join(" ");
      const combinedScriptDir = [
        existing.scriptDirection,
        nextClip.scriptDirection,
      ]
        .filter(Boolean)
        .join(" ");
      const combinedDialogue = [existing.dialogueLines, nextClip.dialogueLines]
        .filter(Boolean)
        .join("\n");
      const combinedPrompt = ensureMandatoryAudioDirective(
        [
          existing.compiledPrompt,
          nextClip.compiledPrompt.replace(
            /^STRICT RULE:[^\n]*\n*/i,
            ""
          ),
        ]
          .filter(Boolean)
          .join("\n\n")
      );

      db.update(clips)
        .set({
          title: (existing.title || "Merged Shot").replace(
            /\s*\(Part \d+\)$/i,
            ""
          ),
          durationSec: Math.min(15, (existing.durationSec || 10) + 5),
          storyBeat: combinedBeat,
          scriptDirection: combinedScriptDir,
          dialogueLines: combinedDialogue,
          compiledPrompt: combinedPrompt,
        })
        .where(eq(clips.id, existing.id))
        .run();

      db.delete(clipTakes).where(eq(clipTakes.clipId, nextClip.id)).run();
      db.delete(clips).where(eq(clips.id, nextClip.id)).run();
      renumberEpisodeClips(existing.episodeId);

      return NextResponse.json({ ok: true });
    }

    if (body.action === "clear_takes") {
      db.delete(clipTakes).where(eq(clipTakes.clipId, existing.id)).run();
      db.update(clips)
        .set({
          localVideoPath: null,
          lastFramePath: null,
          errorMessage: null,
          status: "draft",
        })
        .where(eq(clips.id, existing.id))
        .run();
      return NextResponse.json({ ok: true });
    }

    if (body.action === "extract_last_frame") {
      const current = db
        .select()
        .from(clips)
        .where(eq(clips.id, body.id))
        .get()!;
      if (!current.localVideoPath) {
        return NextResponse.json(
          { error: "Generate clip video first before extracting its end-frame." },
          { status: 400 }
        );
      }
      const lastFramePath = await extractLastFrame({
        videoPath: current.localVideoPath,
        projectId: ep.projectId,
        clipId: current.id,
      });
      db.update(clips)
        .set({ lastFramePath })
        .where(eq(clips.id, current.id))
        .run();

      const updated = db
        .select()
        .from(clips)
        .where(eq(clips.id, current.id))
        .get();
      return NextResponse.json({ ok: true, clip: updated, lastFramePath });
    }

    if (body.action === "generate" || body.action === "upscale_1080p") {
      const current = db
        .select()
        .from(clips)
        .where(eq(clips.id, body.id))
        .get()!;

      if (current.provider === "manual" || current.videoModel === "flow_manual") {
        return NextResponse.json(
          {
            error:
              "Google Flow (Manual) clips use copy-paste prompt workflow. Switch model to Tein or Kie.ai for automated API generation.",
          },
          { status: 400 }
        );
      }

      const isUpscale = body.action === "upscale_1080p";
      const targetResolution: "480p" | "1080p" = isUpscale
        ? "1080p"
        : (body.resolution as "480p" | "1080p") || "480p";
      const takeCount = isUpscale
        ? 1
        : Math.min(4, Math.max(1, body.draftCount ?? 1));

      const perTakeEstimate = estimateVideoCostUsd({
        model: current.videoModel,
        queueTier: (current.queueTier as QueueTier) || "vip",
        durationSec: current.durationSec,
        resolution: targetResolution,
      });
      enforceSpendGuard(perTakeEstimate.costUsd * takeCount);

      let refImages: string[] = [];
      try {
        const ids = JSON.parse(
          current.attachmentAssetIdsJson || "[]"
        ) as string[];
        if (ids.length > 0) {
          const projectAssets = db
            .select()
            .from(assets)
            .where(eq(assets.projectId, ep.projectId))
            .all();
          refImages = projectAssets
            .filter((a) => ids.includes(a.id) && a.localFilePath)
            .map((a) => a.localFilePath!);
        }
      } catch {
        refImages = [];
      }

      const routerModeNormalized: "R2V" | "CONT" | "I2V" =
        current.routerMode === "CONT"
          ? "CONT"
          : current.routerMode === "I2V" || current.routerMode === "INSERT"
            ? "I2V"
            : "R2V";

      const newTakes: ClipDraftTake[] = [];
      let totalActualCost = 0;

      for (let i = 0; i < takeCount; i++) {
        const takeSuffix = isUpscale
          ? `${current.id}_1080p`
          : `${current.id}_480p_t${i + 1}_${Date.now().toString().slice(-3)}`;

        const videoReq: VideoGenerationRequest = {
          provider:
            current.provider === "kie"
              ? "kie"
              : current.provider === "higgsfield"
                ? "higgsfield"
                : "tein",
          model:
            (current.videoModel as VideoGenerationRequest["model"]) ||
            "seedance_2_5",
          queueTier: (current.queueTier as QueueTier) || "vip",
          routerMode: routerModeNormalized,
          prompt: current.compiledPrompt,
          aspectRatio: (current.aspectRatio as AspectRatio) || "9:16",
          durationSec: current.durationSec,
          resolution: targetResolution,
          referenceImages: refImages,
          startFrame: current.startFramePath || undefined,
        };

        const dispatch =
          videoReq.provider === "kie"
            ? await dispatchKieVideoFallback(videoReq, {
                projectId: ep.projectId,
                clipId: takeSuffix,
              })
            : videoReq.provider === "higgsfield"
              ? await dispatchHiggsfieldVideo(videoReq, {
                  projectId: ep.projectId,
                  clipId: takeSuffix,
                })
              : await dispatchTeinVideo(videoReq, {
                  projectId: ep.projectId,
                  clipId: takeSuffix,
                });

        totalActualCost += dispatch.costUsd;

        db.insert(jobs)
          .values({
            id: `job_${crypto.randomUUID().slice(0, 8)}`,
            provider: dispatch.provider,
            providerJobId: dispatch.providerJobId,
            queueTier: current.queueTier,
            targetType: "clip",
            targetId: current.id,
            status: dispatch.status,
            errorMessage: null,
            createdAt: Date.now(),
          })
          .run();

        if (dispatch.localFilePath) {
          newTakes.push({
            id: `take_${crypto.randomUUID().slice(0, 6)}`,
            path: dispatch.localFilePath,
            lastFramePath: dispatch.lastFramePath ?? null,
            resolution: targetResolution,
            createdAt: Date.now(),
          });
        }
      }

      const primaryTake = newTakes[0];
      const mergedTakes = isUpscale
        ? [...newTakes, ...(clipMeta.takes ?? [])]
        : [...newTakes];

      saveClipMeta({
        draftCount: isUpscale ? clipMeta.draftCount ?? 2 : takeCount,
        takes: mergedTakes,
        winningTakeId: primaryTake?.id ?? clipMeta.winningTakeId ?? null,
      });

      db.update(clips)
        .set({
          status: isUpscale
            ? "upscaled"
            : takeCount > 1
              ? "qc_review"
              : "passed",
          localVideoPath: primaryTake?.path ?? current.localVideoPath,
          lastFramePath: primaryTake?.lastFramePath ?? current.lastFramePath,
          actualCostUsd: Number(
            ((current.actualCostUsd || 0) + totalActualCost).toFixed(4)
          ),
        })
        .where(eq(clips.id, current.id))
        .run();

      // Auto-link extracted end-frame to immediate next CONT clip
      if (primaryTake?.lastFramePath) {
        const siblingClips = db
          .select()
          .from(clips)
          .where(eq(clips.episodeId, current.episodeId))
          .all();
        const idx = siblingClips.findIndex((c) => c.id === current.id);
        const nextClip = idx >= 0 ? siblingClips[idx + 1] : undefined;
        if (nextClip && nextClip.routerMode === "CONT") {
          db.update(clips)
            .set({ startFramePath: primaryTake.lastFramePath })
            .where(eq(clips.id, nextClip.id))
            .run();
        }
      }

      const updated = db
        .select()
        .from(clips)
        .where(eq(clips.id, current.id))
        .get();

      return NextResponse.json({
        ok: true,
        clip: updated,
        takes: mergedTakes,
      });
    }

    const updated = db
      .select()
      .from(clips)
      .where(eq(clips.id, body.id))
      .get();
    return NextResponse.json({ ok: true, clip: updated });
  } catch (err) {
    if (err instanceof SpendGuardError) {
      return NextResponse.json(
        { error: err.message, spendGuard: err.check },
        { status: 402 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Failed to update/generate clip";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing clip id" }, { status: 400 });
  }
  const existing = db.select().from(clips).where(eq(clips.id, id)).get();
  db.delete(clipTakes).where(eq(clipTakes.clipId, id)).run();
  db.delete(clips).where(eq(clips.id, id)).run();
  if (existing) {
    renumberEpisodeClips(existing.episodeId);
  }
  return NextResponse.json({ ok: true });
}
