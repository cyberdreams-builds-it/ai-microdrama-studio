import fs from "node:fs";
import path from "node:path";

// ============================================================================
// TypeScript Data Contracts Matching v2 Bundled JSON Schemas (Passes 1–3)
// ============================================================================

export type AppearanceClassification =
  | "onscreen_named"
  | "onscreen_unnamed_group"
  | "offscreen_speaking"
  | "mentioned_only"
  | "memory_or_flashback"
  | "voice_or_phone_only"
  | "uncertain";

export interface Pass1Character {
  name: string;
  aliases?: string[];
  role?: string | null;
  appearance_classifications: AppearanceClassification[];
  traits?: {
    claim: string;
    certainty: "explicit" | "inferred" | "unknown";
    evidence_segment_keys: string[];
  }[];
  evidence_segment_keys: string[];
}

export interface Pass1Relationship {
  from_character: string;
  to_character: string;
  relationship: string;
  certainty: "explicit" | "inferred" | "uncertain";
  status?: string | null;
  evidence_segment_keys: string[];
}

export interface Pass1Event {
  event_key: string;
  order: number;
  description: string;
  event_type:
    | "action"
    | "decision"
    | "revelation"
    | "conflict"
    | "transition"
    | "consequence"
    | "other";
  participants: string[];
  cause_event_keys?: string[];
  consequence_event_keys?: string[];
  certainty?: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys: string[];
}

export interface Pass1Dialogue {
  dialogue_key: string;
  speaker: string | null;
  text: string;
  speaker_certainty: "explicit" | "inferred" | "uncertain";
  addressee?: string | null;
  evidence_segment_keys: string[];
}

export interface Pass1Location {
  name: string;
  parent_location?: string | null;
  location_type: "primary" | "sublocation" | "transit" | "unspecified";
  certainty: "explicit" | "inferred" | "uncertain";
  time_of_day?: "day" | "night" | "dawn" | "dusk" | "unknown";
  evidence_segment_keys: string[];
}

export interface Pass1Prop {
  name: string;
  category: "prop" | "vehicle" | "wardrobe" | "animal" | "set_dressing" | "other";
  owner?: string | null;
  state_changes?: string[];
  certainty: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys: string[];
}

export interface Pass1Thread {
  thread: string;
  status: "introduced" | "active" | "advanced" | "resolved" | "unresolved";
  participants: string[];
  evidence_segment_keys: string[];
}

export interface Pass1Issue {
  category: string;
  description: string;
  severity: "blocking" | "warning" | "note";
  confidence: number;
  editorial_question?: string | null;
  evidence_segment_keys: string[];
}

export interface Pass1ExtractionData {
  summary: string;
  characters: Pass1Character[];
  relationships: Pass1Relationship[];
  events: Pass1Event[];
  dialogue: Pass1Dialogue[];
  locations: Pass1Location[];
  props: Pass1Prop[];
  threads: Pass1Thread[];
  issues: Pass1Issue[];
}

export interface Pass2Beat {
  beat_key: string;
  order: number;
  description: string;
  beat_types: (
    | "action"
    | "emotional"
    | "reveal"
    | "decision"
    | "conflict"
    | "suspense"
    | "transition"
    | "consequence"
  )[];
  participants: string[];
  dramatic_function?: string | null;
  certainty?: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys: string[];
}

export interface Pass2CausalLink {
  from_beat_key: string;
  to_beat_key: string;
  relationship: string;
  certainty: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys?: string[];
}

export interface Pass2KnowledgeState {
  character: string;
  beat_key: string;
  knowledge_type: "knows" | "believes" | "suspects" | "misunderstands" | "unaware";
  claim: string;
  certainty: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys: string[];
}

export interface Pass2EmotionalProgression {
  character: string;
  beat_key: string;
  emotion: string;
  trigger?: string | null;
  certainty: "explicit" | "inferred" | "uncertain";
  evidence_segment_keys?: string[];
}

export interface Pass2Thread {
  thread: string;
  status: "introduced" | "active" | "advanced" | "resolved" | "unresolved";
  related_beat_keys: string[];
  next_expected_question?: string | null;
}

export interface Pass2CoverageItem {
  source_event_key: string;
  status: "mapped" | "merged" | "deferred" | "potentially_omitted";
  mapped_beat_keys?: string[];
  reason: string;
}

