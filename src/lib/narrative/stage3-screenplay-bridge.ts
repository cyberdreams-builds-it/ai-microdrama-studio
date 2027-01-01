import type Database from "better-sqlite3";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import {
  getLatestArtifact,
  type Stage1ArtifactEnvelope,
} from "@/lib/narrative/artifacts";
import type {
  GateBDecisionData,
  Pass4Block,
  Pass4EpisodeScreenplay,
  Pass4Scene,
  Pass4ScreenplayPackageData,
} from "@/lib/narrative/schemas";
import {
  type ClipScreenplaySlice,
  type DialogueReconstructionReport,
  type ScreenplayDialogueFragment,
  sliceDialogueBlockIntoFragments,
  verifyDialogueReconstruction,
} from "@/lib/narrative/screenplay-handoff";
import { extractScreenplayRefFromLedger } from "@/lib/narrative/screenplay-ref";
import {
  STAGE3_JSON_SYSTEM_PROMPT,
  tryParseStage3Json,
} from "@/lib/prompts/stage-3-planning";

export interface AuthoritativeEpisodeScreenplay {
  screenplayArtifactId: string;
  episodeScreenplay: Pass4EpisodeScreenplay;
  packageData: Pass4ScreenplayPackageData;
  approvedRuntimeRangeSec?: [number, number] | null;
}

export interface Stage2AssetRef {
  id: string;
  type: string;
  label: string;
  actingProfile?: string | null;
  lockedVoice?: string | null;
  landmarkLeft?: string | null;
  landmarkRight?: string | null;
}

export interface ScreenplayRevisionRequest {
  blockKeys: string[];
  reason: string;
  suggestedAction: "revise_pass4_screenplay";
}

export interface ClipTimingBreakdown {
  spokenSec: number;
  actionSec: number;
  transitionHoldSec: number;
  /** Exact editorial timeline duration this clip contributes to the final edit */
  editorialSec: number;
  /** Video-model generation duration (respects 5–15s model constraints) */
  sourceClipSec: number;
  /** Explicit [startSec, endSec] trim window when sourceClipSec > editorialSec */
  trimRangeSec: [number, number];
  trimmedTailSec: number;
}

export interface ClipTrimValidation {
  dialogueSafe: boolean;
  dialogueCompleteInTrim: boolean;
  criticalActionProtected: boolean;
  essentialTailPreserved: boolean;
  protectedMinSec: number;
  retainedEditorialSec: number;
  impossibleTiming: boolean;
  trimWarning: string | null;
}

export interface AuthoritativeClipPlan {
  title: string;
  /** Video-model generation duration (5–15s) */
  durationSec: number;
  /** Final editorial timeline duration after any trim */
  editorialDurationSec: number;
  /** Explicit [startSec, endSec] trim window */
  trimRangeSec: [number, number];
  timingBreakdown: ClipTimingBreakdown;
  trimValidation: ClipTrimValidation;
  storyBeat: string;
  scriptDirection: string;
  dialogueLines: string;
  locationAssetId: string | null;
  attachedAssetIds: string[];
  continuityMode: "r2v" | "last_frame_continuation" | "i2v_start_frame";
  screenplayArtifactId: string;
  screenplaySceneId: string;
  screenplayBlockIds: string[];
  dialogueFragments: ScreenplayDialogueFragment[];
}

export interface EpisodeRuntimeReconciliation {
  approvedTargetSec: number | null;
  approvedRangeSec: [number, number] | null;
  breakdown: {
    dialogueSec: number;
    actionSec: number;
    transitionHoldSec: number;
    totalSourceClipSec: number;
    totalEditorialTimelineSec: number;
    totalTrimmedSec: number;
  };
  deltaFromTargetPct: number | null;
  withinTolerance: boolean;
  allClipsDialogueSafe: boolean;
  runtimeWarning: string | null;
  screenplayRevisionRecommended: boolean;
}

export interface AuthoritativeSplitResult {
  clips: AuthoritativeClipPlan[];
  screenplayArtifactId: string;
  reconstructionReport: DialogueReconstructionReport;
  runtimeReconciliation: EpisodeRuntimeReconciliation;
  revisionRequests: ScreenplayRevisionRequest[];
  usedLlmGrouping: boolean;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Loads the approved Pass 4 screenplay artifact for an episode without ever
 * triggering or regenerating any Stage 1 artifact.
 *
 * Precedence:
 * 1. Latest approved `gate_b_decision` artifact (authoritative source of truth).
 * 2. Namespaced `_screenplayRef` (or legacy `authoritativeScreenplayArtifactId`)
 *    inside `episodes.continuity_ledger_json`.
 * Returns `null` for legacy episodes so Stage 3 retains its existing fallback.
 */
export function loadAuthoritativeEpisodeScreenplay(
  sqlite: Database.Database,
  params: {
    projectId: string;
    episodeNumber: number;
    continuityLedgerJson?: string | null;
  }
): AuthoritativeEpisodeScreenplay | null {
  const hasTable = Boolean(
    sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='stage1_artifacts'"
      )
      .get()
  );
  if (!hasTable) return null;

