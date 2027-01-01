import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import type Database from "better-sqlite3";
import {
  beginPassArtifact,
  completePassArtifact,
  computeArtifactInputHash,
  getLatestArtifact,
  resolveAdaptationIssue,
  type Stage1ArtifactEnvelope,
  type StoredStage1Artifact,
} from "@/lib/narrative/artifacts";
import {
  type GateADecisionData,
  loadBundledV2Schema,
  type Pass1ExtractionData,
  type Pass2MapAuditData,
  type Pass3EpisodeArchitectureData,
  validatePass3Invariants,
} from "@/lib/narrative/schemas";

export interface AdaptationIssueRecord {
  id: string;
  issueKey: string;
  severity: "blocking" | "warning" | "note";
  category: string;
  description: string;
  evidenceSegmentKeys: string[];
  confidence: number | null;
  suggestedQuestion: string | null;
  resolutionStatus: "open" | "resolved" | "accepted_unresolved" | "dismissed";
  resolutionText: string | null;
  resolvedAt: number | null;
}

export class GateABlockedError extends Error {
  public readonly unresolvedBlockingIssues: AdaptationIssueRecord[];
  public readonly statusCode = 409;

  constructor(unresolvedBlockingIssues: AdaptationIssueRecord[]) {
    super(
      `Gate A cannot be approved while ${unresolvedBlockingIssues.length} blocking issue${unresolvedBlockingIssues.length === 1 ? "" : "s"} remain unresolved.`
    );
    this.name = "GateABlockedError";
    this.unresolvedBlockingIssues = unresolvedBlockingIssues;
  }
}

export interface GateAStateSnapshot {
  sourceDocument: {
    id: string;
    sourceVersion: number;
    filename: string | null;
    rawTextHash: string;
    segmentCount: number;
  } | null;
  artifacts: {
    pass1: StoredStage1Artifact | null;
    pass2: StoredStage1Artifact | null;
    pass3: StoredStage1Artifact | null;
    gateA: StoredStage1Artifact | null;
  };
  parsed: {
    pass1: Pass1ExtractionData | null;
    pass2: Pass2MapAuditData | null;
    pass3: Pass3EpisodeArchitectureData | null;
    gateA: GateADecisionData | null;
  };
  issues: AdaptationIssueRecord[];
  blockingIssues: AdaptationIssueRecord[];
  nonBlockingIssues: AdaptationIssueRecord[];
  unresolvedBlockingCount: number;
  canApproveGateA: boolean;
}

function safeParseEnvelopeData<T>(artifact: StoredStage1Artifact | null): T | null {
  if (!artifact || !artifact.payloadJson) return null;
  try {
    const env = JSON.parse(artifact.payloadJson) as Stage1ArtifactEnvelope<T>;
    return env?.data ?? null;
  } catch {
    return null;
  }
}

