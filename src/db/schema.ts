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
    videoProvider: text("video_provider").notNull().default("openrouter"), // 'openrouter' | 'tein'
    openrouterVideoModel: text("openrouter_video_model")
      .notNull()
      .default("meta/muse-video-2"), // 'meta/muse-video-2' | 'alibaba/happywan' | 'alibaba/wan-3.0'
    defaultVideoResolution: text("default_video_resolution")
      .notNull()
      .default("720p"), // '480p' | '720p' | '1080p'
    preferredNonMuseResolution: text("preferred_non_muse_resolution")
      .notNull()
      .default("720p"), // Restored when switching away from Muse Video 2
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
  status: text("status").notNull().default("open"), // 'open' | 'completed'
  posterPath: text("poster_path"), // '/assets/posters/{projectId}.jpg'
  posterStatus: text("poster_status").notNull().default("pending"), // 'pending' | 'generating' | 'ready' | 'failed'
  posterPrompt: text("poster_prompt"),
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
  actingProfile: text("acting_profile"), // Clean physical summary subtitle
  actingProfileJson: text("acting_profile_json"), // Layer 1 Script-First Behavioral DNA JSON (never sent to Stage 2 image prompts)
  lockedVoice: text("locked_voice"), // Permanent 1-2 sentence voice anchor
  roleTier: text("role_tier").notNull().default("supporting"), // 'lead' | 'supporting' | 'minor' | 'primary' | 'secondary'
  riskPriority: integer("risk_priority").notNull().default(50), // 10=Lead, 20=2-View Hero Prop/Creature, 30=Primary Loc, 40=Supporting, 50=Secondary/1-View, 60=Variant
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
  synopsis: text("synopsis"),
  planStatus: text("plan_status").notNull().default("not_planned"), // 'not_planned' | 'splitting' | 'writing_prompts' | 'planned'
  targetClipDurationSec: integer("target_clip_duration_sec").notNull().default(10),
  estimatedRuntimeSec: integer("estimated_runtime_sec"), // Bottom-up honest derived runtime in seconds
  pacingBasis: text("pacing_basis").notNull().default("content_driven"), // 'content_driven' | 'manual_override'
  clipSizingMode: text("clip_sizing_mode").notNull().default("beat_sized"), // 'beat_sized' | 'max_10s' | 'max_15s'
  scriptMd: text("script_md"),
  continuityLedgerJson: text("continuity_ledger_json"), // Wardrobe, stains, props, knowledge state
});

// Clips & Three-Mode Shot Router
export const clips = sqliteTable("clips", {
  id: text("id").primaryKey(),
  episodeId: text("episode_id")
    .notNull()
    .references(() => episodes.id),
  sceneCode: text("scene_code").notNull(), // '1.1', '1.2', ...
  clipNumber: text("clip_number"), // '1.1', '1.2', ...
  title: text("title"), // 'Who Signed the Summons?'
  storyBeat: text("story_beat"),
  scriptDirection: text("script_direction").default(""), // Verbatim author-written acting/gesture/vocal direction (Tier 1 priority)
  dialogueLines: text("dialogue_lines"),
  locationAssetId: text("location_asset_id"),
  routerMode: text("router_mode").notNull(), // 'R2V' | 'CONT' | 'I2V' | 'INSERT'
  continuityMode: text("continuity_mode").notNull().default("r2v"), // 'r2v' | 'last_frame_continuation' | 'i2v_start_frame'
  provider: text("provider").notNull().default("openrouter"), // 'openrouter' | 'tein' | 'kie' | 'higgsfield' | 'manual'
  videoModel: text("video_model").notNull(),
  resolution: text("resolution").notNull().default("720p"), // '480p' | '720p' | '1080p'
  queueTier: text("queue_tier").notNull().default("vip"), // 'vip' | 'standard' | 'priority'
  aspectRatio: text("aspect_ratio").notNull(),
  durationSec: integer("duration_sec").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  worldSideLock: text("world_side_lock"), // 'Arthur=Left(Railing) | Rachel=Right(Hedge)'
  attachmentAssetIdsJson: text("attachment_asset_ids_json"), // Ordered array of bound Stage 2 asset IDs
  inactiveAssetIdsJson: text("inactive_asset_ids_json"), // Toggled-off ref IDs for this clip
  startFramePath: text("start_frame_path"), // Saved end-frame for CONT or cut-shot keyframe
  compiledPrompt: text("compiled_prompt").notNull(),
  status: text("status").default("draft"), // 'draft'|'generating'|'qc_review'|'passed'|'upscaled'|'failed'
  errorMessage: text("error_message"),
  localVideoPath: text("local_video_path"),
  lastFramePath: text("last_frame_path"), // Auto-extracted by FFmpeg on completion
  estimatedCostUsd: real("estimated_cost_usd").default(0),
  actualCostUsd: real("actual_cost_usd").default(0),
  screenplayArtifactId: text("screenplay_artifact_id"), // Approved Pass 4 screenplay artifact ref
  screenplaySceneId: text("screenplay_scene_id"),
  screenplayBlockIdsJson: text("screenplay_block_ids_json"),
  dialogueFragmentsJson: text("dialogue_fragments_json"),
});

