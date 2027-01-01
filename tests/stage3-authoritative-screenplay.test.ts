import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  type Stage1ArtifactEnvelope,
} from "@/lib/narrative/artifacts";
import type {
  GateBDecisionData,
  Pass4ScreenplayPackageData,
} from "@/lib/narrative/schemas";
import {
  extractScreenplayRefFromLedger,
  mergeContinuityLedgerPreservingScreenplayRef,
  mergeScreenplayRefIntoLedger,
} from "@/lib/narrative/screenplay-ref";
import {
  loadAuthoritativeEpisodeScreenplay,
  planAuthoritativeScreenplayClips,
  type Stage2AssetRef,
} from "@/lib/narrative/stage3-screenplay-bridge";
import {
  ensureMandatoryAudioDirective,
  MANDATORY_AUDIO_DIRECTIVE,
} from "@/lib/prompts/stage-3-planning";

function buildChapter6ApprovedScreenplay(): Pass4ScreenplayPackageData {
  // Grounded in our live Chapter 6 Pass 4 output with the 2 Episode 2 punctuation
  // adjustments classified as `source_rewritten` (preserving Jethro attribution)
  // and Episode 1 Viola visual realization beat preserved.
  return {
    episode_architecture_version: "gate_a_v1",
    episodes: [
      {
        episode_order: 1,
        title: "The Witness Escapes",
        estimated_runtime_seconds: 63,
        scenes: [
          {
            scene_order: 1,
            scene_heading: "EXT. ESCAPE BUILDING - FENCE AND SHRUBS - TIME UNKNOWN",
            interior_exterior: "EXT",
            location: "Escape building",
            sublocation: "Escape building fence and shrubs",
            time_of_day: "unknown",
            time_certainty: "unknown",
            blocks: [
              {
                block_key: "ep1_sc1_b001",
                block_type: "action",
                text: "Rashel slips toward the fence. Shrubs snag her leg just as she reaches the place where she can climb over.",
                provenance_class: "visual_translation",
                source_segment_keys: ["v1_s0002_d54121a9"],
                requires_user_approval: false,
              },
              {
                block_key: "ep1_sc1_b002",
                block_type: "dialogue",
                speaker: "Rashel",
                text: "Shit!",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0003_0159fd42"],
                requires_user_approval: false,
              },
              {
                block_key: "ep1_sc1_b003",
                block_type: "action",
                text: "Three feet away, Viola kisses Merikh. Merikh spots Rashel; Rashel shifts into a wolf and leaps the fence.",
                provenance_class: "visual_translation",
                source_segment_keys: ["v1_s0004_df55516b", "v1_s0005_4e5982c8"],
                requires_user_approval: false,
              },
            ],
          },
          {
            scene_order: 2,
            scene_heading: "EXT. ESCAPE BUILDING - SHRUBS - TIME UNKNOWN",
            interior_exterior: "EXT",
            location: "Escape building",
            sublocation: "Escape building fence and shrubs",
            time_of_day: "unknown",
            time_certainty: "unknown",
            blocks: [
              {
                block_key: "ep1_sc2_b001",
                block_type: "dialogue",
                speaker: "Viola",
                text: "She’s gone, Seth! I told you she was guilty.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0008_f6939c41"],
                requires_user_approval: false,
              },
              {
                block_key: "ep1_sc2_b002",
                block_type: "dialogue",
                speaker: "Seth",
                text: "Well, it’s just you think you know someone, and then you realize that you do not.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0011_f9e48494"],
                requires_user_approval: false,
              },
              {
                block_key: "ep1_sc2_b003",
                block_type: "action",
                text: "Viola's eyes flash with fury as she realizes Seth still carries a soft spot for Rashel—her jaw sets in silent resolve to act, before softening her face to touch his cheek.",
                provenance_class: "visual_translation",
                source_segment_keys: ["v1_s0012_811161d6", "v1_s0013_d9cc6ae2"],
                requires_user_approval: false,
              },
              {
                block_key: "ep1_sc2_b004",
                block_type: "dialogue",
                speaker: "Seth",
                text: "Let’s get out of here; I need to know what’s happening with those guys out there.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0014_f9d579f1"],
                requires_user_approval: false,
              },
            ],
          },
        ],
      },
      {
        episode_order: 2,
        title: "A Costly Refuge",
        estimated_runtime_seconds: 74,
        scenes: [
          {
            scene_order: 1,
            scene_heading: "EXT. JETHRO'S FORTRESS - FRONT DOORWAY - TIME UNKNOWN",
            interior_exterior: "EXT",
            location: "Jethro's fortress",
            sublocation: "Jethro's fortress front doorway",
            time_of_day: "unknown",
            time_certainty: "unknown",
            blocks: [
              {
                block_key: "ep2_sc1_b001",
                block_type: "dialogue",
                speaker: "Rashel",
                text: "Hey.",
                provenance_class: "source_rewritten",
                source_segment_keys: ["v1_s0018_4d0138a7"],
                rationale:
                  "Normalized trailing comma from prose dialogue tag to terminal period for standalone screenplay line.",
                requires_user_approval: false,
              },
              {
                block_key: "ep2_sc1_b002",
                block_type: "dialogue",
                speaker: "Jethro",
                text: "I was beginning to think you wouldn’t return.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0019_2708fcd8"],
                requires_user_approval: false,
              },
            ],
          },
          {
            scene_order: 2,
            scene_heading: "INT. JETHRO'S FORTRESS - PARLOR - TIME UNKNOWN",
            interior_exterior: "INT",
            location: "Jethro's fortress",
            sublocation: "Jethro's fortress parlor",
            time_of_day: "unknown",
            time_certainty: "unknown",
            blocks: [
              {
                block_key: "ep2_sc2_b001",
                block_type: "dialogue",
                speaker: "Jethro",
                text: "So they can kill you this time? You think I don’t know what happened there?",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0031_eeb00e2f"],
                requires_user_approval: false,
              },
              {
                block_key: "ep2_sc2_b002",
                block_type: "dialogue",
                speaker: "Jethro",
                text: "I was the one who made sure there were no guards outside when you escaped.",
                provenance_class: "source_rewritten",
                source_segment_keys: ["v1_s0032_3df50434"],
                rationale:
                  "Changed prose dialogue-tag comma to terminal period; speaker confirmed as Jethro per Gate A resolution.",
                requires_user_approval: false,
              },
              {
                block_key: "ep2_sc2_b003",
                block_type: "action",
                text: "Rashel falls silent, stunned by what she now owes him.",
                provenance_class: "visual_translation",
                source_segment_keys: ["v1_s0032_3df50434"],
                requires_user_approval: false,
              },
            ],
          },
        ],
      },
      {
        episode_order: 3,
        title: "No Safe House",
        estimated_runtime_seconds: 66,
        scenes: [
          {
            scene_order: 1,
            scene_heading: "INT. JETHRO'S FORTRESS - PARLOR - NIGHT",
            interior_exterior: "INT",
            location: "Jethro's fortress",
            sublocation: "Jethro's fortress parlor",
            time_of_day: "night",
            time_certainty: "inferred",
            blocks: [
              {
                block_key: "ep3_sc1_b001",
                block_type: "dialogue",
                speaker: "Veronica",
                text: "If you don’t throw her out, I will, and you’re not going to like my method.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0042_ffa8fdd6"],
                requires_user_approval: false,
              },
              {
                block_key: "ep3_sc1_b002",
                block_type: "dialogue",
                speaker: "Jethro",
                text: "You won’t dare.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0043_0455fe7c"],
                requires_user_approval: false,
              },
            ],
          },
          {
            scene_order: 2,
            scene_heading: "INT. SETH AND VIOLA'S HOUSE - SETH AND VIOLA'S ROOM - TIME UNKNOWN",
            interior_exterior: "INT",
            location: "Seth and Viola's house",
            sublocation: "Seth and Viola's room",
            time_of_day: "unknown",
            time_certainty: "unknown",
            blocks: [
              {
                block_key: "ep3_sc2_b001",
                block_type: "dialogue",
                speaker: "Merikh",
                text: "Hey, you’re not supposed to call from the house, remember?",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0046_c4369a99"],
                requires_user_approval: false,
              },
              {
                block_key: "ep3_sc2_b002",
                block_type: "dialogue",
                speaker: "Viola",
                text: "Rashel. I want her dead.",
                provenance_class: "source_verbatim",
                source_segment_keys: ["v1_s0049_e551677c"],
                requires_user_approval: false,
              },
            ],
          },
        ],
      },
    ],
  };
}

