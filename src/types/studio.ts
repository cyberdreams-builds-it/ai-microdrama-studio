import type {
  AssetRow,
  AudioTrackRow,
  ClipRow,
  ClipTakeRow,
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

export type PacingBasis = "content_driven" | "manual_override";

export type ClipSizingMode = "beat_sized" | "max_10s" | "max_15s";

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

export type AssetRoleTier =
  | "lead"
  | "supporting"
  | "minor"
  | "primary"
  | "secondary";

export type ActingProfileSource =
  | "script_extracted"
  | "inferred"
  | "user_edited";

export interface CharacterActingProfile {
  source: ActingProfileSource;
  baselineMask: string;
  tacticUnderPressure: string;
  crackPoint: string;
  optionalTells: string[];
}

export function parseActingProfileJson(
  raw: string | null | undefined
): CharacterActingProfile | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<CharacterActingProfile>;
    if (!parsed || typeof parsed !== "object") return null;
    const source: ActingProfileSource =
      parsed.source === "script_extracted" ||
      parsed.source === "user_edited" ||
      parsed.source === "inferred"
        ? parsed.source
        : "inferred";
    const optionalTells = Array.isArray(parsed.optionalTells)
      ? parsed.optionalTells
          .filter((t): t is string => typeof t === "string" && Boolean(t.trim()))
          .map((t) => t.trim())
      : [];
    return {
      source,
      baselineMask:
        typeof parsed.baselineMask === "string" ? parsed.baselineMask.trim() : "",
      tacticUnderPressure:
        typeof parsed.tacticUnderPressure === "string"
          ? parsed.tacticUnderPressure.trim()
          : "",
      crackPoint:
        typeof parsed.crackPoint === "string" ? parsed.crackPoint.trim() : "",
      optionalTells,
    };
  } catch {
    return null;
  }
}

export function computeAssetRiskPriority(params: {
  entityKind: "human" | "animal" | "location" | "prop";
  isVariant?: boolean;
  roleTier?: string | null;
  propViewCount?: 1 | 2;
  isHeroProp?: boolean;
}): number {
  if (params.isVariant) return 60;
  const tier = (params.roleTier || "").toLowerCase();

  if (params.entityKind === "human") {
    return tier === "lead" ? 10 : 40;
  }
  if (params.entityKind === "animal") {
    return 20;
  }
  if (params.entityKind === "prop") {
    // 20 for complex 2-view hero props; 50 for simple 1-view props
    return params.propViewCount === 2 ? 20 : 50;
  }
  if (params.entityKind === "location") {
    return tier === "primary" || tier === "lead" ? 30 : 50;
  }
  return 50;
}