// Clip Takes (Versioned Video Generations per Clip)
export const clipTakes = sqliteTable("clip_takes", {
  id: text("id").primaryKey(),
  clipId: text("clip_id")
    .notNull()
    .references(() => clips.id),
  takeNumber: integer("take_number").notNull(),
  videoPath: text("video_path").notNull().default(""),
  lastFramePath: text("last_frame_path"),
  provider: text("provider").notNull().default("openrouter"),
  model: text("model"),
  videoModel: text("video_model").notNull(),
  resolution: text("resolution").notNull().default("720p"),
  externalJobId: text("external_job_id"),
  pollingUrl: text("polling_url"),
  jobStatus: text("job_status").notNull().default("completed"), // 'pending' | 'in_progress' | 'completed' | 'failed' | 'cancelled' | 'expired'
  errorMessage: text("error_message"),
  queueTier: text("queue_tier").notNull().default("vip"),
  durationSec: integer("duration_sec").notNull().default(10),
  costUsd: real("cost_usd").default(0),
  createdAt: integer("created_at").notNull(),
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
  provider: text("provider").notNull(), // 'tein' | 'kie' | 'higgsfield' | 'openrouter'
  providerJobId: text("provider_job_id").notNull(),
  queueTier: text("queue_tier").default("standard"), // 'vip' | 'standard' | 'priority'
  targetType: text("target_type").notNull(), // 'asset' | 'clip' | 'audio'
  targetId: text("target_id").notNull(),
  status: text("status").notNull(), // 'queued'|'processing'|'completed'|'failed'
  errorMessage: text("error_message"),
  createdAt: integer("created_at").notNull(),
});

// ============================================================================
// Stage 1 v2 Narrative Intelligence Engine (4 Approved Additive Tables)
// ============================================================================

// 1. Immutable Versioned Source Documents
export const sourceDocuments = sqliteTable("source_documents", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  sourceVersion: integer("source_version").notNull(),
  filename: text("filename"),
  mimeType: text("mime_type"),
  sourceKind: text("source_kind").notNull().default("paste"), // 'paste'|'txt'|'md'|'docx'|'fdx'|'pdf'|'legacy_backfill'
  rawText: text("raw_text").notNull(),
  rawTextHash: text("raw_text_hash").notNull(),
  ingestionMetadataJson: text("ingestion_metadata_json"),
  createdAt: integer("created_at").notNull(),
});