  let pass4ArtifactId: string | null = null;
  let approvedRuntimeRangeSec: [number, number] | null = null;

  // 1. Authoritative Gate B artifact takes precedence if approved
  const docRow = sqlite
    .prepare(
      "SELECT id FROM source_documents WHERE project_id = ? ORDER BY source_version DESC LIMIT 1"
    )
    .get(params.projectId) as { id: string } | undefined;

  if (docRow) {
    const gateB = getLatestArtifact(sqlite, {
      projectId: params.projectId,
      sourceDocumentId: docRow.id,
      artifactType: "gate_b_decision",
    });
    if (gateB && gateB.status === "approved") {
      try {
        const env = JSON.parse(
          gateB.payloadJson
        ) as Stage1ArtifactEnvelope<GateBDecisionData>;
        pass4ArtifactId = env.data?.pass4_artifact_id ?? null;
      } catch {
        pass4ArtifactId = null;
      }
    }

    // Also inspect Gate A locked runtime range if available for reconciliation
    const gateA = getLatestArtifact(sqlite, {
      projectId: params.projectId,
      sourceDocumentId: docRow.id,
      artifactType: "gate_a_decision",
    });
    if (gateA && gateA.status === "approved") {
      try {
        const env = JSON.parse(gateA.payloadJson) as Stage1ArtifactEnvelope<{
          locked_architecture?: {
            episodes?: Array<{
              episode_order: number;
              runtime_estimate?: { total_seconds_range?: [number, number] };
            }>;
          };
        }>;
        const epArch = env.data?.locked_architecture?.episodes?.find(
          (e) => e.episode_order === params.episodeNumber
        );
        if (epArch?.runtime_estimate?.total_seconds_range) {
          approvedRuntimeRangeSec = epArch.runtime_estimate.total_seconds_range;
        }
      } catch {
        // optional
      }
    }
  }

  // 2. Fallback to namespaced `_screenplayRef` in continuity_ledger_json
  if (!pass4ArtifactId) {
    const ref = extractScreenplayRefFromLedger(params.continuityLedgerJson);
    if (ref?.artifactId) {
      pass4ArtifactId = ref.artifactId;
    }
  }

  if (!pass4ArtifactId) return null;

  const row = sqlite
    .prepare("SELECT id, payload_json, status FROM stage1_artifacts WHERE id = ?")
    .get(pass4ArtifactId) as
    | { id: string; payload_json: string; status: string }
    | undefined;

  if (!row || (row.status !== "completed" && row.status !== "approved")) {
    return null;
  }

  try {
    const env = JSON.parse(
      row.payload_json
    ) as Stage1ArtifactEnvelope<Pass4ScreenplayPackageData>;
    const pkg = env.data;
    const ep = pkg?.episodes?.find(
      (e) => e.episode_order === params.episodeNumber
    );
    if (!ep) return null;
    return {
      screenplayArtifactId: row.id,
      episodeScreenplay: ep,
      packageData: pkg,
      approvedRuntimeRangeSec,
    };
  } catch {
    return null;
  }
}

function normName(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, " ");
}

function matchLocationAsset(
  scene: Pass4Scene,
  locationAssets: Stage2AssetRef[]
): string | null {
  const targetLoc = normName(scene.location);
  const targetSub = scene.sublocation ? normName(scene.sublocation) : "";

  const exact = locationAssets.find(
    (l) =>
      normName(l.label) === targetLoc ||
      (targetSub && normName(l.label) === targetSub)
  );
  if (exact) return exact.id;

  const partial = locationAssets.find((l) => {
    const ln = normName(l.label);
    return (
      ln.includes(targetLoc) ||
      targetLoc.includes(ln) ||
      (targetSub && (ln.includes(targetSub) || targetSub.includes(ln)))
    );
  });
  return partial?.id ?? locationAssets[0]?.id ?? null;
}

