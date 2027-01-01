import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import {
  backfillExistingProjectSources,
  SCHEMA_DDL,
  seedInitialData,
} from "@/db/seed";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  failPassArtifact,
  getLatestArtifact,
  planPassResumption,
  resolveAdaptationIssue,
  saveAdaptationIssues,
  type Stage1ArtifactEnvelope,
} from "@/lib/narrative/artifacts";

function setupDbWithSource() {
  const sqlite = new Database(":memory:");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(SCHEMA_DDL);
  seedInitialData(sqlite);

  sqlite
    .prepare(
      `INSERT INTO projects (id, title, engine_mode, default_aspect_ratio, default_image_model, default_video_model, visual_look, source_text, created_at)
       VALUES ('proj_s1', 'Chapter 6 Test', 'engine_1_literary', '9:16', 'nano_banana_3', 'meta/muse-video-2', 'cinematic_film', 'Chapter 6\n\nRashel slipped into the courtyard.\n\nViola turned sharply.', 1700000000000)`
    )
    .run();
  backfillExistingProjectSources(sqlite);

  const doc = sqlite
    .prepare("SELECT id, raw_text_hash FROM source_documents WHERE project_id = 'proj_s1'")
    .get() as { id: string; raw_text_hash: string };

  return { sqlite, projectId: "proj_s1", sourceDocumentId: doc.id, sourceHash: doc.raw_text_hash };
}

function makeEnvelope<T>(
  artifactType: Stage1ArtifactEnvelope<T>["artifact_type"],
  sourceDocumentId: string,
  inputHash: string,
  data: T
): Stage1ArtifactEnvelope<T> {
  return {
    artifact_type: artifactType,
    schema_version: "1.0.0",
    prompt_version: "1.0.0",
    source_document_id: sourceDocumentId,
    source_version: 1,
    input_hash: inputHash,
    created_at: new Date().toISOString(),
    model: { provider: "openrouter", slug: "anthropic/claude-sonnet-5.6" },
    usage: { promptTokens: 1000, completionTokens: 400, actualCostUsd: 0.009 },
    status: "completed",
    data,
  };
}