// 2. Deterministic Segment Index with Exact UTF-16 Offsets into source_documents.raw_text
export const sourceSegments = sqliteTable("source_segments", {
  id: text("id").primaryKey(),
  sourceDocumentId: text("source_document_id")
    .notNull()
    .references(() => sourceDocuments.id, { onDelete: "cascade" }),
  segmentKey: text("segment_key").notNull(),
  segmentType: text("segment_type").notNull().default("paragraph"), // 'chapter'|'scene'|'paragraph'|'other'
  ordinal: integer("ordinal").notNull(),
  rawStartOffset: integer("raw_start_offset").notNull(),
  rawEndOffset: integer("raw_end_offset").notNull(),
  rawText: text("raw_text").notNull(),
  normalizedTextHash: text("normalized_text_hash").notNull(),
  parentSegmentKey: text("parent_segment_key"),
  createdAt: integer("created_at").notNull(),
});

// 3. Versioned Stage 1 Pass Outputs & Gate Decisions (Append-Only JSON Envelope)
export const stage1Artifacts = sqliteTable("stage1_artifacts", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  sourceDocumentId: text("source_document_id")
    .notNull()
    .references(() => sourceDocuments.id, { onDelete: "cascade" }),
  artifactType: text("artifact_type").notNull(), // 'pass1_extraction'|'pass2_map_audit'|'pass3_episode_architecture'|'gate_a_decision'|'pass4_screenplay'|'pass5_production_qa'|'gate_b_decision'
  artifactVersion: integer("artifact_version").notNull(),
  status: text("status").notNull().default("not_started"), // 'not_started'|'queued'|'running'|'completed'|'failed'|'cancelled'|'needs_review'|'approved'|'stale'
  payloadJson: text("payload_json").notNull(),
  inputHash: text("input_hash").notNull(),
  upstreamArtifactIdsJson: text("upstream_artifact_ids_json"),
  promptVersion: text("prompt_version").notNull(),
  schemaVersion: text("schema_version").notNull(),
  modelSlug: text("model_slug"),
  provider: text("provider").default("openrouter"),
  usageJson: text("usage_json"),
  errorJson: text("error_json"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  completedAt: integer("completed_at"),
});

// 4. Blocking & Non-Blocking Adaptation Issues + Producer Resolutions
export const adaptationIssues = sqliteTable("adaptation_issues", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  sourceDocumentId: text("source_document_id")
    .notNull()
    .references(() => sourceDocuments.id, { onDelete: "cascade" }),
  artifactId: text("artifact_id")
    .notNull()
    .references(() => stage1Artifacts.id, { onDelete: "cascade" }),
  issueKey: text("issue_key").notNull(),
  severity: text("severity").notNull(), // 'blocking'|'warning'|'note'
  category: text("category").notNull(),
  description: text("description").notNull(),
  evidenceSegmentKeysJson: text("evidence_segment_keys_json"),
  confidence: real("confidence"),
  suggestedQuestion: text("suggested_question"),
  resolutionStatus: text("resolution_status").notNull().default("open"), // 'open'|'resolved'|'accepted_unresolved'|'dismissed'
  resolutionText: text("resolution_text"),
  resolvedAt: integer("resolved_at"),
});

export type StudioSettingsRow = typeof studioSettings.$inferSelect;
export type ProjectRow = typeof projects.$inferSelect;
export type AssetRow = typeof assets.$inferSelect;
export type EpisodeRow = typeof episodes.$inferSelect;
export type ClipRow = typeof clips.$inferSelect;
export type ClipTakeRow = typeof clipTakes.$inferSelect;
export type AudioTrackRow = typeof audioTracks.$inferSelect;
export type JobRow = typeof jobs.$inferSelect;
export type SourceDocumentRow = typeof sourceDocuments.$inferSelect;
export type SourceSegmentRow = typeof sourceSegments.$inferSelect;
export type Stage1ArtifactRow = typeof stage1Artifacts.$inferSelect;
export type AdaptationIssueRow = typeof adaptationIssues.$inferSelect;
