import { desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";
import { StudioClientShell } from "@/components/studio/studio-client-shell";
import { db } from "@/db";
import {
  assets,
  audioTracks,
  clips,
  episodes,
  jobs,
  projects,
} from "@/db/schema";
import { isRealApiKey } from "@/lib/adapters/types";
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
      ? db.select().from(clips).where(inArray(clips.episodeId, epIds)).all()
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
    projects: allProjects,
    activeProject,
    assets: projectAssets,
    episodes: projectEpisodes,
    clips: projectClips,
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