export interface Pass2Issue {
  issue_key: string;
  category: string;
  description: string;
  severity: "blocking" | "warning" | "note";
  confidence: number;
  evidence_segment_keys: string[];
  editorial_question: string;
  suggested_interpretation?: string | null;
}

export interface Pass2MapAuditData {
  beats: Pass2Beat[];
  causal_links: Pass2CausalLink[];
  knowledge_states: Pass2KnowledgeState[];
  emotional_progression: Pass2EmotionalProgression[];
  threads: Pass2Thread[];
  coverage: Pass2CoverageItem[];
  issues: Pass2Issue[];
}

export interface Pass3RuntimeEstimate {
  spoken_seconds_range: [number, number];
  action_seconds_range: [number, number];
  pause_transition_hold_seconds_range?: [number, number];
  total_seconds_range: [number, number];
  confidence: number;
  assumptions?: string[];
}

export interface Pass3EpisodePlan {
  episode_order: number;
  title: string;
  central_question: string;
  opening_hook: string;
  context?: string;
  conflict: string;
  escalation: string[];
  emotional_progression?: string[];
  reveal_or_reversal?: string | null;
  payoff: string;
  cliffhanger: string;
  included_beat_keys: string[];
  deferred_beat_keys?: string[];
  boundary_rationale: string;
  runtime_estimate: Pass3RuntimeEstimate;
  continuity_to_next?: string | null;
}

export interface Pass3EpisodeArchitectureData {
  adaptation_mode: "balanced";
  episode_count_rationale: string;
  episodes: Pass3EpisodePlan[];
  coverage_summary: {
    mapped: string[];
    deferred: string[];
    potentially_omitted: { beat_key: string; reason: string }[];
  };
  constraint_warnings: string[];
}

export interface GateADecisionData {
  approved_at: string;
  pass1_artifact_id: string;
  pass2_artifact_id: string;
  pass3_artifact_id: string;
  locked_architecture: Pass3EpisodeArchitectureData;
  resolved_issue_keys: string[];
  accepted_warning_keys: string[];
  producer_notes: string | null;
}

// ============================================================================
// Pass 4 — Screenplay Adaptation Contracts (pass4_screenplay_package.schema.json)
// ============================================================================

export type Pass4BlockType =
  | "action"
  | "dialogue"
  | "heading"
  | "transition"
  | "direction";

export type Pass4ProvenanceClass =
  | "source_verbatim"
  | "source_condensed"
  | "source_rewritten"
  | "visual_translation"
  | "bridging_action"
  | "proposed_original_addition";

export interface Pass4Block {
  block_key: string;
  block_type: Pass4BlockType;
  speaker?: string | null;
  text: string;
  provenance_class: Pass4ProvenanceClass;
  source_segment_keys?: string[];
  rationale?: string | null;
  requires_user_approval?: boolean;
}

export interface Pass4Scene {
  scene_order: number;
  scene_heading: string;
  interior_exterior?: "INT" | "EXT" | "INT_EXT" | "unknown";
  location: string;
  sublocation?: string | null;
  time_of_day: "day" | "night" | "dawn" | "dusk" | "unknown";
  time_certainty?: "explicit" | "inferred" | "unknown";
  blocks: Pass4Block[];
}

export interface Pass4EpisodeScreenplay {
  episode_order: number;
  title: string;
  estimated_runtime_seconds?: number | null;
  scenes: Pass4Scene[];
}

export interface Pass4ScreenplayPackageData {
  episode_architecture_version: string;
  episodes: Pass4EpisodeScreenplay[];
}

// ============================================================================
// Pass 5 — Production Breakdown & QA Contracts (pass5_production_qa.schema.json)
// ============================================================================

export type Pass5CastAppearanceType =
  | "onscreen"
  | "offscreen_speaking"
  | "voice_only"
  | "mentioned"
  | "group_extra"
  | "uncertain";

export type Pass5SpecialRequirement =
  | "stunt"
  | "vfx"
  | "sfx"
  | "animal"
  | "intimacy_choreography"
  | "special_set_dressing"
  | "vehicle"
  | "other";

