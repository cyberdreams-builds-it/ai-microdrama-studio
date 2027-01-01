import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  approveGateA,
  GateABlockedError,
  getGateAState,
} from "../src/lib/narrative/gate-a";
import { detectModelEndpointCapabilities } from "../src/lib/narrative/openrouter-intelligence";
import { runPass1Extraction } from "../src/lib/narrative/passes/pass1-extract";
import { runPass2MapAudit } from "../src/lib/narrative/passes/pass2-map-audit";
import { runPass3EpisodeArchitect } from "../src/lib/narrative/passes/pass3-architect";
import { segmentSourceText } from "../src/lib/narrative/segmentation";

const workspaceDir = process.cwd();
const envPath = path.join(workspaceDir, ".env.local");
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const apiKey = process.env.OPENROUTER_API_KEY;
if (!apiKey) {
  console.error("Missing OPENROUTER_API_KEY in .env.local");
  process.exit(1);
}

function createIsolatedDb(chapter6Text: string) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, source_text TEXT, created_at INTEGER NOT NULL);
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

  const projectId = "bench-ch6";
  const sourceDocumentId = "doc-ch6-v1";
  const now = Date.now();
  const seg = segmentSourceText(chapter6Text, 1);

  sqlite
    .prepare(
      "INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)"
    )
    .run(projectId, "Chapter 6 Live Benchmark", chapter6Text, now);

  sqlite
    .prepare(
      `INSERT INTO source_documents (id, project_id, source_version, filename, mime_type, source_kind, raw_text, raw_text_hash, ingestion_metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      sourceDocumentId,
      projectId,
      1,
      "chapter6_source.txt",
      "text/plain",
      "txt",
      chapter6Text,
      seg.rawTextHash,
      JSON.stringify({ offsetUnit: seg.offsetUnit }),
      now
    );

  const ins = sqlite.prepare(
    `INSERT INTO source_segments (id, source_document_id, segment_key, segment_type, ordinal, raw_start_offset, raw_end_offset, raw_text, normalized_text_hash, parent_segment_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const s of seg.segments) {
    ins.run(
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

  return {
    sqlite,
    projectId,
    sourceDocumentId,
    segmentCount: seg.segments.length,
  };
}

async function main() {
  const ch6Path = path.join(
    workspaceDir,
    "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
    "antigravity_narrative_engine_handoff_v2",
    "fixtures",
    "chapter6_source.txt"
  );
  const chapter6Text = fs.readFileSync(ch6Path, "utf8");

  console.log("=== 1. OpenRouter Provider Capability Probe ===");
  for (const slug of [
    "z-ai/glm-5.3:free",
    "anthropic/claude-sonnet-5.6",
    "openai/gpt-6-sol",
  ]) {
    const cap = await detectModelEndpointCapabilities(slug, { apiKey });
    console.log(
      JSON.stringify({
        slug,
        source: cap.source,
        endpointCount: cap.endpoints.length,
        allStructured: cap.allEndpointsSupportStructuredOutputs,
        someStructured: cap.someEndpointsSupportStructuredOutputs,
        supportingProviders: cap.supportingProviders,
        supportsReasoning: cap.supportsReasoning,
      })
    );
  }

  const targetModel = process.argv[2] || "z-ai/glm-5.3:free";
  console.log(`\n=== 2. Live Chapter 6 Benchmark on ${targetModel} ===`);

  const { sqlite, projectId, sourceDocumentId, segmentCount } =
    createIsolatedDb(chapter6Text);
  console.log(
    `Ingested Chapter 6: ${chapter6Text.length} chars, ${segmentCount} deterministic segments.`
  );

  const t0 = Date.now();
  const p1 = await runPass1Extraction(sqlite, {
    projectId,
    sourceDocumentId,
    modelSlug: targetModel,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });
  console.log(
    `Pass 1 done in ${((Date.now() - t0) / 1000).toFixed(1)}s | chars=${p1.data.characters.length}, events=${p1.data.events.length}, dialogue=${p1.data.dialogue.length} (prov ${p1.dialogueProvenanceResolved}/${p1.dialogueProvenanceTotal}), locs=${p1.data.locations.length}, props=${p1.data.props.length}, issues=${p1.data.issues.length}`
  );

  const t1 = Date.now();
  const p2 = await runPass2MapAudit(sqlite, {
    projectId,
    sourceDocumentId,
    pass1ArtifactId: p1.artifact.id,
    modelSlug: targetModel,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });
  console.log(
    `Pass 2 done in ${((Date.now() - t1) / 1000).toFixed(1)}s | beats=${p2.data.beats.length}, causal_links=${p2.data.causal_links.length}, knowledge=${p2.data.knowledge_states.length}, threads=${p2.data.threads.length}, issues=${p2.data.issues.length}`
  );

  const t2 = Date.now();
  const p3 = await runPass3EpisodeArchitect(sqlite, {
    projectId,
    sourceDocumentId,
    modelSlug: targetModel,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });
  console.log(
    `Pass 3 done in ${((Date.now() - t2) / 1000).toFixed(1)}s | mode=${p3.data.adaptation_mode}, episodes=${p3.data.episodes.length}`
  );

  const gateState = getGateAState(sqlite, { projectId, sourceDocumentId });
  let gateABlockedAsExpected = false;
  if (gateState.unresolvedBlockingCount > 0) {
    try {
      approveGateA(sqlite, { projectId, sourceDocumentId });
    } catch (err) {
      if (err instanceof GateABlockedError) {
        gateABlockedAsExpected = true;
      }
    }
  }

  const p1Reuse = await runPass1Extraction(sqlite, {
    projectId,
    sourceDocumentId,
    modelSlug: targetModel,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });

  const p1Usage = (p1.usageSummary ?? {}) as Record<string, number>;
  const p2Usage = (p2.usageSummary ?? {}) as Record<string, number>;
  const p3Usage = (p3.usageSummary ?? {}) as Record<string, number>;

  const totalPromptTokens =
    (p1Usage.promptTokens ?? 0) +
    (p2Usage.promptTokens ?? 0) +
    (p3Usage.promptTokens ?? 0);
  const totalCompletionTokens =
    (p1Usage.completionTokens ?? 0) +
    (p2Usage.completionTokens ?? 0) +
    (p3Usage.completionTokens ?? 0);
  const totalReasoningTokens =
    (p1Usage.reasoningTokens ?? 0) +
    (p2Usage.reasoningTokens ?? 0) +
    (p3Usage.reasoningTokens ?? 0);
  const totalTokens =
    (p1Usage.totalTokens ?? 0) +
    (p2Usage.totalTokens ?? 0) +
    (p3Usage.totalTokens ?? 0);
  const totalActualCostUsd = Number(
    (
      (p1Usage.actualCostUsd ?? 0) +
      (p2Usage.actualCostUsd ?? 0) +
      (p3Usage.actualCostUsd ?? 0)
    ).toFixed(6)
  );

  const report = {
    model: targetModel,
    sourceCharCount: chapter6Text.length,
    segmentCount,
    pass1ReuseVerified: p1Reuse.reused,
    efficiencyMetrics: {
      totalPromptTokens,
      totalCompletionTokens,
      totalReasoningTokens,
      totalTokens,
      totalActualCostUsd,
      tokensPer1kSourceChars: Math.round(
        (totalTokens / chapter6Text.length) * 1000
      ),
      costPer1kSourceCharsUsd: Number(
        ((totalActualCostUsd / chapter6Text.length) * 1000).toFixed(6)
      ),
      v2_0BaselineTokens: 71672,
      v2_0BaselineCostUsd: 0.431513,
      tokenDeltaPct: Number(
        (((totalTokens - 71672) / 71672) * 100).toFixed(1)
      ),
      costDeltaPct: Number(
        (((totalActualCostUsd - 0.431513) / 0.431513) * 100).toFixed(1)
      ),
    },
    pass1: {
      usage: p1.usageSummary,
      characters: p1.data.characters.map((c) => ({
        name: c.name,
        classifications: c.appearance_classifications,
      })),
      locations: p1.data.locations.map((l) => ({
        name: l.name,
        parent_location: l.parent_location ?? null,
        type: l.location_type,
        certainty: l.certainty,
        time_of_day: l.time_of_day,
      })),
      props: p1.data.props.map((p) => ({
        name: p.name,
        category: p.category,
        owner: p.owner,
      })),
      dialogueProvenance: `${p1.dialogueProvenanceResolved}/${p1.dialogueProvenanceTotal}`,
      issues: p1.data.issues,
    },
    pass2: {
      usage: p2.usageSummary,
      beatCount: p2.data.beats.length,
      causalLinkCount: p2.data.causal_links.length,
      knowledgeStates: p2.data.knowledge_states,
      threads: p2.data.threads,
      issues: p2.data.issues,
    },
    pass3: {
      usage: p3.usageSummary,
      adaptation_mode: p3.data.adaptation_mode,
      episode_count_rationale: p3.data.episode_count_rationale,
      episodes: p3.data.episodes.map((e) => ({
        episode_order: e.episode_order,
        title: e.title,
        included_beat_keys: e.included_beat_keys,
        runtime_estimate: e.runtime_estimate,
        opening_hook: e.opening_hook,
        reveal_or_reversal: e.reveal_or_reversal ?? null,
        payoff: e.payoff,
        cliffhanger: e.cliffhanger,
        boundary_rationale: e.boundary_rationale,
      })),
    },
    gateA: {
      blockingCount: gateState.blockingIssues.length,
      nonBlockingCount: gateState.nonBlockingIssues.length,
      unresolvedBlockingCount: gateState.unresolvedBlockingCount,
      canApproveBeforeResolution: gateState.canApproveGateA,
      blockedApprovalAsExpected: gateABlockedAsExpected,
    },
  };

  const outPath = path.join(
    "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch",
    `ch6-benchmark-v21-${targetModel.replace(/[^a-z0-9]/gi, "_")}.json`
  );
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(`\nSaved full benchmark JSON to: ${outPath}`);
  console.log("Efficiency:", JSON.stringify(report.efficiencyMetrics, null, 2));
  console.log("Gate A:", JSON.stringify(report.gateA, null, 2));
}

main().catch((err) => {
  console.error("BENCHMARK ERROR:", err);
  process.exit(1);
});
