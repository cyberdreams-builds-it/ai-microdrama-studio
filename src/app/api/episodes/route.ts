import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { audioTracks, clips, clipTakes, episodes, projects } from "@/db/schema";
import { mergeContinuityLedgerPreservingScreenplayRef } from "@/lib/narrative/screenplay-ref";
import { parseProjectMeta } from "@/types/studio";

function renumberProjectEpisodes(projectId: string) {
  const all = db
    .select()
    .from(episodes)
    .where(eq(episodes.projectId, projectId))
    .all()
    .sort((a, b) => a.episodeNumber - b.episodeNumber);

  all.forEach((ep, idx) => {
    const nextNumber = idx + 1;
    if (ep.episodeNumber !== nextNumber) {
      db.update(episodes)
        .set({ episodeNumber: nextNumber })
        .where(eq(episodes.id, ep.id))
        .run();
    }
  });

  // Sync checklist episodeCount in project meta
  const project = db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .get();
  if (project) {
    const meta = parseProjectMeta(project.paletteJson);
    if (meta.checklist) {
      meta.checklist = {
        ...meta.checklist,
        episodeCount: all.length,
      };
      db.update(projects)
        .set({ paletteJson: JSON.stringify(meta) })
        .where(eq(projects.id, projectId))
        .run();
    }
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId: string;
      episodeNumber?: number;
      title?: string;
    };

    if (!body.projectId) {
      return NextResponse.json(
        { error: "projectId is required" },
        { status: 400 }
      );
    }

    const existing = db
      .select()
      .from(episodes)
      .where(eq(episodes.projectId, body.projectId))
      .all();

    const nextNum =
      body.episodeNumber ??
      (existing.reduce((m, e) => Math.max(m, e.episodeNumber), 0) + 1);

    const id = `ep_${crypto.randomUUID().slice(0, 8)}`;
    db.insert(episodes)
      .values({
        id,
        projectId: body.projectId,
        episodeNumber: nextNum,
        title: body.title?.trim() || `Episode ${nextNum}`,
        scriptMd: "",
        continuityLedgerJson: JSON.stringify({
          timeOfDay: "Continuous",
          characters: [],
        }),
      })
      .run();

    renumberProjectEpisodes(body.projectId);

    const created = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, id))
      .get();

    return NextResponse.json({ ok: true, episode: created });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to create episode";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      id: string;
      action?: "split" | "merge_next" | "clear_clips";
      title?: string;
      synopsis?: string;
      planStatus?: "not_planned" | "splitting" | "writing_prompts" | "planned";
      targetClipDurationSec?: number;
      estimatedRuntimeSec?: number | null;
      pacingBasis?: "content_driven" | "manual_override";
      clipSizingMode?: "beat_sized" | "max_10s" | "max_15s";
      scriptMd?: string;
      continuityLedgerJson?: string;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Missing episode id" },
        { status: 400 }
      );
    }

    const current = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, body.id))
      .get();

    if (!current) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    if (body.action === "split") {
      const raw = (current.scriptMd || "").trim();
      const paragraphs = raw
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

      let part1 = raw;
      let part2 = "";

      if (paragraphs.length >= 2) {
        const mid = Math.ceil(paragraphs.length / 2);
        part1 = paragraphs.slice(0, mid).join("\n\n");
        part2 = paragraphs.slice(mid).join("\n\n");
      } else if (raw.length > 0) {
        const midChar = Math.floor(raw.length / 2);
        const splitIdx = raw.indexOf(" ", midChar);
        const cut = splitIdx > 0 ? splitIdx : midChar;
        part1 = raw.slice(0, cut).trim();
        part2 = raw.slice(cut).trim();
      }

      // Bump later episodes by +1 so the new split episode slots right after current
      const siblings = db
        .select()
        .from(episodes)
        .where(eq(episodes.projectId, current.projectId))
        .all()
        .sort((a, b) => b.episodeNumber - a.episodeNumber);

      for (const ep of siblings) {
        if (ep.episodeNumber > current.episodeNumber) {
          db.update(episodes)
            .set({ episodeNumber: ep.episodeNumber + 1 })
            .where(eq(episodes.id, ep.id))
            .run();
        }
      }

      db.update(episodes)
        .set({ scriptMd: part1 })
        .where(eq(episodes.id, current.id))
        .run();

      const newId = `ep_${crypto.randomUUID().slice(0, 8)}`;
      const baseTitle = current.title.replace(/\s*\(Part \d+\)$/i, "");
      db.insert(episodes)
        .values({
          id: newId,
          projectId: current.projectId,
          episodeNumber: current.episodeNumber + 1,
          title: `${baseTitle} (Part 2)`,
          scriptMd: part2,
          continuityLedgerJson:
            current.continuityLedgerJson ||
            JSON.stringify({ timeOfDay: "Continuous", characters: [] }),
        })
        .run();

      renumberProjectEpisodes(current.projectId);

      const created = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, newId))
        .get();
      return NextResponse.json({ ok: true, episode: created });
    }

    if (body.action === "merge_next") {
      const siblings = db
        .select()
        .from(episodes)
        .where(eq(episodes.projectId, current.projectId))
        .all()
        .sort((a, b) => a.episodeNumber - b.episodeNumber);

      const nextEp = siblings.find(
        (ep) => ep.episodeNumber > current.episodeNumber
      );

      if (!nextEp) {
        return NextResponse.json(
          { error: "No following episode to merge with." },
          { status: 400 }
        );
      }

      const combinedScript = [current.scriptMd?.trim(), nextEp.scriptMd?.trim()]
        .filter(Boolean)
        .join("\n\n");

      const mergedTitle = current.title.replace(/\s*\(Part \d+\)$/i, "");

      db.update(clips)
        .set({ episodeId: current.id })
        .where(eq(clips.episodeId, nextEp.id))
        .run();

      db.update(audioTracks)
        .set({ episodeId: current.id })
        .where(eq(audioTracks.episodeId, nextEp.id))
        .run();

      db.update(episodes)
        .set({ title: mergedTitle, scriptMd: combinedScript })
        .where(eq(episodes.id, current.id))
        .run();

      db.delete(episodes).where(eq(episodes.id, nextEp.id)).run();

      renumberProjectEpisodes(current.projectId);

      const updated = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, current.id))
        .get();
      return NextResponse.json({ ok: true, episode: updated });
    }

    if (body.action === "clear_clips") {
      const epClips = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, current.id))
        .all();
      for (const c of epClips) {
        db.delete(clipTakes).where(eq(clipTakes.clipId, c.id)).run();
      }
      db.delete(clips).where(eq(clips.episodeId, current.id)).run();
      db.update(episodes)
        .set({ planStatus: "not_planned" })
        .where(eq(episodes.id, current.id))
        .run();

      const updated = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, current.id))
        .get();
      return NextResponse.json({ ok: true, episode: updated });
    }

    const updateFields: Record<string, unknown> = {};
    if (body.title !== undefined) updateFields.title = body.title;
    if (body.synopsis !== undefined) updateFields.synopsis = body.synopsis;
    if (body.planStatus !== undefined) updateFields.planStatus = body.planStatus;
    if (body.targetClipDurationSec !== undefined) {
      updateFields.targetClipDurationSec = body.targetClipDurationSec;
    }
    if (body.estimatedRuntimeSec !== undefined) {
      updateFields.estimatedRuntimeSec = body.estimatedRuntimeSec;
    }
    if (body.pacingBasis !== undefined) {
      updateFields.pacingBasis = body.pacingBasis;
    }
    if (body.clipSizingMode !== undefined) {
      updateFields.clipSizingMode = body.clipSizingMode;
    }
    if (body.scriptMd !== undefined) updateFields.scriptMd = body.scriptMd;
    if (body.continuityLedgerJson !== undefined) {
      updateFields.continuityLedgerJson =
        mergeContinuityLedgerPreservingScreenplayRef(
          current.continuityLedgerJson,
          body.continuityLedgerJson
        );
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(episodes)
        .set(updateFields)
        .where(eq(episodes.id, body.id))
        .run();
    }

    const updated = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, body.id))
      .get();

    return NextResponse.json({ ok: true, episode: updated });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to update episode";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