function matchCharacterAndPropAssets(
  blocks: Pass4Block[],
  characterAssets: Stage2AssetRef[],
  propAssets: Stage2AssetRef[]
): string[] {
  const combinedText = blocks
    .map((b) => `${b.speaker ?? ""} ${b.text}`)
    .join(" ")
    .toLowerCase();

  const matchedIds: string[] = [];

  for (const b of blocks) {
    if (b.block_type === "dialogue" && b.speaker) {
      const sp = normName(b.speaker);
      const found = characterAssets.find(
        (c) => normName(c.label) === sp || normName(c.label).includes(sp)
      );
      if (found && !matchedIds.includes(found.id)) {
        matchedIds.push(found.id);
      }
    }
  }

  for (const c of characterAssets) {
    const firstWord = normName(c.label).split(" ")[0];
    if (
      firstWord.length >= 3 &&
      combinedText.includes(firstWord) &&
      !matchedIds.includes(c.id)
    ) {
      matchedIds.push(c.id);
    }
  }

  for (const p of propAssets) {
    const pn = normName(p.label);
    if (
      pn.length >= 3 &&
      combinedText.includes(pn) &&
      !matchedIds.includes(p.id)
    ) {
      matchedIds.push(p.id);
    }
  }

  return matchedIds.slice(0, 3);
}

/**
 * Honest, non-inflated per-block editorial timing:
 * - Dialogue: realistic 2.3 words/sec + 0.25s natural turn breath (NO 2.0s floor on "Hey."/"Shit!").
 * - Short concurrent reactions (<10 words): 1.0–1.5s (not duplicated generic 3s allowances).
 * - Full physical action beats: 2.0–3.8s scaled by visual complexity.
 */
export function estimateBlockTimingSec(blk: Pass4Block): {
  spokenSec: number;
  actionSec: number;
  transitionHoldSec: number;
} {
  const words = blk.text.trim().split(/\s+/).filter(Boolean).length;

  if (blk.block_type === "dialogue") {
    const spoken = round1(Math.max(0.7, words / 2.3) + 0.25);
    return { spokenSec: spoken, actionSec: 0, transitionHoldSec: 0 };
  }

  if (blk.block_type === "transition") {
    return { spokenSec: 0, actionSec: 0, transitionHoldSec: 0.5 };
  }

  if (blk.block_type === "direction") {
    return {
      spokenSec: 0,
      actionSec: round1(Math.min(1.8, Math.max(0.8, words * 0.12))),
      transitionHoldSec: 0,
    };
  }

  // Action block: distinguish micro-reactions from full physical staging
  if (words <= 9) {
    return {
      spokenSec: 0,
      actionSec: round1(Math.max(1.0, Math.min(1.5, 0.7 + words * 0.09))),
      transitionHoldSec: 0,
    };
  }

  return {
    spokenSec: 0,
    actionSec: round1(Math.max(1.8, Math.min(3.8, 1.3 + words * 0.09))),
    transitionHoldSec: 0,
  };
}

function formatDialogueLinesFromFragments(
  fragments: ScreenplayDialogueFragment[]
): string {
  return fragments.map((f) => `${f.speaker}: "${f.text}"`).join("\n");
}

