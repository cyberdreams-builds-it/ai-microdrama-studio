import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { audioTracks, clips, episodes, jobs } from "@/db/schema";
import { dispatchKieAudio } from "@/lib/adapters/kie";
import { exportEpisodeRoughCut } from "@/lib/media/ffmpeg";
import {
  estimateAudioCostUsd,
  SpendGuardError,
} from "@/lib/spend-guard";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action?: "export_rough_cut";
      episodeId: string;
      trackType?: "score" | "sfx" | "room_tone";
      title?: string;
      prompt?: string;
      durationSec?: number;
      duckingDb?: number;
      crossfadeEnabled?: boolean;
      overrideClipPaths?: string[];
      crossfadeBoundaries?: boolean[];
      outputFilename?: string;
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

    if (!ep) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    if (body.action === "export_rough_cut") {
      const epClips = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, ep.id))
        .all();

      const hasOverride =
        Array.isArray(body.overrideClipPaths) && body.overrideClipPaths.length > 0;
      const clipPaths = hasOverride
        ? body.overrideClipPaths!
        : epClips
            .map((c) => c.localVideoPath)
            .filter((p): p is string => Boolean(p));

      const crossfadeEnabled = body.crossfadeEnabled !== false;
      const crossfadeBoundaries =
        body.crossfadeBoundaries ??
        (crossfadeEnabled && !hasOverride
          ? epClips
              .filter((c) => Boolean(c.localVideoPath))
              .slice(1)
              .map((c) => c.routerMode === "CONT")
          : []);

      const roughCutPath = await exportEpisodeRoughCut({
        projectId: ep.projectId,
        episodeId: ep.id,
        clipPaths,
        scoreAudioPath: null,
        crossfadeBoundaries,
        crossfadeFrames: 4,
        outputWidth: 1920,
        outputHeight: 1080,
        outputFilename: body.outputFilename,
      });

      return NextResponse.json({ ok: true, roughCutPath });
    }

    const trackType = body.trackType || "score";
    const id = `audio_${crypto.randomUUID().slice(0, 8)}`;
    const costUsd = estimateAudioCostUsd(trackType);

    db.insert(audioTracks)
      .values({
        id,
        episodeId: body.episodeId,
        trackType,
        provider: "kie",
        title:
          body.title?.trim() ||
          (trackType === "score"
            ? "Multi-Act Episode Score"
            : trackType === "room_tone"
              ? "Scene Room Tone Bed"
              : "Diegetic SFX Cue"),
        prompt: body.prompt || "",
        durationSec: body.durationSec ?? 60,
        duckingDb: body.duckingDb ?? -20,
        localFilePath: null,
        costUsd,
        status: "draft",
      })
      .run();

    const created = db
      .select()
      .from(audioTracks)
      .where(eq(audioTracks.id, id))
      .get();

    return NextResponse.json({ ok: true, track: created });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to process audio action";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      action?: "generate";
      title?: string;
      prompt?: string;
      durationSec?: number;
      duckingDb?: number;
    };

    if (!body.id) {
      return NextResponse.json({ error: "Missing track id" }, { status: 400 });
    }

    const existing = db
      .select()
      .from(audioTracks)
      .where(eq(audioTracks.id, body.id))
      .get();

    if (!existing) {
      return NextResponse.json(
        { error: "Audio track not found" },
        { status: 404 }
      );
    }

    const updateFields: Record<string, unknown> = {};
    for (const key of ["title", "prompt", "durationSec", "duckingDb"] as const) {
      if (body[key] !== undefined) updateFields[key] = body[key];
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(audioTracks)
        .set(updateFields)
        .where(eq(audioTracks.id, body.id))
        .run();
    }

    if (body.action === "generate") {
      const current = db
        .select()
        .from(audioTracks)
        .where(eq(audioTracks.id, body.id))
        .get()!;

      const ep = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, current.episodeId))
        .get()!;

      const trackTypeNormalized: "score" | "sfx" | "room_tone" =
        current.trackType === "sfx"
          ? "sfx"
          : current.trackType === "room_tone"
            ? "room_tone"
            : "score";

      const dispatch = await dispatchKieAudio(
        {
          provider: "kie",
          trackType: trackTypeNormalized,
          prompt: current.prompt,
          durationSec: current.durationSec,
          instrumentalOnly: true,
          title: current.title,
        },
        {
          projectId: ep.projectId,
          trackId: current.id,
        }
      );

      db.insert(jobs)
        .values({
          id: `job_${crypto.randomUUID().slice(0, 8)}`,
          provider: "kie",
          providerJobId: dispatch.providerJobId,
          queueTier: "standard",
          targetType: "audio",
          targetId: current.id,
          status: dispatch.status,
          errorMessage: null,
          createdAt: Date.now(),
        })
        .run();

      db.update(audioTracks)
        .set({
          localFilePath: dispatch.localFilePath ?? current.localFilePath,
          costUsd: dispatch.costUsd,
          status: dispatch.status === "completed" ? "ready" : "generating",
        })
        .where(eq(audioTracks.id, current.id))
        .run();

      const updated = db
        .select()
        .from(audioTracks)
        .where(eq(audioTracks.id, current.id))
        .get();

      return NextResponse.json({
        ok: true,
        track: updated,
        dispatch,
      });
    }

    const updated = db
      .select()
      .from(audioTracks)
      .where(eq(audioTracks.id, body.id))
      .get();

    return NextResponse.json({ ok: true, track: updated });
  } catch (err) {
    if (err instanceof SpendGuardError) {
      return NextResponse.json(
        { error: err.message, spendGuard: err.check },
        { status: 402 }
      );
    }
    const message =
      err instanceof Error
        ? err.message
        : "Failed to update/generate audio track";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing track id" }, { status: 400 });
  }
  db.delete(audioTracks).where(eq(audioTracks.id, id)).run();
  return NextResponse.json({ ok: true });
}
