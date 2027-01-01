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
import {
  approveGateB,
  GateBBlockedError,
  getGateBState,
} from "@/lib/narrative/gate-b";
import { runPass4Screenplay } from "@/lib/narrative/passes/pass4-screenplay";
import { runPass5ProductionQA } from "@/lib/narrative/passes/pass5-production-qa";
import type {
  GateADecisionData,
  Pass1ExtractionData,
  Pass2MapAuditData,
  Pass3EpisodeArchitectureData,
  Pass4ScreenplayPackageData,
  Pass5ProductionQAData,
} from "@/lib/narrative/schemas";
import {
  sliceDialogueBlockIntoFragments,
  verifyDialogueReconstruction,
} from "@/lib/narrative/screenplay-handoff";
import { segmentSourceText } from "@/lib/narrative/segmentation";

const FIXTURE_DIR = path.join(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "fixtures"
);

function seedGateAApprovedDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");

  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, source_text TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      type TEXT NOT NULL,
      label TEXT NOT NULL,
      acting_profile TEXT,
      acting_profile_json TEXT,
      locked_voice TEXT,
      role_tier TEXT NOT NULL DEFAULT 'supporting',
      risk_priority INTEGER NOT NULL DEFAULT 50,
      landmark_left TEXT,
      landmark_right TEXT,
      image_prompt TEXT,
      local_file_path TEXT,
      is_locked INTEGER DEFAULT 0
    );
    CREATE TABLE episodes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      episode_number INTEGER NOT NULL,
      title TEXT NOT NULL,
      synopsis TEXT,
      plan_status TEXT NOT NULL DEFAULT 'not_planned',
      target_clip_duration_sec INTEGER NOT NULL DEFAULT 10,
      estimated_runtime_sec INTEGER,
      pacing_basis TEXT NOT NULL DEFAULT 'content_driven',
      clip_sizing_mode TEXT NOT NULL DEFAULT 'beat_sized',
      script_md TEXT,
      continuity_ledger_json TEXT
    );
    CREATE TABLE source_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_version INTEGER NOT NULL, filename TEXT, mime_type TEXT, source_kind TEXT NOT NULL DEFAULT 'txt',
      raw_text TEXT NOT NULL, raw_text_hash TEXT NOT NULL, ingestion_metadata_json TEXT, created_at INTEGER NOT NULL,
      UNIQUE(project_id, source_version)
    );
    CREATE TABLE source_segments (
      id TEXT PRIMARY KEY, source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      segment_key TEXT NOT NULL, segment_type TEXT NOT NULL DEFAULT 'paragraph', ordinal INTEGER NOT NULL,
      raw_start_offset INTEGER NOT NULL, raw_end_offset INTEGER NOT NULL, raw_text TEXT NOT NULL,
      normalized_text_hash TEXT NOT NULL, parent_segment_key TEXT, created_at INTEGER NOT NULL,
      UNIQUE(source_document_id, segment_key)
    );
    CREATE TABLE stage1_artifacts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      artifact_type TEXT NOT NULL, artifact_version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'not_started',
      payload_json TEXT NOT NULL, input_hash TEXT NOT NULL, upstream_artifact_ids_json TEXT,
      prompt_version TEXT NOT NULL, schema_version TEXT NOT NULL, model_slug TEXT, provider TEXT DEFAULT 'openrouter',
      usage_json TEXT, error_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER,
      UNIQUE(project_id, source_document_id, artifact_type, artifact_version)
    );
    CREATE TABLE adaptation_issues (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      artifact_id TEXT NOT NULL REFERENCES stage1_artifacts(id) ON DELETE CASCADE,
      issue_key TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
      evidence_segment_keys_json TEXT, confidence REAL, suggested_question TEXT,
      resolution_status TEXT NOT NULL DEFAULT 'open', resolution_text TEXT, resolved_at INTEGER,
      UNIQUE(project_id, source_document_id, issue_key)
    );
  `);

  const projectId = "proj-slice5-test";
  const sourceDocumentId = "doc-ch6-v1";
  const chapter6Text = fs.readFileSync(
    path.join(FIXTURE_DIR, "chapter6_source.txt"),
    "utf8"
  );
  const seg = segmentSourceText(chapter6Text, 1);
  const now = Date.now();

  sqlite
    .prepare("INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)")
    .run(projectId, "Chapter 6 Slice 5", chapter6Text, now);

  // Pre-seed a LOCKED Stage 2 asset for Rashel to prove Gate B preserves locked faces/sheets!
  sqlite
    .prepare(
      `INSERT INTO assets (id, project_id, type, label, acting_profile, role_tier, risk_priority, local_file_path, is_locked)
       VALUES (?, ?, 'character_sheet', 'Rashel', 'Locked lead hero', 'lead', 10, '/assets/locked-rashel-sheet.png', 1)`
    )
    .run("asset-rashel-locked", projectId);

  sqlite
    .prepare(
      `INSERT INTO source_documents (id, project_id, source_version, filename, mime_type, source_kind, raw_text, raw_text_hash, ingestion_metadata_json, created_at)
       VALUES (?, ?, 1, 'chapter6_source.txt', 'text/plain', 'txt', ?, ?, '{}', ?)`
    )
    .run(sourceDocumentId, projectId, chapter6Text, seg.rawTextHash, now);

  const insSeg = sqlite.prepare(
    `INSERT INTO source_segments (id, source_document_id, segment_key, segment_type, ordinal, raw_start_offset, raw_end_offset, raw_text, normalized_text_hash, parent_segment_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let jethroSegKey = seg.segments[0].segmentKey;
  let violaCallSegKey = seg.segments[seg.segments.length - 1].segmentKey;
  for (const s of seg.segments) {
    insSeg.run(
      crypto.randomUUID(),
      sourceDocumentId,
      s.segmentKey,
      s.segmentType,
      s.ordinal,
      s.rawStartOffset,
      s.rawEndOffset,
      s.rawText,
      s.normalizedTextHash,
      s.parentSegmentKey,
      now
    );
    if (s.rawText.toLowerCase().includes("no guards outside")) {
      jethroSegKey = s.segmentKey;
    }
    if (s.rawText.toLowerCase().includes("want her dead")) {
      violaCallSegKey = s.segmentKey;
    }
  }

  const firstSegKey = seg.segments[0].segmentKey;

  const p1Data: Pass1ExtractionData = {
    summary: "Chapter 6 summary",
    characters: [
      { name: "Rashel", appearance_classifications: ["onscreen_named"], evidence_segment_keys: [firstSegKey] },
      { name: "Jethro", appearance_classifications: ["onscreen_named"], evidence_segment_keys: [jethroSegKey] },
      { name: "Viola", appearance_classifications: ["onscreen_named"], evidence_segment_keys: [violaCallSegKey] },
      { name: "Merikh", appearance_classifications: ["onscreen_named", "voice_or_phone_only"], evidence_segment_keys: [violaCallSegKey] },
      { name: "Karla", appearance_classifications: ["mentioned_only"], evidence_segment_keys: [firstSegKey] },
      { name: "Charlene", appearance_classifications: ["uncertain"], evidence_segment_keys: [jethroSegKey] },
    ],
    relationships: [],
    events: [{ event_key: "e1", order: 1, description: "Escape", event_type: "action", participants: ["Rashel"], evidence_segment_keys: [firstSegKey] }],
    dialogue: [],
    locations: [
      { name: "Jethro's fortress", parent_location: null, location_type: "primary", certainty: "explicit", time_of_day: "unknown", evidence_segment_keys: [jethroSegKey] },
      { name: "Seth and Viola's house", parent_location: null, location_type: "primary", certainty: "inferred", time_of_day: "unknown", evidence_segment_keys: [violaCallSegKey] },
      { name: "Rashel's house", parent_location: null, location_type: "unspecified", certainty: "uncertain", time_of_day: "unknown", evidence_segment_keys: [jethroSegKey] },
    ],
    props: [],
    threads: [],
    issues: [],
  };

  const p2Data: Pass2MapAuditData = {
    beats: [
      { beat_key: "b1", order: 1, description: "Jethro confesses clearing guards", beat_types: ["reveal"], participants: ["Rashel", "Jethro"], evidence_segment_keys: [jethroSegKey] },
      { beat_key: "b2", order: 2, description: "Viola tells Merikh she wants Rashel dead", beat_types: ["conflict"], participants: ["Viola", "Merikh"], evidence_segment_keys: [violaCallSegKey] },
    ],
    causal_links: [],
    knowledge_states: [
      { character: "Seth", beat_key: "b2", knowledge_type: "unaware", claim: "Viola wants Rashel dead", certainty: "inferred", evidence_segment_keys: [violaCallSegKey] },
    ],
    emotional_progression: [],
    threads: [],
    coverage: [],
    issues: [],
  };

  const p3Data: Pass3EpisodeArchitectureData = {
    adaptation_mode: "balanced",
    episode_count_rationale: "2 test episodes",
    episodes: [
      {
        episode_order: 1,
        title: "A Costly Refuge",
        central_question: "Can Rashel trust Jethro?",
        opening_hook: "Jethro explains how she escaped.",
        conflict: "Rashel hates owing debts.",
        escalation: ["Jethro reveals he cleared the guards"],
        payoff: "Rashel accepts shelter.",
        cliffhanger: "Jethro leaves her with a warning.",
        included_beat_keys: ["b1"],
        boundary_rationale: "End of refuge talk.",
        runtime_estimate: { spoken_seconds_range: [20, 25], action_seconds_range: [15, 20], total_seconds_range: [40, 50], confidence: 0.85 },
      },
      {
        episode_order: 2,
        title: "No Safe House",
        central_question: "How far will Viola go?",
        opening_hook: "Viola steps away from Seth to call Merikh.",
        conflict: "Merikh warns the call is risky.",
        escalation: ["Viola insists Rashel knows too much"],
        payoff: "Viola makes her lethal demand.",
        cliffhanger: "Will Merikh kill Rashel?",
        included_beat_keys: ["b2"],
        boundary_rationale: "Chapter climax.",
        runtime_estimate: { spoken_seconds_range: [18, 24], action_seconds_range: [12, 16], total_seconds_range: [35, 45], confidence: 0.85 },
      },
    ],
    coverage_summary: { mapped: ["b1", "b2"], deferred: [], potentially_omitted: [] },
    constraint_warnings: [],
  };

  const saveArt = <T,>(
    artifactType:
      | "pass1_extraction"
      | "pass2_map_audit"
      | "pass3_episode_architecture"
      | "gate_a_decision",
    data: T,
    status: "completed" | "approved" = "completed"
  ) => {
    const ih = computeArtifactInputHash({
      sourceDocumentId,
      sourceHash: seg.rawTextHash,
      artifactType,
      upstreamArtifactHashes: {},
      modelSlug: "mock",
      promptVersion: "2.1.0",
      schemaVersion: "1.0.0",
    });
    const started = beginPassArtifact(sqlite, {
      projectId,
      sourceDocumentId,
      artifactType,
      inputHash: ih,
      upstreamArtifactIds: [],
      promptVersion: "2.1.0",
      schemaVersion: "1.0.0",
      modelSlug: "mock",
    });
    const env: Stage1ArtifactEnvelope<T> = {
      artifact_type: artifactType,
      schema_version: "1.0.0",
      prompt_version: "2.1.0",
      source_document_id: sourceDocumentId,
      source_version: 1,
      input_hash: ih,
      created_at: new Date().toISOString(),
      model: { provider: "openrouter", slug: "mock" },
      usage: {},
      status,
      data,
    };
    return completePassArtifact(sqlite, {
      artifactId: started.artifact.id,
      envelope: env,
      status,
    }).artifact;
  };

  const a1 = saveArt("pass1_extraction", p1Data);
  const a2 = saveArt("pass2_map_audit", p2Data);
  const a3 = saveArt("pass3_episode_architecture", p3Data);

  const gateAData: GateADecisionData = {
    approved_at: new Date().toISOString(),
    pass1_artifact_id: a1.id,
    pass2_artifact_id: a2.id,
    pass3_artifact_id: a3.id,
    locked_architecture: p3Data,
    resolved_issue_keys: ["i01"],
    accepted_warning_keys: [],
    producer_notes: "Jethro is the confirmed speaker of the guard-removal line.",
  };
  saveArt("gate_a_decision", gateAData, "approved");

  return { sqlite, projectId, sourceDocumentId, jethroSegKey, violaCallSegKey };
}

