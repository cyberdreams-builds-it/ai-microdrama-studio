import { sql } from "drizzle-orm";
import {
  check,
  integer,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

// Global Studio Settings & Hard Spend Guard
export const studioSettings = sqliteTable(
  "studio_settings",
  {
    id: integer("id").primaryKey(),
    maxSessionSpendUsd: real("max_session_spend_usd").notNull().default(5.0),
    currentSessionSpendUsd: real("current_session_spend_usd")
      .notNull()
      .default(0.0),
    defaultQueueTier: text("default_queue_tier").notNull().default("vip"), // 'vip' | 'standard' | 'priority'
    askBeforeGenerating: integer("ask_before_generating").notNull().default(1),
  },
  (table) => [check("studio_settings_singleton_check", sql`${table.id} = 1`)]
);

// Projects (Novels or Original Series)
export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  engineMode: text("engine_mode").notNull(), // 'engine_1_literary' | 'engine_2_original'
  defaultAspectRatio: text("default_aspect_ratio").notNull(), // 'Auto'|'1:1'|'3:4'|'4:3'|'2:3'|'3:2'|'9:16'|'16:9'|'5:4'|'4:5'|'21:9'
  defaultImageModel: text("default_image_model").notNull(), // 'nano_banana_3'|'seedream_5_5'|'gpt_image_2_6'|'muse_image_2'
  defaultVideoModel: text("default_video_model").notNull(), // 'seedance_2_5'|'magi_2'|'happywan'|'muse_video_2'|'kling_4_5'|'flow_manual'
  visualLook: text("visual_look").notNull(), // 'cinematic_film' | 'raw_documentary'
  paletteJson: text("palette_json"), // 60/30/10 materials + Kelvin WB
  sourceText: text("source_text"), // Uploaded chapter/novel
  auditMd: text("audit_md"), // Approved Step 2 Audit
  createdAt: integer("created_at").notNull(),
});

// Cast, Locations, Props & Group Extras
export const assets = sqliteTable("assets", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id),
  type: text("type").notNull(), // 'character_sheet'|'character_variant'|'location_plate'|'prop_sheet'|'group_extras'
  label: text("label").notNull(), // Human-readable: 'Arthur — Cashmere Overcoat'
  actingProfile: text("acting_profile"), // 150-200 word master profile
  lockedVoice: text("locked_voice"), // Permanent 1-2 sentence voice anchor
  landmarkLeft: text("landmark_left"), // Asymmetric location left landmark
  landmarkRight: text("landmark_right"), // Asymmetric location right landmark
  imagePrompt: text("image_prompt"),
  localFilePath: text("local_file_path"), // './storage/projects/.../arthur.png'
  isLocked: integer("is_locked").default(0),
});

// Episodes
export const episodes = sqliteTable("episodes", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id),
  episodeNumber: integer("episode_number").notNull(),
  title: text("title").notNull(),
  scriptMd: text("script_md"),
  continuityLedgerJson: text("continuity_ledger_json"), // Wardrobe, stains, props, knowledge state
});

// Clips & Three-Mode Shot Router
export const clips = sqliteTable("clips", {
  id: text("id").primaryKey(),
  episodeId: text("episode_id")
    .notNull()
    .references(() => episodes.id),
  sceneCode: text("scene_code").notNull(), // '1', '2a', '2b', '3a'
  routerMode: text("router_mode").notNull(), // 'R2V' | 'CONT' | 'I2V' | 'INSERT'
  provider: text("provider").notNull().default("tein"), // 'tein' | 'kie' | 'higgsfield' | 'manual'
  videoModel: text("video_model").notNull(),
  queueTier: text("queue_tier").notNull().default("vip"), // 'vip' | 'standard' | 'priority'
  aspectRatio: text("aspect_ratio").notNull(),
  durationSec: integer("duration_sec").notNull(),
  worldSideLock: text("world_side_lock"), // 'Arthur=Left(Railing) | Rachel=Right(Hedge)'
  attachmentAssetIdsJson: text("attachment_asset_ids_json"), // Ordered array of asset IDs
  startFramePath: text("start_frame_path"), // Saved end-frame for CONT or cut-shot keyframe
  compiledPrompt: text("compiled_prompt").notNull(),
  status: text("status").default("draft"), // 'draft'|'generating'|'qc_review'|'passed'|'upscaled'|'failed'
  localVideoPath: text("local_video_path"),
  lastFramePath: text("last_frame_path"), // Auto-extracted by FFmpeg on completion
  estimatedCostUsd: real("estimated_cost_usd").default(0),
  actualCostUsd: real("actual_cost_usd").default(0),
});

// Music & SFX Tracks (Primary Provider: Kie.ai)
export const audioTracks = sqliteTable("audio_tracks", {
  id: text("id").primaryKey(),
  episodeId: text("episode_id")
    .notNull()
    .references(() => episodes.id),
  trackType: text("track_type").notNull(), // 'score' | 'sfx' | 'room_tone' | 'stem_vocal'
  provider: text("provider").notNull().default("kie"),
  title: text("title").notNull(),
  prompt: text("prompt").notNull(),
  durationSec: integer("duration_sec").notNull(),
  duckingDb: integer("ducking_db").default(-20), // Dialogue ducking level
  localFilePath: text("local_file_path"), // './storage/projects/.../audio/ep1-score.mp3'
  costUsd: real("cost_usd").default(0),
  status: text("status").default("draft"), // 'draft'|'generating'|'ready'|'failed'
});

// Async API Job Queue
export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(), // 'tein' | 'kie' | 'higgsfield'
  providerJobId: text("provider_job_id").notNull(),
  queueTier: text("queue_tier").default("standard"), // 'vip' | 'standard' | 'priority'
  targetType: text("target_type").notNull(), // 'asset' | 'clip' | 'audio'
  targetId: text("target_id").notNull(),
  status: text("status").notNull(), // 'queued'|'processing'|'completed'|'failed'
  errorMessage: text("error_message"),
  createdAt: integer("created_at").notNull(),
});

export type StudioSettingsRow = typeof studioSettings.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type EpisodeRow = typeof episodes.$inferSelect;
export type ClipRow = typeof clips.$inferSelect;
export type AudioTrackRow = typeof audioTracks.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
