import type {
  AssetRow,
  AudioTrackRow,
  ClipRow,
  EpisodeRow,
  JobRow,
  ProjectRow,
  StudioSettingsRow,
} from "@/db/schema";
import type { SpendGuardCheck } from "@/lib/spend-guard";

export type StudioStage = 1 | 2 | 3 | 4;

export interface ContinuityCharacterEntry {
  name: string;
  wardrobe: string;
  props: string;
  state: string;
}

export interface ContinuityLedgerData {
  timeOfDay: string;
  characters: ContinuityCharacterEntry[];
}

export interface ApiKeysStatus {
  openrouter: boolean;
  tein: boolean;
  kie: boolean;
  higgsfield: boolean;
}

export interface StudioSnapshot {
  settings: StudioSettingsRow;
  apiKeysConfigured: ApiKeysStatus;
  projects: ProjectRow[];
  activeProject: ProjectRow | null;
  assets: AssetRow[];
  episodes: EpisodeRow[];
  clips: ClipRow[];
  audioTracks: AudioTrackRow[];
  jobs: JobRow[];
}

export interface PendingGenerationConfirm {
  title: string;
  subtitle: string;
  estimatedCostUsd: number;
  providerLabel: string;
  aspectNote?: string;
  onConfirm: () => Promise<void>;
}

export interface SpendAlertState {
  message: string;
  check?: SpendGuardCheck;
}