export function getGateAState(
  sqlite: Database.Database,
  params: { projectId: string; sourceDocumentId?: string }
): GateAStateSnapshot {
  const docRow = params.sourceDocumentId
    ? (sqlite
        .prepare(
          "SELECT id, source_version, filename, raw_text_hash FROM source_documents WHERE id = ? AND project_id = ?"
        )
        .get(params.sourceDocumentId, params.projectId) as
        | {
            id: string;
            source_version: number;
            filename: string | null;
            raw_text_hash: string;
          }
        | undefined)
    : (sqlite
        .prepare(
          "SELECT id, source_version, filename, raw_text_hash FROM source_documents WHERE project_id = ? ORDER BY source_version DESC LIMIT 1"
        )
        .get(params.projectId) as
        | {
            id: string;
            source_version: number;
            filename: string | null;
            raw_text_hash: string;
          }
        | undefined);

  if (!docRow) {
    return {
      sourceDocument: null,
      artifacts: { pass1: null, pass2: null, pass3: null, gateA: null },
      parsed: { pass1: null, pass2: null, pass3: null, gateA: null },
      issues: [],
      blockingIssues: [],
      nonBlockingIssues: [],
      unresolvedBlockingCount: 0,
      canApproveGateA: false,
    };
  }

  const segCountRow = sqlite
    .prepare(
      "SELECT COUNT(*) AS c FROM source_segments WHERE source_document_id = ?"
    )
    .get(docRow.id) as { c: number };

  const pass1 = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "pass1_extraction",
  });
  const pass2 = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "pass2_map_audit",
  });
  const pass3 = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "pass3_episode_architecture",
  });
  const gateA = getLatestArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: docRow.id,
    artifactType: "gate_a_decision",
  });

  // Load issues for the latest Pass 2 artifact (if present)
  const rawIssues = pass2
    ? (sqlite
        .prepare(
          "SELECT * FROM adaptation_issues WHERE artifact_id = ? ORDER BY CASE severity WHEN 'blocking' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, issue_key ASC"
        )
        .all(pass2.id) as Record<string, unknown>[])
    : [];

  const issues: AdaptationIssueRecord[] = rawIssues.map((r) => ({
    id: String(r.id),
    issueKey: String(r.issue_key),
    severity: r.severity as AdaptationIssueRecord["severity"],
    category: String(r.category),
    description: String(r.description),
    evidenceSegmentKeys: (() => {
      try {
        const p = JSON.parse(String(r.evidence_segment_keys_json || "[]"));
        return Array.isArray(p) ? p.map(String) : [];
      } catch {
        return [];
      }
    })(),
    confidence: r.confidence != null ? Number(r.confidence) : null,
    suggestedQuestion:
      r.suggested_question != null ? String(r.suggested_question) : null,
    resolutionStatus: r.resolution_status as AdaptationIssueRecord["resolutionStatus"],
    resolutionText:
      r.resolution_text != null ? String(r.resolution_text) : null,
    resolvedAt: r.resolved_at != null ? Number(r.resolved_at) : null,
  }));

  const blockingIssues = issues.filter((i) => i.severity === "blocking");
  const nonBlockingIssues = issues.filter((i) => i.severity !== "blocking");
  const unresolvedBlockingCount = blockingIssues.filter(
    (i) => i.resolutionStatus === "open"
  ).length;

  const passesReady =
    Boolean(pass1 && (pass1.status === "completed" || pass1.status === "approved")) &&
    Boolean(pass2 && (pass2.status === "completed" || pass2.status === "approved")) &&
    Boolean(pass3 && (pass3.status === "completed" || pass3.status === "approved"));

  return {
    sourceDocument: {
      id: docRow.id,
      sourceVersion: docRow.source_version,
      filename: docRow.filename,
      rawTextHash: docRow.raw_text_hash,
      segmentCount: segCountRow?.c ?? 0,
    },
    artifacts: { pass1, pass2, pass3, gateA },
    parsed: {
      pass1: safeParseEnvelopeData<Pass1ExtractionData>(pass1),
      pass2: safeParseEnvelopeData<Pass2MapAuditData>(pass2),
      pass3: safeParseEnvelopeData<Pass3EpisodeArchitectureData>(pass3),
      gateA: safeParseEnvelopeData<GateADecisionData>(gateA),
    },
    issues,
    blockingIssues,
    nonBlockingIssues,
    unresolvedBlockingCount,
    canApproveGateA: passesReady && unresolvedBlockingCount === 0,
  };
}

/**
 * Approves & locks Gate A (Resolve & Lock Story):
 * - Applies any inline issue resolutions first.
 * - Blocks approval (throws `GateABlockedError`) ONLY if unresolved `blocking` issues remain.
 * - Warnings and notes never block approval.
 * - Validates any producer-edited Balanced Architecture against `pass3_episode_architecture.schema.json`.
 * - Persists an immutable `gate_a_decision` artifact (`status: 'approved'`) and invalidates downstream Passes 4–5 / Gate B.
 */
