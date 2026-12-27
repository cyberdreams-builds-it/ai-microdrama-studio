import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, clips, episodes, projects } from "@/db/schema";
import type { QueueTier } from "@/lib/adapters/types";
import { estimateVideoCostUsd } from "@/lib/spend-guard";
import { getStudioSettings } from "@/lib/spend-guard";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as { episodeId: string };
    if (!body.episodeId) {
      return NextResponse.json(
        { error: "episodeId is required" },
        { status: 400 }
      );
    }

    const ep = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, body.episodeId))
      .get();

    if (!ep) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, ep.projectId))
      .get()!;

    const settings = getStudioSettings();
    const projectAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();

    const leads = projectAssets.filter(
      (a) => a.type === "character_sheet" || a.type === "animal_sheet"
    );
    const loc = projectAssets.find((a) => a.type === "location_plate");
    const prop = projectAssets.find((a) => a.type === "prop_sheet");

    const leadA = leads[0];
    const leadB = leads[1] ?? leads[0];

    const worldSideLock = [
      leadA
        ? `${leadA.label}=Left(${loc?.landmarkLeft?.slice(0, 28) || "Left Anchor"})`
        : "Lead A=Left",
      leadB && leadB.id !== leadA?.id
        ? `${leadB.label}=Right(${loc?.landmarkRight?.slice(0, 28) || "Right Anchor"})`
        : "Opposite=Right",
    ].join(" | ");

    const rawScript = (ep.scriptMd || project.sourceText || "").trim();
    const beats = rawScript
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter((b) => b.length > 10 && !b.startsWith("###"));

    const planTemplates: {
      code: string;
      mode: "R2V" | "CONT" | "I2V";
      dur: number;
      beat: string;
      refs: string[];
    }[] = [
      {
        code: "1",
        mode: "R2V",
        dur: 14,
        beat:
          beats[0] ||
          "Cold-open establishing confrontation anchoring both leads against opposing left/right landmarks.",
        refs: [leadA?.id, leadB?.id, loc?.id].filter(Boolean) as string[],
      },
      {
        code: "2a",
        mode: "CONT",
        dur: 14,
        beat:
          beats[1] ||
          "Direct seamless continuation escalating dialogue tension with 1.0s silent mouth-closed hold before cut.",
        refs: [leadA?.id, leadB?.id, loc?.id].filter(Boolean) as string[],
      },
      {
        code: "2b",
        mode: "I2V",
        dur: 10,
        beat:
          beats[2] ||
          `Tactile turning-point insert highlighting ${prop?.label || "hero prop"} with explicit handedness lock.`,
        refs: [leadA?.id, prop?.id, loc?.id].filter(Boolean) as string[],
      },
      {
        code: "3",
        mode: "R2V",
        dur: 8,
        beat:
          beats[3] ||
          "ZERO DIALOGUE — COMPLETELY SILENT SHOT. Extreme cliffhanger reaction close-up holding 2.0s before hard cut to black.",
        refs: [leadB?.id || leadA?.id, loc?.id].filter(Boolean) as string[],
      },
    ];

    const existingClips = db
      .select()
      .from(clips)
      .where(eq(clips.episodeId, ep.id))
      .all();

    const queueTier = (settings.defaultQueueTier as QueueTier) || "vip";
    const createdClips = [];

    for (const tpl of planTemplates) {
      const code =
        existingClips.length > 0
          ? `${existingClips.length + createdClips.length + 1}`
          : tpl.code;
      const id = `clip_${crypto.randomUUID().slice(0, 8)}`;
      const uniqueRefs = Array.from(new Set(tpl.refs));
      const refLabels = uniqueRefs
        .map((rid) => projectAssets.find((a) => a.id === rid)?.label)
        .filter(Boolean);

      const { costUsd } = estimateVideoCostUsd({
        model: project.defaultVideoModel,
        queueTier,
        durationSec: tpl.dur,
        resolution: "480p",
      });

      const compiledPrompt = `ATTACHMENT MANIFEST: ${refLabels.join(" | ") || "Active Visual Bible Sheets"}
SETTINGS: ${project.defaultVideoModel} (${queueTier.toUpperCase()}) | ${tpl.mode} | ${project.defaultAspectRatio} | ${tpl.dur}s | 480p Draft -> 1080p Master

SCENE CONTEXT & ACTIVE REFERENCES: ${loc ? `Location matches ${loc.label} exactly (LEFT: ${loc.landmarkLeft || "Left landmark"}; RIGHT: ${loc.landmarkRight || "Right landmark"}).` : "Scene geography locked to master location plate."} ${worldSideLock}.

PERFORMANCE & ACTION: ${tpl.beat}

CAMERA & LIGHTING: 47° FOV cinema framing, no drift mid-segment, controlled Kelvin separation, live boom-mic on-set acoustics.`;

      db.insert(clips)
        .values({
          id,
          episodeId: ep.id,
          sceneCode: code,
          routerMode: tpl.mode,
          provider: project.defaultVideoModel === "happywan" ? "kie" : "tein",
          videoModel: project.defaultVideoModel,
          queueTier,
          aspectRatio: project.defaultAspectRatio,
          durationSec: tpl.dur,
          worldSideLock,
          attachmentAssetIdsJson: JSON.stringify(uniqueRefs),
          startFramePath: null,
          compiledPrompt,
          status: "draft",
          localVideoPath: null,
          lastFramePath: null,
          estimatedCostUsd: costUsd,
          actualCostUsd: 0,
        })
        .run();

      createdClips.push(id);
    }

    return NextResponse.json({ ok: true, createdCount: createdClips.length });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to plan episode clips";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