export interface Pass5SceneBreakdown {
  episode_order: number;
  scene_order: number;
  scene_heading: string;
  interior_exterior?: "INT" | "EXT" | "INT_EXT" | "unknown";
  location: string;
  sublocation?: string | null;
  time_of_day: "day" | "night" | "dawn" | "dusk" | "unknown";
  time_certainty?: "explicit" | "inferred" | "unknown";
  cast: { name: string; appearance_type: Pass5CastAppearanceType }[];
  extras_groups?: string[];
  props: string[];
  vehicles?: string[];
  wardrobe_continuity?: string[];
  makeup?: string[];
  special_requirements: Pass5SpecialRequirement[];
  sound_notes?: string[];
  screenplay_block_keys: string[];
  source_segment_keys?: string[];
}

export interface Pass5QASummary {
  passed: boolean;
  blocking_count: number;
  warning_count: number;
  notes: string[];
}

export interface Pass5QAIssue {
  description: string;
  severity: "blocking" | "warning" | "note";
  category: string;
  screenplay_block_keys?: string[];
  source_segment_keys?: string[];
}

export interface Pass5ProductionQAData {
  scenes: Pass5SceneBreakdown[];
  qa_summary: Pass5QASummary;
  issues: Pass5QAIssue[];
}

export interface GateBDecisionData {
  approved_at: string;
  gate_a_artifact_id: string;
  pass4_artifact_id: string;
  pass5_artifact_id: string;
  accepted_addition_block_keys: string[];
  resolved_qa_issue_keys: string[];
  stage2_projection: {
    insertedAssetLabels: string[];
    preservedAssetLabels: string[];
    excludedMentionOnlyCharacters: string[];
    excludedOffscreenLocations: string[];
  };
  stage3_projection: {
    projectedEpisodeNumbers: number[];
    screenplayArtifactId: string;
  };
  producer_notes: string | null;
}

// ============================================================================
// Bundled Schema Loader
// ============================================================================

const SCHEMA_CACHE = new Map<string, Record<string, unknown>>();

export function loadBundledV2Schema(
  filename:
    | "pass1_extraction.schema.json"
    | "pass2_map_audit.schema.json"
    | "pass3_episode_architecture.schema.json"
    | "pass4_screenplay_package.schema.json"
    | "pass5_production_qa.schema.json"
): Record<string, unknown> {
  const cached = SCHEMA_CACHE.get(filename);
  if (cached) return cached;

  const fullPath = path.resolve(
    process.cwd(),
    "Antigravity_Narrative_Intelligence_Engine_Handoff_v2",
    "antigravity_narrative_engine_handoff_v2",
    "schemas",
    filename
  );
  const parsed = JSON.parse(
    fs.readFileSync(fullPath, "utf-8")
  ) as Record<string, unknown>;
  SCHEMA_CACHE.set(filename, parsed);
  return parsed;
}

// ============================================================================
// Application-Level Semantic Invariant Validators (Beyond JSON Schema)
// ============================================================================

export function validatePass1Invariants(
  data: Pass1ExtractionData,
  validSegmentKeys: Set<string>
): string[] {
  const errors: string[] = [];

  const checkSegKeys = (keys: string[] | undefined, ctx: string) => {
    if (!Array.isArray(keys)) return;
    for (const k of keys) {
      if (!validSegmentKeys.has(k)) {
        errors.push(`${ctx}: unknown source_segment_key "${k}"`);
      }
    }
  };

  for (const ch of data.characters) {
    checkSegKeys(ch.evidence_segment_keys, `character "${ch.name}"`);
    for (const t of ch.traits ?? []) {
      checkSegKeys(t.evidence_segment_keys, `character "${ch.name}" trait`);
    }
  }
  for (const rel of data.relationships) {
    checkSegKeys(
      rel.evidence_segment_keys,
      `relationship ${rel.from_character}->${rel.to_character}`
    );
  }
  for (const ev of data.events) {
    checkSegKeys(ev.evidence_segment_keys, `event "${ev.event_key}"`);
  }
  for (const dl of data.dialogue) {
    checkSegKeys(dl.evidence_segment_keys, `dialogue "${dl.dialogue_key}"`);
  }
  for (const loc of data.locations) {
    checkSegKeys(loc.evidence_segment_keys, `location "${loc.name}"`);
  }
  for (const pr of data.props) {
    checkSegKeys(pr.evidence_segment_keys, `prop "${pr.name}"`);
  }
  for (const th of data.threads) {
    checkSegKeys(th.evidence_segment_keys, `thread "${th.thread}"`);
  }
  for (const iss of data.issues) {
    checkSegKeys(iss.evidence_segment_keys, `issue "${iss.category}"`);
  }

  return errors.slice(0, 20);
}