export function approveGateA(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    issueResolutions?: {
      issueId: string;
      resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed";
      resolutionText?: string | null;
    }[];
    editedArchitecture?: Pass3EpisodeArchitectureData;
    producerNotes?: string | null;
  }
): {
  gateAArtifact: StoredStage1Artifact;
  decision: GateADecisionData;
  invalidatedDownstreamCount: number;
} {
  // Apply any inline resolutions supplied with the approve click
  if (params.issueResolutions && params.issueResolutions.length > 0) {
    for (const r of params.issueResolutions) {
      resolveAdaptationIssue(sqlite, {
        issueId: r.issueId,
        resolutionStatus: r.resolutionStatus,
        resolutionText: r.resolutionText ?? null,
        invalidateUpstreamArchitecture: false,
      });
    }
  }

  const state = getGateAState(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: params.sourceDocumentId,
  });

  if (
    !state.sourceDocument ||
    !state.artifacts.pass1 ||
    !state.artifacts.pass2 ||
    !state.artifacts.pass3 ||
    !state.parsed.pass2 ||
    !state.parsed.pass3
  ) {
    throw new Error(
      "Gate A approval requires completed Pass 1, Pass 2, and Pass 3 artifacts."
    );
  }

  const unresolvedBlocking = state.blockingIssues.filter(
    (i) => i.resolutionStatus === "open"
  );
  if (unresolvedBlocking.length > 0) {
    throw new GateABlockedError(unresolvedBlocking);
  }

  const lockedArchitecture = params.editedArchitecture ?? state.parsed.pass3;

  // Validate edited architecture against Pass 3 schema + invariants
  if (params.editedArchitecture) {
    const ajv = new Ajv2020({ allErrors: true, strict: false });
    addFormats(ajv);
    const validate = ajv.compile(
      loadBundledV2Schema("pass3_episode_architecture.schema.json")
    );
    if (!validate(lockedArchitecture)) {
      const msgs = (validate.errors ?? [])
        .map((e) => `${e.instancePath || "/"} ${e.message}`)
        .join("; ");
      throw new Error(`Edited episode architecture failed schema validation: ${msgs}`);
    }
    const beatKeys = new Set(state.parsed.pass2.beats.map((b) => b.beat_key));
    const invErrors = validatePass3Invariants(lockedArchitecture, beatKeys);
    if (invErrors.length > 0) {
      throw new Error(
        `Edited episode architecture failed invariant checks: ${invErrors.join("; ")}`
      );
    }
  }

  const decision: GateADecisionData = {
    approved_at: new Date().toISOString(),
    pass1_artifact_id: state.artifacts.pass1.id,
    pass2_artifact_id: state.artifacts.pass2.id,
    pass3_artifact_id: state.artifacts.pass3.id,
    locked_architecture: lockedArchitecture,
    resolved_issue_keys: state.blockingIssues.map((i) => i.issueKey),
    accepted_warning_keys: state.nonBlockingIssues.map((i) => i.issueKey),
    producer_notes: params.producerNotes ?? null,
  };

  const inputHash = computeArtifactInputHash({
    sourceDocumentId: state.sourceDocument.id,
    sourceHash: state.sourceDocument.rawTextHash,
    artifactType: "gate_a_decision",
    upstreamArtifactHashes: {
      pass1_extraction: state.artifacts.pass1.inputHash,
      pass2_map_audit: state.artifacts.pass2.inputHash,
      pass3_episode_architecture: state.artifacts.pass3.inputHash,
    },
    modelSlug: "producer_gate_a",
    promptVersion: "2.0.0",
    schemaVersion: "1.0.0",
    constraints: {
      edited: Boolean(params.editedArchitecture),
      resolvedCount: decision.resolved_issue_keys.length,
      producerNotes: decision.producer_notes,
    },
  });

  const started = beginPassArtifact(sqlite, {
    projectId: params.projectId,
    sourceDocumentId: state.sourceDocument.id,
    artifactType: "gate_a_decision",
    inputHash,
    upstreamArtifactIds: [
      state.artifacts.pass1.id,
      state.artifacts.pass2.id,
      state.artifacts.pass3.id,
    ],
    promptVersion: "2.0.0",
    schemaVersion: "1.0.0",
    modelSlug: "producer_gate_a",
    provider: "human_gate",
    forceNewVersion: true,
  });

  const envelope: Stage1ArtifactEnvelope<GateADecisionData> = {
    artifact_type: "gate_a_decision",
    schema_version: "1.0.0",
    prompt_version: "2.0.0",
    source_document_id: state.sourceDocument.id,
    source_version: state.sourceDocument.sourceVersion,
    input_hash: inputHash,
    created_at: decision.approved_at,
    model: { provider: "human_gate", slug: "producer_gate_a" },
    usage: {},
    status: "approved",
    data: decision,
  };

  const completed = completePassArtifact(sqlite, {
    artifactId: started.artifact.id,
    envelope,
    status: "approved",
    modelSlug: "producer_gate_a",
    provider: "human_gate",
  });

  return {
    gateAArtifact: completed.artifact,
    decision,
    invalidatedDownstreamCount: completed.invalidatedDownstreamCount,
  };
}
