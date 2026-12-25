import crypto from "node:crypto";
import { desc, eq, inArray } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import {
  assets,
  audioTracks,
  clips,
  episodes,
  jobs,
  projects,
} from "@/db/schema";
import { isRealApiKey, type QueueTier } from "@/lib/adapters/types";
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
    const activeProject =
      allProjects.find((p) => p.id === requestedProjectId) ??
      allProjects[0] ??
      null;

    if (!activeProject) {
      return NextResponse.json({
        settings,
        apiKeysConfigured: {
          openrouter: isRealApiKey(process.env.OPENROUTER_API_KEY),
          tein: isRealApiKey(process.env.TEIN_API_KEY),
          kie: isRealApiKey(process.env.KIE_API_KEY),
          higgsfield: isRealApiKey(process.env.HIGGSFIELD_API_KEY),
        },
        projects: [],
        activeProject: null,
        assets: [],
        episodes: [],
        clips: [],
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
      projects: allProjects,
      activeProject,
      assets: projectAssets,
      episodes: projectEpisodes,
      clips: projectClips,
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
        title: body.title?.trim() || "Untitled Microdrama",
        engineMode: "engine_1_literary",
        defaultAspectRatio: body.defaultAspectRatio || "9:16",
        defaultImageModel: body.defaultImageModel || "nano_banana_3",
        defaultVideoModel: body.defaultVideoModel || "seedance_2_5",
        visualLook: body.visualLook || "cinematic_film",
        paletteJson: JSON.stringify({
          dominant60: "Deep slate shadow & natural window falloff (5600K)",
          secondary30: "Warm practical tungsten accents (3200K)",
          accent10: "Hero wardrobe & specular catchlights",
        }),
        sourceText: body.sourceText || "",
        auditMd: "",
        createdAt: now,
      })
      .run();

    db.insert(episodes)
      .values({
        id: `ep_${crypto.randomUUID().slice(0, 8)}`,
        projectId,
        episodeNumber: 1,
        title: "Episode 1 — Cold Open",
        scriptMd: "",
        continuityLedgerJson: JSON.stringify({
          timeOfDay: "TBD — Pending Step 2 Audit",
          characters: [],
        }),
      })
      .run();

    return NextResponse.json({ ok: true, projectId });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create project";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