export function validatePass2Invariants(
  data: Pass2MapAuditData,
  validSegmentKeys: Set<string>
): string[] {
  const errors: string[] = [];
  const beatKeys = new Set(data.beats.map((b) => b.beat_key));

  if (beatKeys.size === 0) {
    errors.push("Pass 2 must produce at least one narrative beat.");
  }

  for (const b of data.beats) {
    for (const k of b.evidence_segment_keys) {
      if (!validSegmentKeys.has(k)) {
        errors.push(`beat "${b.beat_key}": unknown segment key "${k}"`);
      }
    }
  }

  for (const link of data.causal_links) {
    if (!beatKeys.has(link.from_beat_key)) {
      errors.push(`causal_link from_beat_key "${link.from_beat_key}" does not exist in beats`);
    }
    if (!beatKeys.has(link.to_beat_key)) {
      errors.push(`causal_link to_beat_key "${link.to_beat_key}" does not exist in beats`);
    }
  }

  for (const ks of data.knowledge_states) {
    if (!beatKeys.has(ks.beat_key)) {
      errors.push(`knowledge_state beat_key "${ks.beat_key}" does not exist in beats`);
    }
    for (const k of ks.evidence_segment_keys) {
      if (!validSegmentKeys.has(k)) {
        errors.push(`knowledge_state "${ks.character}": unknown segment key "${k}"`);
      }
    }
  }

  for (const em of data.emotional_progression) {
    if (!beatKeys.has(em.beat_key)) {
      errors.push(`emotional_progression beat_key "${em.beat_key}" does not exist in beats`);
    }
  }

  for (const iss of data.issues) {
    for (const k of iss.evidence_segment_keys) {
      if (!validSegmentKeys.has(k)) {
        errors.push(`issue "${iss.issue_key}": unknown segment key "${k}"`);
      }
    }
  }

  return errors.slice(0, 20);
}

export function validatePass3Invariants(
  data: Pass3EpisodeArchitectureData,
  pass2BeatKeys: Set<string>
): string[] {
  const errors: string[] = [];

  if (data.adaptation_mode !== "balanced") {
    errors.push(`adaptation_mode must be "balanced" (got "${String(data.adaptation_mode)}")`);
  }

  for (let i = 0; i < data.episodes.length; i++) {
    const ep = data.episodes[i];
    if (ep.episode_order !== i + 1) {
      errors.push(`Episode at index ${i} has episode_order=${ep.episode_order}, expected ${i + 1}`);
    }
    const r = ep.runtime_estimate;
    if (r.spoken_seconds_range[0] > r.spoken_seconds_range[1]) {
      errors.push(`Episode ${ep.episode_order}: spoken_seconds_range min > max`);
    }
    if (r.action_seconds_range[0] > r.action_seconds_range[1]) {
      errors.push(`Episode ${ep.episode_order}: action_seconds_range min > max`);
    }
    if (r.total_seconds_range[0] > r.total_seconds_range[1]) {
      errors.push(`Episode ${ep.episode_order}: total_seconds_range min > max`);
    }
    if (ep.included_beat_keys.length === 0) {
      errors.push(`Episode ${ep.episode_order}: included_beat_keys cannot be empty`);
    }
    for (const bk of ep.included_beat_keys) {
      if (!pass2BeatKeys.has(bk)) {
        errors.push(`Episode ${ep.episode_order}: included_beat_key "${bk}" does not exist in Pass 2 beats`);
      }
    }
  }

  return errors.slice(0, 20);
}

const SOURCE_DERIVED_PROVENANCE = new Set<Pass4ProvenanceClass>([
  "source_verbatim",
  "source_condensed",
  "source_rewritten",
  "visual_translation",
]);