export interface AssetV2Meta {
  entityKind?: "human" | "animal" | "location" | "prop";
  propViewCount?: 1 | 2;
  isHeroProp?: boolean;
  screenTimeRank?: number;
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

export interface DeletedAssetSnapshot {
  id: string;
  type: string;
  label: string;
  entityKind: "human" | "animal" | "location" | "prop";
  actingProfile?: string | null;
  actingProfileJson?: string | null;
  lockedVoice?: string | null;
  roleTier?: string | null;
  riskPriority?: number | null;
  landmarkLeft?: string | null;
  landmarkRight?: string | null;
  imagePrompt?: string | null;
  localFilePath?: string | null;
  isLocked?: number;
  meta?: AssetV2Meta;
  deletedAt: number;
}

export interface SyncMissingCandidate {
  key: string;
  name: string;
  kind: "human" | "animal" | "location" | "prop";
  summary: string;
  visualPrompt: string;
  viewCount?: 1 | 2;
  isHeroProp?: boolean;
  roleTier?: AssetRoleTier;
  riskPriority?: number;
  screenTimeRank?: number;
  actingProfileJson?: string | null;
  voice?: string;
  landmarkLeft?: string;
  landmarkRight?: string;
  episodes: number[];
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
  analysisStatus?: "analyzing" | "paused" | "failed" | "done";
  locationExtractionError?: string | null;
  castExtractionError?: string | null;
  checklist?: AnalysisChecklistSummary;
  assetMeta?: Record<string, AssetV2Meta>;
  deletedAssets?: DeletedAssetSnapshot[];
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
      deletedAssets: parsed.deletedAssets ?? [],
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

export type EpisodePlanStatus =
  | "not_planned"
  | "splitting"
  | "writing_prompts"
  | "planned";

export type ClipContinuityMode =
  | "r2v"
  | "last_frame_continuation"
  | "i2v_start_frame";

export interface StudioSnapshot {
  settings: StudioSettingsRow;
  apiKeysConfigured: ApiKeysStatus;
  stage1EngineMode?: "legacy" | "v2";
  projects: ProjectRow[];
  activeProject: ProjectRow | null;
  assets: AssetRow[];
  episodes: EpisodeRow[];
  clips: ClipRow[];
  clipTakes: ClipTakeRow[];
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
  previewImages: [string, string];
  initialDelayMs: number;
  intervalMs: number;
}[] = [
  {
    id: "cinematic_film",
    label: "Cinematic Film Realism",
    visualLook: "cinematic_film",
    tagline: "35mm anamorphic depth, controlled shadows & natural skin texture",
    gradientClass: "from-slate-800 via-blue-950 to-slate-950",
    previewImages: [
      "/styles/cinematic-film-realism-1.jpg",
      "/styles/cinematic-film-realism-2.jpg",
    ],
    initialDelayMs: 1400,
    intervalMs: 5300,
  },
  {
    id: "raw_documentary",
    label: "Raw Documentary",
    visualLook: "raw_documentary",
    tagline: "Handheld immediacy, available practical light & unvarnished grit",
    gradientClass: "from-zinc-800 via-slate-900 to-black",
    previewImages: [
      "/styles/raw-documentary-1.jpg",
      "/styles/raw-documentary-2.jpg",
    ],
    initialDelayMs: 3100,
    intervalMs: 6700,
  },
  {
    id: "k_drama",
    label: "K-Drama",
    visualLook: "cinematic_film",
    tagline: "Luminous catchlights, crisp telephoto framing & poised emotion",
    gradientClass: "from-sky-900/80 via-slate-900 to-indigo-950",
    previewImages: ["/styles/k-drama-1.jpg", "/styles/k-drama-2.jpg"],
    initialDelayMs: 800,
    intervalMs: 5900,
  },
  {
    id: "romantic_comedy",
    label: "Romantic Comedy",
    visualLook: "cinematic_film",
    tagline: "Airy daylight bounce, expressive two-shots & crisp wardrobe contrast",
    gradientClass: "from-blue-800/60 via-slate-800 to-slate-950",
    previewImages: [
      "/styles/romantic-comedy-1.jpg",
      "/styles/romantic-comedy-2.jpg",
    ],
    initialDelayMs: 4200,
    intervalMs: 6100,
  },
  {
    id: "dark_academia",
    label: "Dark Academia",
    visualLook: "cinematic_film",
    tagline: "Moody library chiaroscuro, rain-streaked glass & architectural symmetry",
    gradientClass: "from-slate-900 via-indigo-950/80 to-black",
    previewImages: [
      "/styles/dark-academia-1.jpg",
      "/styles/dark-academia-2.jpg",
    ],
    initialDelayMs: 2200,
    intervalMs: 7300,
  },
  {
    id: "coming_of_age",
    label: "Coming of Age",
    visualLook: "raw_documentary",
    tagline: "Intimate close-ups, twilight window light & lived-in environments",
    gradientClass: "from-cyan-950 via-slate-900 to-slate-950",
    previewImages: [
      "/styles/coming-of-age-1.jpg",
      "/styles/coming-of-age-2.jpg",
    ],
    initialDelayMs: 3600,
    intervalMs: 5500,
  },
  {
    id: "anime",
    label: "Anime",
    visualLook: "cinematic_film",
    tagline: "High-detail cel shading, dramatic rim light & kinetic composition",
    gradientClass: "from-indigo-900/80 via-blue-950 to-slate-950",
    previewImages: ["/styles/anime-1.jpg", "/styles/anime-2.jpg"],
    initialDelayMs: 1100,
    intervalMs: 6400,
  },
  {
    id: "noir_3d",
    label: "Noir 3D",
    visualLook: "cinematic_film",
    tagline: "Stylized volumetric rain, sharp specular silhouettes & deep contrast",
    gradientClass: "from-slate-700/70 via-slate-950 to-black",
    previewImages: ["/styles/noir-3d-1.jpg", "/styles/noir-3d-2.jpg"],
    initialDelayMs: 2700,
    intervalMs: 7100,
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