function buildClipFromBlocks(params: {
  screenplayArtifactId: string;
  episodeOrder: number;
  scene: Pass4Scene;
  blocks: Pass4Block[];
  isLastClipOfEpisode: boolean;
  isSceneCut: boolean;
  titleOverride?: string;
  durationOverride?: number;
  cameraBlockingNote?: string;
  continuityMode: "r2v" | "last_frame_continuation" | "i2v_start_frame";
  locationAssetId: string | null;
  attachedAssetIds: string[];
  minClipSec: number;
  maxClipSec: number;
  clampDuration?: (sec: number) => number;
}): AuthoritativeClipPlan {
  const fragments: ScreenplayDialogueFragment[] = [];
  const actionLines: string[] = [];

  let spokenSec = 0;
  let actionSec = 0;
  let transitionHoldSec = 0;

  for (const blk of params.blocks) {
    const t = estimateBlockTimingSec(blk);
    spokenSec += t.spokenSec;
    actionSec += t.actionSec;
    transitionHoldSec += t.transitionHoldSec;

    if (blk.block_type === "dialogue") {
      const frags = sliceDialogueBlockIntoFragments(
        params.scene.scene_order,
        blk,
        []
      );
      fragments.push(...frags);
    } else {
      actionLines.push(blk.text.trim());
    }
  }

  // Add honest minimal transition/hold allowance (no blanket +1s on every clip)
  if (params.isLastClipOfEpisode) {
    transitionHoldSec += 1.5; // organic cliffhanger reaction hold
  } else if (params.isSceneCut) {
    transitionHoldSec += 0.3; // clean scene cut breath
  }

  spokenSec = round1(spokenSec);
  actionSec = round1(actionSec);
  transitionHoldSec = round1(transitionHoldSec);

  const editorialSec = round1(
    Math.max(1.5, spokenSec + actionSec + transitionHoldSec)
  );

  // Source video clip duration must satisfy model constraints [minClipSec, maxClipSec]
  const rawSourceSec =
    params.durationOverride !== undefined
      ? Math.max(Math.ceil(editorialSec), Math.round(params.durationOverride))
      : Math.ceil(editorialSec);
  const boundedSource = Math.max(
    params.minClipSec,
    Math.min(params.maxClipSec, rawSourceSec)
  );
  const sourceClipSec = params.clampDuration
    ? params.clampDuration(boundedSource)
    : boundedSource;

  const finalEditorialSec = round1(Math.min(editorialSec, sourceClipSec));
  const trimRangeSec: [number, number] = [0, finalEditorialSec];
  const trimmedTailSec = round1(Math.max(0, sourceClipSec - finalEditorialSec));

  const timingBreakdown: ClipTimingBreakdown = {
    spokenSec,
    actionSec,
    transitionHoldSec,
    editorialSec: finalEditorialSec,
    sourceClipSec,
    trimRangeSec,
    trimmedTailSec,
  };

  const trimValidation = validateDialogueSafeTrim(timingBreakdown);

  const sceneId = `ep${params.episodeOrder}_sc${params.scene.scene_order}`;
  const defaultTitle =
    params.scene.sublocation ||
    params.scene.location ||
    `Scene ${params.scene.scene_order}`;

  const approvedActionText = actionLines.join(" ").trim();
  const scriptDirectionParts = [
    approvedActionText,
    params.cameraBlockingNote?.trim() || "",
  ].filter(Boolean);

  return {
    title: (params.titleOverride?.trim() || defaultTitle).slice(0, 72),
    durationSec: sourceClipSec,
    editorialDurationSec: finalEditorialSec,
    trimRangeSec,
    timingBreakdown,
    trimValidation,
    storyBeat:
      approvedActionText ||
      `${params.scene.scene_heading}: ${fragments.map((f) => f.speaker).join(" & ")} exchange`,
    scriptDirection: scriptDirectionParts.join(" | "),
    dialogueLines: formatDialogueLinesFromFragments(fragments),
    locationAssetId: params.locationAssetId,
    attachedAssetIds: params.attachedAssetIds,
    continuityMode: params.continuityMode,
    screenplayArtifactId: params.screenplayArtifactId,
    screenplaySceneId: sceneId,
    screenplayBlockIds: params.blocks.map((b) => b.block_key),
    dialogueFragments: fragments,
  };
}

/**
 * Deterministic, tightly packed beat-sized partitioning of an approved Pass 4
 * screenplay into 5–15s model-supported clips with explicit editorial trim ranges
 * and zero generic duration inflation.
 */
export function buildDeterministicScreenplayClipSlices(params: {
  authoritative: AuthoritativeEpisodeScreenplay;
  locationAssets: Stage2AssetRef[];
  characterAssets: Stage2AssetRef[];
  propAssets: Stage2AssetRef[];
  minClipSec: number;
  maxClipSec: number;
  clampDuration?: (sec: number) => number;
}): AuthoritativeClipPlan[] {
  const { episodeScreenplay, screenplayArtifactId } = params.authoritative;

  // Step 1: Group blocks within each scene tightly up to maxClipSec using honest editorial timing
  const rawGroups: Array<{
    scene: Pass4Scene;
    blocks: Pass4Block[];
    isFirstInScene: boolean;
  }> = [];

  for (const sc of episodeScreenplay.scenes) {
    const sceneGroups: Pass4Block[][] = [];
    let currentBlocks: Pass4Block[] = [];
    let currentDur = 0;

    for (const blk of sc.blocks) {
      const t = estimateBlockTimingSec(blk);
      const blkDur = t.spokenSec + t.actionSec + t.transitionHoldSec;
      // Reserve 1.5s headroom if this is the very last block of the episode
      const headroom = 0.5;
      if (
        currentBlocks.length > 0 &&
        currentDur + blkDur + headroom > params.maxClipSec
      ) {
        sceneGroups.push(currentBlocks);
        currentBlocks = [blk];
        currentDur = blkDur;
      } else {
        currentBlocks.push(blk);
        currentDur += blkDur;
      }
    }
    if (currentBlocks.length > 0) {
      sceneGroups.push(currentBlocks);
    }

    // Tail-merge: avoid stranding a tiny <3.0s leftover block as a 5s floor-padded clip
    if (sceneGroups.length >= 2) {
      const last = sceneGroups[sceneGroups.length - 1];
      const prev = sceneGroups[sceneGroups.length - 2];
      const sumBlocks = (arr: Pass4Block[]) =>
        arr.reduce((s, b) => {
          const t = estimateBlockTimingSec(b);
          return s + t.spokenSec + t.actionSec + t.transitionHoldSec;
        }, 0);
      const lastDur = sumBlocks(last);
      const combinedDur = sumBlocks(prev) + lastDur;
      if (lastDur < 3.0 && combinedDur <= params.maxClipSec) {
        prev.push(...last);
        sceneGroups.pop();
      }
    }

    sceneGroups.forEach((blocks, idx) => {
      rawGroups.push({
        scene: sc,
        blocks,
        isFirstInScene: idx === 0,
      });
    });
  }

  // Step 2: Materialize clips with honest timing breakdown + explicit trim ranges
  return rawGroups.map((g, idx) => {
    const locId = matchLocationAsset(g.scene, params.locationAssets);
    const attached = matchCharacterAndPropAssets(
      g.blocks,
      params.characterAssets,
      params.propAssets
    );
    const continuityMode: "r2v" | "last_frame_continuation" =
      idx === 0 || g.isFirstInScene ? "r2v" : "last_frame_continuation";

    return buildClipFromBlocks({
      screenplayArtifactId,
      episodeOrder: episodeScreenplay.episode_order,
      scene: g.scene,
      blocks: g.blocks,
      isLastClipOfEpisode: idx === rawGroups.length - 1,
      isSceneCut: idx > 0 && g.isFirstInScene,
      continuityMode,
      locationAssetId: locId,
      attachedAssetIds: attached,
      minClipSec: params.minClipSec,
      maxClipSec: params.maxClipSec,
      clampDuration: params.clampDuration,
    });
  });
}

