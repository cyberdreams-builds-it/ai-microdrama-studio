import fs from "node:fs";
import path from "node:path";
import { desc } from "drizzle-orm";
import {
  type HubProjectCard,
  LaunchScreen,
} from "@/components/launch/launch-screen";
import { db } from "@/db";
import { clips, episodes, projects } from "@/db/schema";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const savedProjects = db
    .select()
    .from(projects)
    .orderBy(desc(projects.createdAt))
    .all();

  const allEpisodes = db.select().from(episodes).all();
  const allClips = db.select().from(clips).all();

  const clipsByEp = new Map<string, typeof allClips>();
  for (const clip of allClips) {
    const arr = clipsByEp.get(clip.episodeId) ?? [];
    arr.push(clip);
    clipsByEp.set(clip.episodeId, arr);
  }

  const hubProjects: HubProjectCard[] = savedProjects.map((proj) => {
    const projEps = allEpisodes.filter((e) => e.projectId === proj.id);
    const totalEpisodes = projEps.length;
    let completedEpisodes = 0;

    for (const ep of projEps) {
      const epClips = clipsByEp.get(ep.id) ?? [];
      if (
        epClips.length > 0 &&
        epClips.every(
          (c) =>
            Boolean(c.localVideoPath) ||
            c.status === "passed" ||
            c.status === "upscaled"
        )
      ) {
        completedEpisodes++;
      }
    }

    const derivedStatus: "open" | "completed" =
      proj.status === "completed" ||
      (totalEpisodes > 0 && completedEpisodes === totalEpisodes)
        ? "completed"
        : "open";

    return {
      ...proj,
      status: derivedStatus,
      totalEpisodes,
      completedEpisodes,
    };
  });

  // Zero-404 server-side check for looping hero video assets
  const heroDir = path.join(process.cwd(), "public", "hero");
  const hasHeroVideo = fs.existsSync(path.join(heroDir, "launch-backdrop.mp4"));
  const hasHeroWebm = fs.existsSync(path.join(heroDir, "launch-backdrop.webm"));

  return (
    <LaunchScreen
      initialProjects={hubProjects}
      hasHeroVideo={hasHeroVideo}
      hasHeroWebm={hasHeroWebm}
    />
  );
}
