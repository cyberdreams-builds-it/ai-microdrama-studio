import { desc, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { jobs } from "@/db/schema";
import { pollTeinJob } from "@/lib/adapters/tein";

export async function GET() {
  const recentJobs = db
    .select()
    .from(jobs)
    .orderBy(desc(jobs.createdAt))
    .limit(30)
    .all();

  return NextResponse.json({ jobs: recentJobs });
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { jobId: string };
    const job = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, body.jobId))
      .get();

    if (!job) {
      return NextResponse.json({ error: "Job not found" }, { status: 404 });
    }

    if (job.status === "completed" || job.status === "failed") {
      return NextResponse.json({ job });
    }

    if (job.provider === "tein") {
      const polled = await pollTeinJob(job.providerJobId);
      db.update(jobs)
        .set({
          status: polled.status,
          errorMessage: polled.errorMessage ?? null,
        })
        .where(eq(jobs.id, job.id))
        .run();
    }

    const updated = db
      .select()
      .from(jobs)
      .where(eq(jobs.id, job.id))
      .get();

    return NextResponse.json({ job: updated });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to poll job status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
