import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, clips, episodes, projects } from "@/db/schema";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import {
  ensureMandatoryAudioDirective,
  getStage3StyleTokens,
  MANDATORY_AUDIO_DIRECTIVE,
  STAGE3_JSON_SYSTEM_PROMPT,
  tryParseStage3Json,
} from "@/lib/prompts/stage-3-planning";
import {
  parseActingProfileJson,
  parseProjectMeta,
} from "@/types/studio";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id: episodeId } = await context.params;
    const body = (await request.json().catch(() => ({}))) as {
      model?: string;
      clipId?: string;
    };

    const episode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episodeId))
      .get();

    if (!episode) {
      return NextResponse.json({ error: "Episode not found" }, { status: 404 });
    }

    const project = db
      .select()
      .from(projects)
      .where(eq(projects.id, episode.projectId))
      .get();

    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const allEpisodeClips = db
      .select()
      .from(clips)
      .where(eq(clips.episodeId, episode.id))
      .all()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    if (allEpisodeClips.length === 0) {
      return NextResponse.json(
        { error: "No clips exist for this episode yet. Run Split first." },
        { status: 400 }
      );
    }

    const targetClips = body.clipId
      ? allEpisodeClips.filter((c) => c.id === body.clipId)
      : allEpisodeClips;

    if (targetClips.length === 0) {
      return NextResponse.json({ error: "Clip not found" }, { status: 404 });
    }

    const isFullPass = !body.clipId;
    if (isFullPass) {
      db.update(episodes)
        .set({ planStatus: "writing_prompts" })
        .where(eq(episodes.id, episode.id))
        .run();
    }

    const projectMeta = parseProjectMeta(project.paletteJson);
    const styleTokens = getStage3StyleTokens(projectMeta.stylePreset);
    const aspectRatio =
      project.defaultAspectRatio === "Auto"
        ? "9:16"
        : project.defaultAspectRatio || "9:16";

    const projectAssets = db
      .select()
      .from(assets)
      .where(eq(assets.projectId, project.id))
      .all();
    const assetMap = new Map(projectAssets.map((a) => [a.id, a]));

    const clipSpecs = targetClips.map((c) => {
      const boundIds: string[] = (() => {
        try {
          return JSON.parse(c.attachmentAssetIdsJson || "[]");
        } catch {
          return [];
        }
      })();
      const inactiveIds = new Set<string>(
        (() => {
          try {
            return JSON.parse(c.inactiveAssetIdsJson || "[]");
          } catch {
            return [];
          }
        })()
      );
      const activeIds = boundIds.filter((id) => !inactiveIds.has(id));
      const loc = c.locationAssetId
        ? assetMap.get(c.locationAssetId)
        : activeIds
            .map((id) => assetMap.get(id))
            .find((a) => a?.type === "location_plate");

      const chars = activeIds
        .map((id) => assetMap.get(id))
        .filter(
          (a) =>
            a &&
            (a.type === "character_sheet" || a.type === "animal_sheet")
        );
      const props = activeIds
        .map((id) => assetMap.get(id))
        .filter((a) => a && a.type === "prop_sheet");

      const prevClip = allEpisodeClips.find(
        (other) => (other.sortOrder ?? 0) === (c.sortOrder ?? 0) - 1
      );
      const totalEpClips = Math.max(1, allEpisodeClips.length);
      const orderIdx = c.sortOrder ?? 0;
      const spineBeat =
        orderIdx === 0
          ? "Hook"
          : orderIdx === totalEpClips - 1
            ? "Cliffhanger"
            : orderIdx < Math.ceil(totalEpClips / 2)
              ? "Context"
              : "Escalation";

      const dialogueFragments: Array<{
        blockKey?: string;
        speaker?: string;
        text?: string;
      }> = (() => {
        try {
          return JSON.parse(c.dialogueFragmentsJson || "[]");
        } catch {
          return [];
        }
      })();

      return {
        clipId: c.id,
        clipNumber: c.clipNumber || c.sceneCode,
        title: c.title || `Clip ${c.sceneCode}`,
        spineBeat,
        durationSec: c.durationSec,
        continuityMode: c.continuityMode || "r2v",
        previousClipBeat:
          c.continuityMode === "last_frame_continuation" && prevClip
            ? prevClip.storyBeat || prevClip.title || ""
            : "",
        storyBeat: c.storyBeat || "",
        scriptDirection: (c.scriptDirection || "").trim(),
        dialogueLines: c.dialogueLines || "",
        authoritativeDialogueFragments:
          dialogueFragments.length > 0 ? dialogueFragments : undefined,
        screenplaySceneId: c.screenplaySceneId || undefined,
        location: loc
          ? {
              name: loc.label,
              leftLandmark: loc.landmarkLeft || "",
              rightLandmark: loc.landmarkRight || "",
              environment: loc.actingProfile || "",
            }
          : null,
        characters: chars.map((ch) => ({
          id: ch!.id,
          name: ch!.label,
          activeWardrobeAndAppearance:
            ch!.imagePrompt || ch!.actingProfile || "",
          lockedVoiceAnchor: ch!.lockedVoice || "",
          actingProfile:
            ch!.type === "character_sheet"
              ? parseActingProfileJson(ch!.actingProfileJson)
              : null,
        })),
        props: props.map((p) => ({
          name: p!.label,
          appearance: p!.actingProfile || "",
        })),
      };
    });

    const chosenModel = body.model || "z-ai/glm-5.3:free";

    const compileInstruction = `Write a complete, production-ready AI video generation prompt for EACH clip below in Episode ${episode.episodeNumber} ("${episode.title}").

MANDATORY PROMPT & 4-TIER PERFORMANCE PRIORITY STACK (EVERY SINGLE CLIP):
1. MANDATORY LINE-1 AUDIO DIRECTIVE: EVERY prompt MUST begin on line 1 with this EXACT sentence verbatim:
   ${MANDATORY_AUDIO_DIRECTIVE}
2. Frame & Visual Style: Include the aspect ratio (${aspectRatio}) and visual look (${styleTokens}).
3. Spatial Geography & Landmarks: Explicitly anchor camera framing and character blocking to the clip's Location LEFT LANDMARK and RIGHT LANDMARK so screen direction never flips.
4. FOUR-TIER CHARACTER PERFORMANCE PRIORITY STACK (NON-NEGOTIABLE):
   - TIER 1 — EXPLICIT SCRIPT & MANUAL USER DIRECTION (ABSOLUTE PRIORITY): Whenever a clip's "scriptDirection" is non-empty (e.g., "slams his palm on the desk and barks"), execute that exact author-written physical/vocal direction faithfully. NEVER dilute, soften, or overwrite explicit script behavior to force consistency with the Stage 2 actingProfile.
   - TIER 2 — IMMEDIATE SCENE CONTEXT & WARDROBE CHECK: Match the genuine emotional reality of the scene first (joy, tenderness, grief, panic). If a character's baselineMask is guarded/calm and the scene is warm or joyful, let temperament merely flavor their warmth rather than forcing conflict posture. Verify each character's "activeWardrobeAndAppearance" and visible "props" before describing any gesture — NEVER reference sleeves, pockets, cuffs, glasses, or props the character is not wearing or holding in that clip.
   - TIER 3 — STAGE 2 ACTING PROFILE AS "GAP-FILLER" + STRICT ANTI-REPETITION CAP: Consult "baselineMask", "tacticUnderPressure", and "crackPoint" ONLY to supply grounded micro-acting where "scriptDirection" leaves physical delivery unspoken. ANTI-REPETITION CAP: Track used "optionalTells" and "crackPoint" beats across all clips in this episode — any "optionalTell" may be used AT MOST ONCE across the entire episode (only if scene tension and wardrobe fit; 0 times is completely valid), and NEVER repeat the same signature gesture across consecutive clips. Keep "lockedVoiceAnchor" consistent across every speaking clip.
   - TIER 4 — PHYSICAL FRAME CONTINUITY: Whenever continuityMode is "last_frame_continuation", open the character's posture, gaze direction, and emotional transition smoothly from Clip N-1's ending frame before progressing into the new beat.
5. VARIABLE-DURATION PACING CALIBRATION (MATCH EXACT clip.durationSec):
   - Explicitly pace camera motion, dialogue delivery (~2.2 words/sec), and end-beat hold to that specific clip's exact "durationSec".
   - Short clips (e.g., 5s–8s reaction, reveal, or cliffhanger beats) MUST have tight, focused single-beat motion and a clean ending hold (1.5–3.5s silent ECU reaction hold + hard cut to black on the Cliffhanger clip).
   - Longer clips (e.g., 10s–15s confrontations or exchanges) MUST structure two clear visual/dialogue beats plus a 1.0s breathing cut buffer at the end so speech never rushes or clips off.
6. AUTHORITATIVE SCREENPLAY DIALOGUE LOCK: Whenever "authoritativeDialogueFragments" is present on a clip, include EVERY spoken line VERBATIM with its exact speaker attribution. NEVER rewrite, paraphrase, summarize, or omit approved screenplay dialogue. Generate vivid visual staging, camera movement, framing, and 4-tier performance direction around those exact lines.
7. Write clean, vivid, director-grade prose ready to dispatch straight to a video model (no markdown headings, no bullet spam, no JSON inside the prompt string).

EXACT JSON SCHEMA:
{
  "prompts": [
    {
      "clipId": "clip_xxxx",
      "prompt": "${MANDATORY_AUDIO_DIRECTIVE}\\n\\n..."
    }
  ]
}

CLIPS TO COMPILE:
${JSON.stringify(clipSpecs, null, 2)}`;

    const compiledById = new Map<string, string>();

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const aiRes = await chatWithCoDirector({
          model: chosenModel,
          systemPromptOverride: STAGE3_JSON_SYSTEM_PROMPT,
          temperature: 0.25,
          jsonMode: true,
          messages: [
            {
              role: "user",
              content:
                attempt === 0
                  ? compileInstruction
                  : `${compileInstruction}\n\nIMPORTANT: Return ONLY raw valid JSON matching {"prompts":[{"clipId":"...","prompt":"..."}]}.`,
            },
          ],
        });

        if (!aiRes.liveApiUsed || !aiRes.reply) break;
        const parsed = tryParseStage3Json(aiRes.reply);
        if (!parsed || !Array.isArray(parsed.prompts)) continue;

        for (const item of parsed.prompts) {
          if (!item || typeof item !== "object") continue;
          const row = item as { clipId?: string; prompt?: string };
          if (row.clipId && typeof row.prompt === "string" && row.prompt.trim()) {
            compiledById.set(
              row.clipId,
              ensureMandatoryAudioDirective(row.prompt)
            );
          }
        }

        if (compiledById.size >= targetClips.length) break;
      } catch {
        // Retry once, then build deterministic camera-ready prompt for any remaining clip
      }
    }

    // If episode was paused during full pass, exit cleanly without marking planned
    if (isFullPass) {
      const latestEp = db
        .select()
        .from(episodes)
        .where(eq(episodes.id, episode.id))
        .get();
      if (latestEp?.planStatus !== "writing_prompts") {
        return NextResponse.json({
          ok: false,
          aborted: true,
          planStatus: latestEp?.planStatus ?? "not_planned",
        });
      }
    }

    // Persist compiled prompts (guaranteed mandatory audio directive + 4-tier fallback anti-repetition)
    const usedCrackCharIds = new Set<string>();
    for (const spec of clipSpecs) {
      let finalPrompt = compiledById.get(spec.clipId);
      if (!finalPrompt) {
        const locLine = spec.location
          ? `Set inside ${spec.location.name} (${spec.location.environment}). Screen-left anchor: ${spec.location.leftLandmark || "left structural landmark"}; screen-right anchor: ${spec.location.rightLandmark || "right structural landmark"}.`
          : "Grounded natural location with clear spatial depth.";
        const contLine =
          spec.continuityMode === "last_frame_continuation"
            ? `Seamless visual continuation directly from the previous clip's final pose, gaze direction, camera angle, and lighting (${spec.previousClipBeat || "continuous beat"}). `
            : "";
        const castLine =
          spec.characters.length > 0
            ? spec.characters
                .map((c) => {
                  const voiceNote = c.lockedVoiceAnchor
                    ? `; voice: ${c.lockedVoiceAnchor}`
                    : "";
                  // Tier 1 wins if explicit scriptDirection is present; otherwise Tier 3 fills unspoken demeanor once without repeating
                  let gapMicroActing = "";
                  if (!spec.scriptDirection && c.actingProfile) {
                    if (
                      spec.spineBeat === "Cliffhanger" &&
                      c.actingProfile.crackPoint &&
                      !usedCrackCharIds.has(c.id)
                    ) {
                      gapMicroActing = `; micro-acting: ${c.actingProfile.crackPoint}`;
                      usedCrackCharIds.add(c.id);
                    } else if (
                      spec.spineBeat === "Escalation" &&
                      c.actingProfile.tacticUnderPressure
                    ) {
                      gapMicroActing = `; demeanor: ${c.actingProfile.tacticUnderPressure}`;
                    } else if (c.actingProfile.baselineMask) {
                      gapMicroActing = `; posture: ${c.actingProfile.baselineMask}`;
                    }
                  }
                  return `${c.name} (${c.activeWardrobeAndAppearance}${voiceNote}${gapMicroActing})`;
                })
                .join("; ")
            : "Solo dramatic lead in frame";
        const propLine =
          spec.props.length > 0
            ? ` Visible prop: ${spec.props.map((p) => `${p.name} (${p.appearance})`).join(", ")}.`
            : "";
        const tier1DirectionLine = spec.scriptDirection
          ? ` Explicit performance direction: ${spec.scriptDirection}.`
          : "";
        const dialogueLine = spec.dialogueLines
          ? ` Spoken dialogue calibrated for ${spec.durationSec}s: ${spec.dialogueLines}`
          : " Silent dramatic performance beat with natural room acoustics and subtle breathing.";

        finalPrompt = ensureMandatoryAudioDirective(
          `${aspectRatio} ${styleTokens}. ${contLine}${locLine} Blocking & cast: ${castLine}.${propLine} Action over ${spec.durationSec} seconds: ${spec.storyBeat}.${tier1DirectionLine}${dialogueLine} Controlled cinematic camera motion with sharp focus on eyes and natural practical lighting.`
        );
      }

      db.update(clips)
        .set({ compiledPrompt: finalPrompt })
        .where(eq(clips.id, spec.clipId))
        .run();
    }

    if (isFullPass) {
      db.update(episodes)
        .set({ planStatus: "planned" })
        .where(eq(episodes.id, episode.id))
        .run();
    }

    const updatedEpisode = db
      .select()
      .from(episodes)
      .where(eq(episodes.id, episode.id))
      .get();
    const updatedClips = db
      .select()
      .from(clips)
      .where(eq(clips.episodeId, episode.id))
      .all()
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    return NextResponse.json({
      ok: true,
      episode: updatedEpisode,
      clips: updatedClips,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to write clip prompts";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