/**
 * Dialogue-safe editorial trim validator:
 * Ensures dialogue finishes within the retained editorial duration, critical
 * physical actions are not truncated, essential SFX/action tails & holds are
 * preserved, and impossible timing produces a transparent warning + revision
 * recommendation rather than silently truncating speech or action.
 */
export function validateDialogueSafeTrim(
  timing: ClipTimingBreakdown
): ClipTrimValidation {
  const [trimStart, trimEnd] = timing.trimRangeSec;
  const retainedEditorialSec = round1(Math.max(0, trimEnd - trimStart));
  const protectedMinSec = round1(
    timing.spokenSec + timing.actionSec + timing.transitionHoldSec
  );

  const dialogueCompleteInTrim =
    trimStart === 0 && retainedEditorialSec + 0.05 >= timing.spokenSec;
  const criticalActionProtected =
    trimStart === 0 &&
    retainedEditorialSec + 0.05 >= timing.spokenSec + timing.actionSec;
  const essentialTailPreserved =
    trimStart === 0 && retainedEditorialSec + 0.05 >= protectedMinSec;
  const impossibleTiming = protectedMinSec > timing.sourceClipSec + 0.05;

  const dialogueSafe =
    dialogueCompleteInTrim &&
    criticalActionProtected &&
    essentialTailPreserved &&
    !impossibleTiming;

  let trimWarning: string | null = null;
  if (!dialogueSafe) {
    if (impossibleTiming) {
      trimWarning = `Impossible clip timing: protected speech + action + hold (${protectedMinSec}s) exceeds maximum video clip duration (${timing.sourceClipSec}s). Split this block or request a Pass 4 screenplay revision rather than truncating speech/action.`;
    } else if (!dialogueCompleteInTrim) {
      trimWarning = `Trim range [${trimStart}s, ${trimEnd}s] (${retainedEditorialSec}s) would truncate dialogue (${timing.spokenSec}s).`;
    } else if (!criticalActionProtected) {
      trimWarning = `Trim range [${trimStart}s, ${trimEnd}s] (${retainedEditorialSec}s) would truncate critical physical action (${round1(timing.spokenSec + timing.actionSec)}s required).`;
    } else {
      trimWarning = `Trim range [${trimStart}s, ${trimEnd}s] (${retainedEditorialSec}s) would cut essential transition/SFX hold tail (${protectedMinSec}s required).`;
    }
  }

  return {
    dialogueSafe,
    dialogueCompleteInTrim,
    criticalActionProtected,
    essentialTailPreserved,
    protectedMinSec,
    retainedEditorialSec,
    impossibleTiming,
    trimWarning,
  };
}

