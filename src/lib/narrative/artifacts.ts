import crypto from "node:crypto";
import type Database from "better-sqlite3";

// ============================================================================
// Stage 1 Artifact Types, Statuses & Explicit Dependency Map
// ============================================================================

export type Stage1ArtifactType =
  | "pass1_extraction"
  | "pass2_map_audit"
  | "pass3_episode_architecture"
  | "gate_a_decision"
  | "pass4_screenplay"
  | "pass5_production_qa"
  | "gate_b_decision";

export type Stage1ArtifactStatus =
  | "not_started"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled"
  | "needs_review"
  | "approved"
  | "stale";

export const STAGE1_PASS_ORDER: readonly Stage1ArtifactType[] = [
  "pass1_extraction",
  "pass2_map_audit",
  "pass3_episode_architecture",
  "gate_a_decision",
  "pass4_screenplay",
  "pass5_production_qa",
  "gate_b_decision",
] as const;

/**
 * Small explicit dependency map (Document 02 & 04):
 * Maps each changed artifact (or "source_document") to the exact downstream
 * artifacts that must be marked `stale`.
 *
 * Notice:
 * - Editing `pass4_screenplay` invalidates ONLY `pass5_production_qa` and `gate_b_decision`
 *   (and Stage 3 clip plans downstream) — Pass 1, Pass 2, Pass 3, and Gate A remain valid!
 * - Editing `pass5_production_qa` invalidates ONLY `gate_b_decision` — Pass 4 remains valid!
 */
export const STAGE1_DOWNSTREAM_DEPENDENTS: Record<
  Stage1ArtifactType | "source_document",
  readonly Stage1ArtifactType[]
> = {
  source_document: [
    "pass1_extraction",
    "pass2_map_audit",
    "pass3_episode_architecture",
    "gate_a_decision",
    "pass4_screenplay",
    "pass5_production_qa",
    "gate_b_decision",
  ],
  pass1_extraction: [
    "pass2_map_audit",
    "pass3_episode_architecture",
    "gate_a_decision",
    "pass4_screenplay",
    "pass5_production_qa",
    "gate_b_decision",
  ],
  pass2_map_audit: [
    "pass3_episode_architecture",
    "gate_a_decision",
    "pass4_screenplay",
    "pass5_production_qa",
    "gate_b_decision",
  ],
  pass3_episode_architecture: [
    "gate_a_decision",
    "pass4_screenplay",
    "pass5_production_qa",
    "gate_b_decision",
  ],
  gate_a_decision: [
    "pass4_screenplay",
    "pass5_production_qa",
    "gate_b_decision",
  ],
  pass4_screenplay: ["pass5_production_qa", "gate_b_decision"],
  pass5_production_qa: ["gate_b_decision"],
  gate_b_decision: [],
};

export interface StoredStage1Artifact {
  id: string;
  projectId: string;
  sourceDocumentId: string;
  artifactType: Stage1ArtifactType;
  artifactVersion: number;
  status: Stage1ArtifactStatus;
  payloadJson: string;
  inputHash: string;
  upstreamArtifactIdsJson: string | null;
  promptVersion: string;
  schemaVersion: string;
  modelSlug: string | null;
  provider: string | null;
  usageJson: string | null;
  errorJson: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

export interface Stage1ArtifactEnvelope<T = unknown> {
  artifact_type: Stage1ArtifactType;
  schema_version: string;
  prompt_version: string;
  source_document_id: string;
  source_version: number;
  input_hash: string;
  created_at: string;
  model: { provider: string; slug: string | null };
  usage: Record<string, unknown>;
  status: Stage1ArtifactStatus;
  data: T;
}

// ============================================================================
// Deterministic Canonical Input Hashing
// ============================================================================

function canonicalizeValue(val: unknown): unknown {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (typeof val === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(val as Record<string, unknown>).sort()) {
      const v = (val as Record<string, unknown>)[key];
      if (v !== undefined) {
        sorted[key] = canonicalizeValue(v);
      }
    }
    return sorted;
  }
  return val;
}