describe("Stage 1 Artifact Management, Hashing, Resumability & Invalidation", () => {
  it("produces deterministic canonical input hashes regardless of object key order", () => {
    const h1 = computeArtifactInputHash({
      sourceDocumentId: "src_1",
      sourceHash: "abc",
      artifactType: "pass3_episode_architecture",
      upstreamArtifactHashes: { pass2: "h2", pass1: "h1" },
      modelSlug: "anthropic/claude-sonnet-5.6",
      promptVersion: "1.0.0",
      schemaVersion: "1.0.0",
      constraints: { targetDurationSec: 60, exactEpisodeCount: 5 },
      reasoningEffort: "medium",
    });

    const h2 = computeArtifactInputHash({
      sourceDocumentId: "src_1",
      sourceHash: "abc",
      artifactType: "pass3_episode_architecture",
      upstreamArtifactHashes: { pass1: "h1", pass2: "h2" },
      modelSlug: "anthropic/claude-sonnet-5.6",
      promptVersion: "1.0.0",
      schemaVersion: "1.0.0",
      constraints: { exactEpisodeCount: 5, targetDurationSec: 60 },
      reasoningEffort: "medium",
    });

    const hDifferentPrompt = computeArtifactInputHash({
      sourceDocumentId: "src_1",
      sourceHash: "abc",
      artifactType: "pass3_episode_architecture",
      upstreamArtifactHashes: { pass1: "h1", pass2: "h2" },
      modelSlug: "anthropic/claude-sonnet-5.6",
      promptVersion: "1.1.0",
      schemaVersion: "1.0.0",
      constraints: { exactEpisodeCount: 5, targetDurationSec: 60 },
      reasoningEffort: "medium",
    });

    expect(h1).toBe(h2);
    expect(h1).not.toBe(hDifferentPrompt);
  });

  it("prevents concurrent duplicate execution and reuses identical completed artifacts without re-billing", () => {
    const { sqlite, projectId, sourceDocumentId, sourceHash } = setupDbWithSource();
    try {
      const h1 = computeArtifactInputHash({
        sourceDocumentId,
        sourceHash,
        artifactType: "pass1_extraction",
        upstreamArtifactHashes: {},
        modelSlug: "z-ai/glm-5.3:free",
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
      });

      const first = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass1_extraction",
        inputHash: h1,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "z-ai/glm-5.3:free",
      });
      expect(first.action).toBe("created");
      expect(first.artifact.status).toBe("running");

      // Concurrent duplicate start for the exact same inputHash is blocked cleanly
      const concurrent = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass1_extraction",
        inputHash: h1,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "z-ai/glm-5.3:free",
      });
      expect(concurrent.action).toBe("already_running");
      expect(concurrent.artifact.id).toBe(first.artifact.id);

      completePassArtifact(sqlite, {
        artifactId: first.artifact.id,
        envelope: makeEnvelope("pass1_extraction", sourceDocumentId, h1, {
          entities: ["Rashel", "Viola"],
        }),
      });

      // Subsequent start with identical inputHash reuses the completed artifact
      const reused = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass1_extraction",
        inputHash: h1,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "z-ai/glm-5.3:free",
      });
      expect(reused.action).toBe("reused");
      expect(reused.artifact.id).toBe(first.artifact.id);
    } finally {
      sqlite.close();
    }
  });

  it("proves independent Pass 5 resumption when Passes 1–4 completed and Pass 5 failed", () => {
    const { sqlite, projectId, sourceDocumentId, sourceHash } = setupDbWithSource();
    try {
      const specs = [
        { artifactType: "pass1_extraction" as const, inputHash: `sha256:${sourceHash}_p1`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
        { artifactType: "pass2_map_audit" as const, inputHash: `sha256:${sourceHash}_p2`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
        { artifactType: "pass3_episode_architecture" as const, inputHash: `sha256:${sourceHash}_p3`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
        { artifactType: "gate_a_decision" as const, inputHash: `sha256:${sourceHash}_ga`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
        { artifactType: "pass4_screenplay" as const, inputHash: `sha256:${sourceHash}_p4`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
        { artifactType: "pass5_production_qa" as const, inputHash: `sha256:${sourceHash}_p5`, promptVersion: "1.0.0", schemaVersion: "1.0.0" },
      ];

      // Complete Passes 1–4 + Gate A
      for (const s of specs.slice(0, 5)) {
        const started = beginPassArtifact(sqlite, {
          projectId,
          sourceDocumentId,
          artifactType: s.artifactType,
          inputHash: s.inputHash,
          upstreamArtifactIds: [],
          promptVersion: s.promptVersion,
          schemaVersion: s.schemaVersion,
          modelSlug: "anthropic/claude-sonnet-5.6",
        });
        completePassArtifact(sqlite, {
          artifactId: started.artifact.id,
          envelope: makeEnvelope(s.artifactType, sourceDocumentId, s.inputHash, { ok: true }),
          status: s.artifactType === "gate_a_decision" ? "approved" : "completed",
        });
      }

      // Pass 5 fails (non-ambiguous validation failure)
      const p5Start = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass5_production_qa",
        inputHash: specs[5].inputHash,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "z-ai/glm-5.3:free",
      });
      failPassArtifact(sqlite, {
        artifactId: p5Start.artifact.id,
        errorMessage: "Schema validation failed on Pass 5",
        validationErrors: ["/qa_report missing required property"],
      });

      // Resumption plan MUST reuse Passes 1–4 + Gate A and execute ONLY Pass 5!
      const plan = planPassResumption(sqlite, {
        projectId,
        sourceDocumentId,
        passes: specs,
      });
      expect(plan.map((p) => `${p.artifactType}:${p.decision}`)).toEqual([
        "pass1_extraction:reuse",
        "pass2_map_audit:reuse",
        "pass3_episode_architecture:reuse",
        "gate_a_decision:reuse",
        "pass4_screenplay:reuse",
        "pass5_production_qa:execute",
      ]);

      // Resume Pass 5 -> creates version 2 while Pass 1..4 stay at version 1
      const p5Retry = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass5_production_qa",
        inputHash: specs[5].inputHash,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "z-ai/glm-5.3:free",
      });
      expect(p5Retry.action).toBe("created");
      expect(p5Retry.artifact.artifactVersion).toBe(2);
    } finally {
      sqlite.close();
    }
  });

  it("invalidates ONLY dependent downstream artifacts when Pass 4 screenplay is edited", () => {
    const { sqlite, projectId, sourceDocumentId, sourceHash } = setupDbWithSource();
    try {
      const types = [
        "pass1_extraction",
        "pass2_map_audit",
        "pass3_episode_architecture",
        "gate_a_decision",
        "pass4_screenplay",
        "pass5_production_qa",
        "gate_b_decision",
      ] as const;

      for (const t of types) {
        const started = beginPassArtifact(sqlite, {
          projectId,
          sourceDocumentId,
          artifactType: t,
          inputHash: `sha256:${sourceHash}_${t}_v1`,
          upstreamArtifactIds: [],
          promptVersion: "1.0.0",
          schemaVersion: "1.0.0",
          modelSlug: "anthropic/claude-sonnet-5.6",
        });
        completePassArtifact(sqlite, {
          artifactId: started.artifact.id,
          envelope: makeEnvelope(t, sourceDocumentId, `sha256:${sourceHash}_${t}_v1`, { v: 1 }),
          status: t.startsWith("gate_") ? "approved" : "completed",
        });
      }

      // Producer edits Pass 4 screenplay -> creates v2
      const p4Edit = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass4_screenplay",
        inputHash: `sha256:${sourceHash}_pass4_v2`,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "user_edit",
      });
      const res = completePassArtifact(sqlite, {
        artifactId: p4Edit.artifact.id,
        envelope: makeEnvelope("pass4_screenplay", sourceDocumentId, `sha256:${sourceHash}_pass4_v2`, { v: 2 }),
      });

      expect(res.invalidatedDownstreamCount).toBe(2);
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "pass1_extraction" })?.status).toBe("completed");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "pass2_map_audit" })?.status).toBe("completed");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "pass3_episode_architecture" })?.status).toBe("completed");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "gate_a_decision" })?.status).toBe("approved");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "pass4_screenplay" })?.status).toBe("completed");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "pass5_production_qa" })?.status).toBe("stale");
      expect(getLatestArtifact(sqlite, { projectId, sourceDocumentId, artifactType: "gate_b_decision" })?.status).toBe("stale");
    } finally {
      sqlite.close();
    }
  });

  it("blocks blind retry of an ambiguous interrupted paid pass until explicitly confirmed", () => {
    const { sqlite, projectId, sourceDocumentId, sourceHash } = setupDbWithSource();
    try {
      const h = `sha256:${sourceHash}_p2`;
      const started = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass2_map_audit",
        inputHash: h,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "anthropic/claude-sonnet-5.6",
      });
      failPassArtifact(sqlite, {
        artifactId: started.artifact.id,
        errorMessage: "Socket closed after request dispatch",
        ambiguousInterrupted: true,
      });

      const blocked = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass2_map_audit",
        inputHash: h,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "anthropic/claude-sonnet-5.6",
      });
      expect(blocked.action).toBe("ambiguous_interrupted");

      const allowed = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass2_map_audit",
        inputHash: h,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "anthropic/claude-sonnet-5.6",
        allowAmbiguousRetry: true,
      });
      expect(allowed.action).toBe("created");
      expect(allowed.artifact.artifactVersion).toBe(2);
    } finally {
      sqlite.close();
    }
  });

  it("persists and resolves adaptation_issues cleanly", () => {
    const { sqlite, projectId, sourceDocumentId, sourceHash } = setupDbWithSource();
    try {
      const started = beginPassArtifact(sqlite, {
        projectId,
        sourceDocumentId,
        artifactType: "pass2_map_audit",
        inputHash: `sha256:${sourceHash}_p2`,
        upstreamArtifactIds: [],
        promptVersion: "1.0.0",
        schemaVersion: "1.0.0",
        modelSlug: "anthropic/claude-sonnet-5.6",
      });
      completePassArtifact(sqlite, {
        artifactId: started.artifact.id,
        envelope: makeEnvelope("pass2_map_audit", sourceDocumentId, `sha256:${sourceHash}_p2`, {}),
      });

      const saved = saveAdaptationIssues(sqlite, {
        projectId,
        sourceDocumentId,
        artifactId: started.artifact.id,
        issues: [
          {
            issueKey: "speaker_jethro_seth",
            severity: "blocking",
            category: "speaker",
            description: "Line attributed to Seth while Rashel is speaking with Jethro.",
            evidenceSegmentKeys: ["v1_s0002_deadbeef"],
            confidence: 0.94,
            suggestedQuestion: "Should this line be spoken by Jethro?",
          },
        ],
      });
      expect(saved).toBe(1);

      const issueRow = sqlite
        .prepare("SELECT id, resolution_status FROM adaptation_issues WHERE issue_key = 'speaker_jethro_seth'")
        .get() as { id: string; resolution_status: string };
      expect(issueRow.resolution_status).toBe("open");

      const resolved = resolveAdaptationIssue(sqlite, {
        issueId: issueRow.id,
        resolutionStatus: "resolved",
        resolutionText: "Yes — speaker is Jethro in the screenplay.",
      });
      expect(resolved.updated).toBe(true);
    } finally {
      sqlite.close();
    }
  });
});