function computeRuntimeReconciliation(
  episodeScreenplay: Pass4EpisodeScreenplay,
  approvedRangeSec: [number, number] | null | undefined,
  clips: AuthoritativeClipPlan[]
): EpisodeRuntimeReconciliation {
  const dialogueSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.spokenSec, 0)
  );
  const actionSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.actionSec, 0)
  );
  const transitionHoldSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.transitionHoldSec, 0)
  );
  const totalSourceClipSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.sourceClipSec, 0)
  );
  const totalEditorialTimelineSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.editorialSec, 0)
  );
  const totalTrimmedSec = round1(
    clips.reduce((s, c) => s + c.timingBreakdown.trimmedTailSec, 0)
  );

  const allClipsDialogueSafe = clips.every((c) => c.trimValidation.dialogueSafe);
  const unsafeTrimMessages = clips
    .filter((c) => !c.trimValidation.dialogueSafe && c.trimValidation.trimWarning)
    .map((c) => c.trimValidation.trimWarning!);

  const approvedTargetSec =
    typeof episodeScreenplay.estimated_runtime_seconds === "number" &&
    episodeScreenplay.estimated_runtime_seconds > 0
      ? Math.round(episodeScreenplay.estimated_runtime_seconds)
      : approvedRangeSec
        ? Math.round((approvedRangeSec[0] + approvedRangeSec[1]) / 2)
        : null;

  const deltaFromTargetPct =
    approvedTargetSec && approvedTargetSec > 0
      ? round1(
          ((totalEditorialTimelineSec - approvedTargetSec) /
            approvedTargetSec) *
            100
        )
      : null;

  const inApprovedRange = approvedRangeSec
    ? totalEditorialTimelineSec >= approvedRangeSec[0] * 0.9 &&
      totalEditorialTimelineSec <= approvedRangeSec[1] * 1.1
    : true;
  const withinTenPctTarget =
    deltaFromTargetPct !== null ? Math.abs(deltaFromTargetPct) <= 10.5 : true;
  const withinTolerance =
    allClipsDialogueSafe &&
    (approvedRangeSec ? inApprovedRange || withinTenPctTarget : withinTenPctTarget);

  const warnings: string[] = [];
  if (unsafeTrimMessages.length > 0) {
    warnings.push(...unsafeTrimMessages);
  }
  if (
    !(approvedRangeSec ? inApprovedRange || withinTenPctTarget : withinTenPctTarget) &&
    approvedTargetSec
  ) {
    warnings.push(
      `Episode ${episodeScreenplay.episode_order} editorial timeline (${totalEditorialTimelineSec}s) differs from approved target (${approvedTargetSec}s${approvedRangeSec ? `, range ${approvedRangeSec[0]}–${approvedRangeSec[1]}s` : ""}) by ${deltaFromTargetPct}%. All dialogue and action were preserved verbatim — request a Pass 4 screenplay revision if you want to adjust pacing.`
    );
  }

  return {
    approvedTargetSec,
    approvedRangeSec: approvedRangeSec ?? null,
    breakdown: {
      dialogueSec,
      actionSec,
      transitionHoldSec,
      totalSourceClipSec,
      totalEditorialTimelineSec,
      totalTrimmedSec,
    },
    deltaFromTargetPct,
    withinTolerance,
    allClipsDialogueSafe,
    runtimeWarning: warnings.length > 0 ? warnings.join(" ") : null,
    screenplayRevisionRecommended: warnings.length > 0,
  };
}

/**
 * Stage 3 Pass 1 Authoritative Screenplay Planner:
 * - Consumes approved Pass 4 screenplay scenes & blocks directly.
 * - Uses honest bottom-up timing + explicit source vs. editorial trim ranges.
 * - Deterministically binds EVERY clip's verbatim dialogue & block keys.
 * - Verifies 100% character-for-character reconstruction via `verifyDialogueReconstruction()`.
 */
