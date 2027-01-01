import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { segmentSourceText } from "@/lib/narrative/segmentation";

export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS studio_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  max_session_spend_usd REAL NOT NULL DEFAULT 5.00,
  current_session_spend_usd REAL NOT NULL DEFAULT 0.00,
  default_queue_tier TEXT NOT NULL DEFAULT 'vip',
  ask_before_generating INTEGER NOT NULL DEFAULT 1,
  video_provider TEXT NOT NULL DEFAULT 'openrouter',
  openrouter_video_model TEXT NOT NULL DEFAULT 'meta/muse-video-2',
  default_video_resolution TEXT NOT NULL DEFAULT '720p',
  preferred_non_muse_resolution TEXT NOT NULL DEFAULT '720p'
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  engine_mode TEXT NOT NULL,
  default_aspect_ratio TEXT NOT NULL,
  default_image_model TEXT NOT NULL,
  default_video_model TEXT NOT NULL,
  visual_look TEXT NOT NULL,
  palette_json TEXT,
  source_text TEXT,
  audit_md TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  poster_path TEXT,
  poster_status TEXT NOT NULL DEFAULT 'pending',
  poster_prompt TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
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

CREATE TABLE IF NOT EXISTS episodes (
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

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  scene_code TEXT NOT NULL,
  clip_number TEXT,
  title TEXT,
  story_beat TEXT,
  script_direction TEXT DEFAULT '',
  dialogue_lines TEXT,
  location_asset_id TEXT,
  router_mode TEXT NOT NULL,
  continuity_mode TEXT NOT NULL DEFAULT 'r2v',
  provider TEXT NOT NULL DEFAULT 'openrouter',
  video_model TEXT NOT NULL,
  resolution TEXT NOT NULL DEFAULT '720p',
  queue_tier TEXT NOT NULL DEFAULT 'vip',
  aspect_ratio TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  world_side_lock TEXT,
  attachment_asset_ids_json TEXT,
  inactive_asset_ids_json TEXT,
  start_frame_path TEXT,
  compiled_prompt TEXT NOT NULL,
  status TEXT DEFAULT 'draft',
  error_message TEXT,
  local_video_path TEXT,
  last_frame_path TEXT,
  estimated_cost_usd REAL DEFAULT 0,
  actual_cost_usd REAL DEFAULT 0,
  screenplay_artifact_id TEXT,
  screenplay_scene_id TEXT,
  screenplay_block_ids_json TEXT,
  dialogue_fragments_json TEXT
);

