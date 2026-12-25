import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { episodes } from "@/db/schema";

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
      title?: string;
      scriptMd?: string;
      continuityLedgerJson?: string;
    };

    if (!body.id) {
      return NextResponse.json(
        { error: "Missing episode id" },
        { status: 400 }
      );
    }

    const updateFields: Record<string, unknown> = {};
    if (body.title !== undefined) updateFields.title = body.title;
    if (body.scriptMd !== undefined) updateFields.scriptMd = body.scriptMd;
    if (body.continuityLedgerJson !== undefined) {
      updateFields.continuityLedgerJson = body.continuityLedgerJson;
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
