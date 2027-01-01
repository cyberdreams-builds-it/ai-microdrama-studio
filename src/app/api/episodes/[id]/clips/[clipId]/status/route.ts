import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { clips, clipTakes, episodes, jobs } from "@/db/schema";
import { isRealApiKey } from "@/lib/adapters/types";
import { extractLastFrameToPublicFrames } from "@/lib/media/ffmpeg";
import { commitSessionSpend } from "@/lib/spend-guard";

const MAX_POLL_DURATION_MS = 15 * 60 * 1000; // 15-minute ceiling

function extractErrorString(raw: unknown, fallback: string): string {
  if (!raw) return fallback;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.message === "string" && obj.message.trim()) {
      return obj.message.trim();
    }
    try {
      return JSON.stringify(obj).slice(0, 400);
    } catch {
      return fallback;
    }
  }
  return fallback;
}

async function downloadOpenRouterVideo(params: {
  unsignedUrl?: string | null;
  externalJobId: string;
  apiKey: string;
  filename: string;
}): Promise<string> {
  const dir = path.join(process.cwd(), "public", "assets", "videos");
  fs.mkdirSync(dir, { recursive: true });
  const absPath = path.join(dir, params.filename);

  // Prefer unsigned_urls[0], falling back to authenticated /content?index=0 endpoint
  let res: Response | null = null;
  if (params.unsignedUrl) {
    res = await fetch(params.unsignedUrl);
  }
  if (!res || !res.ok) {
    const fallbackUrl = `https://openrouter.ai/api/v1/videos/${encodeURIComponent(params.externalJobId)}/content?index=0`;
    res = await fetch(fallbackUrl, {
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "HTTP-Referer": "http://localhost:3000",
        "X-Title": "AI Microdrama Studio",
      },
    });
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Failed to download completed OpenRouter video (${res.status}): ${errText.slice(0, 240)}`
    );
  }

  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength < 1024) {
    throw new Error("Downloaded OpenRouter video file was unexpectedly empty.");
  }

  fs.writeFileSync(absPath, buf);
  return `/assets/videos/${params.filename}`;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string; clipId: string }> }
) {
  try {
    const { id: episodeId, clipId } = await context.params;
    const clip = db.select().from(clips).where(eq(clips.id, clipId)).get();
    if (!clip || clip.episodeId !== episodeId) {
      return NextResponse.json({ error: "Clip not found" }, { status: 404 });
    }

    const episode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episodeId))
      .get();
    if (!episode) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    const allTakes = db
      .select()
      .from(clipTakes)
      .where(eq(clipTakes.clipId, clip.id))
      .all()
      .sort((a, b) => a.takeNumber - b.takeNumber);

    const activeTakes = allTakes.filter(
      (t) =>
        t.provider === "openrouter" &&
        (t.jobStatus === "pending" || t.jobStatus === "in_progress") &&
        Boolean(t.externalJobId)
    );

    if (activeTakes.length === 0) {
      // Self-heal stale clip.status === 'generating' if no takes are actually active
      if (clip.status === "generating") {
        const latestCompleted = [...allTakes]
          .reverse()
          .find((t) => t.jobStatus === "completed" && Boolean(t.videoPath));
        db.update(clips)
          .set({
            status: latestCompleted || clip.localVideoPath ? "passed" : "draft",
          })
          .where(eq(clips.id, clip.id))
          .run();
      }
      const freshClip = db
        .select()
        .from(clips)
        .where(eq(clips.id, clip.id))
        .get();
      return NextResponse.json({
        ok: true,
        polling: false,
        status: freshClip?.status ?? clip.status,
        clip: freshClip,
        takes: allTakes,
      });
    }

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!isRealApiKey(apiKey)) {
      return NextResponse.json(
        { error: "OPENROUTER_API_KEY is not configured." },
        { status: 400 }
      );
    }

    let rateLimited = false;
    let retryAfterSec = 12;
    let newlyCompletedTake: {
      videoPath: string;
      lastFramePath: string | null;
      costUsd: number;
    } | null = null;
    let newlyAddedCost = 0;
    let latestFailureMessage: string | null = null;

    for (const take of activeTakes) {
      // Enforce 15-minute polling ceiling
      if (Date.now() - take.createdAt > MAX_POLL_DURATION_MS) {
        const expMsg =
          "OpenRouter video job expired after exceeding the 15-minute polling limit.";
        db.update(clipTakes)
          .set({ jobStatus: "expired", errorMessage: expMsg })
          .where(eq(clipTakes.id, take.id))
          .run();
        if (take.externalJobId) {
          db.update(jobs)
            .set({ status: "failed", errorMessage: expMsg })
            .where(eq(jobs.providerJobId, take.externalJobId))
            .run();
        }
        latestFailureMessage = expMsg;
        continue;
      }

      const pollUrl =
        take.pollingUrl ||
        `https://openrouter.ai/api/v1/videos/${encodeURIComponent(take.externalJobId!)}`;

      const pollRes = await fetch(pollUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "HTTP-Referer": "http://localhost:3000",
          "X-Title": "AI Microdrama Studio",
        },
        cache: "no-store",
      });

      if (pollRes.status === 429) {
        rateLimited = true;
        const headerRetry = Number.parseInt(
          pollRes.headers.get("retry-after") || "20",
          10
        );
        retryAfterSec = Number.isFinite(headerRetry)
          ? Math.max(15, Math.min(60, headerRetry))
          : 20;
        continue;
      }

      if (!pollRes.ok) {
        // Transient 5xx: keep polling next tick; hard 4xx: mark failed verbatim
        const errBody = await pollRes.text().catch(() => "");
        if (pollRes.status >= 400 && pollRes.status < 500) {
          const msg = `OpenRouter status error (${pollRes.status}): ${errBody.slice(0, 300)}`;
          db.update(clipTakes)
            .set({ jobStatus: "failed", errorMessage: msg })
            .where(eq(clipTakes.id, take.id))
            .run();
          latestFailureMessage = msg;
        }
        continue;
      }

      const payload = (await pollRes.json().catch(() => ({}))) as {
        id?: string;
        status?: string;
        unsigned_urls?: string[];
        error?: unknown;
        usage?: { cost?: number };
      };

      const rawStatus = (payload.status || "in_progress").toLowerCase();

      if (
        rawStatus === "pending" ||
        rawStatus === "in_progress" ||
        rawStatus === "queued" ||
        rawStatus === "processing"
      ) {
        const normalized =
          rawStatus === "pending" || rawStatus === "queued"
            ? "pending"
            : "in_progress";
        if (take.jobStatus !== normalized) {
          db.update(clipTakes)
            .set({ jobStatus: normalized })
            .where(eq(clipTakes.id, take.id))
            .run();
        }
        continue;
      }

      if (
        rawStatus === "failed" ||
        rawStatus === "cancelled" ||
        rawStatus === "canceled" ||
        rawStatus === "expired" ||
        rawStatus === "error"
      ) {
        const mappedStatus =
          rawStatus === "cancelled" || rawStatus === "canceled"
            ? "cancelled"
            : rawStatus === "expired"
              ? "expired"
              : "failed";
        const errMsg = extractErrorString(
          payload.error,
          `OpenRouter video job ${mappedStatus}.`
        );
        db.update(clipTakes)
          .set({ jobStatus: mappedStatus, errorMessage: errMsg })
          .where(eq(clipTakes.id, take.id))
          .run();
        if (take.externalJobId) {
          db.update(jobs)
            .set({ status: "failed", errorMessage: errMsg })
            .where(eq(jobs.providerJobId, take.externalJobId))
            .run();
        }
        latestFailureMessage = errMsg;
        continue;
      }

      if (rawStatus === "completed" || rawStatus === "succeeded") {
        // Re-verify take is not already completed (idempotency against concurrent polls)
        const currentTake = db
          .select()
          .from(clipTakes)
          .where(eq(clipTakes.id, take.id))
          .get();
        if (!currentTake || currentTake.jobStatus === "completed") {
          continue;
        }

        const safeClipCode = (clip.clipNumber || clip.sceneCode || clip.id).replace(
          /[^a-zA-Z0-9_-]/g,
          "_"
        );
        const filename = `${episode.projectId}_ep${episode.episodeNumber}_clip${safeClipCode}_take${take.id}.mp4`;

        try {
          const publicVideoPath = await downloadOpenRouterVideo({
            unsignedUrl: Array.isArray(payload.unsigned_urls)
              ? payload.unsigned_urls[0]
              : null,
            externalJobId: take.externalJobId!,
            apiKey: apiKey!,
            filename,
          });

          // Auto-extract final frame JPEG into public/assets/frames/{takeId}_last.jpg
          let extractedLastFrame: string | null = null;
          try {
            extractedLastFrame = await extractLastFrameToPublicFrames({
              videoPath: publicVideoPath,
              frameName: take.id,
            });
          } catch {
            // Non-fatal if FFmpeg isn't on PATH; Stage 3 <canvas> auto-extracts on load
          }

          const actualCost =
            typeof payload.usage?.cost === "number" &&
            Number.isFinite(payload.usage.cost) &&
            payload.usage.cost >= 0
              ? Number(payload.usage.cost.toFixed(6))
              : Number((take.costUsd ?? 0).toFixed(4));

          // Commit actual cost to SQLite Session Spend Cap
          commitSessionSpend(actualCost);
          newlyAddedCost += actualCost;

          db.update(clipTakes)
            .set({
              videoPath: publicVideoPath,
              lastFramePath: extractedLastFrame,
              costUsd: actualCost,
              jobStatus: "completed",
              errorMessage: null,
            })
            .where(eq(clipTakes.id, take.id))
            .run();

          if (take.externalJobId) {
            db.update(jobs)
              .set({ status: "completed", errorMessage: null })
              .where(eq(jobs.providerJobId, take.externalJobId))
              .run();
          }

          newlyCompletedTake = {
            videoPath: publicVideoPath,
            lastFramePath: extractedLastFrame,
            costUsd: actualCost,
          };
        } catch (dlErr) {
          const dlMsg =
            dlErr instanceof Error
              ? dlErr.message
              : "Failed to save completed OpenRouter video locally.";
          db.update(clipTakes)
            .set({ jobStatus: "failed", errorMessage: dlMsg })
            .where(eq(clipTakes.id, take.id))
            .run();
          latestFailureMessage = dlMsg;
        }
      }
    }

    // Recompute clip aggregate status
    const refreshedTakes = db
      .select()
      .from(clipTakes)
      .where(eq(clipTakes.clipId, clip.id))
      .all()
      .sort((a, b) => a.takeNumber - b.takeNumber);

    const stillPolling = refreshedTakes.some(
      (t) => t.jobStatus === "pending" || t.jobStatus === "in_progress"
    );

    if (newlyCompletedTake) {
      db.update(clips)
        .set({
          localVideoPath: newlyCompletedTake.videoPath,
          lastFramePath: newlyCompletedTake.lastFramePath ?? clip.lastFramePath,
          status: stillPolling ? "generating" : "passed",
          errorMessage: null,
          actualCostUsd: Number(
            ((clip.actualCostUsd ?? 0) + newlyAddedCost).toFixed(4)
          ),
        })
        .where(eq(clips.id, clip.id))
        .run();

      // Auto-link extracted last frame to the immediate next clip if chained
      if (newlyCompletedTake.lastFramePath) {
        const epClips = db
          .select()
          .from(clips)
          .where(eq(clips.episodeId, clip.episodeId))
          .all()
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        const idx = epClips.findIndex((c) => c.id === clip.id);
        const nextClip = idx >= 0 ? epClips[idx + 1] : null;
        if (nextClip && nextClip.continuityMode === "last_frame_continuation") {
          db.update(clips)
            .set({ startFramePath: newlyCompletedTake.lastFramePath })
            .where(eq(clips.id, nextClip.id))
            .run();
        }
      }
    } else if (!stillPolling) {
      if (latestFailureMessage) {
        db.update(clips)
          .set({
            status: clip.localVideoPath ? "passed" : "failed",
            errorMessage: latestFailureMessage,
          })
          .where(eq(clips.id, clip.id))
          .run();
      } else {
        db.update(clips)
          .set({
            status: clip.localVideoPath ? "passed" : "draft",
          })
          .where(eq(clips.id, clip.id))
          .run();
      }
    }

    const updatedClip = db
      .select()
      .from(clips)
      .where(eq(clips.id, clip.id))
      .get();

    return NextResponse.json({
      ok: true,
      polling: stillPolling,
      rateLimited,
      retryAfterSec,
      status: updatedClip?.status ?? clip.status,
      errorMessage: updatedClip?.errorMessage ?? latestFailureMessage,
      clip: updatedClip,
      takes: refreshedTakes,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to poll OpenRouter video status";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
