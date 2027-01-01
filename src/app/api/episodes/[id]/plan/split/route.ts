import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db, getSqliteClient } from "@/db";
import { assets, clips, clipTakes, episodes, projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import type { QueueTier } from "@/lib/adapters/types";
import {
  loadAuthoritativeEpisodeScreenplay,
  planAuthoritativeScreenplayClips,
  type ScreenplayRevisionRequest,
} from "@/lib/narrative/stage3-screenplay-bridge";
import type { DialogueReconstructionReport } from "@/lib/narrative/screenplay-handoff";
import { estimateVideoCostUsd } from "@/lib/pricing";
import {
  clampOpenRouterDuration,
  getOpenRouterVideoCapabilities,
  isOpenRouterVideoModelId,
  sanitizeOpenRouterResolution,
} from "@/lib/openrouter-video-models";
import {
  STAGE3_JSON_SYSTEM_PROMPT,
  tryParseStage3Json,
} from "@/lib/prompts/stage-3-planning";
import { getStudioSettings } from "@/lib/spend-guard";
import { type ClipSizingMode, parseProjectMeta } from "@/types/studio";

interface SplitClipPlan {
  title: string;
  durationSec: number;
  storyBeat: string;
  scriptDirection: string;
  dialogueLines: string;
  locationAssetId: string | null;
  attachedAssetIds: string[];
  continuityMode: "r2v" | "last_frame_continuation" | "i2v_start_frame";
  screenplayArtifactId?: string | null;
  screenplaySceneId?: string | null;
  screenplayBlockIds?: string[] | null;
  dialogueFragments?: unknown[] | null;
}

function deriveFallbackEpisodeRuntimeSec(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  if (words <= 0) return 52;
  const quoted = text.match(/["“”][^"“”]+["“”]/g) ?? [];
  const quotedWords = quoted
    .join(" ")
    .replace(/["“”]/g, "")
    .split(/\s+/)
    .filter(Boolean).length;
  const spokenWords =
    quotedWords > 0
      ? quotedWords + Math.round(Math.max(0, words - quotedWords) * 0.18)
      : Math.round(words * 0.42);
  return Math.max(30, Math.min(120, Math.round(spokenWords / 2.2 + 16)));
}

function buildFallbackSplit(params: {
  episodeTitle: string;
  scriptText: string;
  estimatedRuntimeSec: number;
  minClipSec: number;
  maxClipSec: number;
  defaultLocationId: string | null;
  characterIds: string[];
  propIds: string[];
}): SplitClipPlan[] {
  const targetTotal = Math.max(24, Math.min(140, params.estimatedRuntimeSec));
  const avgSec = Math.min(params.maxClipSec, Math.max(7, Math.round((params.minClipSec + params.maxClipSec) / 2)));
  const targetCount = Math.max(
    3,
    Math.min(10, Math.round(targetTotal / avgSec))
  );

  const sentences = params.scriptText
    .replace(/^#+\s*/gm, "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 8);

  const beatNames = [
    "Opening Visual Hook",
    "Spatial Grounding & Tension",
    "Rising Exchange",
    "Escalating Confrontation",
    "Turning Point Reveal",
    "Emotional Counter-Beat",
    "Pressure Peak",
    "Decisive Shift",
    "Final Reckoning",
    "Silent Cliffhanger Cut",
  ];

  const chosenNames: string[] = [];
  for (let i = 0; i < targetCount; i++) {
    if (i === targetCount - 1) {
      chosenNames.push("Silent Cliffhanger Cut");
    } else {
      chosenNames.push(beatNames[i] ?? `Dramatic Beat ${i + 1}`);
    }
  }

  // Distribute variable beat-sized durations summing closely to targetTotal
  const weights = chosenNames.map((_, idx) => {
    if (idx === 0) return 0.9; // crisp hook
    if (idx === chosenNames.length - 1) return 0.8; // tight cliffhanger + ECU hold
    return idx % 2 === 1 ? 1.15 : 1.0;
  });
  const weightSum = weights.reduce((s, w) => s + w, 0);

  const perClip = Math.max(1, Math.ceil(sentences.length / targetCount));
  const coreChars = params.characterIds.slice(0, 2);
  const heroProp = params.propIds[0];

  return chosenNames.map((beatTitle, idx) => {
    const chunk =
      sentences.slice(idx * perClip, (idx + 1) * perClip).join(" ") ||
      `${params.episodeTitle} — ${beatTitle}`;
    const rawSec = Math.round((targetTotal * weights[idx]) / weightSum);
    const durationSec = Math.min(
      params.maxClipSec,
      Math.max(params.minClipSec, rawSec)
    );
    const attached = [
      ...coreChars,
      ...(heroProp && idx >= 1 && idx <= targetCount - 2 ? [heroProp] : []),
    ].slice(0, 3);

    return {
      title: beatTitle,
      durationSec,
      storyBeat: chunk.slice(0, 280),
      scriptDirection: "",
      dialogueLines: "",
      locationAssetId: params.defaultLocationId,
      attachedAssetIds: attached,
      continuityMode: idx === 0 ? "r2v" : "last_frame_continuation",
    };
  });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: episodeId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      model?: string;
      clipSizingMode?: ClipSizingMode;
      targetClipDurationSec?: 10 | 15;
      abortReset?: boolean;
    };

    const episode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episodeId))
      .get();

    if (!episode) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    // Handle clean Pause / AbortController reset
    if (body.abortReset) {
      const existingClips = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, episode.id))
        .all();
      const restoredStatus =
        existingClips.length > 0 &&
        existingClips.every((c) => (c.compiledPrompt || "").trim().length > 20)
          ? "planned"
          : "not_planned";

      db.update(episodes)
        .set({ planStatus: restoredStatus })
        .where(eq(episodes.id, episode.id))
        .run();

      return NextResponse.json({ ok: true, planStatus: restoredStatus });
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, episode.projectId))
      .get();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const clipSizingMode: ClipSizingMode =
      body.clipSizingMode === "max_10s" ||
      body.clipSizingMode === "max_15s" ||
      body.clipSizingMode === "beat_sized"
        ? body.clipSizingMode
        : body.targetClipDurationSec === 15
          ? "max_15s"
          : (episode.clipSizingMode as ClipSizingMode) || "beat_sized";

    const settings = getStudioSettings();
    const activeProvider =
      settings.videoProvider === "tein" ? "tein" : "openrouter";
    const defaultVideoModel =
      activeProvider === "openrouter"
        ? isOpenRouterVideoModelId(settings.openrouterVideoModel)
          ? settings.openrouterVideoModel
          : "meta/muse-video-2"
        : project.defaultVideoModel || "seedance_2_5";

    const openRouterCaps =
      activeProvider === "openrouter" && isOpenRouterVideoModelId(defaultVideoModel)
        ? (await getOpenRouterVideoCapabilities())[defaultVideoModel]
        : null;
    const modelMinDur = openRouterCaps
      ? Math.min(...openRouterCaps.supportedDurations)
      : 4;
    const modelMaxDur = openRouterCaps
      ? Math.max(...openRouterCaps.supportedDurations)
      : 15;

    const minClipSec = Math.max(5, modelMinDur);
    const maxClipSec = Math.min(
      modelMaxDur,
      clipSizingMode === "max_10s" ? 10 : 15
    );
    const estimatedRuntimeSec =
      typeof episode.estimatedRuntimeSec === "number" &&
      episode.estimatedRuntimeSec >= 15
        ? episode.estimatedRuntimeSec
        : deriveFallbackEpisodeRuntimeSec(
            episode.scriptMd || episode.synopsis || project.sourceText || ""
          );

    const chosenModel = body.model || "z-ai/glm-5.3:free";

    // Transition Episode to State B: splitting
    db.update(episodes)
      .set({
        planStatus: "splitting",
        clipSizingMode,
        targetClipDurationSec: maxClipSec === 10 ? 10 : 15,
        estimatedRuntimeSec,
      })
      .where(eq(episodes.id, episode.id))
      .run();

    const projectMeta = parseProjectMeta(project.paletteJson);
    const allAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();

    const primaryAssets = allAssets.filter(
      (a) =>
        a.type !== "character_variant" &&
        !projectMeta.assetMeta?.[a.id]?.parentAssetId
    );
    const locationAssets = primaryAssets.filter(
      (a) => a.type === "location_plate"
    );
    const characterAssets = primaryAssets.filter(
      (a) => a.type === "character_sheet" || a.type === "animal_sheet"
    );
    const propAssets = primaryAssets.filter((a) => a.type === "prop_sheet");

    const validAssetIds = new Set(primaryAssets.map((a) => a.id));
    const validLocationIds = new Set(locationAssets.map((a) => a.id));
    const defaultLocationId = locationAssets[0]?.id ?? null;

    // =========================================================================
    // SLICE 6: Authoritative Pass 4 Screenplay Integration (when Gate B approved)
    // Legacy episodes without an approved Pass 4 artifact seamlessly fall through.
    // =========================================================================
    const authoritativeScreenplay = loadAuthoritativeEpisodeScreenplay(
      getSqliteClient(),
      {
        projectId: project.id,
        episodeNumber: episode.episodeNumber,
        continuityLedgerJson: episode.continuityLedgerJson,
      }
    );

    if (authoritativeScreenplay) {
      const authResult = await planAuthoritativeScreenplayClips({
        authoritative: authoritativeScreenplay,
        projectTitle: project.title,
        locationAssets,
        characterAssets,
        propAssets,
        minClipSec,
        maxClipSec,
        clampDuration: openRouterCaps
          ? (sec: number) => clampOpenRouterDuration(openRouterCaps, sec)
          : undefined,
        modelSlug: chosenModel,
      });

      const latestEp = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, episode.id))
        .get();
      if (latestEp?.planStatus !== "splitting") {
        return NextResponse.json({
          ok: false,
          aborted: true,
          planStatus: latestEp?.planStatus ?? "not_planned",
        });
      }

      const oldClips = db
        .select()
        .from(clips)
        .where(eq(clips.episodeId, episode.id))
        .all();
      for (const oc of oldClips) {
        db.delete(clipTakes).where(eq(clipTakes.clipId, oc.id)).run();
      }
      db.delete(clips).where(eq(clips.episodeId, episode.id)).run();

      const defaultQueueTier = (settings.defaultQueueTier as QueueTier) || "vip";
      const defaultResolution =
        activeProvider === "openrouter"
          ? sanitizeOpenRouterResolution(
              defaultVideoModel as
                | "meta/muse-video-2"
                | "alibaba/happywan"
                | "alibaba/wan-3.0",
              settings.defaultVideoResolution
            )
          : "720p";
      const clipAspectRatio =
        project.defaultAspectRatio === "Auto"
          ? "9:16"
          : project.defaultAspectRatio || "9:16";

      const insertedClips = [];
      for (let idx = 0; idx < authResult.clips.length; idx++) {
        const plan = authResult.clips[idx];
        const clipId = `clip_${crypto.randomUUID().slice(0, 8)}`;
        const clipNumber = `${episode.episodeNumber}.${idx + 1}`;
        const loc = plan.locationAssetId
          ? locationAssets.find((l) => l.id === plan.locationAssetId)
          : null;
        const boundAssetIds = [
          ...(plan.locationAssetId ? [plan.locationAssetId] : []),
          ...plan.attachedAssetIds,
        ].slice(0, 4);
        const { costUsd } = estimateVideoCostUsd({
          model: defaultVideoModel,
          queueTier: defaultQueueTier,
          durationSec: plan.durationSec,
          resolution: defaultResolution,
        });
        const routerMode =
          plan.continuityMode === "last_frame_continuation"
            ? "CONT"
            : plan.continuityMode === "i2v_start_frame"
              ? "I2V"
              : "R2V";
        const worldSideLock = loc
          ? `Left: ${loc.landmarkLeft || "left architectural anchor"} | Right: ${loc.landmarkRight || "right architectural anchor"}`
          : "";

        db.insert(clips)
          .values({
            id: clipId,
            episodeId: episode.id,
            sceneCode: clipNumber,
            clipNumber,
            title: plan.title,
            storyBeat: plan.storyBeat,
            scriptDirection: plan.scriptDirection || "",
            dialogueLines: plan.dialogueLines,
            locationAssetId: plan.locationAssetId,
            routerMode,
            continuityMode: plan.continuityMode,
            provider: activeProvider,
            videoModel: defaultVideoModel,
            resolution: defaultResolution,
            queueTier: defaultQueueTier,
            aspectRatio: clipAspectRatio,
            durationSec: plan.durationSec,
            sortOrder: idx,
            worldSideLock,
            attachmentAssetIdsJson: JSON.stringify(boundAssetIds),
            inactiveAssetIdsJson: JSON.stringify([]),
            startFramePath: null,
            compiledPrompt: "",
            status: "draft",
            localVideoPath: null,
            lastFramePath: null,
            estimatedCostUsd: costUsd,
            actualCostUsd: 0,
            screenplayArtifactId: plan.screenplayArtifactId,
            screenplaySceneId: plan.screenplaySceneId,
            screenplayBlockIdsJson: JSON.stringify(plan.screenplayBlockIds),
            dialogueFragmentsJson: JSON.stringify(plan.dialogueFragments),
          })
          .run();

        const row = db.select().from(clips).where(eq(clips.id, clipId)).get();
        if (row) insertedClips.push(row);
      }

      db.update(episodes)
        .set({
          planStatus: "writing_prompts",
          clipSizingMode,
          targetClipDurationSec: maxClipSec === 10 ? 10 : 15,
        })
        .where(eq(episodes.id, episode.id))
        .run();

      const updatedEpisode = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, episode.id))
        .get();

      return NextResponse.json({
        ok: true,
        mode: "authoritative_screenplay",
        screenplayArtifactId: authResult.screenplayArtifactId,
        reconstructionReport: authResult.reconstructionReport satisfies DialogueReconstructionReport,
        runtimeReconciliation: authResult.runtimeReconciliation,
        revisionRequests: authResult.revisionRequests satisfies ScreenplayRevisionRequest[],
        usedLlmGrouping: authResult.usedLlmGrouping,
        episode: updatedEpisode,
        clips: insertedClips,
      });
    }

    const assetCatalogJson = JSON.stringify(
      {
        locations: locationAssets.map((l) => ({
          id: l.id,
          name: l.label,
          summary: l.actingProfile || "",
          leftLandmark: l.landmarkLeft || "",
          rightLandmark: l.landmarkRight || "",
        })),
        characters: characterAssets.map((c) => ({
          id: c.id,
          name: c.label,
          summary: c.actingProfile || "",
          voice: c.lockedVoice || "",
        })),
        props: propAssets.map((p) => ({
          id: p.id,
          name: p.label,
          summary: p.actingProfile || "",
        })),
      },
      null,
      2
    );

    const sizingLabel =
      clipSizingMode === "max_10s"
        ? `Max 10s (variable beat-sized clips capped at ${maxClipSec}s for snappier cutting)`
        : clipSizingMode === "max_15s"
          ? `Max 15s (variable beat-sized clips capped at ${maxClipSec}s for longer continuous takes)`
          : `Auto (Beat-Sized — variable natural durations between ${minClipSec}s and ${maxClipSec}s)`;

    const splitPrompt = `Split Episode ${episode.episodeNumber} ("${episode.title}") of "${project.title}" into sequential production clips using HONEST BEAT-DRIVEN VARIABLE CLIP SIZING.

EPISODE DERIVED RUNTIME: ~${estimatedRuntimeSec} seconds (bottom-up from script material; ZERO invented filler).
CLIP SIZING MODE: ${sizingLabel}.

HARD BEAT-DRIVEN SPLITTING & CONTINUITY RULES:
1. NO ARBITRARY CLIP QUOTA, NO LAZY COLLAPSE:
   - Do NOT invent filler clips to hit a fixed count, and NEVER lazily collapse a multi-beat episode (e.g., 45s) into 1–2 rushed clips.
   - Determine clip count naturally from the episode's ~${estimatedRuntimeSec}s runtime and real shot cuts (location shifts, reaction turnarounds, prop reveals, dialogue exchanges):
     * A tight 40–48s episode typically splits into 4–5 variable clips (e.g., 8s + 10s + 12s + 8s + 6s = 44s).
     * A 60–75s episode typically splits into 5–7 variable clips.
     * A 90–115s episode typically splits into 7–10 variable clips.
2. PER-CLIP HONEST SPEECH & ACTION MATH (MANDATORY):
   - Give EVERY clip its own honest integer "durationSec" inside [${minClipSec}, ${maxClipSec}] (vary durations naturally — do NOT make every clip the same length!).
   - Enforce speech density on every clip: (clipSpokenWords / 2.2) + clipPhysicalActionSec + 1.0s_cut_buffer <= clip.durationSec.
   - NEVER pack 25+ spoken words into a 6s clip, and NEVER stretch a single 4-word reaction beat into a 15s clip.
   - Keep the total sum of all clips' "durationSec" within ±10% of ${estimatedRuntimeSec}s.
3. FINAL CLIFFHANGER CLIP SIZING:
   - Size the final clip tightly around the concluding reversal plus the mandatory 1.5–3.5s silent ECU reaction hold and hard cut to black (e.g., 6s–10s), keeping the ending sharp and crisp.
4. For each clip output:
   - "title": crisp 3–6 word dramatic shot title (e.g., "Who Signed the Summons?")
   - "durationSec": integer seconds between ${minClipSec} and ${maxClipSec}
   - "storyBeat": concrete physical visual action happening on screen during this beat
   - "scriptDirection": copy/preserve any explicit author-written acting beats, facial reactions, physical gestures, outbursts, or vocal delivery instructions from the source manuscript VERBATIM into "scriptDirection" (leave "" when the manuscript only gives bare dialogue or plot action)
   - "dialogueLines": exact spoken lines (or "" if silent visual beat), honestly fitting inside "durationSec" at ~2.2 words/sec
   - "locationAssetId": ONE valid Location ID from the catalog below (or null if none exist)
   - "attachedAssetIds": ONLY the Character and Prop IDs visibly present in THIS specific shot (max 3 items so total refs with location never exceed 4)
   - "continuityMode": "r2v" for Clip 1 OR any cut to a different location/time; "last_frame_continuation" when staying continuously inside the exact same location and moment from the previous clip.
5. Also provide a 1-sentence "episodeSynopsis" summarizing this episode's dramatic arc.

EXACT JSON SCHEMA:
{
  "episodeSynopsis": "Concise 1-sentence dramatic summary of the episode.",
  "clips": [
    {
      "title": "Who Signed the Summons?",
      "durationSec": 8,
      "storyBeat": "Concrete on-screen action beat...",
      "scriptDirection": "Exact author-written acting/gesture/vocal note from manuscript, or empty string if none",
      "dialogueLines": "Character: Short natural line.",
      "locationAssetId": "asset_xxxx",
      "attachedAssetIds": ["asset_yyyy"],
      "continuityMode": "r2v"
    }
  ]
}

STAGE 2 READY ASSET CATALOG:
${assetCatalogJson}

EPISODE ${episode.episodeNumber} SCRIPT / SPINE:
${(episode.scriptMd || "").slice(0, 5000)}

STAGE 1 AUDIT & EPISODE MAP:
${(project.auditMd || "").slice(0, 4500)}

MANUSCRIPT EXCERPT:
${(project.sourceText || "").slice(0, 6500)}`;

    let plannedClips: SplitClipPlan[] = [];
    let extractedSynopsis = episode.synopsis || "";

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const aiRes = await chatWithCoDirector({
          model: chosenModel,
          systemPromptOverride: STAGE3_JSON_SYSTEM_PROMPT,
          temperature: 0.2,
          jsonMode: true,
          messages: [
            {
              role: "user",
              content:
                attempt === 0
                  ? splitPrompt
                  : `${splitPrompt}\n\nIMPORTANT: Return ONLY raw valid JSON with 4 to 8 clips inside the "clips" array.`,
            },
          ],
        });

        if (!aiRes.liveApiUsed || !aiRes.reply) break;

        const parsed = tryParseStage3Json(aiRes.reply);
        if (!parsed) continue;

        if (
          typeof parsed.episodeSynopsis === "string" &&
          parsed.episodeSynopsis.trim()
        ) {
          extractedSynopsis = parsed.episodeSynopsis.trim();
        }

        const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];
        const minAcceptableClips = estimatedRuntimeSec < 32 ? 2 : 3;
        if (rawClips.length >= minAcceptableClips) {
          const normalized: SplitClipPlan[] = [];
          let prevLocId: string | null = null;

          for (let i = 0; i < Math.min(12, rawClips.length); i++) {
            const raw = rawClips[i] as Record<string, unknown>;
            const rawLoc =
              typeof raw.locationAssetId === "string" &&
              validLocationIds.has(raw.locationAssetId)
                ? raw.locationAssetId
                : defaultLocationId;

            const rawAttached = Array.isArray(raw.attachedAssetIds)
              ? raw.attachedAssetIds
                  .filter(
                    (id): id is string =>
                      typeof id === "string" &&
                      validAssetIds.has(id) &&
                      id !== rawLoc
                  )
                  .slice(0, rawLoc ? 3 : 4)
              : [];

            const rawCont =
              raw.continuityMode === "last_frame_continuation"
                ? "last_frame_continuation"
                : "r2v";
            // Enforce rule: Clip 1 or a location change is always 'r2v'
            const continuityMode: "r2v" | "last_frame_continuation" =
              i === 0 || (rawLoc && prevLocId && rawLoc !== prevLocId)
                ? "r2v"
                : rawCont;

            const dialogueLines =
              typeof raw.dialogueLines === "string"
                ? raw.dialogueLines.trim()
                : "";
            const spokenWordCount = dialogueLines
              ? dialogueLines.split(/\s+/).filter(Boolean).length
              : 0;
            const minSpeechSec =
              spokenWordCount > 0 ? Math.ceil(spokenWordCount / 2.2 + 2.0) : minClipSec;

            const rawDur = Number(raw.durationSec);
            let durationSec = Number.isFinite(rawDur) && rawDur > 0
              ? Math.round(rawDur)
              : Math.min(maxClipSec, Math.max(minClipSec, minSpeechSec));
            // Respect speech density floor and sizing ceiling
            durationSec = Math.max(minClipSec, Math.min(maxClipSec, Math.max(durationSec, Math.min(maxClipSec, minSpeechSec))));
            if (openRouterCaps) {
              durationSec = clampOpenRouterDuration(openRouterCaps, durationSec);
              durationSec = Math.min(maxClipSec, Math.max(minClipSec, durationSec));
            }

            normalized.push({
              title:
                typeof raw.title === "string" && raw.title.trim()
                  ? raw.title.trim().slice(0, 80)
                  : `Shot ${episode.episodeNumber}.${i + 1}`,
              durationSec,
              storyBeat:
                typeof raw.storyBeat === "string" && raw.storyBeat.trim()
                  ? raw.storyBeat.trim()
                  : `Dramatic beat ${i + 1} of ${episode.title}`,
              scriptDirection:
                typeof raw.scriptDirection === "string"
                  ? raw.scriptDirection.trim()
                  : typeof raw.script_direction === "string"
                    ? raw.script_direction.trim()
                    : "",
              dialogueLines,
              locationAssetId: rawLoc,
              attachedAssetIds: rawAttached,
              continuityMode,
            });

            prevLocId = rawLoc;
          }

          plannedClips = normalized;
          break;
        }
      } catch {
        // Retry once, then fall back cleanly
      }
    }

    // Guarantee beat-sized clips even if offline or model returned too few clips
    if (plannedClips.length < (estimatedRuntimeSec < 32 ? 2 : 3)) {
      plannedClips = buildFallbackSplit({
        episodeTitle: episode.title,
        scriptText:
          episode.scriptMd || project.auditMd || project.sourceText || "",
        estimatedRuntimeSec,
        minClipSec,
        maxClipSec,
        defaultLocationId,
        characterIds: characterAssets.map((c) => c.id),
        propIds: propAssets.map((p) => p.id),
      });
    }

    // Check if episode was paused/aborted while in flight before persisting
    const latestEp = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episode.id))
      .get();
    if (latestEp?.planStatus !== "splitting") {
      return NextResponse.json({
        ok: false,
        aborted: true,
        planStatus: latestEp?.planStatus ?? "not_planned",
      });
    }

    // Replace existing clips & takes for this episode cleanly
    const oldClips = db
      .select()
      .from(clips)
      .where(eq(clips.episodeId, episode.id))
      .all();
    for (const oc of oldClips) {
      db.delete(clipTakes).where(eq(clipTakes.clipId, oc.id)).run();
    }
    db.delete(clips).where(eq(clips.episodeId, episode.id)).run();

    const defaultQueueTier = (settings.defaultQueueTier as QueueTier) || "vip";
    const defaultResolution =
      activeProvider === "openrouter"
        ? sanitizeOpenRouterResolution(
            defaultVideoModel as
              | "meta/muse-video-2"
              | "alibaba/happywan"
              | "alibaba/wan-3.0",
            settings.defaultVideoResolution
          )
        : "720p";
    const clipAspectRatio =
      project.defaultAspectRatio === "Auto"
        ? "9:16"
        : project.defaultAspectRatio || "9:16";

    const insertedClips = [];

    for (let idx = 0; idx < plannedClips.length; idx++) {
      const plan = plannedClips[idx];
      const clipId = `clip_${crypto.randomUUID().slice(0, 8)}`;
      const clipNumber = `${episode.episodeNumber}.${idx + 1}`;
      const loc = plan.locationAssetId
        ? locationAssets.find((l) => l.id === plan.locationAssetId)
        : null;

      // Bound assets array: location first (if any), followed by attached characters & props (max 4 total)
      const boundAssetIds = [
        ...(plan.locationAssetId ? [plan.locationAssetId] : []),
        ...plan.attachedAssetIds,
      ].slice(0, 4);

      const { costUsd } = estimateVideoCostUsd({
        model: defaultVideoModel,
        queueTier: defaultQueueTier,
        durationSec: plan.durationSec,
        resolution: defaultResolution,
      });

      const routerMode =
        plan.continuityMode === "last_frame_continuation" ? "CONT" : "R2V";

      const worldSideLock = loc
        ? `Left: ${loc.landmarkLeft || "left architectural anchor"} | Right: ${loc.landmarkRight || "right architectural anchor"}`
        : "";

      db.insert(clips)
        .values({
          id: clipId,
          episodeId: episode.id,
          sceneCode: clipNumber,
          clipNumber,
          title: plan.title,
          storyBeat: plan.storyBeat,
          scriptDirection: plan.scriptDirection || "",
          dialogueLines: plan.dialogueLines,
          locationAssetId: plan.locationAssetId,
          routerMode,
          continuityMode: plan.continuityMode,
          provider: activeProvider,
          videoModel: defaultVideoModel,
          resolution: defaultResolution,
          queueTier: defaultQueueTier,
          aspectRatio: clipAspectRatio,
          durationSec: plan.durationSec,
          sortOrder: idx,
          worldSideLock,
          attachmentAssetIdsJson: JSON.stringify(boundAssetIds),
          inactiveAssetIdsJson: JSON.stringify([]),
          startFramePath: null,
          compiledPrompt: "",
          status: "draft",
          localVideoPath: null,
          lastFramePath: null,
          estimatedCostUsd: costUsd,
          actualCostUsd: 0,
        })
        .run();

      const row = db.select().from(clips).where(eq(clips.id, clipId)).get();
      if (row) insertedClips.push(row);
    }

    const finalSynopsis =
      extractedSynopsis ||
      episode.synopsis ||
      (episode.scriptMd || "")
        .replace(/^#+\s*[^\n]+\n*/m, "")
        .trim()
        .slice(0, 220);

    db.update(episodes)
      .set({
        planStatus: "writing_prompts",
        synopsis: finalSynopsis,
        clipSizingMode,
        targetClipDurationSec: maxClipSec === 10 ? 10 : 15,
      })
      .where(eq(episodes.id, episode.id))
      .run();

    const updatedEpisode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episode.id))
      .get();

    return NextResponse.json({
      ok: true,
      episode: updatedEpisode,
      clips: insertedClips,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to split episode into clips";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