export function computeArtifactInputHash(input: {
  sourceDocumentId: string;
  sourceHash: string;
  artifactType: Stage1ArtifactType;
  upstreamArtifactHashes: Record<string, string>;
  modelSlug: string | null;
  promptVersion: string;
  schemaVersion: string;
  constraints?: Record<string, unknown> | null;
  reasoningEffort?: string | null;
}): string {
  const canonical = JSON.stringify(canonicalizeValue(input));
  const digest = crypto
    .createHash("sha256")
    .update(canonical, "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}

function mapArtifactRow(row: Record<string, unknown>): StoredStage1Artifact {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    sourceDocumentId: String(row.source_document_id),
    artifactType: row.artifact_type as Stage1ArtifactType,
    artifactVersion: Number(row.artifact_version),
    status: row.status as Stage1ArtifactStatus,
    payloadJson: String(row.payload_json),
    inputHash: String(row.input_hash),
    upstreamArtifactIdsJson:
      row.upstream_artifact_ids_json != null
        ? String(row.upstream_artifact_ids_json)
        : null,
    promptVersion: String(row.prompt_version),
    schemaVersion: String(row.schema_version),
    modelSlug: row.model_slug != null ? String(row.model_slug) : null,
    provider: row.provider != null ? String(row.provider) : null,
    usageJson: row.usage_json != null ? String(row.usage_json) : null,
    errorJson: row.error_json != null ? String(row.error_json) : null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    completedAt: row.completed_at != null ? Number(row.completed_at) : null,
  };
}

// ============================================================================
// Transactional Artifact Persistence, Invalidation & Resumability
// ============================================================================

export function getLatestArtifact(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    artifactType: Stage1ArtifactType;
  }
): StoredStage1Artifact | null {
  const row = sqlite
    .prepare(
      `SELECT * FROM stage1_artifacts
       WHERE project_id = ? AND source_document_id = ? AND artifact_type = ?
       ORDER BY artifact_version DESC LIMIT 1`
    )
    .get(params.projectId, params.sourceDocumentId, params.artifactType) as
    | Record<string, unknown>
    | undefined;
  return row ? mapArtifactRow(row) : null;
}

export function findReusableArtifact(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    artifactType: Stage1ArtifactType;
    inputHash: string;
    promptVersion: string;
    schemaVersion: string;
  }
): StoredStage1Artifact | null {
  const row = sqlite
    .prepare(
      `SELECT * FROM stage1_artifacts
       WHERE project_id = ?
         AND source_document_id = ?
         AND artifact_type = ?
         AND input_hash = ?
         AND prompt_version = ?
         AND schema_version = ?
         AND status IN ('completed', 'approved')
       ORDER BY artifact_version DESC LIMIT 1`
    )
    .get(
      params.projectId,
      params.sourceDocumentId,
      params.artifactType,
      params.inputHash,
      params.promptVersion,
      params.schemaVersion
    ) as Record<string, unknown> | undefined;
  return row ? mapArtifactRow(row) : null;
}

export type BeginArtifactResult =
  | { action: "reused"; artifact: StoredStage1Artifact }
  | { action: "already_running"; artifact: StoredStage1Artifact }
  | { action: "ambiguous_interrupted"; artifact: StoredStage1Artifact }
  | { action: "created"; artifact: StoredStage1Artifact };

/**
 * Atomically starts a new versioned pass artifact OR reuses an identical completed result.
 *
 * Safeguards:
 * - Prevents duplicate execution when an identical `completed`/`approved` artifact exists.
 * - Prevents concurrent duplicate runs when an identical `running` artifact is in flight.
 * - Refuses to blindly re-execute if the latest matching attempt failed with `ambiguousInterrupted: true`
 *   unless the caller explicitly passes `allowAmbiguousRetry: true`.
 */