export function validatePass4Invariants(
  data: Pass4ScreenplayPackageData,
  expectedEpisodeCount: number,
  validSegmentKeys: Set<string>
): string[] {
  const errors: string[] = [];

  if (data.episodes.length !== expectedEpisodeCount) {
    errors.push(
      `Pass 4 episode count (${data.episodes.length}) must match approved Gate A architecture (${expectedEpisodeCount})`
    );
  }

  const seenBlockKeys = new Set<string>();

  for (let i = 0; i < data.episodes.length; i++) {
    const ep = data.episodes[i];
    if (ep.episode_order !== i + 1) {
      errors.push(
        `Episode at index ${i} has episode_order=${ep.episode_order}, expected ${i + 1}`
      );
    }
    if (!Array.isArray(ep.scenes) || ep.scenes.length === 0) {
      errors.push(`Episode ${ep.episode_order}: must contain at least one scene`);
      continue;
    }

    for (let s = 0; s < ep.scenes.length; s++) {
      const sc = ep.scenes[s];
      if (sc.scene_order !== s + 1) {
        errors.push(
          `Episode ${ep.episode_order} scene at index ${s} has scene_order=${sc.scene_order}, expected ${s + 1}`
        );
      }
      if (!Array.isArray(sc.blocks) || sc.blocks.length === 0) {
        errors.push(
          `Episode ${ep.episode_order} scene ${sc.scene_order}: must contain at least one block`
        );
        continue;
      }

      for (const blk of sc.blocks) {
        const bk = blk.block_key?.trim();
        if (!bk) {
          errors.push(
            `Episode ${ep.episode_order} scene ${sc.scene_order}: block_key cannot be empty`
          );
        } else if (seenBlockKeys.has(bk)) {
          errors.push(`Duplicate block_key "${bk}" across screenplay package`);
        } else {
          seenBlockKeys.add(bk);
        }

        if (blk.block_type === "dialogue" && !blk.speaker?.trim()) {
          errors.push(`Dialogue block "${bk}" is missing speaker`);
        }

        if (
          blk.provenance_class === "proposed_original_addition" &&
          blk.requires_user_approval !== true
        ) {
          errors.push(
            `Block "${bk}" is proposed_original_addition and must set requires_user_approval=true`
          );
        }

        const segs = blk.source_segment_keys ?? [];
        if (
          SOURCE_DERIVED_PROVENANCE.has(blk.provenance_class) &&
          segs.length === 0
        ) {
          errors.push(
            `Source-derived block "${bk}" (${blk.provenance_class}) must include source_segment_keys`
          );
        }
        for (const sk of segs) {
          if (!validSegmentKeys.has(sk)) {
            errors.push(`Block "${bk}": unknown source_segment_key "${sk}"`);
          }
        }
      }
    }
  }

  return errors.slice(0, 25);
}

export function validatePass5Invariants(
  data: Pass5ProductionQAData,
  validBlockKeys: Set<string>,
  validSegmentKeys: Set<string>,
  expectedSceneKeys: Set<string>
): string[] {
  const errors: string[] = [];

  const seenScenes = new Set<string>();
  for (const sc of data.scenes) {
    const key = `ep${sc.episode_order}_sc${sc.scene_order}`;
    seenScenes.add(key);
    for (const bk of sc.screenplay_block_keys) {
      if (!validBlockKeys.has(bk)) {
        errors.push(`Scene ${key}: unknown screenplay_block_key "${bk}"`);
      }
    }
    for (const sk of sc.source_segment_keys ?? []) {
      if (!validSegmentKeys.has(sk)) {
        errors.push(`Scene ${key}: unknown source_segment_key "${sk}"`);
      }
    }
  }

  for (const expected of expectedSceneKeys) {
    if (!seenScenes.has(expected)) {
      errors.push(`Missing Pass 5 scene breakdown for ${expected}`);
    }
  }

  for (const iss of data.issues) {
    for (const bk of iss.screenplay_block_keys ?? []) {
      if (!validBlockKeys.has(bk)) {
        errors.push(`QA issue "${iss.category}": unknown screenplay_block_key "${bk}"`);
      }
    }
    for (const sk of iss.source_segment_keys ?? []) {
      if (!validSegmentKeys.has(sk)) {
        errors.push(`QA issue "${iss.category}": unknown source_segment_key "${sk}"`);
      }
    }
  }

  return errors.slice(0, 25);
}