export async function planAuthoritativeScreenplayClips(params: {
  authoritative: AuthoritativeEpisodeScreenplay;
  projectTitle: string;
  locationAssets: Stage2AssetRef[];
  characterAssets: Stage2AssetRef[];
  propAssets: Stage2AssetRef[];
  minClipSec: number;
  maxClipSec: number;
  clampDuration?: (sec: number) => number;
  modelSlug?: string;
  skipLlm?: boolean;
}): Promise<AuthoritativeSplitResult> {
  const { authoritative } = params;
  const { episodeScreenplay, packageData, screenplayArtifactId } =
    authoritative;

  const validLocationIds = new Set(params.locationAssets.map((l) => l.id));
  const validNonLocIds = new Set([
    ...params.characterAssets.map((c) => c.id),
    ...params.propAssets.map((p) => p.id),
  ]);

  const orderedBlocks: Array<{ scene: Pass4Scene; block: Pass4Block }> = [];
  const blockLookup = new Map<string, { scene: Pass4Scene; block: Pass4Block }>();
  for (const sc of episodeScreenplay.scenes) {
    for (const blk of sc.blocks) {
      orderedBlocks.push({ scene: sc, block: blk });
      blockLookup.set(blk.block_key, { scene: sc, block: blk });
    }
  }

  let plannedClips: AuthoritativeClipPlan[] | null = null;
  const revisionRequests: ScreenplayRevisionRequest[] = [];
  let usedLlmGrouping = false;

  if (!params.skipLlm) {
    const compactScenes = episodeScreenplay.scenes.map((sc) => ({
      sceneOrder: sc.scene_order,
      sceneHeading: sc.scene_heading,
      location: sc.location,
      sublocation: sc.sublocation ?? null,
      blocks: sc.blocks.map((b) => {
        const t = estimateBlockTimingSec(b);
        return {
          blockKey: b.block_key,
          blockType: b.block_type,
          speaker: b.speaker ?? null,
          text: b.text,
          estimatedSec: round1(t.spokenSec + t.actionSec + t.transitionHoldSec),
        };
      }),
    }));

    const assetCatalog = {
      locations: params.locationAssets.map((l) => ({ id: l.id, name: l.label })),
      characters: params.characterAssets.map((c) => ({ id: c.id, name: c.label })),
      props: params.propAssets.map((p) => ({ id: p.id, name: p.label })),
    };

    const prompt = `Slice Episode ${episodeScreenplay.episode_order} ("${episodeScreenplay.title}") of "${params.projectTitle}" from the APPROVED PASS 4 SCREENPLAY below into tightly packed, beat-sized video clips (${params.minClipSec}–${params.maxClipSec}s source clips).

NON-NEGOTIABLE AUTHORITATIVE SCREENPLAY RULES:
1. Partition EVERY blockKey in exact screenplay order across clips — NEVER omit, duplicate, reorder, or rewrite any block.
2. NEVER mix blocks from two different scenes inside the same clip.
3. Pack consecutive blocks inside a scene cleanly up to ${params.maxClipSec}s so you don't fragment a scene into unnecessary tiny clips.
4. You MAY generate physical blocking, camera direction, framing, and acting notes in "cameraBlockingNote" — NEVER alter or paraphrase dialogue.
5. Use ONLY asset IDs from the provided Stage 2 Asset Catalog.
6. Set continuityMode="r2v" on Clip 1 and whenever the scene/location changes; set continuityMode="last_frame_continuation" for consecutive clips inside the same continuous scene (or "i2v_start_frame" for a still-start cut).
7. If any screenplay block genuinely requires a script edit, DO NOT rewrite it — report it in "revisionRequests": [{ "blockKeys": [...], "reason": "..." }].

APPROVED STAGE 2 ASSET CATALOG:
${JSON.stringify(assetCatalog)}

APPROVED PASS 4 SCREENPLAY SCENES & BLOCKS:
${JSON.stringify(compactScenes)}

Return ONLY valid JSON:
{
  "clips": [
    {
      "title": "3-6 word shot title",
      "sceneOrder": 1,
      "blockKeys": ["ep1_sc1_b001", "ep1_sc1_b002"],
      "cameraBlockingNote": "Tight tracking medium shot; camera pushes in on reaction.",
      "locationAssetId": "<id or null>",
      "attachedAssetIds": ["<char/prop id>"],
      "continuityMode": "r2v" | "last_frame_continuation" | "i2v_start_frame"
    }
  ],
  "revisionRequests": []
}`;

    try {
      const llmResp = await chatWithCoDirector({
        model: params.modelSlug || "z-ai/glm-5.3:free",
        systemPromptOverride: STAGE3_JSON_SYSTEM_PROMPT,
        temperature: 0.2,
        jsonMode: true,
        messages: [{ role: "user", content: prompt }],
      });

      if (llmResp.liveApiUsed && llmResp.reply) {
        const parsed = tryParseStage3Json(llmResp.reply) as {
          clips?: Array<{
            title?: string;
            sceneOrder?: number;
            blockKeys?: string[];
            durationSec?: number;
            cameraBlockingNote?: string;
            locationAssetId?: string | null;
            attachedAssetIds?: string[];
            continuityMode?: string;
          }>;
          revisionRequests?: Array<{
            blockKeys?: string[];
            reason?: string;
          }>;
        } | null;

        if (Array.isArray(parsed?.revisionRequests)) {
          for (const rr of parsed.revisionRequests) {
            if (rr.reason?.trim()) {
              revisionRequests.push({
                blockKeys: Array.isArray(rr.blockKeys) ? rr.blockKeys : [],
                reason: rr.reason.trim(),
                suggestedAction: "revise_pass4_screenplay",
              });
            }
          }
        }

        if (Array.isArray(parsed?.clips) && parsed.clips.length > 0) {
          const seenKeys: string[] = [];
          let validPartition = true;
          const candidateClips: AuthoritativeClipPlan[] = [];

          for (let i = 0; i < parsed.clips.length; i++) {
            const raw = parsed.clips[i];
            const keys = Array.isArray(raw.blockKeys)
              ? raw.blockKeys.filter((k): k is string => typeof k === "string")
              : [];
            if (keys.length === 0) {
              validPartition = false;
              break;
            }

            const firstEntry = blockLookup.get(keys[0]);
            if (!firstEntry) {
              validPartition = false;
              break;
            }
            const sc = firstEntry.scene;
            const clipBlocks: Pass4Block[] = [];
            for (const k of keys) {
              const entry = blockLookup.get(k);
              if (!entry || entry.scene.scene_order !== sc.scene_order) {
                validPartition = false;
                break;
              }
              clipBlocks.push(entry.block);
              seenKeys.push(k);
            }
            if (!validPartition) break;

            const locId =
              raw.locationAssetId && validLocationIds.has(raw.locationAssetId)
                ? raw.locationAssetId
                : matchLocationAsset(sc, params.locationAssets);

            const attached = Array.isArray(raw.attachedAssetIds)
              ? raw.attachedAssetIds
                  .filter((id) => validNonLocIds.has(id))
                  .slice(0, 3)
              : matchCharacterAndPropAssets(
                  clipBlocks,
                  params.characterAssets,
                  params.propAssets
                );

            const prevSceneId =
              i > 0 ? candidateClips[i - 1].screenplaySceneId : null;
            const curSceneId = `ep${episodeScreenplay.episode_order}_sc${sc.scene_order}`;
            const isSceneCut = i > 0 && curSceneId !== prevSceneId;
            const rawMode = raw.continuityMode;
            const continuityMode:
              | "r2v"
              | "last_frame_continuation"
              | "i2v_start_frame" =
              i === 0 || isSceneCut
                ? rawMode === "i2v_start_frame"
                  ? "i2v_start_frame"
                  : "r2v"
                : rawMode === "i2v_start_frame"
                  ? "i2v_start_frame"
                  : rawMode === "r2v"
                    ? "r2v"
                    : "last_frame_continuation";

            candidateClips.push(
              buildClipFromBlocks({
                screenplayArtifactId,
                episodeOrder: episodeScreenplay.episode_order,
                scene: sc,
                blocks: clipBlocks,
                isLastClipOfEpisode: i === parsed.clips.length - 1,
                isSceneCut,
                titleOverride: raw.title,
                cameraBlockingNote: raw.cameraBlockingNote,
                continuityMode,
                locationAssetId: locId,
                attachedAssetIds: attached,
                minClipSec: params.minClipSec,
                maxClipSec: params.maxClipSec,
                clampDuration: params.clampDuration,
              })
            );
          }

          const exactOrderMatch =
            validPartition &&
            seenKeys.length === orderedBlocks.length &&
            seenKeys.every((k, idx) => k === orderedBlocks[idx].block.block_key);

          if (exactOrderMatch) {
            plannedClips = candidateClips;
            usedLlmGrouping = true;
          }
        }
      }
    } catch {
      // Fall back cleanly to deterministic tightly packed slicing
    }
  }

  if (!plannedClips) {
    plannedClips = buildDeterministicScreenplayClipSlices({
      authoritative,
      locationAssets: params.locationAssets,
      characterAssets: params.characterAssets,
      propAssets: params.propAssets,
      minClipSec: params.minClipSec,
      maxClipSec: params.maxClipSec,
      clampDuration: params.clampDuration,
    });
  }

  const slicesForCheck: ClipScreenplaySlice[] = plannedClips.map((c, idx) => ({
    clipCode: `${episodeScreenplay.episode_order}.${idx + 1}`,
    screenplayArtifactId: c.screenplayArtifactId,
    screenplaySceneId: c.screenplaySceneId,
    screenplayBlockIds: c.screenplayBlockIds,
    dialogueFragments: c.dialogueFragments,
  }));

  const reconstructionReport = verifyDialogueReconstruction(
    packageData,
    episodeScreenplay.episode_order,
    slicesForCheck
  );

  if (!reconstructionReport.ok) {
    throw new Error(
      `Authoritative screenplay dialogue reconstruction failed for Episode ${episodeScreenplay.episode_order}: ${reconstructionReport.errors.join("; ")}`
    );
  }

  const runtimeReconciliation = computeRuntimeReconciliation(
    episodeScreenplay,
    authoritative.approvedRuntimeRangeSec,
    plannedClips
  );

  if (runtimeReconciliation.runtimeWarning) {
    revisionRequests.push({
      blockKeys: [],
      reason: runtimeReconciliation.runtimeWarning,
      suggestedAction: "revise_pass4_screenplay",
    });
  }

  return {
    clips: plannedClips,
    screenplayArtifactId,
    reconstructionReport,
    runtimeReconciliation,
    revisionRequests,
    usedLlmGrouping,
  };
}