export function beginPassArtifact(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    artifactType: Stage1ArtifactType;
    inputHash: string;
    upstreamArtifactIds: string[];
    promptVersion: string;
    schemaVersion: string;
    modelSlug: string | null;
    provider?: string;
    forceNewVersion?: boolean;
    allowAmbiguousRetry?: boolean;
  }
): BeginArtifactResult {
  const tx = sqlite.transaction((): BeginArtifactResult => {
    if (!params.forceNewVersion) {
      const reusable = findReusableArtifact(sqlite, {
        projectId: params.projectId,
        sourceDocumentId: params.sourceDocumentId,
        artifactType: params.artifactType,
        inputHash: params.inputHash,
        promptVersion: params.promptVersion,
        schemaVersion: params.schemaVersion,
      });
      if (reusable) {
        return { action: "reused", artifact: reusable };
      }
    }

    // Check for an already-running pass with identical inputHash
    const runningRow = sqlite
      .prepare(
        `SELECT * FROM stage1_artifacts
         WHERE project_id = ? AND source_document_id = ? AND artifact_type = ? AND input_hash = ? AND status = 'running'
         ORDER BY artifact_version DESC LIMIT 1`
      )
      .get(
        params.projectId,
        params.sourceDocumentId,
        params.artifactType,
        params.inputHash
      ) as Record<string, unknown> | undefined;
    if (runningRow) {
      return {
        action: "already_running",
        artifact: mapArtifactRow(runningRow),
      };
    }

    // Guard against blindly resubmitting an ambiguous interrupted billable request
    if (!params.allowAmbiguousRetry) {
      const latest = getLatestArtifact(sqlite, {
        projectId: params.projectId,
        sourceDocumentId: params.sourceDocumentId,
        artifactType: params.artifactType,
      });
      if (
        latest &&
        latest.status === "failed" &&
        latest.inputHash === params.inputHash &&
        latest.errorJson
      ) {
        try {
          const parsedErr = JSON.parse(latest.errorJson) as {
            ambiguousInterrupted?: boolean;
          };
          if (parsedErr.ambiguousInterrupted) {
            return { action: "ambiguous_interrupted", artifact: latest };
          }
        } catch {
          // ignore malformed error json
        }
      }
    }

    const maxVerRow = sqlite
      .prepare(
        `SELECT COALESCE(MAX(artifact_version), 0) AS max_ver
         FROM stage1_artifacts
         WHERE project_id = ? AND source_document_id = ? AND artifact_type = ?`
      )
      .get(params.projectId, params.sourceDocumentId, params.artifactType) as {
      max_ver: number;
    };
    const nextVersion = (maxVerRow?.max_ver ?? 0) + 1;
    const id = `art_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();

    sqlite
      .prepare(
        `INSERT INTO stage1_artifacts (
          id, project_id, source_document_id, artifact_type, artifact_version,
          status, payload_json, input_hash, upstream_artifact_ids_json,
          prompt_version, schema_version, model_slug, provider,
          usage_json, error_json, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, 'running', '{}', ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, NULL)`
      )
      .run(
        id,
        params.projectId,
        params.sourceDocumentId,
        params.artifactType,
        nextVersion,
        params.inputHash,
        JSON.stringify(params.upstreamArtifactIds),
        params.promptVersion,
        params.schemaVersion,
        params.modelSlug,
        params.provider ?? "openrouter",
        now,
        now
      );

    const created = sqlite
      .prepare("SELECT * FROM stage1_artifacts WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return { action: "created", artifact: mapArtifactRow(created) };
  });

  return tx();
}

/**
 * Marks ONLY the true downstream dependents of `changedArtifactType` as `stale`
 * for the given `(projectId, sourceDocumentId)`. Upstream artifacts are untouched.
 */
export function invalidateDownstreamArtifacts(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    changedArtifactType: Stage1ArtifactType | "source_document";
  }
): { invalidatedTypes: Stage1ArtifactType[]; rowsMarkedStale: number } {
  const dependents =
    STAGE1_DOWNSTREAM_DEPENDENTS[params.changedArtifactType] ?? [];
  if (dependents.length === 0) {
    return { invalidatedTypes: [], rowsMarkedStale: 0 };
  }

  const now = Date.now();
  const placeholders = dependents.map(() => "?").join(", ");
  const info = sqlite
    .prepare(
      `UPDATE stage1_artifacts
       SET status = 'stale', updated_at = ?
       WHERE project_id = ?
         AND source_document_id = ?
         AND artifact_type IN (${placeholders})
         AND status IN ('completed', 'approved', 'needs_review')`
    )
    .run(now, params.projectId, params.sourceDocumentId, ...dependents);

  return {
    invalidatedTypes: [...dependents],
    rowsMarkedStale: info.changes,
  };
}

/**
 * Atomically completes a pass artifact (persisting its validated envelope & usage)
 * and marks dependent downstream artifacts `stale`.
 */
export function completePassArtifact<T>(
  sqlite: Database.Database,
  params: {
    artifactId: string;
    envelope: Stage1ArtifactEnvelope<T>;
    status?: "completed" | "approved" | "needs_review";
    usage?: Record<string, unknown> | null;
    modelSlug?: string | null;
    provider?: string | null;
    invalidateDependents?: boolean;
  }
): {
  artifact: StoredStage1Artifact;
  invalidatedDownstreamCount: number;
} {
  const tx = sqlite.transaction(() => {
    const row = sqlite
      .prepare("SELECT * FROM stage1_artifacts WHERE id = ?")
      .get(params.artifactId) as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error(`Artifact not found: ${params.artifactId}`);
    }
    const current = mapArtifactRow(row);
    const finalStatus = params.status ?? "completed";
    const now = Date.now();

    sqlite
      .prepare(
        `UPDATE stage1_artifacts
         SET status = ?,
             payload_json = ?,
             usage_json = ?,
             model_slug = COALESCE(?, model_slug),
             provider = COALESCE(?, provider),
             error_json = NULL,
             updated_at = ?,
             completed_at = ?
         WHERE id = ?`
      )
      .run(
        finalStatus,
        JSON.stringify(params.envelope),
        params.usage ? JSON.stringify(params.usage) : null,
        params.modelSlug ?? null,
        params.provider ?? null,
        now,
        now,
        params.artifactId
      );

    let invalidatedDownstreamCount = 0;
    if (params.invalidateDependents !== false) {
      const inv = invalidateDownstreamArtifacts(sqlite, {
        projectId: current.projectId,
        sourceDocumentId: current.sourceDocumentId,
        changedArtifactType: current.artifactType,
      });
      invalidatedDownstreamCount = inv.rowsMarkedStale;
    }

    const updated = sqlite
      .prepare("SELECT * FROM stage1_artifacts WHERE id = ?")
      .get(params.artifactId) as Record<string, unknown>;
    return {
      artifact: mapArtifactRow(updated),
      invalidatedDownstreamCount,
    };
  });

  return tx();
}

/**
 * Marks a pass artifact `failed` (preserving error details, raw response, and any billable attempts)
 * WITHOUT invalidating or rerunning already-completed upstream passes.
 */
export function failPassArtifact(
  sqlite: Database.Database,
  params: {
    artifactId: string;
    errorMessage: string;
    validationErrors?: string[];
    rawResponse?: string;
    ambiguousInterrupted?: boolean;
    usage?: Record<string, unknown> | null;
  }
): StoredStage1Artifact {
  const now = Date.now();
  const errorPayload = {
    message: params.errorMessage,
    validationErrors: params.validationErrors ?? [],
    rawResponse: params.rawResponse ? params.rawResponse.slice(0, 12000) : null,
    ambiguousInterrupted: Boolean(params.ambiguousInterrupted),
    failedAt: new Date(now).toISOString(),
  };

  sqlite
    .prepare(
      `UPDATE stage1_artifacts
       SET status = 'failed',
           error_json = ?,
           usage_json = COALESCE(?, usage_json),
           updated_at = ?
       WHERE id = ?`
    )
    .run(
      JSON.stringify(errorPayload),
      params.usage ? JSON.stringify(params.usage) : null,
      now,
      params.artifactId
    );

  const updated = sqlite
    .prepare("SELECT * FROM stage1_artifacts WHERE id = ?")
    .get(params.artifactId) as Record<string, unknown>;
  return mapArtifactRow(updated);
}

export interface PassResumptionStep {
  artifactType: Stage1ArtifactType;
  decision: "reuse" | "execute" | "blocked_ambiguous_retry";
  existingArtifactId: string | null;
  existingStatus: Stage1ArtifactStatus | null;
}

/**
 * Computes an independent pass resumption plan up to `targetPass`.
 * - Completed/approved passes whose `inputHash`, `promptVersion`, and `schemaVersion` match are `reuse`.
 * - Failed, stale, missing, or input-changed passes are `execute` (or `blocked_ambiguous_retry` if an
 *   interrupted paid call requires explicit confirmation).
 * - If Pass 5 fails while Passes 1–4 are unchanged and completed, returns `reuse` for 1–4 and `execute` ONLY for Pass 5.
 */
export function planPassResumption(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    passes: {
      artifactType: Stage1ArtifactType;
      inputHash: string;
      promptVersion: string;
      schemaVersion: string;
    }[];
  }
): PassResumptionStep[] {
  const plan: PassResumptionStep[] = [];
  let upstreamWillExecute = false;

  for (const spec of params.passes) {
    if (!upstreamWillExecute) {
      const reusable = findReusableArtifact(sqlite, {
        projectId: params.projectId,
        sourceDocumentId: params.sourceDocumentId,
        artifactType: spec.artifactType,
        inputHash: spec.inputHash,
        promptVersion: spec.promptVersion,
        schemaVersion: spec.schemaVersion,
      });
      if (reusable) {
        plan.push({
          artifactType: spec.artifactType,
          decision: "reuse",
          existingArtifactId: reusable.id,
          existingStatus: reusable.status,
        });
        continue;
      }
    }

    const latest = getLatestArtifact(sqlite, {
      projectId: params.projectId,
      sourceDocumentId: params.sourceDocumentId,
      artifactType: spec.artifactType,
    });

    let isAmbiguous = false;
    if (
      !upstreamWillExecute &&
      latest?.status === "failed" &&
      latest.inputHash === spec.inputHash &&
      latest.errorJson
    ) {
      try {
        const parsed = JSON.parse(latest.errorJson) as {
          ambiguousInterrupted?: boolean;
        };
        isAmbiguous = Boolean(parsed.ambiguousInterrupted);
      } catch {
        isAmbiguous = false;
      }
    }

    upstreamWillExecute = true;
    plan.push({
      artifactType: spec.artifactType,
      decision: isAmbiguous ? "blocked_ambiguous_retry" : "execute",
      existingArtifactId: latest?.id ?? null,
      existingStatus: latest?.status ?? null,
    });
  }

  return plan;
}

// ============================================================================
// Adaptation Issues Persistence (Gate A / Gate B)
// ============================================================================

export interface AdaptationIssueInput {
  issueKey: string;
  severity: "blocking" | "warning" | "note";
  category: string;
  description: string;
  evidenceSegmentKeys?: string[];
  confidence?: number | null;
  suggestedQuestion?: string | null;
}

export function saveAdaptationIssues(
  sqlite: Database.Database,
  params: {
    projectId: string;
    sourceDocumentId: string;
    artifactId: string;
    issues: AdaptationIssueInput[];
  }
): number {
  const tx = sqlite.transaction(() => {
    const stmt = sqlite.prepare(
      `INSERT OR REPLACE INTO adaptation_issues (
         id, project_id, source_document_id, artifact_id, issue_key,
         severity, category, description, evidence_segment_keys_json,
         confidence, suggested_question, resolution_status, resolution_text, resolved_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', NULL, NULL)`
    );
    let count = 0;
    for (const issue of params.issues) {
      stmt.run(
        `iss_${crypto.randomUUID().slice(0, 12)}`,
        params.projectId,
        params.sourceDocumentId,
        params.artifactId,
        issue.issueKey,
        issue.severity,
        issue.category,
        issue.description,
        JSON.stringify(issue.evidenceSegmentKeys ?? []),
        issue.confidence ?? null,
        issue.suggestedQuestion ?? null
      );
      count++;
    }
    return count;
  });

  return tx();
}

