import { desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { StudioClientShell } from "@/components/studio/studio-client-shell";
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
import { isRealApiKey } from "@/lib/adapters/types";
import { getStage1EngineMode } from "@/lib/narrative/feature-flag";
import { getStudioSettings } from "@/lib/spend-guard";
import type { StudioSnapshot } from "@/types/studio";

export const dynamic = "force-dynamic";

function loadProjectSnapshot(projectId: string): StudioSnapshot | null {
  const settings = getStudioSettings();
  const allProjects = db
    .select()
    .from(projects)
    .orderBy(desc(projects.createdAt))
    .all();

  const activeProject = allProjects.find((p) => p.id === projectId) ?? null;
  if (!activeProject) return null;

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

  return {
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
  };
}

export default async function ProjectWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const snapshot = loadProjectSnapshot(id);

  if (!snapshot) {
    redirect("/");
  }

  return <StudioClientShell initialSnapshot={snapshot} />;
}
