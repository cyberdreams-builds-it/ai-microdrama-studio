import crypto from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  assets,
  audioTracks,
  clips,
  clipTakes,
  episodes,
  jobs,
  projects,
} from "@/db/schema";
import {
  isRealApiKey,
  type OpenRouterVideoModelId,
  type QueueTier,
  type VideoProviderId,
  type VideoResolution,
} from "@/lib/adapters/types";
import { getStage1EngineMode } from "@/lib/narrative/feature-flag";
import {
  getStudioSettings,
  updateStudioSettings,
} from "@/lib/spend-guard";

export async function GET(request: NextRequest) {
  try {
    const settings = getStudioSettings();
    const allProjects = db
      .select()
      .from(projects)
      .orderBy(desc(projects.createdAt))
      .all();

    const requestedProjectId = request.nextUrl.searchParams.get("projectId");
    const activeProject = requestedProjectId
      ? allProjects.find((p) => p.id === requestedProjectId) ?? null
      : allProjects[0] ?? null;

    if (!activeProject) {
      return NextResponse.json({
        settings,
        apiKeysConfigured: {
          openrouter: isRealApiKey(process.env.OPENROUTER_API_KEY),
          tein: isRealApiKey(process.env.TEIN_API_KEY),
          kie: isRealApiKey(process.env.KIE_API_KEY),
          higgsfield: isRealApiKey(process.env.HIGGSFIELD_API_KEY),
        },
        stage1EngineMode: getStage1EngineMode(),
        projects: allProjects,
        activeProject: null,
        assets: [],
        episodes: [],
        clips: [],
        clipTakes: [],
        audioTracks: [],
        jobs: [],
      });
    }

    const projectAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, activeProject.id))
      .all();

    const projectEpisodes = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, activeProject.id))
      .all()
      .sort((a, b) => a.episodeNumber - b.episodeNumber);

    const epIds = projectEpisodes.map((e) => e.id);

    const projectClips =
      epIds.length > 0
        ? db
            .select()
            .from(clips)
            .where(inArray(clips.episodeId, epIds))
            .all()
            .sort((a, b) => {
              if (a.episodeId !== b.episodeId) {
                return epIds.indexOf(a.episodeId) - epIds.indexOf(b.episodeId);
              }
              if ((a.sortOrder ?? 0) !== (b.sortOrder ?? 0)) {
                return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
              }
              return a.sceneCode.localeCompare(b.sceneCode, undefined, {
                numeric: true,
              });
            })
        : [];

    const clipIds = projectClips.map((c) => c.id);
    const projectClipTakes =
      clipIds.length > 0
        ? db
            .select()
            .from(clipTakes)
            .where(inArray(clipTakes.clipId, clipIds))
            .all()
            .sort((a, b) => a.takeNumber - b.takeNumber)
        : [];

    const projectAudio =
      epIds.length > 0
        ? db
            .select()
            .from(audioTracks)
            .where(inArray(audioTracks.episodeId, epIds))
            .all()
        : [];

    const recentJobs = db
      .select()
      .from(jobs)
      .orderBy(desc(jobs.createdAt))
      .limit(25)
      .all();

    return NextResponse.json({
      settings,
      apiKeysConfigured: {
        openrouter: isRealApiKey(process.env.OPENROUTER_API_KEY),
        tein: isRealApiKey(process.env.TEIN_API_KEY),
        kie: isRealApiKey(process.env.KIE_API_KEY),
        higgsfield: isRealApiKey(process.env.HIGGSFIELD_API_KEY),
      },
      stage1EngineMode: getStage1EngineMode(),
      projects: allProjects,
      activeProject,
      assets: projectAssets,
      episodes: projectEpisodes,
      clips: projectClips,
      clipTakes: projectClipTakes,
      audioTracks: projectAudio,
      jobs: recentJobs,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load studio workspace";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      settings?: {
        maxSessionSpendUsd?: number;
        resetSessionSpend?: boolean;
        defaultQueueTier?: QueueTier;
        askBeforeGenerating?: boolean;
        videoProvider?: VideoProviderId;
        openrouterVideoModel?: OpenRouterVideoModelId;
        defaultVideoResolution?: VideoResolution;
      };
      project?: {
        id: string;
        title?: string;
        defaultAspectRatio?: string;
        defaultImageModel?: string;
        defaultVideoModel?: string;
        visualLook?: string;
        paletteJson?: string;
        sourceText?: string;
        auditMd?: string;
        status?: "open" | "completed";
        posterPath?: string | null;
        posterStatus?: "pending" | "generating" | "ready" | "failed";
        posterPrompt?: string | null;
      };
    };

    if (body.settings) {
      updateStudioSettings(body.settings);
    }

    if (body.project?.id) {
      const { id, ...fields } = body.project;
      const updatePayload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        if (v !== undefined) updatePayload[k] = v;
      }
      if (Object.keys(updatePayload).length > 0) {
        db.update(projects)
          .set(updatePayload)
          .where(eq(projects.id, id))
          .run();
      }
    }

    return NextResponse.json({ ok: true, settings: getStudioSettings() });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update studio state";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      title?: string;
      defaultAspectRatio?: string;
      defaultImageModel?: string;
      defaultVideoModel?: string;
      visualLook?: string;
      sourceText?: string;
    };

    const projectId = `proj_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();

    db.insert(projects)
      .values({
        id: projectId,
        title: body.title?.trim() || "Untitled Script",
        engineMode: "engine_1_literary",
        defaultAspectRatio: body.defaultAspectRatio || "9:16",
        defaultImageModel: body.defaultImageModel || "nano_banana_3",
        defaultVideoModel: body.defaultVideoModel || "seedance_2_5",
        visualLook: body.visualLook || "cinematic_film",
        paletteJson: JSON.stringify({
          dominant60: "Deep slate shadow & natural window falloff (5600K)",
          secondary30: "Cool architectural steel & soft practicals (4000K)",
          accent10: "Crisp specular catchlights & hero wardrobe contrast",
        }),
        sourceText: body.sourceText || "",
        auditMd: "",
        createdAt: now,
      })
      .run();

    return NextResponse.json({ ok: true, projectId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create project";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const projectId = request.nextUrl.searchParams.get("projectId");
    if (!projectId) {
      return NextResponse.json(
        { error: "Missing projectId parameter" },
        { status: 400 }
      );
    }

    const projectEpisodes = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, projectId))
      .all();

    const epIds = projectEpisodes.map((e) => e.id);

    if (epIds.length > 0) {
      db.delete(clips).where(inArray(clips.episodeId, epIds)).run();
      db.delete(audioTracks).where(inArray(audioTracks.episodeId, epIds)).run();
    }

    db.delete(episodes).where(eq(episodes.projectId, projectId)).run();
    db.delete(assets).where(eq(assets.projectId, projectId)).run();
    db.delete(projects).where(eq(projects.id, projectId)).run();

    return NextResponse.json({ ok: true });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to delete project";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