export interface ResolveAdaptationIssueResult {
  updated: boolean;
  invalidatedArtifactTypes: Stage1ArtifactType[];
  invalidatedCount: number;
}

export function resolveAdaptationIssue(
  sqlite: Database.Database,
  params: {
    issueId: string;
    resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed";
    resolutionText?: string | null;
    /** Defaults to true: resolving a Gate A blocking issue invalidates Pass 3 & Gate A as stale without deleting history */
    invalidateUpstreamArchitecture?: boolean;
  }
): ResolveAdaptationIssueResult {
  const tx = sqlite.transaction(() => {
    const issueRow = sqlite
      .prepare(
        `SELECT id, project_id, source_document_id, issue_key, severity, category
         FROM adaptation_issues
         WHERE id = ?`
      )
      .get(params.issueId) as
      | {
          id: string;
          project_id: string;
          source_document_id: string;
          issue_key: string;
          severity: string;
          category: string;
        }
      | undefined;

    if (!issueRow) {
      return {
        updated: false,
        invalidatedArtifactTypes: [] as Stage1ArtifactType[],
        invalidatedCount: 0,
      };
    }

    const now = Date.now();
    const info = sqlite
      .prepare(
        `UPDATE adaptation_issues
         SET resolution_status = ?, resolution_text = ?, resolved_at = ?
         WHERE id = ?`
      )
      .run(
        params.resolutionStatus,
        params.resolutionText ?? null,
        now,
        params.issueId
      );

    const invalidatedArtifactTypes: Stage1ArtifactType[] = [];
    let invalidatedCount = 0;

    // Resolving a non-Pass-5 blocking issue (e.g., dialogue/speaker attribution)
    // invalidates Pass 3 & Gate A as `stale` so a new versioned architecture can be
    // generated and explicitly approved — while preserving historical versions and Pass 4.
    const shouldInvalidate =
      params.invalidateUpstreamArchitecture !== false &&
      issueRow.severity === "blocking" &&
      !issueRow.issue_key.startsWith("p5_");

    if (shouldInvalidate) {
      const targets: Stage1ArtifactType[] = [
        "pass3_episode_architecture",
        "gate_a_decision",
      ];
      for (const artType of targets) {
        const res = sqlite
          .prepare(
            `UPDATE stage1_artifacts
             SET status = 'stale', updated_at = ?
             WHERE project_id = ?
               AND source_document_id = ?
               AND artifact_type = ?
               AND status IN ('completed', 'approved', 'needs_review')`
          )
          .run(now, issueRow.project_id, issueRow.source_document_id, artType);
        if (res.changes > 0) {
          invalidatedArtifactTypes.push(artType);
          invalidatedCount += res.changes;
        }
      }
    }

    return {
      updated: info.changes > 0,
      invalidatedArtifactTypes,
      invalidatedCount,
    };
  });

  return tx();
}
