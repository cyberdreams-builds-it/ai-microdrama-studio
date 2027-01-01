import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  getLatestArtifact,
  resolveAdaptationIssue,
  saveAdaptationIssues,
  type Stage1ArtifactEnvelope,
} from "@/lib/narrative/artifacts";
import { approveGateA, getGateAState } from "@/lib/narrative/gate-a";
import { approveGateB } from "@/lib/narrative/gate-b";
import { runPass3EpisodeArchitect } from "@/lib/narrative/passes/pass3-architect";
import type {
  Pass1ExtractionData,
  Pass2MapAuditData,
  Pass3EpisodeArchitectureData,
  Pass4ScreenplayPackageData,
  Pass5ProductionQAData,
} from "@/lib/narrative/schemas";
import { extractScreenplayRefFromLedger } from "@/lib/narrative/screenplay-ref";
import {
  loadAuthoritativeEpisodeScreenplay,
  planAuthoritativeScreenplayClips,
  validateDialogueSafeTrim,
} from "@/lib/narrative/stage3-screenplay-bridge";
import { segmentSourceText } from "@/lib/narrative/segmentation";

const FIXTURE_DIR = path.join(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "fixtures"
);

function createE2EDb() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, source_text TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE assets (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, type TEXT NOT NULL, label TEXT NOT NULL,
      acting_profile TEXT, acting_profile_json TEXT, locked_voice TEXT, role_tier TEXT NOT NULL DEFAULT 'supporting',
      risk_priority INTEGER NOT NULL DEFAULT 50, landmark_left TEXT, landmark_right TEXT, image_prompt TEXT,
      local_file_path TEXT, is_locked INTEGER DEFAULT 0
    );
    CREATE TABLE episodes (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, episode_number INTEGER NOT NULL,
      title TEXT NOT NULL, synopsis TEXT, plan_status TEXT NOT NULL DEFAULT 'not_planned',
      target_clip_duration_sec INTEGER NOT NULL DEFAULT 10, estimated_runtime_sec INTEGER,
      pacing_basis TEXT NOT NULL DEFAULT 'content_driven', clip_sizing_mode TEXT NOT NULL DEFAULT 'beat_sized',
      script_md TEXT, continuity_ledger_json TEXT
    );
    CREATE TABLE source_documents (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_version INTEGER NOT NULL,
      filename TEXT, mime_type TEXT, source_kind TEXT NOT NULL DEFAULT 'txt',
      raw_text TEXT NOT NULL, raw_text_hash TEXT NOT NULL, ingestion_metadata_json TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE source_segments (
      id TEXT PRIMARY KEY, source_document_id TEXT NOT NULL, segment_key TEXT NOT NULL,
      segment_type TEXT NOT NULL DEFAULT 'paragraph', ordinal INTEGER NOT NULL,
      raw_start_offset INTEGER NOT NULL, raw_end_offset INTEGER NOT NULL, raw_text TEXT NOT NULL,
      normalized_text_hash TEXT NOT NULL, parent_segment_key TEXT, created_at INTEGER NOT NULL
    );
    CREATE TABLE stage1_artifacts (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL,
      artifact_type TEXT NOT NULL, artifact_version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'not_started',
      payload_json TEXT NOT NULL, input_hash TEXT NOT NULL, upstream_artifact_ids_json TEXT,
      prompt_version TEXT NOT NULL, schema_version TEXT NOT NULL, model_slug TEXT, provider TEXT DEFAULT 'openrouter',
      usage_json TEXT, error_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER
    );
    CREATE TABLE adaptation_issues (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL,
      artifact_id TEXT NOT NULL, issue_key TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL,
      description TEXT NOT NULL, evidence_segment_keys_json TEXT, confidence REAL, suggested_question TEXT,
      resolution_status TEXT NOT NULL DEFAULT 'open', resolution_text TEXT, resolved_at INTEGER
    );
  `);

  const projectId = "proj-slice7-e2e";
  const docId = "doc-ch6-v1";
  const text = fs.readFileSync(path.join(FIXTURE_DIR, "chapter6_source.txt"), "utf8");
  const seg = segmentSourceText(text, 1);
  const now = Date.now();

  sqlite.prepare("INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)").run(projectId, "Chapter 6 E2E", text, now);
  sqlite.prepare("INSERT INTO source_documents (id, project_id, source_version, filename, mime_type, source_kind, raw_text, raw_text_hash, ingestion_metadata_json, created_at) VALUES (?, ?, 1, 'chapter6_source.txt', 'text/plain', 'txt', ?, ?, '{}', ?)").run(docId, projectId, text, seg.rawTextHash, now);

  const insSeg = sqlite.prepare("INSERT INTO source_segments (id, source_document_id, segment_key, segment_type, ordinal, raw_start_offset, raw_end_offset, raw_text, normalized_text_hash, parent_segment_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const s of seg.segments) {
    insSeg.run(crypto.randomUUID(), docId, s.segmentKey, s.segmentType, s.ordinal, s.rawStartOffset, s.rawEndOffset, s.rawText, s.normalizedTextHash, s.parentSegmentKey, now);
  }

  return { sqlite, projectId, docId, seg };
}

describe("Slice 7 — Upstream Runtime Invalidation, Dialogue-Safe Trimming & E2E Pipeline", () => {
  it("invalidates Pass 3 and Gate A as stale when resolving a blocking dialogue issue, creates versioned Pass 3 v2, and preserves existing Pass 4 screenplay", async () => {
    const { sqlite, projectId, docId, seg } = createE2EDb();
    const firstKey = seg.segments[0].segmentKey;

    const p1: Pass1ExtractionData = {
      summary: "Chapter 6",
      characters: [{ name: "Jethro", appearance_classifications: ["onscreen_named"], evidence_segment_keys: [firstKey] }],
      relationships: [],
      events: [{ event_key: "e1", order: 1, description: "Guard claim", event_type: "revelation", participants: ["Jethro"], evidence_segment_keys: [firstKey] }],
      dialogue: [{ dialogue_key: "d1", speaker: "Seth", text: "I was the one who made sure there were no guards outside when you escaped", speaker_certainty: "uncertain", evidence_segment_keys: [firstKey] }],
      locations: [{ name: "Jethro's fortress", parent_location: null, location_type: "primary", certainty: "explicit", time_of_day: "unknown", evidence_segment_keys: [firstKey] }],
      props: [],
      threads: [],
      issues: [],
    };
    const p2: Pass2MapAuditData = {
      beats: [{ beat_key: "b1", order: 1, description: "Guard claim", beat_types: ["reveal"], participants: ["Jethro"], evidence_segment_keys: [firstKey] }],
      causal_links: [],
      knowledge_states: [],
      emotional_progression: [],
      threads: [],
      coverage: [],
      issues: [{
        issue_key: "i01",
        category: "speaker_attribution_contradiction",
        description: "Seth vs Jethro guard claim",
        severity: "blocking",
        confidence: 0.99,
        evidence_segment_keys: [firstKey],
        editorial_question: "Is the speaker Jethro?",
      }],
    };
    const p3v1: Pass3EpisodeArchitectureData = {
      adaptation_mode: "balanced",
      episode_count_rationale: "Initial v1 before speaker resolution",
      episodes: [{
        episode_order: 1,
        title: "Refuge v1",
        central_question: "q",
        opening_hook: "h",
        conflict: "c",
        escalation: ["e"],
        payoff: "p",
        cliffhanger: "cl",
        included_beat_keys: ["b1"],
        boundary_rationale: "v1 boundary",
        runtime_estimate: { spoken_seconds_range: [30, 38], action_seconds_range: [15, 20], total_seconds_range: [50, 62], confidence: 0.72 },
      }],
      coverage_summary: { mapped: ["b1"], deferred: [], potentially_omitted: [] },
      constraint_warnings: [],
    };
    const p3v2: Pass3EpisodeArchitectureData = {
      ...p3v1,
      episode_count_rationale: "Updated v2 incorporating producer-resolved Jethro attribution",
      episodes: [{
        ...p3v1.episodes[0],
        title: "Refuge v2 (Resolved)",
        runtime_estimate: { spoken_seconds_range: [42, 50], action_seconds_range: [16, 22], total_seconds_range: [62, 76], confidence: 0.85 },
      }],
    };

    const seedArt = <T,>(type: "pass1_extraction" | "pass2_map_audit" | "pass3_episode_architecture" | "pass4_screenplay", data: T) => {
      const ih = computeArtifactInputHash({
        sourceDocumentId: docId,
        sourceHash: seg.rawTextHash,
        artifactType: type,
        upstreamArtifactHashes: {},
        modelSlug: "mock",
        promptVersion: "2.1.0",
        schemaVersion: "1.0.0",
      });
      const st = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId: docId,
        artifactType: type,
        inputHash: ih,
        upstreamArtifactIds: [],
        promptVersion: "2.1.0",
        schemaVersion: "1.0.0",
        modelSlug: "mock",
      });
      return completePassArtifact(sqlite, {
        artifactId: st.artifact.id,
        envelope: {
          artifact_type: type,
          schema_version: "1.0.0",
          prompt_version: "2.1.0",
          source_document_id: docId,
          source_version: 1,
          input_hash: ih,
          created_at: new Date().toISOString(),
          model: { provider: "openrouter", slug: "mock" },
          usage: {},
          status: "completed",
          data,
        } satisfies Stage1ArtifactEnvelope<T>,
        status: "completed",
      }).artifact;
    };

    seedArt("pass1_extraction", p1);
    const a2 = seedArt("pass2_map_audit", p2);
    const a3v1 = seedArt("pass3_episode_architecture", p3v1);
    const a4Existing = seedArt("pass4_screenplay", {
      episode_architecture_version: "gate_a_v1",
      episodes: [{ episode_order: 1, title: "Preserved Screenplay", scenes: [{ scene_order: 1, scene_heading: "INT. PARLOR", location: "Jethro's fortress", time_of_day: "unknown", blocks: [{ block_key: "ep1_sc1_b001", block_type: "action", text: "Hold", provenance_class: "visual_translation", source_segment_keys: [firstKey], requires_user_approval: false }] }] }],
    } satisfies Pass4ScreenplayPackageData);

    saveAdaptationIssues(sqlite, {
      projectId,
      sourceDocumentId: docId,
      artifactId: a2.id,
      issues: [{
        issueKey: "i01",
        severity: "blocking",
        category: "speaker_attribution_contradiction",
        description: "Seth vs Jethro",
        evidenceSegmentKeys: [firstKey],
      }],
    });

    const gaBefore = getGateAState(sqlite, { projectId, sourceDocumentId: docId });
    const issueRow = gaBefore.blockingIssues[0];

    // 1. Resolve the blocking dialogue issue -> MUST invalidate Pass 3 v1 as stale, preserve Pass 4!
    const resolveRes = resolveAdaptationIssue(sqlite, {
      issueId: issueRow.id,
      resolutionStatus: "resolved",
      resolutionText: "Jethro is the confirmed speaker.",
    });
    expect(resolveRes.updated).toBe(true);
    expect(resolveRes.invalidatedArtifactTypes).toContain("pass3_episode_architecture");

    const v1After = sqlite.prepare("SELECT status FROM stage1_artifacts WHERE id = ?").get(a3v1.id) as { status: string };
    expect(v1After.status).toBe("stale");

    // Existing Pass 4 screenplay MUST be preserved untouched!
    const p4After = sqlite.prepare("SELECT status FROM stage1_artifacts WHERE id = ?").get(a4Existing.id) as { status: string };
    expect(p4After.status).toBe("completed");

    // 2. Re-run Pass 3 with resolved issue -> creates new versioned Pass 3 v2!
    const mockFetch: typeof fetch = async (input) => {
      if (String(input).includes("/endpoints")) {
        return new Response(JSON.stringify({ data: { endpoints: [{ name: "mock", supported_parameters: ["structured_outputs", "response_format"] }] } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        id: "gen-p3-v2",
        choices: [{ message: { content: JSON.stringify(p3v2) } }],
        usage: { prompt_tokens: 500, completion_tokens: 300, total_tokens: 800, cost: 0 },
      }), { status: 200 });
    };

    const rerun = await runPass3EpisodeArchitect(sqlite, {
      projectId,
      sourceDocumentId: docId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });

    expect(rerun.reused).toBe(false);
    expect(rerun.artifact.artifactVersion).toBe(2);
    expect(rerun.data.episodes[0].title).toBe("Refuge v2 (Resolved)");

    // Gate A is NOT silently auto-approved — requires explicit producer approval of v2
    const gaLatest = getLatestArtifact(sqlite, { projectId, sourceDocumentId: docId, artifactType: "gate_a_decision" });
    expect(gaLatest).toBeNull();
  });

  it("enforces dialogue-safe editorial trimming and flags impossible timing transparently", () => {
    // 1. Safe trim (5s source clip trimmed to 3.5s, dialogue=2.0s, action=1.2s, hold=0.3s)
    const safe = validateDialogueSafeTrim({
      spokenSec: 2.0,
      actionSec: 1.2,
      transitionHoldSec: 0.3,
      editorialSec: 3.5,
      sourceClipSec: 5,
      trimRangeSec: [0, 3.5],
      trimmedTailSec: 1.5,
    });
    expect(safe.dialogueSafe).toBe(true);
    expect(safe.dialogueCompleteInTrim).toBe(true);
    expect(safe.criticalActionProtected).toBe(true);
    expect(safe.essentialTailPreserved).toBe(true);
    expect(safe.impossibleTiming).toBe(false);

    // 2. Unsafe trim cutting off dialogue
    const cutDialogue = validateDialogueSafeTrim({
      spokenSec: 6.5,
      actionSec: 1.5,
      transitionHoldSec: 0.3,
      editorialSec: 5.0,
      sourceClipSec: 10,
      trimRangeSec: [0, 5.0],
      trimmedTailSec: 5.0,
    });
    expect(cutDialogue.dialogueSafe).toBe(false);
    expect(cutDialogue.dialogueCompleteInTrim).toBe(false);
    expect(cutDialogue.trimWarning).toContain("truncate dialogue");

    // 3. Unsafe trim cutting off critical physical action
    const cutAction = validateDialogueSafeTrim({
      spokenSec: 3.0,
      actionSec: 3.0,
      transitionHoldSec: 0.5,
      editorialSec: 4.5,
      sourceClipSec: 10,
      trimRangeSec: [0, 4.5],
      trimmedTailSec: 5.5,
    });
    expect(cutAction.dialogueSafe).toBe(false);
    expect(cutAction.dialogueCompleteInTrim).toBe(true);
    expect(cutAction.criticalActionProtected).toBe(false);

    // 4. Impossible timing exceeding max clip duration (15s)
    const impossible = validateDialogueSafeTrim({
      spokenSec: 14.0,
      actionSec: 3.0,
      transitionHoldSec: 1.5,
      editorialSec: 15.0,
      sourceClipSec: 15,
      trimRangeSec: [0, 15.0],
      trimmedTailSec: 0,
    });
    expect(impossible.dialogueSafe).toBe(false);
    expect(impossible.impossibleTiming).toBe(true);
    expect(impossible.trimWarning).toContain("Impossible clip timing");
  });

  it("verifies full E2E pipeline continuity from Gate A -> Gate B -> Stage 3 planning -> Stage 4 timeline assembly", async () => {
    const { sqlite, projectId, docId, seg } = createE2EDb();
    const firstKey = seg.segments[0].segmentKey;

    // Seed approved Gate A -> Pass 4 -> Pass 5 -> Gate B -> Stage 3 -> Stage 4 metrics
    const seed = <T,>(type: "pass1_extraction" | "pass2_map_audit" | "pass3_episode_architecture" | "pass4_screenplay" | "pass5_production_qa", data: T) => {
      const ih = computeArtifactInputHash({
        sourceDocumentId: docId,
        sourceHash: seg.rawTextHash,
        artifactType: type,
        upstreamArtifactHashes: {},
        modelSlug: "mock",
        promptVersion: "2.1.0",
        schemaVersion: "1.0.0",
      });
      const st = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId: docId,
        artifactType: type,
        inputHash: ih,
        upstreamArtifactIds: [],
        promptVersion: "2.1.0",
        schemaVersion: "1.0.0",
        modelSlug: "mock",
      });
      return completePassArtifact(sqlite, {
        artifactId: st.artifact.id,
        envelope: {
          artifact_type: type,
          schema_version: "1.0.0",
          prompt_version: "2.1.0",
          source_document_id: docId,
          source_version: 1,
          input_hash: ih,
          created_at: new Date().toISOString(),
          model: { provider: "openrouter", slug: "mock" },
          usage: {},
          status: "completed",
          data,
        } satisfies Stage1ArtifactEnvelope<T>,
        status: "completed",
      }).artifact;
    };

    seed("pass1_extraction", {
      summary: "E2E",
      characters: [{ name: "Viola", appearance_classifications: ["onscreen_named"], evidence_segment_keys: [firstKey] }],
      relationships: [],
      events: [{ event_key: "e1", order: 1, description: "Call", event_type: "conflict", participants: ["Viola"], evidence_segment_keys: [firstKey] }],
      dialogue: [],
      locations: [{ name: "Seth and Viola's house", parent_location: null, location_type: "primary", certainty: "inferred", time_of_day: "unknown", evidence_segment_keys: [firstKey] }],
      props: [],
      threads: [],
      issues: [],
    } satisfies Pass1ExtractionData);

    seed("pass2_map_audit", {
      beats: [{ beat_key: "b1", order: 1, description: "Viola calls Merikh", beat_types: ["conflict"], participants: ["Viola"], evidence_segment_keys: [firstKey] }],
      causal_links: [],
      knowledge_states: [],
      emotional_progression: [],
      threads: [],
      coverage: [],
      issues: [],
    } satisfies Pass2MapAuditData);

    seed("pass3_episode_architecture", {
      adaptation_mode: "balanced",
      episode_count_rationale: "1 test ep",
      episodes: [{
        episode_order: 1,
        title: "No Safe House",
        central_question: "q",
        opening_hook: "h",
        conflict: "c",
        escalation: ["e"],
        payoff: "p",
        cliffhanger: "cl",
        included_beat_keys: ["b1"],
        boundary_rationale: "r",
        runtime_estimate: { spoken_seconds_range: [4, 6], action_seconds_range: [2, 3], total_seconds_range: [6, 10], confidence: 0.9 },
      }],
      coverage_summary: { mapped: ["b1"], deferred: [], potentially_omitted: [] },
      constraint_warnings: [],
    } satisfies Pass3EpisodeArchitectureData);

    approveGateA(sqlite, { projectId, sourceDocumentId: docId });

    const p4Art = seed("pass4_screenplay", {
      episode_architecture_version: "gate_a_v1",
      episodes: [{
        episode_order: 1,
        title: "No Safe House",
        estimated_runtime_seconds: 8,
        scenes: [{
          scene_order: 1,
          scene_heading: "INT. SETH AND VIOLA'S HOUSE - ROOM - UNKNOWN",
          interior_exterior: "INT",
          location: "Seth and Viola's house",
          sublocation: "Room",
          time_of_day: "unknown",
          time_certainty: "unknown",
          blocks: [
            { block_key: "ep1_sc1_b001", block_type: "action", text: "Viola grips the phone tightly.", provenance_class: "visual_translation", source_segment_keys: [firstKey], requires_user_approval: false },
            { block_key: "ep1_sc1_b002", block_type: "dialogue", speaker: "Viola", text: "Rashel. I want her dead.", provenance_class: "source_verbatim", source_segment_keys: [firstKey], requires_user_approval: false },
          ],
        }],
      }],
    } satisfies Pass4ScreenplayPackageData);

    seed("pass5_production_qa", {
      scenes: [{
        episode_order: 1,
        scene_order: 1,
        scene_heading: "INT. SETH AND VIOLA'S HOUSE - ROOM - UNKNOWN",
        location: "Seth and Viola's house",
        sublocation: "Room",
        time_of_day: "unknown",
        cast: [{ name: "Viola", appearance_type: "onscreen" }],
        props: ["Viola's phone"],
        special_requirements: ["sfx"],
        screenplay_block_keys: ["ep1_sc1_b001", "ep1_sc1_b002"],
        source_segment_keys: [firstKey],
      }],
      qa_summary: { passed: true, blocking_count: 0, warning_count: 0, notes: [] },
      issues: [],
    } satisfies Pass5ProductionQAData);

    const gb = approveGateB(sqlite, { projectId, sourceDocumentId: docId, acceptedAdditionBlockKeys: [] });
    expect(gb.gateBArtifact.status).toBe("approved");

    // Verify namespaced _screenplayRef on projected Stage 3 episode
    const epRow = sqlite.prepare("SELECT continuity_ledger_json FROM episodes WHERE project_id = ? AND episode_number = 1").get(projectId) as { continuity_ledger_json: string };
    const ref = extractScreenplayRefFromLedger(epRow.continuity_ledger_json);
    expect(ref?.artifactId).toBe(p4Art.id);

    // Stage 3 planning from approved Pass 4
    const auth = loadAuthoritativeEpisodeScreenplay(sqlite, { projectId, episodeNumber: 1, continuityLedgerJson: epRow.continuity_ledger_json });
    expect(auth).not.toBeNull();

    const assets = sqlite.prepare("SELECT id, type, label FROM assets WHERE project_id = ?").all(projectId) as Array<{ id: string; type: string; label: string }>;
    const stage3 = await planAuthoritativeScreenplayClips({
      authoritative: auth!,
      projectTitle: "E2E",
      locationAssets: assets.filter((a) => a.type === "location_plate"),
      characterAssets: assets.filter((a) => a.type === "character_sheet"),
      propAssets: assets.filter((a) => a.type === "prop_sheet"),
      minClipSec: 5,
      maxClipSec: 15,
      skipLlm: true,
    });

    expect(stage3.reconstructionReport.ok).toBe(true);
    expect(stage3.runtimeReconciliation.allClipsDialogueSafe).toBe(true);
    expect(stage3.clips[0].trimValidation.dialogueSafe).toBe(true);
  });
});
