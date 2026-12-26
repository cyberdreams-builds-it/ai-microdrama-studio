import type Database from "better-sqlite3";

export const SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS studio_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  max_session_spend_usd REAL NOT NULL DEFAULT 5.00,
  current_session_spend_usd REAL NOT NULL DEFAULT 0.00,
  default_queue_tier TEXT NOT NULL DEFAULT 'vip',
  ask_before_generating INTEGER NOT NULL DEFAULT 1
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
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  type TEXT NOT NULL,
  label TEXT NOT NULL,
  acting_profile TEXT,
  locked_voice TEXT,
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
  script_md TEXT,
  continuity_ledger_json TEXT
);

CREATE TABLE IF NOT EXISTS clips (
  id TEXT PRIMARY KEY,
  episode_id TEXT NOT NULL REFERENCES episodes(id),
  scene_code TEXT NOT NULL,
  router_mode TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'tein',
  video_model TEXT NOT NULL,
  queue_tier TEXT NOT NULL DEFAULT 'vip',
  aspect_ratio TEXT NOT NULL,
  duration_sec INTEGER NOT NULL,
  world_side_lock TEXT,
  attachment_asset_ids_json TEXT,
  start_frame_path TEXT,
  compiled_prompt TEXT NOT NULL,
  status TEXT DEFAULT 'draft',
  local_video_path TEXT,
  last_frame_path TEXT,
  estimated_cost_usd REAL DEFAULT 0,
  actual_cost_usd REAL DEFAULT 0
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
`;

/**
 * Ensures only the singleton global studio_settings row exists.
 * Zero dummy or hardcoded projects are seeded—the studio boots 100% clean.
 */
export function seedInitialData(sqlite: Database.Database) {
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO studio_settings (id, max_session_spend_usd, current_session_spend_usd, default_queue_tier, ask_before_generating)
       VALUES (1, 5.00, 0.00, 'vip', 1)`
    )
    .run();
}