function createSlice6TestDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE source_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_version INTEGER NOT NULL,
      raw_text TEXT NOT NULL, raw_text_hash TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE stage1_artifacts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL,
      artifact_type TEXT NOT NULL, artifact_version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'not_started',
      payload_json TEXT NOT NULL, input_hash TEXT NOT NULL, upstream_artifact_ids_json TEXT,
      prompt_version TEXT NOT NULL, schema_version TEXT NOT NULL, model_slug TEXT, provider TEXT DEFAULT 'openrouter',
      usage_json TEXT, error_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER
    );
  `);

  const projectId = "proj-slice6";
  const docId = "doc-ch6-v1";
  const now = Date.now();
  sqlite
    .prepare("INSERT INTO projects (id, title, created_at) VALUES (?, ?, ?)")
    .run(projectId, "Chapter 6 Stage 3", now);
  sqlite
    .prepare(
      "INSERT INTO source_documents (id, project_id, source_version, raw_text, raw_text_hash, created_at) VALUES (?, ?, 1, 'ch6', 'hash1', ?)"
    )
    .run(docId, projectId, now);

  const pkg = buildChapter6ApprovedScreenplay();
  const p4Hash = computeArtifactInputHash({
    sourceDocumentId: docId,
    sourceHash: "hash1",
    artifactType: "pass4_screenplay",
    upstreamArtifactHashes: {},
    modelSlug: "openai/gpt-6-sol",
    promptVersion: "2.1.0",
    schemaVersion: "1.0.0",
  });
  const p4Start = beginPassArtifact(sqlite, {
    projectId,
    sourceDocumentId: docId,
    artifactType: "pass4_screenplay",
    inputHash: p4Hash,
    upstreamArtifactIds: [],
    promptVersion: "2.1.0",
    schemaVersion: "1.0.0",
    modelSlug: "openai/gpt-6-sol",
  });
  const p4Env: Stage1ArtifactEnvelope<Pass4ScreenplayPackageData> = {
    artifact_type: "pass4_screenplay",
    schema_version: "1.0.0",
    prompt_version: "2.1.0",
    source_document_id: docId,
    source_version: 1,
    input_hash: p4Hash,
    created_at: new Date().toISOString(),
    model: { provider: "openrouter", slug: "openai/gpt-6-sol" },
    usage: {},
    status: "completed",
    data: pkg,
  };
  const p4Done = completePassArtifact(sqlite, {
    artifactId: p4Start.artifact.id,
    envelope: p4Env,
    status: "completed",
  });

  const gbHash = computeArtifactInputHash({
    sourceDocumentId: docId,
    sourceHash: "hash1",
    artifactType: "gate_b_decision",
    upstreamArtifactHashes: { pass4: p4Hash },
    modelSlug: "producer_gate_b",
    promptVersion: "2.0.0",
    schemaVersion: "1.0.0",
  });
  const gbStart = beginPassArtifact(sqlite, {
    projectId,
    sourceDocumentId: docId,
    artifactType: "gate_b_decision",
    inputHash: gbHash,
    upstreamArtifactIds: [p4Done.artifact.id],
    promptVersion: "2.0.0",
    schemaVersion: "1.0.0",
    modelSlug: "producer_gate_b",
  });
  const gbEnv: Stage1ArtifactEnvelope<GateBDecisionData> = {
    artifact_type: "gate_b_decision",
    schema_version: "1.0.0",
    prompt_version: "2.0.0",
    source_document_id: docId,
    source_version: 1,
    input_hash: gbHash,
    created_at: new Date().toISOString(),
    model: { provider: "producer", slug: "producer_gate_b" },
    usage: {},
    status: "approved",
    data: {
      approved_at: new Date().toISOString(),
      gate_a_artifact_id: "ga1",
      pass4_artifact_id: p4Done.artifact.id,
      pass5_artifact_id: "p51",
      accepted_addition_block_keys: [],
      resolved_qa_issue_keys: [],
      stage2_projection: {
        insertedAssetLabels: [],
        preservedAssetLabels: ["Rashel"],
        excludedMentionOnlyCharacters: ["Charlene"],
        excludedOffscreenLocations: ["Rashel's house"],
      },
      stage3_projection: {
        projectedEpisodeNumbers: [1, 2, 3],
        screenplayArtifactId: p4Done.artifact.id,
      },
      producer_notes: null,
    },
  };
  completePassArtifact(sqlite, {
    artifactId: gbStart.artifact.id,
    envelope: gbEnv,
    status: "approved",
  });

  return { sqlite, projectId, pass4ArtifactId: p4Done.artifact.id, pkg };
}

describe("Slice 6 — Authoritative Screenplay Integration into Stage 3", () => {
  const locationAssets: Stage2AssetRef[] = [
    { id: "loc_escape", type: "location_plate", label: "Escape building" },
    { id: "loc_jethro", type: "location_plate", label: "Jethro's fortress" },
    { id: "loc_seth_viola", type: "location_plate", label: "Seth and Viola's house" },
  ];
  const characterAssets: Stage2AssetRef[] = [
    { id: "char_rashel", type: "character_sheet", label: "Rashel" },
    { id: "char_viola", type: "character_sheet", label: "Viola" },
    { id: "char_seth", type: "character_sheet", label: "Seth" },
    { id: "char_jethro", type: "character_sheet", label: "Jethro" },
    { id: "char_veronica", type: "character_sheet", label: "Veronica" },
    { id: "char_merikh", type: "character_sheet", label: "Merikh" },
  ];
  const propAssets: Stage2AssetRef[] = [
    { id: "prop_key", type: "prop_sheet", label: "car key" },
    { id: "prop_phone", type: "prop_sheet", label: "Viola's phone" },
  ];

  it("slices all 3 approved Chapter 6 episodes into 5–15s clips with 100% block coverage, exact dialogue reconstruction, preserved Jethro attribution, and zero Stage 1 artifact regeneration", async () => {
    const { sqlite, projectId, pass4ArtifactId, pkg } = createSlice6TestDb();

    const artifactCountBefore = (
      sqlite.prepare("SELECT COUNT(*) as c FROM stage1_artifacts").get() as {
        c: number;
      }
    ).c;

    for (const ep of pkg.episodes) {
      const auth = loadAuthoritativeEpisodeScreenplay(sqlite, {
        projectId,
        episodeNumber: ep.episode_order,
        continuityLedgerJson: JSON.stringify({
          authoritativeScreenplayArtifactId: pass4ArtifactId,
        }),
      });
      expect(auth).not.toBeNull();

      const res = await planAuthoritativeScreenplayClips({
        authoritative: auth!,
        projectTitle: "Chapter 6 Stage 3",
        locationAssets,
        characterAssets,
        propAssets,
        minClipSec: 5,
        maxClipSec: 10, // Also tests video-model duration cap
        skipLlm: true,
      });

      // 1. Exact dialogue reconstruction (0 rewritten, 0 omitted, 0 duplicated)
      expect(res.reconstructionReport.ok).toBe(true);
      expect(res.reconstructionReport.errors).toEqual([]);

      // 2. Every screenplay block accounted for in exact order
      const expectedKeys = ep.scenes.flatMap((s) =>
        s.blocks.map((b) => b.block_key)
      );
      const plannedKeys = res.clips.flatMap((c) => c.screenplayBlockIds);
      expect(plannedKeys).toEqual(expectedKeys);

      // 3. All durations within [5, 10] and approved Stage 2 location matched
      for (let i = 0; i < res.clips.length; i++) {
        const clip = res.clips[i];
        expect(clip.durationSec).toBeGreaterThanOrEqual(5);
        expect(clip.durationSec).toBeLessThanOrEqual(10);
        expect(clip.screenplayArtifactId).toBe(pass4ArtifactId);
        expect(locationAssets.map((l) => l.id)).toContain(clip.locationAssetId);
        if (i === 0) expect(clip.continuityMode).toBe("r2v");
      }

      // 4. Episode 2 preserves Jethro speaker attribution and source_rewritten provenance
      if (ep.episode_order === 2) {
        const jethroFrag = res.clips
          .flatMap((c) => c.dialogueFragments)
          .find((f) => f.blockKey === "ep2_sc2_b002");
        expect(jethroFrag?.speaker).toBe("Jethro");
        expect(jethroFrag?.provenanceClass).toBe("source_rewritten");
      }

      // 5. Episode 1 preserves Viola's visual realization beat
      if (ep.episode_order === 1) {
        const hasViolaBeat = res.clips.some((c) =>
          c.storyBeat.toLowerCase().includes("soft spot for rashel")
        );
        expect(hasViolaBeat).toBe(true);
      }
    }

    // 6. Stage 3 planning did NOT regenerate any Stage 1 artifacts
    const artifactCountAfter = (
      sqlite.prepare("SELECT COUNT(*) as c FROM stage1_artifacts").get() as {
        c: number;
      }
    ).c;
    expect(artifactCountAfter).toBe(artifactCountBefore);
  });

  it("returns null for legacy episodes without approved Pass 4 artifacts (preserving legacy fallback)", () => {
    const sqlite = new Database(":memory:");
    sqlite.exec(`
      CREATE TABLE source_documents (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_version INTEGER NOT NULL);
      CREATE TABLE stage1_artifacts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL, artifact_type TEXT NOT NULL, artifact_version INTEGER NOT NULL, status TEXT NOT NULL, payload_json TEXT NOT NULL, input_hash TEXT NOT NULL);
    `);

    const auth = loadAuthoritativeEpisodeScreenplay(sqlite, {
      projectId: "legacy-proj-1",
      episodeNumber: 1,
      continuityLedgerJson: null,
    });
    expect(auth).toBeNull();
  });

  it("preserves mandatory no-background-music directive on compiled prompts", () => {
    const compiled = ensureMandatoryAudioDirective(
      "9:16 prestige drama shot. Viola says: 'Rashel. I want her dead.'"
    );
    expect(compiled.startsWith(MANDATORY_AUDIO_DIRECTIVE)).toBe(true);
  });

  it("safely namespaces _screenplayRef inside continuity_ledger_json without corrupting continuity data and preserves backward compatibility", () => {
    const existingLedger = JSON.stringify({
      timeOfDay: "Late Night",
      characters: [
        { name: "Rashel", wardrobe: "Post-Karla jacket", props: "Car key", state: "Leg cut" },
      ],
    });

    // Gate B writes _screenplayRef -> preserves timeOfDay & characters
    const withRef = mergeScreenplayRefIntoLedger(existingLedger, {
      artifactId: "art_pass4_v1",
      gateBArtifactId: "art_gateb_v1",
      episodeArchitectureVersion: "gate_a_v1",
      episodeOrder: 2,
      sceneCount: 4,
      approvedAt: "2026-12-31T20:00:00Z",
    });
    const parsedWithRef = JSON.parse(withRef);
    expect(parsedWithRef.timeOfDay).toBe("Late Night");
    expect(parsedWithRef.characters).toHaveLength(1);
    expect(parsedWithRef.characters[0].name).toBe("Rashel");
    expect(parsedWithRef._screenplayRef.artifactId).toBe("art_pass4_v1");

    // User edits Continuity Drawer -> preserves _screenplayRef
    const afterDrawerEdit = mergeContinuityLedgerPreservingScreenplayRef(
      withRef,
      JSON.stringify({
        timeOfDay: "Midnight",
        characters: [
          { name: "Rashel", wardrobe: "Post-Karla jacket", props: "Car key", state: "Bandaged leg" },
        ],
      })
    );
    const parsedAfterEdit = JSON.parse(afterDrawerEdit);
    expect(parsedAfterEdit.timeOfDay).toBe("Midnight");
    expect(parsedAfterEdit.characters[0].state).toBe("Bandaged leg");
    expect(parsedAfterEdit._screenplayRef.artifactId).toBe("art_pass4_v1");

    // Backward compatibility: legacy top-level authoritativeScreenplayArtifactId still extracts cleanly
    const legacyRef = extractScreenplayRefFromLedger(
      JSON.stringify({ authoritativeScreenplayArtifactId: "art_legacy_p4", sceneCount: 3 })
    );
    expect(legacyRef?.artifactId).toBe("art_legacy_p4");
  });

  it("records explicit source vs editorial trim ranges and emits a transparent runtime warning when target runtime cannot be met without altering story", async () => {
    const { sqlite, projectId, pass4ArtifactId } = createSlice6TestDb();
    const auth = loadAuthoritativeEpisodeScreenplay(sqlite, {
      projectId,
      episodeNumber: 1,
      continuityLedgerJson: null, // Proves Gate B artifact takes authoritative precedence even when ledger is null!
    });
    expect(auth).not.toBeNull();
    expect(auth?.screenplayArtifactId).toBe(pass4ArtifactId);

    // Override target runtime artificially low (10s) to verify transparent warning instead of silent story alteration
    const res = await planAuthoritativeScreenplayClips({
      authoritative: {
        ...auth!,
        episodeScreenplay: {
          ...auth!.episodeScreenplay,
          estimated_runtime_seconds: 10,
        },
        approvedRuntimeRangeSec: [8, 12],
      },
      projectTitle: "Chapter 6",
      locationAssets,
      characterAssets,
      propAssets,
      minClipSec: 5,
      maxClipSec: 15,
      skipLlm: true,
    });

    expect(res.reconstructionReport.ok).toBe(true);
    expect(res.runtimeReconciliation.withinTolerance).toBe(false);
    expect(res.runtimeReconciliation.screenplayRevisionRecommended).toBe(true);
    expect(res.runtimeReconciliation.runtimeWarning).toContain("request a Pass 4 screenplay revision");
    expect(res.clips[0].trimRangeSec[0]).toBe(0);
    expect(res.clips[0].trimRangeSec[1]).toBe(res.clips[0].editorialDurationSec);
  });
});
