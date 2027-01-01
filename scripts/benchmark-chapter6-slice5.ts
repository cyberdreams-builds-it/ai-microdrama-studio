import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  saveAdaptationIssues,
  type Stage1ArtifactEnvelope,
} from "../src/lib/narrative/artifacts";
import { approveGateA, getGateAState } from "../src/lib/narrative/gate-a";
import { approveGateB, getGateBState } from "../src/lib/narrative/gate-b";
import { runPass4Screenplay } from "../src/lib/narrative/passes/pass4-screenplay";
import { runPass5ProductionQA } from "../src/lib/narrative/passes/pass5-production-qa";
import type {
  Pass1ExtractionData,
  Pass2MapAuditData,
  Pass3EpisodeArchitectureData,
} from "../src/lib/narrative/schemas";
import {
  extractAuthoritativeDialogueBlocks,
  sliceDialogueBlockIntoFragments,
  verifyDialogueReconstruction,
} from "../src/lib/narrative/screenplay-handoff";
import { segmentSourceText } from "../src/lib/narrative/segmentation";

const workspaceDir = process.cwd();
const envPath = path.join(workspaceDir, ".env.local");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error("Missing OPENROUTER_API_KEY");
  process.exit(1);
}

async function main() {
  const modelSlug = process.argv[2] || "openai/gpt-6-sol";
  const ch6Path = path.join(
    workspaceDir,
    "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
    "antigravity_narrative_engine_handoff_v2",
    "fixtures",
    "chapter6_source.txt"
  );
  const chapter6Text = fs.readFileSync(ch6Path, "utf8");
  const seg = segmentSourceText(chapter6Text, 1);

  // Load the approved v2.1 Chapter 6 Passes 1-3 snapshot to avoid paying for Passes 1-3 again
  const v21Path =
    "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch/ch6-benchmark-v21-openai_gpt_6_sol.json";
  const v21 = JSON.parse(fs.readFileSync(v21Path, "utf8"));

  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, source_text TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE assets (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), type TEXT NOT NULL, label TEXT NOT NULL,
      acting_profile TEXT, acting_profile_json TEXT, locked_voice TEXT, role_tier TEXT NOT NULL DEFAULT 'supporting',
      risk_priority INTEGER NOT NULL DEFAULT 50, landmark_left TEXT, landmark_right TEXT, image_prompt TEXT,
      local_file_path TEXT, is_locked INTEGER DEFAULT 0
    );
    CREATE TABLE episodes (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), episode_number INTEGER NOT NULL,
      title TEXT NOT NULL, synopsis TEXT, plan_status TEXT NOT NULL DEFAULT 'not_planned',
      target_clip_duration_sec INTEGER NOT NULL DEFAULT 10, estimated_runtime_sec INTEGER,
      pacing_basis TEXT NOT NULL DEFAULT 'content_driven', clip_sizing_mode TEXT NOT NULL DEFAULT 'beat_sized',
      script_md TEXT, continuity_ledger_json TEXT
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

  const projectId = "bench-ch6-slice5";
  const sourceDocumentId = "doc-ch6-v1";
  const now = Date.now();

  sqlite
    .prepare("INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)")
    .run(projectId, "Chapter 6 Slice 5 Benchmark", chapter6Text, now);

  // Pre-seed a locked Rashel sheet to verify Gate B preserves existing locked Stage 2 assets
  sqlite
    .prepare(
      `INSERT INTO assets (id, project_id, type, label, acting_profile, role_tier, risk_priority, local_file_path, is_locked)
       VALUES ('locked-rashel', ?, 'character_sheet', 'Rashel', 'Locked lead face & sheet', 'lead', 10, '/assets/rashel-locked.png', 1)`
    )
    .run(projectId);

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
  }

  // Reconstruct Pass 1, Pass 2, Pass 3 from approved v2.1 benchmark (marking Rashel's house as unspecified/offscreen per Editorial Note 2!)
  const p1Data: Pass1ExtractionData = {
    summary:
      "Rashel escapes an unnamed building, witnesses Viola kissing Merikh, flees in Karla's car to Jethro's fortress where Veronica objects, and Viola secretly calls Merikh to demand Rashel's death.",
    characters: v21.pass1.characters.map((c: { name: string; classifications: string[] }) => ({
      name: c.name,
      appearance_classifications: c.classifications,
      evidence_segment_keys: [seg.segments[0].segmentKey],
    })),
    relationships: [],
    events: [],
    dialogue: [],
    locations: v21.pass1.locations.map(
      (l: { name: string; parent_location: string | null; type: string; certainty: string; time_of_day: string }) => ({
        name: l.name,
        parent_location: l.parent_location,
        // Editorial Note 2: Rashel's house is referenced/offscreen only
        location_type:
          l.name.toLowerCase().includes("rashel's house")
            ? "unspecified"
            : l.type,
        certainty: l.certainty,
        time_of_day: l.time_of_day,
        evidence_segment_keys: [seg.segments[0].segmentKey],
      })
    ),
    props: v21.pass1.props.map((p: { name: string; category: string; owner: string | null }) => ({
      name: p.name,
      category: p.category,
      owner: p.owner,
      certainty: "explicit",
      evidence_segment_keys: [seg.segments[0].segmentKey],
    })),
    threads: [],
    issues: [],
  };

  const p2Data: Pass2MapAuditData = {
    beats: Array.from({ length: 20 }, (_, i) => ({
      beat_key: `b${String(i + 1).padStart(2, "0")}`,
      order: i + 1,
      description: `Chapter 6 narrative beat ${i + 1}`,
      beat_types: ["action"],
      participants: ["Rashel"],
      evidence_segment_keys: [seg.segments[Math.min(i * 2, seg.segments.length - 1)].segmentKey],
    })),
    causal_links: [],
    knowledge_states: v21.pass2.knowledgeStates,
    emotional_progression: [],
    threads: v21.pass2.threads,
    coverage: [],
    issues: v21.pass2.issues,
  };

  const p3Data: Pass3EpisodeArchitectureData = {
    adaptation_mode: "balanced",
    episode_count_rationale: v21.pass3.episode_count_rationale,
    episodes: v21.pass3.episodes.map(
      (ep: {
        episode_order: number;
        title: string;
        included_beat_keys: string[];
        runtime_estimate: Pass3EpisodeArchitectureData["episodes"][number]["runtime_estimate"];
        opening_hook: string;
        reveal_or_reversal: string | null;
        payoff: string;
        cliffhanger: string;
        boundary_rationale: string;
      }) => ({
        episode_order: ep.episode_order,
        title: ep.title,
        central_question: ep.opening_hook,
        opening_hook: ep.opening_hook,
        conflict: ep.payoff,
        escalation: [ep.payoff],
        reveal_or_reversal:
          ep.episode_order === 2
            ? "Jethro reveals he cleared the outside guards so Rashel could escape."
            : ep.reveal_or_reversal,
        payoff: ep.payoff,
        // Editorial Note 1: Do NOT turn the resolved Seth/Jethro attribution error into an audience mystery
        cliffhanger:
          ep.episode_order === 2
            ? "Jethro admits he cleared the guards for her escape—leaving Rashel stunned by what she now owes him."
            : ep.cliffhanger,
        included_beat_keys: ep.included_beat_keys,
        boundary_rationale: ep.boundary_rationale,
        runtime_estimate: ep.runtime_estimate,
      })
    ),
    coverage_summary: {
      mapped: p2Data.beats.map((b) => b.beat_key),
      deferred: [],
      potentially_omitted: [],
    },
    constraint_warnings: [],
  };

  const saveArt = <T,>(
    artifactType:
      | "pass1_extraction"
      | "pass2_map_audit"
      | "pass3_episode_architecture",
    data: T
  ) => {
    const ih = computeArtifactInputHash({
      sourceDocumentId,
      sourceHash: seg.rawTextHash,
      artifactType,
      upstreamArtifactHashes: {},
      modelSlug,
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
      modelSlug,
    });
    const env: Stage1ArtifactEnvelope<T> = {
      artifact_type: artifactType,
      schema_version: "1.0.0",
      prompt_version: "2.1.0",
      source_document_id: sourceDocumentId,
      source_version: 1,
      input_hash: ih,
      created_at: new Date().toISOString(),
      model: { provider: "openrouter", slug: modelSlug },
      usage: {},
      status: "completed",
      data,
    };
    return completePassArtifact(sqlite, {
      artifactId: started.artifact.id,
      envelope: env,
      status: "completed",
    }).artifact;
  };

  saveArt("pass1_extraction", p1Data);
  const a2 = saveArt("pass2_map_audit", p2Data);
  saveArt("pass3_episode_architecture", p3Data);

  saveAdaptationIssues(sqlite, {
    projectId,
    sourceDocumentId,
    artifactId: a2.id,
    issues: p2Data.issues.map((iss) => ({
      issueKey: iss.issue_key,
      severity: iss.severity,
      category: iss.category,
      description: iss.description,
      evidenceSegmentKeys: iss.evidence_segment_keys,
      confidence: iss.confidence,
      suggestedQuestion: iss.editorial_question,
    })),
  });

  // Resolve i01 (Seth/Jethro attribution -> Jethro) and approve Gate A
  const gaBefore = getGateAState(sqlite, { projectId, sourceDocumentId });
  const i01 = gaBefore.blockingIssues.find((i) => i.issueKey === "i01")!;
  approveGateA(sqlite, {
    projectId,
    sourceDocumentId,
    issueResolutions: [
      {
        issueId: i01.id,
        resolutionStatus: "resolved",
        resolutionText:
          "Confirmed speaker is Jethro (Seth was a manuscript typo). Use Jethro's guard-clearing revelation directly; do NOT turn the typo into an audience mystery.",
      },
    ],
    producerNotes:
      "Approved 3-episode Balanced Architecture. Jethro is the confirmed speaker of the guard-clearing line. Rashel's house is referenced/offscreen only (no Stage 2 location asset).",
  });

  console.log(`=== Running Live Pass 4 & Pass 5 on ${modelSlug} ===`);
  const t4 = Date.now();
  const p4 = await runPass4Screenplay(sqlite, {
    projectId,
    sourceDocumentId,
    modelSlug,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });
  console.log(
    `Pass 4 done in ${((Date.now() - t4) / 1000).toFixed(1)}s | episodes=${p4.data.episodes.length}, scenes=${p4.totalScenes}, blocks=${p4.totalBlocks}, proposedAdditions=${p4.proposedAdditionCount}`
  );

  const t5 = Date.now();
  const p5 = await runPass5ProductionQA(sqlite, {
    projectId,
    sourceDocumentId,
    modelSlug,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });
  console.log(
    `Pass 5 done in ${((Date.now() - t5) / 1000).toFixed(1)}s | scenes=${p5.data.scenes.length}, qa_passed=${p5.data.qa_summary.passed}, blocking=${p5.data.qa_summary.blocking_count}, warnings=${p5.data.qa_summary.warning_count}, verbatim_prov=${p5.deterministicChecks.verbatimDialogueMatched}/${p5.deterministicChecks.verbatimDialogueChecked}`
  );

  // Run exact dialogue reconstruction test across all 3 generated episodes!
  const reconstructionReports = p4.data.episodes.map((ep) => {
    const dialogues = extractAuthoritativeDialogueBlocks(
      p4.data,
      ep.episode_order
    );
    const slices = dialogues.map((d, idx) => {
      const mid = Math.floor(d.block.text.length / 2);
      const frags = sliceDialogueBlockIntoFragments(
        d.sceneOrder,
        d.block,
        d.block.text.length > 20 ? [mid] : []
      );
      return {
        clipCode: `${ep.episode_order}.${idx + 1}`,
        screenplayArtifactId: p4.artifact.id,
        screenplaySceneId: `ep${ep.episode_order}_sc${d.sceneOrder}`,
        screenplayBlockIds: [d.block.block_key],
        dialogueFragments: frags,
      };
    });
    return verifyDialogueReconstruction(p4.data, ep.episode_order, slices);
  });

  // Approve Gate B (accepting any proposed additions & resolving any blocking QA if present)
  const gbState = getGateBState(sqlite, { projectId, sourceDocumentId });
  const gbApproved = approveGateB(sqlite, {
    projectId,
    sourceDocumentId,
    acceptedAdditionBlockKeys: gbState.proposedAdditions.map(
      (a) => a.block.block_key
    ),
    qaIssueResolutions: gbState.blockingQaIssues.map((i) => ({
      issueId: i.id,
      resolutionStatus: "resolved",
      resolutionText: "Reviewed by producer at Gate B benchmark.",
    })),
    producerNotes: "Chapter 6 Slice 5 Gate B benchmark handoff.",
  });

  const out = {
    model: modelSlug,
    pass4: {
      usage: p4.usageSummary,
      totalScenes: p4.totalScenes,
      totalBlocks: p4.totalBlocks,
      proposedAdditionCount: p4.proposedAdditionCount,
      screenplays: p4.data,
    },
    pass5: {
      usage: p5.usageSummary,
      deterministicChecks: p5.deterministicChecks,
      breakdownAndQa: p5.data,
    },
    dialogueReconstruction: reconstructionReports,
    gateBDecision: gbApproved.decision,
  };

  const outPath =
    "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch/ch6-slice5-benchmark.json";
  fs.writeFileSync(outPath, JSON.stringify(out, null, 2), "utf8");
  console.log(`\nSaved Slice 5 benchmark to: ${outPath}`);
  console.log(
    "Stage 2 Projection:",
    JSON.stringify(gbApproved.decision.stage2_projection, null, 2)
  );
  console.log(
    "Dialogue Reconstruction:",
    JSON.stringify(reconstructionReports, null, 2)
  );
}

main().catch((err) => {
  console.error("SLICE 5 BENCHMARK ERROR:", err);
  process.exit(1);
});
