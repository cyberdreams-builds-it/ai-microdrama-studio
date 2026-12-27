import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, audioTracks, clips, episodes, projects } from "@/db/schema";

export async function GET(request: NextRequest) {
  const episodeId = request.nextUrl.searchParams.get("episodeId");
  if (!episodeId) {
    return NextResponse.json(
      { error: "Missing episodeId query parameter" },
      { status: 400 }
    );
  }

  const ep = db
    .select()
    .from(episodes)
    .where(eq(episodes.id, episodeId))
    .get();

  if (!ep) {
    return NextResponse.json({ error: "Episode not found" }, { status: 404 });
  }

  const project = db
    .select()
    .from(projects)
    .where(eq(projects.id, ep.projectId))
    .get();

  const projectAssets = db
    .select()
    .from(assets)
    .where(eq(assets.projectId, ep.projectId))
    .all();

  const epClips = db
    .select()
    .from(clips)
    .where(eq(clips.episodeId, ep.id))
    .all();

  const epAudio = db
    .select()
    .from(audioTracks)
    .where(eq(audioTracks.episodeId, ep.id))
    .all();

  const pkg = {
    exportedAt: new Date().toISOString(),
    studio: "AI Microdrama Studio (Engine 1 v3.0)",
    project: {
      id: project?.id,
      title: project?.title,
      aspectRatio: project?.defaultAspectRatio,
      visualLook: project?.visualLook,
      videoModel: project?.defaultVideoModel,
    },
    episode: {
      number: ep.episodeNumber,
      title: ep.title,
      scriptMd: ep.scriptMd,
      continuityLedger: ep.continuityLedgerJson
        ? JSON.parse(ep.continuityLedgerJson)
        : null,
    },
    castAndSets: projectAssets.map((a) => ({
      label: a.label,
      type: a.type,
      landmarkLeft: a.landmarkLeft,
      landmarkRight: a.landmarkRight,
      localVaultFile: a.localFilePath,
    })),
    timelineClips: epClips.map((c, idx) => ({
      order: idx + 1,
      sceneCode: c.sceneCode,
      routerMode: c.routerMode,
      joinTransition: c.routerMode === "CONT" && idx > 0 ? "4-frame crossfade" : "hard cut",
      durationSec: c.durationSec,
      aspectRatio: c.aspectRatio,
      worldSideLock: c.worldSideLock,
      status: c.status,
      localVideoFile: c.localVideoPath,
      extractedEndFrame: c.lastFramePath,
      compiledPrompt: c.compiledPrompt,
    })),
    audioRack: epAudio.map((t) => ({
      title: t.title,
      trackType: t.trackType,
      durationSec: t.durationSec,
      dialogueDuckingDb: t.duckingDb,
      localAudioFile: t.localFilePath,
      prompt: t.prompt,
    })),
  };

  return new NextResponse(JSON.stringify(pkg, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="ep${ep.episodeNumber}-editing-package.json"`,
    },
  });
}
