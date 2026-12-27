import type {
  AssetRow,
  AudioTrackRow,
  ClipRow,
  EpisodeRow,
  JobRow,
  ProjectRow,
  StudioSettingsRow,
} from "@/db/schema";
import type {
  ImageProviderId,
  OpenRouterImageModelId,
} from "@/lib/adapters/types";
import type { SpendGuardCheck } from "@/lib/spend-guard";

export type StudioStage = 1 | 2 | 3 | 4;

export type PacingTarget = "auto" | "short" | "extended" | "exact";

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

export interface UploadedMediaItem {
  id: string;
  label: string;
  path: string;
  kind: "image" | "video";
  createdAt: number;
}

export interface AssetV2Meta {
  entityKind?: "human" | "animal" | "location" | "prop";
  episodeNumbers?: number[];
  faceCandidates?: string[];
  selectedFaceCandidate?: string | null;
  lockedFacePath?: string | null;
  parentAssetId?: string | null;
  historyPaths?: string[];
}

export interface ClipDraftTake {
  id: string;
  path: string;
  lastFramePath?: string | null;
  resolution: "480p" | "1080p";
  createdAt: number;
}

export interface ClipV2Meta {
  draftCount?: number;
  takes?: ClipDraftTake[];
  winningTakeId?: string | null;
}

export interface AnalysisChecklistSummary {
  readScript: boolean;
  episodeCount: number;
  characterCount: number;
  locationCount: number;
  propCount: number;
}

export interface ProjectExtendedPalette {
  dominant60: string;
  secondary30: string;
  accent10: string;
  imageProvider?: ImageProviderId;
  openrouterImageModel?: OpenRouterImageModelId;
  pacingTarget?: PacingTarget;
  exactEpisodeCount?: number;
  stylePreset?: string;
  buildScope?: "ep1" | "all";
  formatLocked?: boolean;
  analysisElapsedSec?: number;
  checklist?: AnalysisChecklistSummary;
  assetMeta?: Record<string, AssetV2Meta>;
  clipMeta?: Record<string, ClipV2Meta>;
  uploads?: UploadedMediaItem[];
  likedPaths?: string[];
}

export const DEFAULT_EXTENDED_PALETTE: ProjectExtendedPalette = {
  dominant60: "Deep slate shadow & natural window falloff (5600K)",
  secondary30: "Cool architectural steel & soft practicals (4000K)",
  accent10: "Crisp specular catchlights & hero wardrobe contrast",
};

export function parseProjectMeta(
  paletteJson: string | null | undefined
): ProjectExtendedPalette {
  if (!paletteJson) return { ...DEFAULT_EXTENDED_PALETTE };
  try {
    const parsed = JSON.parse(paletteJson) as Partial<ProjectExtendedPalette>;
    return {
      ...DEFAULT_EXTENDED_PALETTE,
      ...parsed,
      imageProvider: parsed.imageProvider ?? "openrouter",
      openrouterImageModel:
        parsed.openrouterImageModel ?? "meta/muse-image-2",
      pacingTarget: parsed.pacingTarget ?? "auto",
      assetMeta: parsed.assetMeta ?? {},
      clipMeta: parsed.clipMeta ?? {},
      uploads: parsed.uploads ?? [],
      likedPaths: parsed.likedPaths ?? [],
    };
  } catch {
    return { ...DEFAULT_EXTENDED_PALETTE };
  }
}

export interface CoDirectorAttachment {
  assetId?: string;
  label: string;
  path: string;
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

export const STYLE_PRESETS: {
  id: string;
  label: string;
  visualLook: "cinematic_film" | "raw_documentary";
  tagline: string;
  gradientClass: string;
}[] = [
  {
    id: "cinematic_film",
    label: "Cinematic Film Realism",
    visualLook: "cinematic_film",
    tagline: "35mm anamorphic depth, controlled shadows & natural skin texture",
    gradientClass: "from-slate-800 via-blue-950 to-slate-950",
  },
  {
    id: "raw_documentary",
    label: "Raw Documentary",
    visualLook: "raw_documentary",
    tagline: "Handheld immediacy, available practical light & unvarnished grit",
    gradientClass: "from-zinc-800 via-slate-900 to-black",
  },
  {
    id: "k_drama",
    label: "K-Drama",
    visualLook: "cinematic_film",
    tagline: "Luminous catchlights, crisp telephoto framing & poised emotion",
    gradientClass: "from-sky-900/80 via-slate-900 to-indigo-950",
  },
  {
    id: "romantic_comedy",
    label: "Romantic Comedy",
    visualLook: "cinematic_film",
    tagline: "Airy daylight bounce, expressive two-shots & crisp wardrobe contrast",
    gradientClass: "from-blue-800/60 via-slate-800 to-slate-950",
  },
  {
    id: "dark_academia",
    label: "Dark Academia",
    visualLook: "cinematic_film",
    tagline: "Moody library chiaroscuro, rain-streaked glass & architectural symmetry",
    gradientClass: "from-slate-900 via-indigo-950/80 to-black",
  },
  {
    id: "coming_of_age",
    label: "Coming of Age",
    visualLook: "raw_documentary",
    tagline: "Intimate close-ups, twilight window light & lived-in environments",
    gradientClass: "from-cyan-950 via-slate-900 to-slate-950",
  },
  {
    id: "anime",
    label: "Anime",
    visualLook: "cinematic_film",
    tagline: "High-detail cel shading, dramatic rim light & kinetic composition",
    gradientClass: "from-indigo-900/80 via-blue-950 to-slate-950",
  },
  {
    id: "noir_3d",
    label: "Noir 3D",
    visualLook: "cinematic_film",
    tagline: "Stylized volumetric rain, sharp specular silhouettes & deep contrast",
    gradientClass: "from-slate-700/70 via-slate-950 to-black",
  },
];

export function formatTimerMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, "0")}:${secs
    .toString()
    .padStart(2, "0")}`;
}
