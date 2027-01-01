import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  resolveAdaptationIssue,
  saveAdaptationIssues,
  type Stage1ArtifactEnvelope,
} from "../src/lib/narrative/artifacts";
import { runPass3EpisodeArchitect } from "../src/lib/narrative/passes/pass3-architect";
import type {
  Pass1ExtractionData,
  Pass2MapAuditData,
  Pass3EpisodeArchitectureData,
  Pass4ScreenplayPackageData,
} from "../src/lib/narrative/schemas";
import { planAuthoritativeScreenplayClips } from "../src/lib/narrative/stage3-screenplay-bridge";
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

async function runPostResolutionPass3ForModel(
  modelSlug: string,
  chapter6Text: string,
  v21: Record<string, unknown>,
  slice5Pkg: Pass4ScreenplayPackageData
) {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(`
    CREATE TABLE projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, source_text TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE source_documents (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_version INTEGER NOT NULL, filename TEXT, mime_type TEXT, source_kind TEXT NOT NULL DEFAULT 'txt', raw_text TEXT NOT NULL, raw_text_hash TEXT NOT NULL, ingestion_metadata_json TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE source_segments (id TEXT PRIMARY KEY, source_document_id TEXT NOT NULL, segment_key TEXT NOT NULL, segment_type TEXT NOT NULL DEFAULT 'paragraph', ordinal INTEGER NOT NULL, raw_start_offset INTEGER NOT NULL, raw_end_offset INTEGER NOT NULL, raw_text TEXT NOT NULL, normalized_text_hash TEXT NOT NULL, parent_segment_key TEXT, created_at INTEGER NOT NULL);
    CREATE TABLE stage1_artifacts (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL, artifact_type TEXT NOT NULL, artifact_version INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'not_started', payload_json TEXT NOT NULL, input_hash TEXT NOT NULL, upstream_artifact_ids_json TEXT, prompt_version TEXT NOT NULL, schema_version TEXT NOT NULL, model_slug TEXT, provider TEXT DEFAULT 'openrouter', usage_json TEXT, error_json TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER);
    CREATE TABLE adaptation_issues (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_document_id TEXT NOT NULL, artifact_id TEXT NOT NULL, issue_key TEXT NOT NULL, severity TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL, evidence_segment_keys_json TEXT, confidence REAL, suggested_question TEXT, resolution_status TEXT NOT NULL DEFAULT 'open', resolution_text TEXT, resolved_at INTEGER);
  `);

  const projectId = `bench-s7-${modelSlug.replace(/[^a-z0-9]/gi, "_")}`;
  const docId = "doc-ch6-v1";
  const seg = segmentSourceText(chapter6Text, 1);
  const now = Date.now();

  sqlite.prepare("INSERT INTO projects (id, title, source_text, created_at) VALUES (?, ?, ?, ?)").run(projectId, "Chapter 6 Slice 7", chapter6Text, now);
  sqlite.prepare("INSERT INTO source_documents (id, project_id, source_version, filename, mime_type, source_kind, raw_text, raw_text_hash, ingestion_metadata_json, created_at) VALUES (?, ?, 1, 'chapter6_source.txt', 'text/plain', 'txt', ?, ?, '{}', ?)").run(docId, projectId, chapter6Text, seg.rawTextHash, now);

  const insSeg = sqlite.prepare("INSERT INTO source_segments (id, source_document_id, segment_key, segment_type, ordinal, raw_start_offset, raw_end_offset, raw_text, normalized_text_hash, parent_segment_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const s of seg.segments) {
    insSeg.run(crypto.randomUUID(), docId, s.segmentKey, s.segmentType, s.ordinal, s.rawStartOffset, s.rawEndOffset, s.rawText, s.normalizedTextHash, s.parentSegmentKey, now);
  }

  // Extract all 35 real dialogue blocks from Slice 5 Pass 4 so Pass 3 gets true post-resolution word counts
  const realDialogues: Pass1ExtractionData["dialogue"] = [];
  let dIdx = 1;
  for (const ep of slice5Pkg.episodes) {
    for (const sc of ep.scenes) {
      for (const blk of sc.blocks) {
        if (blk.block_type === "dialogue") {
          realDialogues.push({
            dialogue_key: `d${String(dIdx++).padStart(2, "0")}`,
            speaker: blk.speaker ?? "Unknown",
            text: blk.text,
            speaker_certainty: "explicit",
            evidence_segment_keys: blk.source_segment_keys ?? [seg.segments[0].segmentKey],
          });
        }
      }
    }
  }

  // Build 20 beats aligned to real segments so every dialogue line maps cleanly to its beat
  const beats: Pass2MapAuditData["beats"] = [];
  let bIdx = 1;
  for (const ep of slice5Pkg.episodes) {
    for (const sc of ep.scenes) {
      const segKeys = Array.from(
        new Set(sc.blocks.flatMap((b) => b.source_segment_keys ?? []))
      );
      beats.push({
        beat_key: `b${String(bIdx).padStart(2, "0")}`,
        order: bIdx++,
        description: `${sc.scene_heading}: ${sc.blocks.filter((b) => b.block_type === "action").map((b) => b.text).join(" ").slice(0, 140) || "dialogue exchange"}`,
        beat_types: ["action"],
        participants: Array.from(new Set(sc.blocks.map((b) => b.speaker).filter((s): s is string => Boolean(s)))),
        evidence_segment_keys: segKeys.length > 0 ? segKeys : [seg.segments[0].segmentKey],
      });
    }
  }

  const p1Data: Pass1ExtractionData = {
    summary: "Chapter 6: Rashel escapes, witnesses Viola kissing Merikh, flees to Jethro's fortress where Jethro reveals he cleared the guards, Veronica objects, and Viola calls Merikh demanding Rashel's death.",
    characters: (v21.pass1 as { characters: Array<{ name: string; classifications: Pass1ExtractionData["characters"][number]["appearance_classifications"] }> }).characters.map((c) => ({
      name: c.name,
      appearance_classifications: c.classifications,
      evidence_segment_keys: [seg.segments[0].segmentKey],
    })),
    relationships: [],
    events: [],
    dialogue: realDialogues,
    locations: [],
    props: [],
    threads: [],
    issues: [],
  };

  const p2Data: Pass2MapAuditData = {
    beats,
    causal_links: [],
    knowledge_states: (v21.pass2 as { knowledgeStates: Pass2MapAuditData["knowledge_states"] }).knowledgeStates,
    emotional_progression: [],
    threads: (v21.pass2 as { threads: Pass2MapAuditData["threads"] }).threads,
    coverage: [],
    issues: (v21.pass2 as { issues: Pass2MapAuditData["issues"] }).issues,
  };

  const seedArt = <T,>(type: "pass1_extraction" | "pass2_map_audit" | "pass3_episode_architecture" | "pass4_screenplay", data: T) => {
    const ih = computeArtifactInputHash({
      sourceDocumentId: docId,
      sourceHash: seg.rawTextHash,
      artifactType: type,
      upstreamArtifactHashes: {},
      modelSlug,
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
      modelSlug,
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
        model: { provider: "openrouter", slug: modelSlug },
        usage: {},
        status: "completed",
        data,
      } satisfies Stage1ArtifactEnvelope<T>,
      status: "completed",
    }).artifact;
  };

  seedArt("pass1_extraction", p1Data);
  const a2 = seedArt("pass2_map_audit", p2Data);
  const a3v1 = seedArt("pass3_episode_architecture", {
    adaptation_mode: "balanced",
    episode_count_rationale: "Prior v1 before Jethro resolution",
    episodes: (v21.pass3 as { episodes: Pass3EpisodeArchitectureData["episodes"] }).episodes.map((e) => ({
      ...e,
      central_question: e.opening_hook,
      conflict: e.payoff,
      escalation: [e.payoff],
    })),
    coverage_summary: { mapped: beats.map((b) => b.beat_key), deferred: [], potentially_omitted: [] },
    constraint_warnings: [],
  });
  const a4Preserved = seedArt("pass4_screenplay", slice5Pkg);

  saveAdaptationIssues(sqlite, {
    projectId,
    sourceDocumentId: docId,
    artifactId: a2.id,
    issues: p2Data.issues.map((i) => ({
      issueKey: i.issue_key,
      severity: i.severity,
      category: i.category,
      description: i.description,
      evidenceSegmentKeys: i.evidence_segment_keys,
      confidence: i.confidence,
      suggestedQuestion: i.editorial_question,
    })),
  });

  // Resolve i01 -> invalidates Pass 3 v1 as stale, preserves Pass 4!
  const i01Row = sqlite.prepare("SELECT id FROM adaptation_issues WHERE issue_key = 'i01'").get() as { id: string };
  const invRes = resolveAdaptationIssue(sqlite, {
    issueId: i01Row.id,
    resolutionStatus: "resolved",
    resolutionText: "Producer confirmed Jethro is the speaker of the guard-clearing line. Use this revelation directly; do NOT treat the typo as a mystery.",
  });

  const t0 = Date.now();
  const p3v2 = await runPass3EpisodeArchitect(sqlite, {
    projectId,
    sourceDocumentId: docId,
    modelSlug,
    reasoningEffort: "medium",
    allowJsonPromptFallback: true,
    skipSpendGuard: true,
    apiKey,
  });

  const v1Status = (sqlite.prepare("SELECT status FROM stage1_artifacts WHERE id = ?").get(a3v1.id) as { status: string }).status;
  const p4Status = (sqlite.prepare("SELECT status FROM stage1_artifacts WHERE id = ?").get(a4Preserved.id) as { status: string }).status;

  return {
    modelSlug,
    latencySec: Number(((Date.now() - t0) / 1000).toFixed(1)),
    v1InvalidatedAsStale: v1Status === "stale",
    pass4PreservedIntact: p4Status === "completed",
    invalidatedTypes: invRes.invalidatedArtifactTypes,
    newArtifactVersion: p3v2.artifact.artifactVersion,
    episodeCount: p3v2.data.episodes.length,
    usage: p3v2.usageSummary,
    episodes: p3v2.data.episodes.map((e) => ({
      episode_order: e.episode_order,
      title: e.title,
      runtime_range_sec: e.runtime_estimate.total_seconds_range,
      spoken_range_sec: e.runtime_estimate.spoken_seconds_range,
      action_range_sec: e.runtime_estimate.action_seconds_range,
      assumptions: e.runtime_estimate.assumptions ?? [],
      cliffhanger: e.cliffhanger,
    })),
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
  const v21 = JSON.parse(
    fs.readFileSync(
      "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch/ch6-benchmark-v21-openai_gpt_6_sol.json",
      "utf8"
    )
  );
  const slice5 = JSON.parse(
    fs.readFileSync(
      "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch/ch6-slice5-benchmark.json",
      "utf8"
    )
  );
  const pkg = slice5.pass4.screenplays as Pass4ScreenplayPackageData;

  const modelResults: Record<string, unknown> = {};
  for (const slug of [
    "openai/gpt-6-sol",
    "anthropic/claude-sonnet-5.6",
    "z-ai/glm-5.3:free",
  ]) {
    console.log(`\n--- Running Post-Resolution Pass 3 Benchmark: ${slug} ---`);
    try {
      modelResults[slug] = await runPostResolutionPass3ForModel(
        slug,
        chapter6Text,
        v21,
        pkg
      );
      const r = modelResults[slug] as { episodeCount: number; latencySec: number; usage: { actualCostUsd?: number; totalTokens?: number } };
      console.log(`SUCCESS ${slug}: episodes=${r.episodeCount}, latency=${r.latencySec}s, tokens=${r.usage?.totalTokens}, cost=$${r.usage?.actualCostUsd}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.log(`SKIPPED/ERROR ${slug}: ${msg.slice(0, 220)}`);
      modelResults[slug] = { error: msg.slice(0, 300) };
    }
  }

  // Run Stage 3 + Stage 4 assembly metrics using GPT-6 Sol's updated v2 runtime ranges
  const gptRes = modelResults["openai/gpt-6-sol"] as {
    episodes?: Array<{ episode_order: number; runtime_range_sec: [number, number] }>;
  };
  const locs = ["Escape building", "Karla's house", "Jethro's fortress", "Seth and Viola's house"].map((l, i) => ({ id: `loc_${i}`, type: "location_plate", label: l }));
  const chars = ["Rashel", "Viola", "Merikh", "Seth", "Jethro", "Veronica"].map((c, i) => ({ id: `char_${i}`, type: "character_sheet", label: c }));
  const props = ["car key", "Karla's car", "Viola's phone"].map((p, i) => ({ id: `prop_${i}`, type: "prop_sheet", label: p }));

  const stage3And4Summary = [];
  for (const ep of pkg.episodes) {
    const updatedRange = gptRes?.episodes?.find((e) => e.episode_order === ep.episode_order)?.runtime_range_sec ?? null;
    const s3 = await planAuthoritativeScreenplayClips({
      authoritative: {
        screenplayArtifactId: "art_d03cb828-6a6",
        episodeScreenplay: ep,
        packageData: pkg,
        approvedRuntimeRangeSec: updatedRange,
      },
      projectTitle: "Chapter 6",
      locationAssets: locs,
      characterAssets: chars,
      propAssets: props,
      minClipSec: 5,
      maxClipSec: 15,
      skipLlm: true,
    });
    const contCrossfades = s3.clips.filter((c, idx) => idx > 0 && c.continuityMode === "last_frame_continuation").length;
    const crossfadeOverlapSec = Number(((contCrossfades * 4) / 24).toFixed(2)); // 4-frame crossfade @ 24fps
    const finalAssembledSec = Number((s3.runtimeReconciliation.breakdown.totalEditorialTimelineSec - crossfadeOverlapSec).toFixed(1));
    stage3And4Summary.push({
      episodeOrder: ep.episode_order,
      title: ep.title,
      updatedPass3RangeSec: updatedRange,
      clipCount: s3.clips.length,
      allClipsDialogueSafe: s3.runtimeReconciliation.allClipsDialogueSafe,
      dialogueReconstruction: s3.reconstructionReport,
      generatedFootageSec: s3.runtimeReconciliation.breakdown.totalSourceClipSec,
      editorialDurationSec: s3.runtimeReconciliation.breakdown.totalEditorialTimelineSec,
      contCrossfades,
      crossfadeOverlapSec,
      finalAssembledEpisodeSec: finalAssembledSec,
      withinTolerance: s3.runtimeReconciliation.withinTolerance,
      runtimeWarning: s3.runtimeReconciliation.runtimeWarning,
    });
  }

  const outPath = "C:/Users/isaac/.gemini/antigravity/brain/b2445906-9b45-4a49-9d7a-5b3d76598604/scratch/ch6-slice7-final-benchmark.json";
  fs.writeFileSync(outPath, JSON.stringify({ modelResults, stage3And4Summary }, null, 2), "utf8");
  console.log(`\nSaved Slice 7 final benchmark to: ${outPath}`);
  console.log("Stage 3 & 4 Summary:", JSON.stringify(stage3And4Summary, null, 2));
}

main().catch((err) => {
  console.error("SLICE 7 BENCHMARK ERROR:", err);
  process.exit(1);
});