describe("Slice 5 — Passes 4–5, Gate B Handoff & Exact Dialogue Reconstruction", () => {
  it("runs Passes 4–5, enforces Gate B blocking & addition acceptance, preserves locked Stage 2 assets, excludes mention-only/offscreen entities, and verifies verbatim dialogue reconstruction", async () => {
    const { sqlite, projectId, sourceDocumentId, jethroSegKey, violaCallSegKey } =
      seedGateAApprovedDb();

    const mockPass4: Pass4ScreenplayPackageData = {
      episode_architecture_version: "gate_a_v1",
      episodes: [
        {
          episode_order: 1,
          title: "A Costly Refuge",
          estimated_runtime_seconds: 46,
          scenes: [
            {
              scene_order: 1,
              scene_heading: "INT. JETHRO'S FORTRESS - PARLOR - UNKNOWN",
              interior_exterior: "INT",
              location: "Jethro's fortress",
              sublocation: "Parlor",
              time_of_day: "unknown",
              time_certainty: "unknown",
              blocks: [
                {
                  block_key: "ep1_sc1_b001",
                  block_type: "action",
                  text: "Rashel grips the car key as Jethro faces her.",
                  provenance_class: "visual_translation",
                  source_segment_keys: [jethroSegKey],
                  requires_user_approval: false,
                },
                {
                  block_key: "ep1_sc1_b002",
                  block_type: "dialogue",
                  speaker: "Jethro",
                  text: "I was the one who made sure there were no guards outside when you escaped",
                  provenance_class: "source_verbatim",
                  source_segment_keys: [jethroSegKey],
                  requires_user_approval: false,
                },
                {
                  block_key: "ep1_sc1_b003",
                  block_type: "action",
                  text: "A heavy raindrop strikes the parlor glass as Jethro turns toward the hallway.",
                  provenance_class: "proposed_original_addition",
                  source_segment_keys: [],
                  rationale: "Visual atmospheric bridge before scene cut.",
                  requires_user_approval: true,
                },
              ],
            },
          ],
        },
        {
          episode_order: 2,
          title: "No Safe House",
          estimated_runtime_seconds: 40,
          scenes: [
            {
              scene_order: 1,
              scene_heading: "INT. SETH AND VIOLA'S HOUSE - ROOM - UNKNOWN",
              interior_exterior: "INT",
              location: "Seth and Viola's house",
              sublocation: "Room",
              time_of_day: "unknown",
              time_certainty: "unknown",
              blocks: [
                {
                  block_key: "ep2_sc1_b001",
                  block_type: "dialogue",
                  speaker: "Viola",
                  text: "I want her dead, Merikh. Do whatever it takes.",
                  provenance_class: "source_condensed",
                  source_segment_keys: [violaCallSegKey],
                  requires_user_approval: false,
                },
              ],
            },
          ],
        },
      ],
    };

    const mockPass5: Pass5ProductionQAData = {
      scenes: [
        {
          episode_order: 1,
          scene_order: 1,
          scene_heading: "INT. JETHRO'S FORTRESS - PARLOR - UNKNOWN",
          interior_exterior: "INT",
          location: "Jethro's fortress",
          sublocation: "Parlor",
          time_of_day: "unknown",
          time_certainty: "unknown",
          cast: [
            { name: "Rashel", appearance_type: "onscreen" },
            { name: "Jethro", appearance_type: "onscreen" },
            { name: "Karla", appearance_type: "mentioned" },
          ],
          props: ["Car key"],
          vehicles: [],
          special_requirements: ["sfx"],
          sound_notes: ["Quiet room tone, subtle key clink"],
          screenplay_block_keys: ["ep1_sc1_b001", "ep1_sc1_b002", "ep1_sc1_b003"],
          source_segment_keys: [jethroSegKey],
        },
        {
          episode_order: 2,
          scene_order: 1,
          scene_heading: "INT. SETH AND VIOLA'S HOUSE - ROOM - UNKNOWN",
          interior_exterior: "INT",
          location: "Seth and Viola's house",
          sublocation: "Room",
          time_of_day: "unknown",
          time_certainty: "unknown",
          cast: [
            { name: "Viola", appearance_type: "onscreen" },
            { name: "Merikh", appearance_type: "voice_only" },
          ],
          props: ["Phone"],
          vehicles: [],
          special_requirements: ["sfx"],
          sound_notes: ["Phone line crackle"],
          screenplay_block_keys: ["ep2_sc1_b001"],
          source_segment_keys: [violaCallSegKey],
        },
      ],
      qa_summary: {
        passed: true,
        blocking_count: 0,
        warning_count: 0,
        notes: ["Gate A Jethro attribution applied cleanly; Seth knowledge preserved."],
      },
      issues: [],
    };

    let calls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return new Response(
          JSON.stringify({
            data: {
              endpoints: [
                {
                  name: "mock",
                  supported_parameters: ["structured_outputs", "response_format"],
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      calls += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        response_format?: { json_schema?: { name?: string } };
      };
      const payload =
        body.response_format?.json_schema?.name === "pass5_production_qa"
          ? mockPass5
          : mockPass4;
      return new Response(
        JSON.stringify({
          id: `gen-s5-${calls}`,
          choices: [{ message: { content: JSON.stringify(payload) } }],
          usage: {
            prompt_tokens: 900,
            completion_tokens: 600,
            total_tokens: 1500,
            cost: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // 1. Run Pass 4 & Pass 5
    const p4 = await runPass4Screenplay(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    expect(p4.reused).toBe(false);
    expect(p4.proposedAdditionCount).toBe(1);

    const p5 = await runPass5ProductionQA(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    expect(p5.reused).toBe(false);
    expect(p5.deterministicChecks.verbatimDialogueMatched).toBe(1);

    // 2. Reuse check (0 new calls)
    const callsBeforeReuse = calls;
    const p4Again = await runPass4Screenplay(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    const p5Again = await runPass5ProductionQA(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    expect(p4Again.reused).toBe(true);
    expect(p5Again.reused).toBe(true);
    expect(calls).toBe(callsBeforeReuse);

    // 3. Gate B blocks when proposed original addition is NOT accepted
    expect(() =>
      approveGateB(sqlite, {
        projectId,
        sourceDocumentId,
        acceptedAdditionBlockKeys: [],
      })
    ).toThrow(GateBBlockedError);

    // 4. Gate B succeeds when proposed addition is explicitly accepted
    const approved = approveGateB(sqlite, {
      projectId,
      sourceDocumentId,
      acceptedAdditionBlockKeys: ["ep1_sc1_b003"],
      producerNotes: "Approved for Stage 2 & Stage 3 handoff.",
    });
    expect(approved.gateBArtifact.status).toBe("approved");

    // Verify existing locked Stage 2 asset ("Rashel") was PRESERVED untouched
    const rashelRow = sqlite
      .prepare("SELECT local_file_path, is_locked FROM assets WHERE id = 'asset-rashel-locked'")
      .get() as { local_file_path: string; is_locked: number };
    expect(rashelRow.local_file_path).toBe("/assets/locked-rashel-sheet.png");
    expect(rashelRow.is_locked).toBe(1);
    expect(approved.decision.stage2_projection.preservedAssetLabels).toContain("Rashel");

    // Verify mention-only ("Karla") & offscreen-only ("Rashel's house") were NOT created as Stage 2 assets!
    const allAssetLabels = (
      sqlite
        .prepare("SELECT label FROM assets WHERE project_id = ?")
        .all(projectId) as { label: string }[]
    ).map((r) => r.label);
    expect(allAssetLabels).not.toContain("Karla");
    expect(allAssetLabels).not.toContain("Rashel's house");
    expect(allAssetLabels).toContain("Jethro");
    expect(allAssetLabels).toContain("Jethro's fortress");

    // Verify Stage 3 episodes projected with authoritative screenplay artifact ref
    const epRows = sqlite
      .prepare(
        "SELECT episode_number, title, script_md, continuity_ledger_json FROM episodes WHERE project_id = ? ORDER BY episode_number ASC"
      )
      .all(projectId) as {
      episode_number: number;
      title: string;
      script_md: string;
      continuity_ledger_json: string;
    }[];
    expect(epRows).toHaveLength(2);
    expect(epRows[0].script_md).toContain("ep1_sc1_b002");
    const ep0Ledger = JSON.parse(epRows[0].continuity_ledger_json);
    expect(ep0Ledger.timeOfDay).toBe("Continuous");
    expect(Array.isArray(ep0Ledger.characters)).toBe(true);
    expect(ep0Ledger._screenplayRef.artifactId).toBe(p4.artifact.id);

    // Verify Gate B state reflects approved status
    const bState = getGateBState(sqlite, { projectId, sourceDocumentId });
    expect(bState.artifacts.gateB?.status).toBe("approved");

    // 5. Mandatory Stage 3 Handoff: Exact Dialogue Fragment Reconstruction
    const ep1Dialogue = mockPass4.episodes[0].scenes[0].blocks[1]; // ep1_sc1_b002
    const frags = sliceDialogueBlockIntoFragments(1, ep1Dialogue, [30]);
    expect(frags).toHaveLength(2);

    const exactCheck = verifyDialogueReconstruction(mockPass4, 1, [
      {
        clipCode: "1.1",
        screenplayArtifactId: p4.artifact.id,
        screenplaySceneId: "ep1_sc1",
        screenplayBlockIds: ["ep1_sc1_b001", "ep1_sc1_b002"],
        dialogueFragments: [frags[0]],
      },
      {
        clipCode: "1.2",
        screenplayArtifactId: p4.artifact.id,
        screenplaySceneId: "ep1_sc1",
        screenplayBlockIds: ["ep1_sc1_b002", "ep1_sc1_b003"],
        dialogueFragments: [frags[1]],
      },
    ]);
    expect(exactCheck.ok).toBe(true);
    expect(exactCheck.verifiedDialogueBlocks).toBe(1);

    // Mutating even 1 word MUST FAIL reconstruction!
    const mutatedCheck = verifyDialogueReconstruction(mockPass4, 1, [
      {
        clipCode: "1.1",
        screenplayArtifactId: p4.artifact.id,
        screenplaySceneId: "ep1_sc1",
        screenplayBlockIds: ["ep1_sc1_b002"],
        dialogueFragments: [
          { ...frags[0], text: frags[0].text.replace("made sure", "ensured") },
          frags[1],
        ],
      },
    ]);
    expect(mutatedCheck.ok).toBe(false);
    expect(mutatedCheck.errors.some((e) => e.includes("verbatim mismatch"))).toBe(true);
  });
});