CREATE TABLE IF NOT EXISTS clip_takes (
  id TEXT PRIMARY KEY,
  clip_id TEXT NOT NULL REFERENCES clips(id),
  take_number INTEGER NOT NULL,
  video_path TEXT NOT NULL DEFAULT '',
  last_frame_path TEXT,
  provider TEXT NOT NULL DEFAULT 'openrouter',
  model TEXT,
  video_model TEXT NOT NULL,
  resolution TEXT NOT NULL DEFAULT '720p',
  external_job_id TEXT,
  polling_url TEXT,
  job_status TEXT NOT NULL DEFAULT 'completed',
  error_message TEXT,
  queue_tier TEXT NOT NULL DEFAULT 'vip',
  duration_sec INTEGER NOT NULL DEFAULT 10,
  cost_usd REAL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audio_tracks (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  track_type TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'kie',
  title TEXT NOT NULL,
  prompt TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  ducking_db INTEGER DEFAULT -20,
  local_file_path TEXT,
  cost_usd REAL DEFAULT 0,
  status TEXT DEFAULT 'draft'
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_job_id TEXT NOT NULL,
  queue_tier TEXT DEFAULT 'standard',
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  status TEXT NOT NULL,
  error_message TEXT,
  created_at INTEGER NOT NULL
);

-- Stage 1 v2 Narrative Intelligence Engine (4 Approved Additive Tables)
CREATE TABLE IF NOT EXISTS source_documents (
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
CREATE INDEX IF NOT EXISTS idx_source_documents_project
  ON source_documents(project_id, source_version DESC);

CREATE TABLE IF NOT EXISTS source_segments (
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
CREATE INDEX IF NOT EXISTS idx_source_segments_doc_ord
  ON source_segments(source_document_id, ordinal);

CREATE TABLE IF NOT EXISTS stage1_artifacts (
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
CREATE INDEX IF NOT EXISTS idx_stage1_artifacts_lookup
  ON stage1_artifacts(project_id, source_document_id, artifact_type, artifact_version DESC);

CREATE TABLE IF NOT EXISTS adaptation_issues (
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
  UNIQUE(artifact_id, issue_key)
);
CREATE INDEX IF NOT EXISTS idx_adaptation_issues_project
  ON adaptation_issues(project_id, source_document_id, resolution_status);
`;

function ensureColumn(
  sqlite: Database.Database,
  table: string,
  column: string,
  definition: string
) {
  const cols = sqlite
    .prepare(`PRAGMA table_info(${table})`)
    .all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Ensures only the singleton global studio_settings row exists and runs
 * idempotent non-destructive column migrations on existing SQLite vaults.
 * Zero dummy or hardcoded projects are seeded—the studio boots 100% clean.
 */
export function seedInitialData(sqlite: Database.Database) {
  // Non-destructive Launch Hub poster & status migrations
  ensureColumn(sqlite, "projects", "status", "TEXT NOT NULL DEFAULT 'open'");
  ensureColumn(sqlite, "projects", "poster_path", "TEXT");
  ensureColumn(
    sqlite,
    "projects",
    "poster_status",
    "TEXT NOT NULL DEFAULT 'pending'"
  );
  ensureColumn(sqlite, "projects", "poster_prompt", "TEXT");

  // Non-destructive Stage 3 schema migrations for existing studio.db files
  ensureColumn(sqlite, "episodes", "synopsis", "TEXT");
  ensureColumn(
    sqlite,
    "episodes",
    "plan_status",
    "TEXT NOT NULL DEFAULT 'not_planned'"
  );
  ensureColumn(
    sqlite,
    "episodes",
    "target_clip_duration_sec",
    "INTEGER NOT NULL DEFAULT 10"
  );
  ensureColumn(sqlite, "episodes", "estimated_runtime_sec", "INTEGER");
  ensureColumn(
    sqlite,
    "episodes",
    "pacing_basis",
    "TEXT NOT NULL DEFAULT 'content_driven'"
  );
  ensureColumn(
    sqlite,
    "episodes",
    "clip_sizing_mode",
    "TEXT NOT NULL DEFAULT 'beat_sized'"
  );

  ensureColumn(sqlite, "clips", "clip_number", "TEXT");
  ensureColumn(sqlite, "clips", "title", "TEXT");
  ensureColumn(sqlite, "clips", "story_beat", "TEXT");
  ensureColumn(sqlite, "clips", "dialogue_lines", "TEXT");
  ensureColumn(sqlite, "clips", "location_asset_id", "TEXT");
  ensureColumn(
    sqlite,
    "clips",
    "continuity_mode",
    "TEXT NOT NULL DEFAULT 'r2v'"
  );
  ensureColumn(sqlite, "clips", "sort_order", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(sqlite, "clips", "inactive_asset_ids_json", "TEXT");
  ensureColumn(sqlite, "clips", "script_direction", "TEXT DEFAULT ''");
  ensureColumn(
    sqlite,
    "clips",
    "resolution",
    "TEXT NOT NULL DEFAULT '720p'"
  );
  ensureColumn(sqlite, "clips", "error_message", "TEXT");
  ensureColumn(sqlite, "clips", "screenplay_artifact_id", "TEXT");
  ensureColumn(sqlite, "clips", "screenplay_scene_id", "TEXT");
  ensureColumn(sqlite, "clips", "screenplay_block_ids_json", "TEXT");
  ensureColumn(sqlite, "clips", "dialogue_fragments_json", "TEXT");

  // OpenRouter Video Generation settings & crash-safe clip_takes async job tracking
  ensureColumn(
    sqlite,
    "studio_settings",
    "video_provider",
    "TEXT NOT NULL DEFAULT 'openrouter'"
  );
  ensureColumn(
    sqlite,
    "studio_settings",
    "openrouter_video_model",
    "TEXT NOT NULL DEFAULT 'meta/muse-video-2'"
  );
  ensureColumn(
    sqlite,
    "studio_settings",
    "default_video_resolution",
    "TEXT NOT NULL DEFAULT '720p'"
  );
  ensureColumn(
    sqlite,
    "studio_settings",
    "preferred_non_muse_resolution",
    "TEXT NOT NULL DEFAULT '720p'"
  );

  ensureColumn(
    sqlite,
    "clip_takes",
    "provider",
    "TEXT NOT NULL DEFAULT 'openrouter'"
  );
  ensureColumn(sqlite, "clip_takes", "model", "TEXT");
  ensureColumn(
    sqlite,
    "clip_takes",
    "resolution",
    "TEXT NOT NULL DEFAULT '720p'"
  );
  ensureColumn(sqlite, "clip_takes", "external_job_id", "TEXT");
  ensureColumn(sqlite, "clip_takes", "polling_url", "TEXT");
  ensureColumn(
    sqlite,
    "clip_takes",
    "job_status",
    "TEXT NOT NULL DEFAULT 'completed'"
  );
  ensureColumn(sqlite, "clip_takes", "error_message", "TEXT");

  // Stage 2 Risk-First sorting & Layer 1 Script-First Acting Profiles
  ensureColumn(sqlite, "assets", "acting_profile_json", "TEXT");
  ensureColumn(
    sqlite,
    "assets",
    "role_tier",
    "TEXT NOT NULL DEFAULT 'supporting'"
  );
  ensureColumn(
    sqlite,
    "assets",
    "risk_priority",
    "INTEGER NOT NULL DEFAULT 50"
  );

  // Backfill sensible risk_priority tiers for pre-existing variants and creatures
  sqlite
    .prepare(
      `UPDATE assets SET risk_priority = 60 WHERE type = 'character_variant' AND risk_priority = 50`
    )
    .run();
  sqlite
    .prepare(
      `UPDATE assets SET risk_priority = 20 WHERE type = 'animal_sheet' AND risk_priority = 50`
    )
    .run();
  sqlite
    .prepare(
      `UPDATE assets SET risk_priority = 40 WHERE type = 'character_sheet' AND risk_priority = 50`
    )
    .run();

  // Backfill plan_status = 'planned' for existing episodes that already have clips
  sqlite
    .prepare(
      `UPDATE episodes
       SET plan_status = 'planned'
       WHERE plan_status = 'not_planned'
         AND id IN (SELECT DISTINCT episode_id FROM clips)`
    )
    .run();

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO studio_settings (id, max_session_spend_usd, current_session_spend_usd, default_queue_tier, ask_before_generating)
       VALUES (1, 5.00, 0.00, 'vip', 1)`
    )
    .run();

  // Idempotent non-destructive backfill of existing projects.source_text into immutable source_documents + source_segments
  backfillExistingProjectSources(sqlite);
}

export interface BackfillSummary {
  projectsScanned: number;
  documentsCreated: number;
  documentsSkipped: number;
  segmentsCreated: number;
}

/**
 * Idempotently backfills every existing project with non-empty `projects.source_text`
 * into an immutable versioned `source_documents` row and deterministic `source_segments`.
 *
 * Guarantees:
 * - NEVER modifies `projects.source_text`.
 * - NEVER duplicates a source version when rerun for the same `(project_id, raw_text_hash)`.
 * - Executes atomically inside a single SQLite transaction.
 */
export function backfillExistingProjectSources(
  sqlite: Database.Database
): BackfillSummary {
  const summary: BackfillSummary = {
    projectsScanned: 0,
    documentsCreated: 0,
    documentsSkipped: 0,
    segmentsCreated: 0,
  };

  const rows = sqlite
    .prepare(
      `SELECT id, title, source_text, created_at FROM projects WHERE source_text IS NOT NULL AND LENGTH(TRIM(source_text)) > 0`
    )
    .all() as {
    id: string;
    title: string;
    source_text: string;
    created_at: number;
  }[];

  summary.projectsScanned = rows.length;
  if (rows.length === 0) return summary;

  const findByHashStmt = sqlite.prepare(
    `SELECT id FROM source_documents WHERE project_id = ? AND raw_text_hash = ? LIMIT 1`
  );
  const maxVersionStmt = sqlite.prepare(
    `SELECT COALESCE(MAX(source_version), 0) AS max_ver FROM source_documents WHERE project_id = ?`
  );
  const insertDocStmt = sqlite.prepare(
    `INSERT INTO source_documents (
       id, project_id, source_version, filename, mime_type, source_kind,
       raw_text, raw_text_hash, ingestion_metadata_json, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertSegStmt = sqlite.prepare(
    `INSERT INTO source_segments (
       id, source_document_id, segment_key, segment_type, ordinal,
       raw_start_offset, raw_end_offset, raw_text, normalized_text_hash,
       parent_segment_key, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const tx = sqlite.transaction(() => {
    const now = Date.now();
    for (const proj of rows) {
      const rawText = proj.source_text; // Exact untouched string
      const segmented = segmentSourceText(rawText, 1);

      const existing = findByHashStmt.get(
        proj.id,
        segmented.rawTextHash
      ) as { id: string } | undefined;
      if (existing) {
        summary.documentsSkipped++;
        continue;
      }

      const maxRow = maxVersionStmt.get(proj.id) as { max_ver: number };
      const nextVersion = (maxRow?.max_ver ?? 0) + 1;
      const versioned =
        nextVersion === 1
          ? segmented
          : segmentSourceText(rawText, nextVersion);

      const docId = `src_${crypto.randomUUID().slice(0, 12)}`;
      const ingestionMeta = JSON.stringify({
        backfilledFrom: "projects.source_text",
        offsetUnit: versioned.offsetUnit,
        segmentCount: versioned.segments.length,
        rawCharLength: rawText.length,
      });

      insertDocStmt.run(
        docId,
        proj.id,
        nextVersion,
        `${proj.title || "manuscript"}.txt`,
        "text/plain",
        "legacy_backfill",
        rawText,
        versioned.rawTextHash,
        ingestionMeta,
        proj.created_at || now
      );

      for (const seg of versioned.segments) {
        insertSegStmt.run(
          `seg_${crypto.randomUUID().slice(0, 12)}`,
          docId,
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
        summary.segmentsCreated++;
      }

      summary.documentsCreated++;
    }
  });

  tx();
  return summary;
}
