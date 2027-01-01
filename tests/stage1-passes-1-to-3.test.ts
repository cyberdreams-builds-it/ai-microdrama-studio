import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveAdaptationIssue } from "@/lib/narrative/artifacts";
import { getStage1EngineMode } from "@/lib/narrative/feature-flag";
import {
  approveGateA,
  GateABlockedError,
  getGateAState,
} from "@/lib/narrative/gate-a";
import {
  normalizeLocationHierarchy,
  runPass1Extraction,
} from "@/lib/narrative/passes/pass1-extract";
import { runPass2MapAudit } from "@/lib/narrative/passes/pass2-map-audit";
import { runPass3EpisodeArchitect } from "@/lib/narrative/passes/pass3-architect";
import {
  type Pass1ExtractionData,
  type Pass2MapAuditData,
  type Pass3EpisodeArchitectureData,
  validatePass2Invariants,
  validatePass3Invariants,
} from "@/lib/narrative/schemas";
import { segmentSourceText } from "@/lib/narrative/segmentation";

const FIXTURE_DIR = path.join(
  process.cwd(),
  "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
  "antigravity_narrative_engine_handoff_v2",
  "fixtures"
);

function createTestV8Db(): {
  sqlite: Database.Database;
  projectId: string;
  sourceDocumentId: string;
  firstSegKey: string;
  lastSegKey: string;
  jethroQuoteSegKey: string;
} {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");

  sqlite.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      source_text TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE source_documents (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_version INTEGER NOT NULL,
      filename TEXT,
      mime_type TEXT,
      source_kind TEXT NOT NULL DEFAULT 'paste',
      raw_text TEXT NOT NULL,
      raw_text_hash TEXT NOT NULL,
      ingestion_metadata_json TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(project_id, source_version)
    );

    CREATE TABLE source_segments (
      id TEXT PRIMARY KEY,
      source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      segment_key TEXT NOT NULL,
      segment_type TEXT NOT NULL DEFAULT 'paragraph',
      ordinal INTEGER NOT NULL,
      raw_start_offset INTEGER NOT NULL,
      raw_end_offset INTEGER NOT NULL,
      raw_text TEXT NOT NULL,
      normalized_text_hash TEXT NOT NULL,
      parent_segment_key TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(source_document_id, segment_key)
    );

    CREATE TABLE stage1_artifacts (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      artifact_type TEXT NOT NULL,
      artifact_version INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'not_started',
      payload_json TEXT NOT NULL,
      input_hash TEXT NOT NULL,
      upstream_artifact_ids_json TEXT,
      prompt_version TEXT NOT NULL,
      schema_version TEXT NOT NULL,
      model_slug TEXT,
      provider TEXT DEFAULT 'openrouter',
      usage_json TEXT,
      error_json TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER,
      UNIQUE(project_id, source_document_id, artifact_type, artifact_version)
    );

    CREATE TABLE adaptation_issues (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_document_id TEXT NOT NULL REFERENCES source_documents(id) ON DELETE CASCADE,
      artifact_id TEXT NOT NULL REFERENCES stage1_artifacts(id) ON DELETE CASCADE,
      issue_key TEXT NOT NULL,
      severity TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      evidence_segment_keys_json TEXT,
      confidence REAL,
      suggested_question TEXT,
      resolution_status TEXT NOT NULL DEFAULT 'open',
      resolution_text TEXT,
      resolved_at INTEGER,
      UNIQUE(project_id, source_document_id, issue_key)
    );
  `);

  const projectId = "proj-ch6-test";
  const sourceDocumentId = "doc-ch6-v1";
  const chapter6Text = fs.readFileSync(
    path.join(FIXTURE_DIR, "chapter6_source.txt"),
    "utf8"
  );
  const segmented = segmentSourceText(chapter6Text, 1);
  const now = Date.now();

  sqlite
    .prepare(
      "INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)"
    )
    .run(projectId, "Chapter 6 Benchmark", chapter6Text, now);

  sqlite
    .prepare(
      `INSERT INTO source_documents (
        id, project_id, source_version, filename, mime_type, source_kind,
        raw_text, raw_text_hash, ingestion_metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      sourceDocumentId,
      projectId,
      1,
      "chapter6_source.txt",
      "text/plain",
      "txt",
      chapter6Text,
      segmented.rawTextHash,
      JSON.stringify({ offsetUnit: segmented.offsetUnit }),
      now
    );

  const insertSeg = sqlite.prepare(
    `INSERT INTO source_segments (
      id, source_document_id, segment_key, segment_type, ordinal,
      raw_start_offset, raw_end_offset, raw_text, normalized_text_hash,
      parent_segment_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let jethroQuoteSegKey = segmented.segments[0].segmentKey;
  for (const seg of segmented.segments) {
    insertSeg.run(
      crypto.randomUUID(),
      sourceDocumentId,
      seg.segmentKey,
      seg.segmentType,
      seg.ordinal,
      seg.rawStartOffset,
      seg.rawEndOffset,
      seg.rawText,
      seg.normalizedTextHash,
      seg.parentSegmentKey,
      now
    );
    if (
      seg.rawText
        .toLowerCase()
        .includes("made sure there were no guards outside")
    ) {
      jethroQuoteSegKey = seg.segmentKey;
    }
  }

  return {
    sqlite,
    projectId,
    sourceDocumentId,
    firstSegKey: segmented.segments[0].segmentKey,
    lastSegKey: segmented.segments[segmented.segments.length - 1].segmentKey,
    jethroQuoteSegKey,
  };
}

function buildMockPass1(
  firstSegKey: string,
  jethroQuoteSegKey: string,
  lastSegKey: string
): Pass1ExtractionData {
  return {
    summary:
      "Rashel escapes the fortress compound, learns someone cleared the outside guards, and hides with Jethro while Viola and Merikh secretly plot against her.",
    characters: [
      {
        name: "Rashel",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [firstSegKey, jethroQuoteSegKey],
      },
      {
        name: "Viola",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [firstSegKey, lastSegKey],
      },
      {
        name: "Merikh",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [lastSegKey],
      },
      {
        name: "Seth",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [firstSegKey],
      },
      {
        name: "Jethro",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [jethroQuoteSegKey],
      },
      {
        name: "Veronica",
        appearance_classifications: ["onscreen_named"],
        evidence_segment_keys: [firstSegKey],
      },
      {
        name: "Karla",
        appearance_classifications: ["mentioned_only"],
        evidence_segment_keys: [jethroQuoteSegKey],
      },
      {
        name: "Charlene",
        appearance_classifications: ["mentioned_only"],
        evidence_segment_keys: [firstSegKey],
      },
      {
        name: "Fortress Guards",
        aliases: ["Seth's men"],
        appearance_classifications: ["onscreen_unnamed_group"],
        evidence_segment_keys: [firstSegKey],
      },
    ],
    relationships: [
      {
        from_character: "Viola",
        to_character: "Merikh",
        relationship: "secret_affair",
        certainty: "explicit",
        evidence_segment_keys: [lastSegKey],
      },
    ],
    events: [
      {
        event_key: "ev_1",
        order: 1,
        description: "Rashel escapes the compound past an unguarded perimeter.",
        event_type: "action",
        participants: ["Rashel", "Fortress Guards"],
        certainty: "explicit",
        evidence_segment_keys: [firstSegKey],
      },
      {
        event_key: "ev_2",
        order: 2,
        description:
          "During Jethro's conversation with Rashel, the guard-removal confession is attributed to Seth (possible speaker typo).",
        event_type: "revelation",
        participants: ["Rashel", "Jethro"],
        cause_event_keys: ["ev_1"],
        certainty: "uncertain",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
      {
        event_key: "ev_3",
        order: 3,
        description: "Viola and Merikh secretly plot to kill Rashel.",
        event_type: "conflict",
        participants: ["Viola", "Merikh"],
        cause_event_keys: ["ev_1"],
        certainty: "explicit",
        evidence_segment_keys: [lastSegKey],
      },
    ],
    dialogue: [
      {
        dialogue_key: "dlg_1",
        speaker: "Seth",
        text: "I was the one who made sure there were no guards outside when you escaped",
        speaker_certainty: "uncertain",
        addressee: "Rashel",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
    locations: [
      {
        name: "Fortress / Escape Compound",
        location_type: "primary",
        certainty: "inferred",
        time_of_day: "unknown",
        evidence_segment_keys: [firstSegKey],
      },
      {
        name: "Jethro's Residence",
        location_type: "primary",
        certainty: "explicit",
        time_of_day: "unknown",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
    props: [
      {
        name: "Borrowed Car & Car Key",
        category: "vehicle",
        owner: "Karla",
        certainty: "uncertain",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
    threads: [
      {
        thread: "Rashel's escape and survival",
        status: "active",
        participants: ["Rashel", "Jethro"],
        evidence_segment_keys: [firstSegKey],
      },
      {
        thread: "Viola and Merikh's secret affair and murder plot",
        status: "active",
        participants: ["Viola", "Merikh", "Rashel"],
        evidence_segment_keys: [lastSegKey],
      },
    ],
    issues: [
      {
        category: "speaker_attribution",
        description:
          "During Jethro's scene with Rashel, the guard-removal confession is attributed to Seth instead of Jethro.",
        severity: "blocking",
        confidence: 0.94,
        editorial_question:
          "Should this line be corrected to Jethro or retained as written?",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
  };
}

function buildMockPass2(
  firstSegKey: string,
  jethroQuoteSegKey: string,
  lastSegKey: string
): Pass2MapAuditData {
  return {
    beats: [
      {
        beat_key: "beat_1",
        order: 1,
        description: "Rashel escapes the compound and evades searchers.",
        beat_types: ["action", "suspense"],
        participants: ["Rashel", "Fortress Guards"],
        dramatic_function: "inciting_escape",
        certainty: "explicit",
        evidence_segment_keys: [firstSegKey],
      },
      {
        beat_key: "beat_2",
        order: 2,
        description:
          "Rashel meets Jethro; confession that outside guards were cleared (possible Seth/Jethro attribution error).",
        beat_types: ["reveal", "emotional"],
        participants: ["Rashel", "Jethro"],
        dramatic_function: "ally_reveal",
        certainty: "uncertain",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
      {
        beat_key: "beat_3",
        order: 3,
        description:
          "Viola and Merikh seal their secret plan to eliminate Rashel.",
        beat_types: ["conflict", "reveal"],
        participants: ["Viola", "Merikh", "Seth"],
        dramatic_function: "conspiracy_escalation",
        certainty: "explicit",
        evidence_segment_keys: [lastSegKey],
      },
    ],
    causal_links: [
      {
        from_beat_key: "beat_1",
        to_beat_key: "beat_2",
        relationship: "causes",
        certainty: "explicit",
        evidence_segment_keys: [firstSegKey, jethroQuoteSegKey],
      },
      {
        from_beat_key: "beat_1",
        to_beat_key: "beat_3",
        relationship: "escalates",
        certainty: "explicit",
        evidence_segment_keys: [lastSegKey],
      },
    ],
    knowledge_states: [
      {
        character: "Seth",
        beat_key: "beat_3",
        knowledge_type: "unaware",
        claim:
          "Viola and Merikh are having a secret affair and conspiring to kill Rashel",
        certainty: "explicit",
        evidence_segment_keys: [lastSegKey],
      },
      {
        character: "Rashel",
        beat_key: "beat_2",
        knowledge_type: "knows",
        claim: "Someone intentionally removed the outside guards",
        certainty: "explicit",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
    emotional_progression: [
      {
        character: "Rashel",
        beat_key: "beat_1",
        emotion: "desperate urgency",
        trigger: "escaping the compound",
        certainty: "explicit",
        evidence_segment_keys: [firstSegKey],
      },
      {
        character: "Rashel",
        beat_key: "beat_2",
        emotion: "guarded relief",
        trigger: "learning she has an inside ally",
        certainty: "explicit",
        evidence_segment_keys: [jethroQuoteSegKey],
      },
    ],
    threads: [
      {
        thread: "Rashel's escape and survival",
        status: "active",
        related_beat_keys: ["beat_1", "beat_2"],
        next_expected_question: "Can Jethro keep Rashel hidden from Seth's men?",
      },
      {
        thread: "Viola and Merikh's secret affair",
        status: "advanced",
        related_beat_keys: ["beat_3"],
        next_expected_question: "Will Seth discover their betrayal?",
      },
    ],
    coverage: [
      {
        source_event_key: "ev_1",
        status: "mapped",
        mapped_beat_keys: ["beat_1"],
        reason: "Opening escape mapped to beat_1",
      },
      {
        source_event_key: "ev_2",
        status: "mapped",
        mapped_beat_keys: ["beat_2"],
        reason: "Jethro refuge reveal mapped to beat_2",
      },
      {
        source_event_key: "ev_3",
        status: "mapped",
        mapped_beat_keys: ["beat_3"],
        reason: "Viola/Merikh conspiracy mapped to beat_3",
      },
    ],
    issues: [
      {
        issue_key: "speaker_attribution_jethro_scene",
        category: "speaker_attribution",
        description:
          "Possible Seth/Jethro speaker attribution typo on the guard-removal confession.",
        severity: "blocking",
        confidence: 0.95,
        evidence_segment_keys: [jethroQuoteSegKey],
        editorial_question:
          "Confirm whether Jethro should speak the guard-removal line in Pass 4.",
        suggested_interpretation:
          "Likely Jethro speaking, but requires explicit producer confirmation.",
      },
      {
        issue_key: "vehicle_ownership_and_return",
        category: "prop_continuity",
        description:
          "Rashel borrows Karla's car earlier, but later dialogue refers to Jethro's car and key.",
        severity: "blocking",
        confidence: 0.88,
        evidence_segment_keys: [jethroQuoteSegKey],
        editorial_question:
          "Clarify whether Rashel switches vehicles or whether the car belongs to Karla/Jethro.",
      },
      {
        issue_key: "escape_building_compound_identity",
        category: "location_identity",
        description:
          "Whether the opening escape building and Seth/Viola's residence are the same compound is inferential.",
        severity: "warning",
        confidence: 0.72,
        evidence_segment_keys: [firstSegKey],
        editorial_question:
          "Should both scenes share the same exterior compound design?",
      },
      {
        issue_key: "unspecified_time_of_day",
        category: "timeline_setting",
        description:
          "Exact time of day is not explicitly stated for every scene.",
        severity: "note",
        confidence: 0.65,
        evidence_segment_keys: [firstSegKey],
        editorial_question: "Confirm lighting continuity across Chapter 6.",
      },
    ],
  };
}

function buildMockPass3(): Pass3EpisodeArchitectureData {
  // Deliberately 3 episodes (NOT hardcoded to 5!) to prove dynamic Balanced Adaptation
  return {
    adaptation_mode: "balanced",
    episode_count_rationale:
      "Chapter 6 naturally divides into 3 high-tension dramatic arcs grounded in real story turns with zero invented filler.",
    episodes: [
      {
        episode_order: 1,
        title: "The Unguarded Perimeter",
        central_question:
          "Can Rashel escape the compound before the search begins?",
        opening_hook:
          "Rashel slips out of the locked fortress under cover of shadows.",
        conflict: "Search parties fan out as Veronica realizes she is gone.",
        escalation: [
          "Guards sweep the courtyard",
          "Rashel notices the outer gate is mysteriously unguarded",
        ],
        reveal_or_reversal: "The outer gate guards were intentionally cleared.",
        payoff: "Rashel clears the fence before the compound locks down.",
        cliffhanger: "Headlights sweep across her hiding place on the road.",
        included_beat_keys: ["beat_1"],
        boundary_rationale:
          "Clean geographical cut from fortress perimeter escape to refuge arrival.",
        runtime_estimate: {
          spoken_seconds_range: [18, 24],
          action_seconds_range: [26, 34],
          pause_transition_hold_seconds_range: [6, 7],
          total_seconds_range: [50, 65],
          confidence: 0.85,
        },
      },
      {
        episode_order: 2,
        title: "The Inside Ally",
        central_question: "Who risked everything to get Rashel out alive?",
        opening_hook: "Jethro pulls Rashel inside and locks the door behind her.",
        conflict: "Rashel demands to know how she made it out alive.",
        escalation: [
          "Rashel questions the missing guards",
          "The confession reveals an inside hand cleared the perimeter",
        ],
        reveal_or_reversal:
          "Confession that the outside guards were deliberately cleared.",
        payoff: "Rashel realizes she has a secret ally inside Seth's circle.",
        cliffhanger: "A phone buzzes with news that Seth's men are closing in.",
        included_beat_keys: ["beat_2"],
        boundary_rationale:
          "Ends on the guard-removal revelation before cutting back to the conspirators.",
        runtime_estimate: {
          spoken_seconds_range: [30, 40],
          action_seconds_range: [20, 28],
          pause_transition_hold_seconds_range: [5, 7],
          total_seconds_range: [55, 75],
          confidence: 0.84,
        },
      },
      {
        episode_order: 3,
        title: "Blood Pact",
        central_question: "How far will Viola go to silence Rashel permanently?",
        opening_hook:
          "Viola manipulates an oblivious Seth into doubling the hunt.",
        conflict:
          "Seth remains torn over Rashel while Viola hides her betrayal.",
        escalation: [
          "Seth departs believing Viola is loyal",
          "Merikh steps out of the shadows to meet Viola",
        ],
        reveal_or_reversal:
          "Viola and Merikh's secret affair is exposed to the viewer.",
        payoff: "Seth remains completely unaware of their betrayal.",
        cliffhanger:
          "Viola orders Merikh to make sure Rashel never speaks again.",
        included_beat_keys: ["beat_3"],
        boundary_rationale:
          "Chapter climax closes on the murder conspiracy reveal.",
        runtime_estimate: {
          spoken_seconds_range: [34, 42],
          action_seconds_range: [20, 26],
          pause_transition_hold_seconds_range: [6, 7],
          total_seconds_range: [60, 75],
          confidence: 0.86,
        },
      },
    ],
    coverage_summary: {
      mapped: ["beat_1", "beat_2", "beat_3"],
      deferred: [],
      potentially_omitted: [],
    },
    constraint_warnings: [],
  };
}

describe("Slice 4 — Stage 1 Feature Flag & Passes 1–3 + Gate A", () => {
  const origFlag = process.env.STAGE1_ENGINE;

  beforeEach(() => {
    delete process.env.STAGE1_ENGINE;
  });

  afterEach(() => {
    if (origFlag === undefined) {
      delete process.env.STAGE1_ENGINE;
    } else {
      process.env.STAGE1_ENGINE = origFlag;
    }
  });

  it("keeps legacy Stage 1 as default and enables v2 only when STAGE1_ENGINE=v2", () => {
    expect(getStage1EngineMode()).toBe("legacy");
    process.env.STAGE1_ENGINE = "legacy";
    expect(getStage1EngineMode()).toBe("legacy");
    process.env.STAGE1_ENGINE = "v2";
    expect(getStage1EngineMode()).toBe("v2");
    process.env.STAGE1_ENGINE = "V2";
    expect(getStage1EngineMode()).toBe("v2");
  });

  it("runs Passes 1–3 on Chapter 6, verifies provenance, reuses artifacts on unchanged inputHash, and enforces Gate A blocking", async () => {
    const {
      sqlite,
      projectId,
      sourceDocumentId,
      firstSegKey,
      lastSegKey,
      jethroQuoteSegKey,
    } = createTestV8Db();

    const mockP1 = buildMockPass1(firstSegKey, jethroQuoteSegKey, lastSegKey);
    const mockP2 = buildMockPass2(firstSegKey, jethroQuoteSegKey, lastSegKey);
    const mockP3 = buildMockPass3();

    let chatCallCount = 0;

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return new Response(
          JSON.stringify({
            data: {
              endpoints: [
                {
                  name: "mock-provider",
                  supported_parameters: [
                    "structured_outputs",
                    "response_format",
                  ],
                },
              ],
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      chatCallCount += 1;
      const reqBody = JSON.parse(String(init?.body ?? "{}")) as {
        response_format?: { json_schema?: { name?: string } };
      };
      const schemaName = reqBody.response_format?.json_schema?.name ?? "";

      let payload: unknown = mockP1;
      if (schemaName === "pass2_map_audit") payload = mockP2;
      if (schemaName === "pass3_episode_architecture") payload = mockP3;

      return new Response(
        JSON.stringify({
          id: `gen-mock-${chatCallCount}`,
          choices: [{ message: { content: JSON.stringify(payload) } }],
          usage: {
            prompt_tokens: 1000,
            completion_tokens: 500,
            total_tokens: 1500,
            cost: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    // 1. Run Pass 1 -> Pass 2 -> Pass 3
    const p1 = await runPass1Extraction(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });

    expect(p1.reused).toBe(false);
    expect(p1.data.characters.map((c) => c.name)).toEqual(
      expect.arrayContaining([
        "Rashel",
        "Viola",
        "Merikh",
        "Seth",
        "Jethro",
        "Veronica",
        "Karla",
        "Charlene",
      ])
    );
    // Karla & Charlene must NOT be misclassified as onscreen_named
    const karla = p1.data.characters.find((c) => c.name === "Karla");
    const charlene = p1.data.characters.find((c) => c.name === "Charlene");
    expect(karla?.appearance_classifications).toEqual(["mentioned_only"]);
    expect(charlene?.appearance_classifications).toEqual(["mentioned_only"]);
    // Provenance verification matched the real Chapter 6 quote
    expect(p1.dialogueProvenanceResolved).toBeGreaterThanOrEqual(1);

    const p2 = await runPass2MapAudit(sqlite, {
      projectId,
      sourceDocumentId,
      pass1ArtifactId: p1.artifact.id,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });

    expect(p2.reused).toBe(false);
    expect(p2.issuesPersisted).toBe(4);
    expect(
      p2.data.knowledge_states.some(
        (ks) =>
          ks.character === "Seth" &&
          ks.knowledge_type === "unaware" &&
          ks.claim.toLowerCase().includes("affair")
      )
    ).toBe(true);

    const p3 = await runPass3EpisodeArchitect(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });

    expect(p3.reused).toBe(false);
    expect(p3.data.adaptation_mode).toBe("balanced");
    expect(p3.data.episodes.length).toBe(3); // Not hardcoded to 5!

    const callsAfterFirstRun = chatCallCount;
    expect(callsAfterFirstRun).toBeGreaterThanOrEqual(3);

    // 2. Re-run with identical inputs -> 100% artifact reuse, 0 new LLM calls
    const p1Again = await runPass1Extraction(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    const p2Again = await runPass2MapAudit(sqlite, {
      projectId,
      sourceDocumentId,
      pass1ArtifactId: p1Again.artifact.id,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    const p3Again = await runPass3EpisodeArchitect(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });

    expect(p1Again.reused).toBe(true);
    expect(p2Again.reused).toBe(true);
    expect(p3Again.reused).toBe(true);
    expect(chatCallCount).toBe(callsAfterFirstRun);

    // 3. Gate A must block approval while blocking issues are open
    const stateBefore = getGateAState(sqlite, { projectId, sourceDocumentId });
    expect(stateBefore.unresolvedBlockingCount).toBe(2);
    expect(stateBefore.canApproveGateA).toBe(false);

    expect(() =>
      approveGateA(sqlite, { projectId, sourceDocumentId })
    ).toThrow(GateABlockedError);

    const speakerIssue = stateBefore.blockingIssues.find(
      (i) => i.issueKey === "speaker_attribution_jethro_scene"
    )!;
    const vehicleIssue = stateBefore.blockingIssues.find(
      (i) => i.issueKey === "vehicle_ownership_and_return"
    )!;

    // Resolve first blocking issue -> invalidates Pass 3 v1 as stale and Gate A stays blocked
    resolveAdaptationIssue(sqlite, {
      issueId: speakerIssue.id,
      resolutionStatus: "resolved",
      resolutionText: "Correct speaker to Jethro in Pass 4 screenplay.",
    });

    expect(() =>
      approveGateA(sqlite, { projectId, sourceDocumentId })
    ).toThrow(GateABlockedError);

    // Re-run Pass 3 after dialogue issue resolution -> creates fresh versioned Pass 3 v2
    const p3v2 = await runPass3EpisodeArchitect(sqlite, {
      projectId,
      sourceDocumentId,
      modelSlug: "z-ai/glm-5.3:free",
      apiKey: "sk-or-test-key",
      fetchFn: mockFetch,
      skipSpendGuard: true,
    });
    expect(p3v2.artifact.artifactVersion).toBe(2);

    // Resolve second blocking issue while leaving warning + note open -> approval succeeds!
    const editedArch: Pass3EpisodeArchitectureData = {
      ...p3.data,
      episodes: p3.data.episodes.map((ep, idx) =>
        idx === 0 ? { ...ep, title: "The Silent Gate" } : ep
      ),
    };

    const approved = approveGateA(sqlite, {
      projectId,
      sourceDocumentId,
      issueResolutions: [
        {
          issueId: vehicleIssue.id,
          resolutionStatus: "resolved",
          resolutionText: "Keep Karla's car; Jethro returns the key to Karla.",
        },
      ],
      editedArchitecture: editedArch,
      producerNotes: "Approved 3-episode balanced arc for Chapter 6.",
    });

    expect(approved.gateAArtifact.status).toBe("approved");
    expect(approved.decision.locked_architecture.episodes[0].title).toBe(
      "The Silent Gate"
    );

    const stateAfter = getGateAState(sqlite, { projectId, sourceDocumentId });
    expect(stateAfter.unresolvedBlockingCount).toBe(0);
    expect(stateAfter.canApproveGateA).toBe(true);
    // Warning + Note remain non-blocking and open
    expect(
      stateAfter.nonBlockingIssues.every((i) => i.resolutionStatus === "open")
    ).toBe(true);
    expect(stateAfter.artifacts.gateA?.status).toBe("approved");
  });

  it("enforces semantic invariants on Pass 2 and Pass 3", () => {
    const badPass2: Pass2MapAuditData = {
      beats: [
        {
          beat_key: "b1",
          order: 1,
          description: "Start",
          beat_types: ["action"],
          participants: ["Rashel"],
          evidence_segment_keys: ["seg_0001"],
        },
      ],
      causal_links: [
        {
          from_beat_key: "b1",
          to_beat_key: "b_missing",
          relationship: "causes",
          certainty: "explicit",
        },
      ],
      knowledge_states: [],
      emotional_progression: [],
      threads: [],
      coverage: [],
      issues: [],
    };
    expect(
      validatePass2Invariants(badPass2, new Set(["seg_0001"])).length
    ).toBeGreaterThan(0);

    const badPass3 = {
      adaptation_mode: "compact" as unknown as "balanced",
      episode_count_rationale: "Forced",
      episodes: [
        {
          episode_order: 2,
          title: "Wrong numbering",
          central_question: "q",
          opening_hook: "h",
          conflict: "c",
          escalation: ["e"],
          payoff: "p",
          cliffhanger: "cl",
          included_beat_keys: ["b1"],
          boundary_rationale: "r",
          runtime_estimate: {
            spoken_seconds_range: [20, 10],
            action_seconds_range: [10, 20],
            total_seconds_range: [60, 40],
            confidence: 0.8,
          },
        },
      ],
      coverage_summary: {
        mapped: ["b1"],
        deferred: [],
        potentially_omitted: [],
      },
      constraint_warnings: [],
    } as Pass3EpisodeArchitectureData;

    const p3Errors = validatePass3Invariants(badPass3, new Set(["b1"]));
    expect(p3Errors.length).toBeGreaterThanOrEqual(2);
  });

  it("normalizes primary locations and sublocations while preserving uncertain building identity", () => {
    const normalized = normalizeLocationHierarchy([
      {
        name: "Parlor",
        parent_location: "jethro's fortress",
        location_type: "sublocation",
        certainty: "explicit",
        time_of_day: "unknown",
        evidence_segment_keys: ["v1_s0020"],
      },
      {
        name: "Jethro's Fortress",
        parent_location: null,
        location_type: "primary",
        certainty: "explicit",
        time_of_day: "unknown",
        evidence_segment_keys: ["v1_s0017"],
      },
      {
        name: "Parlor",
        parent_location: "Jethro's Fortress",
        location_type: "sublocation",
        certainty: "explicit",
        time_of_day: "night",
        evidence_segment_keys: ["v1_s0025"],
      },
      {
        name: "Escape Building",
        parent_location: null,
        location_type: "primary",
        certainty: "uncertain",
        time_of_day: "unknown",
        evidence_segment_keys: ["v1_s0002"],
      },
      {
        name: "Seth & Viola's House",
        parent_location: null,
        location_type: "primary",
        certainty: "inferred",
        time_of_day: "unknown",
        evidence_segment_keys: ["v1_s0045"],
      },
    ]);

    // Deduplicated duplicate Parlor and canonicalized parent_location casing
    const parlors = normalized.filter((l) => l.name === "Parlor");
    expect(parlors).toHaveLength(1);
    expect(parlors[0].parent_location).toBe("Jethro's Fortress");
    expect(parlors[0].evidence_segment_keys).toEqual(["v1_s0020", "v1_s0025"]);
    expect(parlors[0].time_of_day).toBe("night");

    // Uncertain primary locations remain distinct
    expect(
      normalized.some((l) => l.name === "Escape Building" && l.location_type === "primary")
    ).toBe(true);
    expect(
      normalized.some(
        (l) => l.name === "Seth & Viola's House" && l.location_type === "primary"
      )
    ).toBe(true);
  });
});
