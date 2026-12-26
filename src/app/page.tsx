import { desc } from "drizzle-orm";
import { LaunchScreen } from "@/components/launch/launch-screen";
import { db } from "@/db";
import { projects } from "@/db/schema";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const savedProjects = db
    .select()
    .from(projects)
    .orderBy(desc(projects.createdAt))
    .all();

  return <LaunchScreen initialProjects={savedProjects} />;
}
