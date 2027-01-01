"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeftRight,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  History,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Maximize2,
  Package,
  Palette,
  PawPrint,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  User,
  X,
} from "lucide-react";
import {
  type MediaGalleryEntry,
  MediaLightboxModal,
  MediaPickerModal,
} from "@/components/studio/media-picker-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AssetRow, EpisodeRow, ProjectRow } from "@/db/schema";
import {
  IMAGE_MODELS,
  OPENROUTER_IMAGE_MODELS,
} from "@/lib/adapters/types";
import { estimateImageCostUsd } from "@/lib/pricing";
import { cn, formatUsd } from "@/lib/utils";
import {
  type AssetV2Meta,
  type CharacterActingProfile,
  type CoDirectorAttachment,
  type DeletedAssetSnapshot,
  formatTimerMmSs,
  parseActingProfileJson,
  parseProjectMeta,
  type StudioStage,
  type SyncMissingCandidate,
  type UploadedMediaItem,
} from "@/types/studio";

interface Stage2AssetsProps {
  project: ProjectRow;
  assets: AssetRow[];
  episodes: EpisodeRow[];
  activeEpisodeNumber?: number;
  compilingCast: boolean;
  compilingElapsedSec: number;
  generatingAssetIds: string[];
  onSetAssetGenerating: (assetId: string, active: boolean) => void;
  onSavePalette: (paletteJson: string) => Promise<void>;
  onCreateAsset: (payload: {
    type: string;
    label: string;
    actingProfile?: string;
    lockedVoice?: string;
    landmarkLeft?: string;
    landmarkRight?: string;
    imagePrompt?: string;
    entityKind?: "human" | "animal" | "location" | "prop";
    parentAssetId?: string;
    episodeNumbers?: number[];
  }) => Promise<void>;
  onMutateAsset: (
    id: string,
    payload: Record<string, unknown>,
    confirmMeta?: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
    }
  ) => Promise<void>;
  onDeleteAsset: (id: string) => Promise<void>;
  onEditWithCoDirector: (attachment: CoDirectorAttachment) => void;
  onConfirmBatch: (
    confirmMeta: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
    },
    actionFn: () => Promise<void>
  ) => Promise<void>;
  onOpenSettings: () => void;
  onRetryCastExtraction: () => Promise<void>;
  onRetryLocationExtraction: () => Promise<void>;
  onPreviewScriptSync: () => Promise<{
    missingFromScript: SyncMissingCandidate[];
    previouslyDeleted: DeletedAssetSnapshot[];
    error?: string;
  }>;
  onCommitScriptSync: (payload: {
    restoreIds: string[];
    newEntities: SyncMissingCandidate[];
  }) => Promise<void>;
  onDismissDeletedAsset: (deletedId: string) => Promise<void>;
  onNotify: (message: string) => void;
  onRefresh: () => Promise<void>;
  onAdvanceStage: (stage: StudioStage, episodeNumber?: number) => void;
}

export function Stage2Assets({
  project,
  assets,
  episodes,
  activeEpisodeNumber = 1,
  compilingCast,
  compilingElapsedSec,
  generatingAssetIds,
  onSetAssetGenerating,
  onSavePalette,
  onCreateAsset,
  onMutateAsset,
  onDeleteAsset,
  onEditWithCoDirector,
  onConfirmBatch,
  onOpenSettings,
  onRetryCastExtraction,
  onRetryLocationExtraction,
  onPreviewScriptSync,
  onCommitScriptSync,
  onDismissDeletedAsset,
  onNotify,
  onRefresh,
  onAdvanceStage,
}: Stage2AssetsProps) {
  const projectMeta = React.useMemo(
    () => parseProjectMeta(project.paletteJson),
    [project.paletteJson]
  );

  const [episodeFilter, setEpisodeFilter] = React.useState<string>("all");
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [newType, setNewType] = React.useState("character_sheet");
  const [newLabel, setNewLabel] = React.useState("");
  const [newLeft, setNewLeft] = React.useState("");
  const [newRight, setNewRight] = React.useState("");
  const [newPrompt, setNewPrompt] = React.useState("");
  const [batchRunning, setBatchRunning] = React.useState(false);
  const [batchProgressLabel, setBatchProgressLabel] = React.useState<
    string | null
  >(null);
  const batchAbortRef = React.useRef<AbortController | null>(null);
  const [retryingCast, setRetryingCast] = React.useState(false);
  const [retryingLocations, setRetryingLocations] = React.useState(false);

  // Option B: Sync from Script checklist modal state
  const [syncOpen, setSyncOpen] = React.useState(false);
  const [syncScanning, setSyncScanning] = React.useState(false);
  const [syncCommitting, setSyncCommitting] = React.useState(false);
  const [syncScanError, setSyncScanError] = React.useState<string | null>(null);
  const [syncMissingItems, setSyncMissingItems] = React.useState<
    SyncMissingCandidate[]
  >([]);
  const [selectedMissingKeys, setSelectedMissingKeys] = React.useState<
    Set<string>
  >(new Set());
  const [selectedRestoreIds, setSelectedRestoreIds] = React.useState<
    Set<string>
  >(new Set());

  const [lightboxMedia, setLightboxMedia] = React.useState<{
    label: string;
    path: string;
  } | null>(null);

  const [pickerState, setPickerState] = React.useState<{
    open: boolean;
    assetId: string;
    targetSlot: "face" | "sheet";
    title: string;
  } | null>(null);

  const [pal60, setPal60] = React.useState(projectMeta.dominant60);
  const [pal30, setPal30] = React.useState(projectMeta.secondary30);
  const [pal10, setPal10] = React.useState(projectMeta.accent10);

  React.useEffect(() => {
    setPal60(projectMeta.dominant60);
    setPal30(projectMeta.secondary30);
    setPal10(projectMeta.accent10);
  }, [projectMeta.dominant60, projectMeta.secondary30, projectMeta.accent10]);

  const savePaletteFields = async () => {
    await onSavePalette(
      JSON.stringify({
        ...projectMeta,
        dominant60: pal60,
        secondary30: pal30,
        accent10: pal10,
      })
    );
  };

  const compareAssetsRiskFirst = React.useCallback(
    (a: AssetRow, b: AssetRow) => {
      const prioDiff = (a.riskPriority ?? 50) - (b.riskPriority ?? 50);
      if (prioDiff !== 0) return prioDiff;
      const rankA = projectMeta.assetMeta?.[a.id]?.screenTimeRank ?? 999;
      const rankB = projectMeta.assetMeta?.[b.id]?.screenTimeRank ?? 999;
      if (rankA !== rankB) return rankA - rankB;
      return a.id.localeCompare(b.id);
    },
    [projectMeta.assetMeta]
  );

  // Primary assets sorted automatically in subtle Risk-First order (risk_priority ASC, id ASC)
  const primaryAssets = React.useMemo(() => {
    return assets
      .filter((a) => {
        const m = projectMeta.assetMeta?.[a.id];
        if (m?.parentAssetId) return false;
        if (a.type === "character_variant") return false;
        if (episodeFilter !== "all") {
          const epNum = Number.parseInt(episodeFilter, 10);
          const eps = m?.episodeNumbers ?? [1];
          if (!Number.isNaN(epNum) && !eps.includes(epNum)) return false;
        }
        return true;
      })
      .sort(compareAssetsRiskFirst);
  }, [assets, projectMeta.assetMeta, episodeFilter, compareAssetsRiskFirst]);

  const characterAssets = primaryAssets.filter(
    (a) => a.type === "character_sheet" || a.type === "animal_sheet"
  );
  const locationAssets = primaryAssets.filter(
    (a) => a.type === "location_plate"
  );
  const propAssets = primaryAssets.filter((a) => a.type === "prop_sheet");

  const imageProvider = projectMeta.imageProvider ?? "openrouter";
  const openrouterModelId =
    projectMeta.openrouterImageModel ?? "meta/muse-image-2";
  const activeImageModelId =
    imageProvider === "openrouter"
      ? openrouterModelId
      : project.defaultImageModel;
  const activeProviderLabel =
    imageProvider === "openrouter"
      ? `OpenRouter · ${
          OPENROUTER_IMAGE_MODELS.find((m) => m.id === openrouterModelId)
            ?.shortLabel ?? "Muse Image 2"
        }`
      : `Tein · ${
          IMAGE_MODELS.find((m) => m.id === project.defaultImageModel)?.label ??
          "Nano Banana 3"
        }`;

  const singleSheetCost = estimateImageCostUsd(activeImageModelId);
  const fourFacesCost = Number((singleSheetCost * 4).toFixed(2));

  const isUncastHuman = React.useCallback(
    (item: AssetRow) => {
      const m = projectMeta.assetMeta?.[item.id];
      return (
        item.type === "character_sheet" &&
        m?.entityKind !== "animal" &&
        !m?.lockedFacePath &&
        (m?.faceCandidates?.length ?? 0) === 0
      );
    },
    [projectMeta.assetMeta]
  );

  const requiredPrimaryAssets = React.useMemo(
    () => [...characterAssets, ...locationAssets, ...propAssets],
    [characterAssets, locationAssets, propAssets]
  );

  // Instant locally recoverable deleted cards (filtered against live assets)
  const recoverableDeleted = React.useMemo(() => {
    const liveKeys = new Set(
      assets.map((a) => {
        const group =
          a.type === "location_plate"
            ? "location"
            : a.type === "prop_sheet"
              ? "prop"
              : "character";
        return `${group}:${a.label.trim().toLowerCase()}`;
      })
    );
    return (projectMeta.deletedAssets ?? []).filter((d) => {
      const group =
        d.entityKind === "location"
          ? "location"
          : d.entityKind === "prop"
            ? "prop"
            : "character";
      return !liveKeys.has(`${group}:${d.label.trim().toLowerCase()}`);
    });
  }, [assets, projectMeta.deletedAssets]);

  const runScriptSyncScan = React.useCallback(async () => {
    setSyncScanning(true);
    setSyncScanError(null);
    try {
      const result = await onPreviewScriptSync();
      setSyncMissingItems(result.missingFromScript);
      // Pre-check newly discovered missing items from the script
      setSelectedMissingKeys(
        new Set(result.missingFromScript.map((item) => item.key))
      );
      if (result.error) {
        setSyncScanError(result.error);
      }
    } catch (err) {
      setSyncScanError(
        err instanceof Error ? err.message : "Failed to scan script."
      );
    } finally {
      setSyncScanning(false);
    }
  }, [onPreviewScriptSync]);

  const handleOpenSyncModal = React.useCallback(() => {
    setSyncOpen(true);
    setSyncScanError(null);
    setSelectedRestoreIds(new Set());
    void runScriptSyncScan();
  }, [runScriptSyncScan]);

  const totalSyncSelected =
    selectedRestoreIds.size + selectedMissingKeys.size;

  const handleCommitSync = async () => {
    if (totalSyncSelected === 0 || syncCommitting) return;
    setSyncCommitting(true);
    try {
      const restoreIds = Array.from(selectedRestoreIds);
      const newEntities = syncMissingItems.filter((item) =>
        selectedMissingKeys.has(item.key)
      );
      await onCommitScriptSync({ restoreIds, newEntities });
      setSyncOpen(false);
      setSelectedRestoreIds(new Set());
      setSelectedMissingKeys(new Set());
      setSyncMissingItems([]);
    } finally {
      setSyncCommitting(false);
    }
  };

  // Global Risk-First sorted ungenerated queue:
  // 10 Lead Characters -> 20 2-View Hero Props / Creatures -> 30 Primary Hero Locations -> 40 Supporting Characters -> 50 Simple Props & Secondary Locations
  const ungeneratedPrimary = React.useMemo(
    () =>
      requiredPrimaryAssets
        .filter((a) => !a.localFilePath)
        .sort(compareAssetsRiskFirst),
    [requiredPrimaryAssets, compareAssetsRiskFirst]
  );
  const isCastReady =
    requiredPrimaryAssets.length > 0 && ungeneratedPrimary.length === 0;
  const resolvedEpisodeNumber = React.useMemo(() => {
    if (episodeFilter !== "all") {
      const parsed = Number.parseInt(episodeFilter, 10);
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
    return activeEpisodeNumber >= 1 ? activeEpisodeNumber : 1;
  }, [episodeFilter, activeEpisodeNumber]);
  const batchEstCost = Number(
    ungeneratedPrimary
      .reduce((sum, item) => {
        return sum + singleSheetCost * (isUncastHuman(item) ? 4 : 1);
      }, 0)
      .toFixed(2)
  );

  // Build Generations gallery entries for Media Picker Modal
  const generationGallery = React.useMemo<MediaGalleryEntry[]>(() => {
    const entries: MediaGalleryEntry[] = [];
    for (const a of assets) {
      const m = projectMeta.assetMeta?.[a.id];
      if (a.localFilePath) {
        entries.push({
          id: `${a.id}_main`,
          label: `${a.label} (Sheet)`,
          path: a.localFilePath,
          source: "generations",
          createdAt: project.createdAt + 20,
        });
      }
      if (m?.lockedFacePath) {
        entries.push({
          id: `${a.id}_face`,
          label: `${a.label} (Face)`,
          path: m.lockedFacePath,
          source: "generations",
          createdAt: project.createdAt + 15,
        });
      }
      for (const [idx, fp] of (m?.faceCandidates ?? []).entries()) {
        if (fp !== m?.lockedFacePath) {
          entries.push({
            id: `${a.id}_cand_${idx}`,
            label: `${a.label} (Face ${idx + 1})`,
            path: fp,
            source: "generations",
            createdAt: project.createdAt + idx,
          });
        }
      }
    }
    return entries;
  }, [assets, projectMeta.assetMeta, project.createdAt]);

  const handleToggleLike = async (path: string) => {
    const fd = new FormData();
    fd.append("projectId", project.id);
    fd.append("toggleLikePath", path);
    await fetch("/api/upload-media", { method: "POST", body: fd });
    await onRefresh();
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await onCreateAsset({
      type: newType,
      label: newLabel.trim(),
      landmarkLeft: newType === "location_plate" ? newLeft : undefined,
      landmarkRight: newType === "location_plate" ? newRight : undefined,
      imagePrompt: newPrompt,
      entityKind:
        newType === "animal_sheet"
          ? "animal"
          : newType === "location_plate"
            ? "location"
            : newType === "prop_sheet"
              ? "prop"
              : "human",
      episodeNumbers:
        episodeFilter === "all" ? [1] : [Number.parseInt(episodeFilter, 10) || 1],
    });
    setNewLabel("");
    setNewLeft("");
    setNewRight("");
    setNewPrompt("");
    setAddOpen(false);
  };

  const handleCancelBatch = React.useCallback(() => {
    if (batchAbortRef.current) {
      batchAbortRef.current.abort();
    }
  }, []);

  const handleBatchGenerateAll = async () => {
    if (ungeneratedPrimary.length === 0 || batchRunning) return;

    // Strict Risk-First execution order:
    // 1. Lead Characters (10) -> 2. Complex 2-View Hero Props & Creatures (20) ->
    // 3. Primary Locations (30) -> 4. Supporting/Minor Characters (40) -> 5. Simple 1-View Props & Secondary Locations (50)
    const batchTargets = [...ungeneratedPrimary].sort(compareAssetsRiskFirst);
    const uncastCount = batchTargets.filter(isUncastHuman).length;
    await onConfirmBatch(
      {
        title: `Generate ${batchTargets.length} remaining asset${batchTargets.length === 1 ? "" : "s"}`,
        estimatedCostUsd: batchEstCost,
        providerLabel:
          uncastCount > 0
            ? `${activeProviderLabel} · Risk-First Queue (4 face options for ${uncastCount} uncast character${uncastCount === 1 ? "" : "s"})`
            : `${activeProviderLabel} · Risk-First Queue`,
      },
      async () => {
        const controller = new AbortController();
        batchAbortRef.current = controller;
        setBatchRunning(true);
        const failures: string[] = [];
        let cancelled = false;

        try {
          for (let idx = 0; idx < batchTargets.length; idx++) {
            if (controller.signal.aborted) {
              cancelled = true;
              break;
            }
            const item = batchTargets[idx];
            const needs4Faces = isUncastHuman(item);
            setBatchProgressLabel(
              `${idx + 1}/${batchTargets.length} · ${item.label}`
            );
            onSetAssetGenerating(item.id, true);

            try {
              const res = await fetch("/api/assets", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify(
                  needs4Faces
                    ? { id: item.id, action: "generate_faces" }
                    : { id: item.id, action: "generate" }
                ),
              });
              if (!res.ok) {
                const payload = (await res
                  .json()
                  .catch(() => ({}))) as { error?: string };
                failures.push(
                  `${item.label}: ${payload.error || `HTTP ${res.status}`}`
                );
              }
            } catch (err) {
              if ((err as Error)?.name === "AbortError" || controller.signal.aborted) {
                cancelled = true;
                break;
              }
              failures.push(
                `${item.label}: ${err instanceof Error ? err.message : "Network error"}`
              );
            } finally {
              onSetAssetGenerating(item.id, false);
              if (!controller.signal.aborted) {
                await onRefresh();
              }
            }
          }

          if (cancelled) {
            onNotify(
              "Cancelled batch queue — remaining secondary assets were not billed."
            );
          } else if (failures.length > 0) {
            onNotify(
              failures.length === 1
                ? failures[0]
                : `${failures.length} assets failed — ${failures[0]}`
            );
          }
        } finally {
          batchAbortRef.current = null;
          setBatchProgressLabel(null);
          setBatchRunning(false);
          await onRefresh();
        }
      }
    );
  };

  if (compilingCast) {
    return (
      <div className="mx-auto w-full max-w-5xl px-6 py-10 space-y-6">
        <div className="flex items-center justify-between rounded-2xl border border-[rgba(147,197,253,0.3)] bg-[rgba(24,39,72,0.42)] px-5 py-4 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <Loader2 className="h-4 w-4 animate-spin text-blue-300" />
            <span className="text-sm font-semibold text-[#f1f5f9]">
              Building Episode 1 cast
            </span>
          </div>
          <span className="font-mono text-xs text-blue-200 tabular-nums">
            {formatTimerMmSs(compilingElapsedSec)}
          </span>
        </div>

        <div className="space-y-4">
          {[1, 2, 3].map((sk) => (
            <div
              key={sk}
              className="h-48 animate-pulse rounded-2xl border border-[rgba(148,179,224,0.12)] bg-[#0b1120]/80 p-5"
            >
              <div className="h-4 w-40 rounded bg-slate-800" />
              <div className="mt-4 grid grid-cols-3 gap-4">
                <div className="h-28 rounded-xl bg-slate-900" />
                <div className="h-28 rounded-xl bg-slate-900" />
                <div className="h-28 rounded-xl bg-slate-900/50" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider delayDuration={150}>
      <div className="mx-auto w-full max-w-5xl px-6 pb-40 pt-8 space-y-7">
        {/* Stage 2 Header: `All assets [count]` + Episode Filter Dropdown */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <h1 className="text-lg font-semibold tracking-tight text-[#f1f5f9]">
              All assets{" "}
              <span className="ml-1 rounded-full border border-[rgba(148,179,224,0.18)] bg-[#0b1120] px-2.5 py-0.5 font-mono text-xs text-[#94a3b8] tabular-nums">
                {primaryAssets.length}
              </span>
            </h1>

            <Select value={episodeFilter} onValueChange={setEpisodeFilter}>
              <SelectTrigger className="h-8 w-[142px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Scope Filter</SelectLabel>
                  {episodes.length > 0 ? (
                    episodes.map((ep) => (
                      <SelectItem
                        key={ep.id}
                        value={String(ep.episodeNumber)}
                      >
                        Episode {ep.episodeNumber}
                      </SelectItem>
                    ))
                  ) : (
                    <SelectItem value="1">Episode 1</SelectItem>
                  )}
                  <SelectItem value="all">All episodes</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <button
              type="button"
              onClick={onOpenSettings}
              title="Change Stage 2 image provider or model in Settings"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[rgba(147,197,253,0.3)] bg-blue-500/10 px-3 text-[11px] font-medium text-blue-200 transition-colors hover:border-[rgba(147,197,253,0.55)] hover:bg-blue-500/20"
            >
              <Sparkles className="h-3 w-3 text-blue-300" />
              <span>{activeProviderLabel}</span>
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={handleOpenSyncModal}
              title="Check for deleted cards or missing characters, locations, and props from your script"
              className="border-[rgba(147,197,253,0.28)] bg-[#0b1120] text-[#e2e8f0] hover:border-[rgba(147,197,253,0.55)] hover:bg-blue-500/10"
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5 text-sky-300",
                  syncScanning && "animate-spin"
                )}
              />
              <span>Sync from Script</span>
              {recoverableDeleted.length > 0 && (
                <span className="ml-0.5 rounded-full bg-sky-400/20 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-sky-200 tabular-nums">
                  {recoverableDeleted.length}
                </span>
              )}
            </Button>

            <Dialog open={addOpen} onOpenChange={setAddOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  Add Asset
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-lg border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.94)] backdrop-blur-2xl">
                <DialogHeader>
                  <DialogTitle>Add Visual Bible Asset</DialogTitle>
                  <DialogDescription className="text-[#94a3b8]">
                    Create a human character (4-face picker), animal/creature,
                    asymmetric location, or hero prop.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleCreate} className="space-y-3.5 pt-1">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium">Category</label>
                      <Select value={newType} onValueChange={setNewType}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Asset Type</SelectLabel>
                            <SelectItem value="character_sheet">
                              Human Character (4-Face Picker)
                            </SelectItem>
                            <SelectItem value="animal_sheet">
                              Animal / Creature (2-Slot)
                            </SelectItem>
                            <SelectItem value="location_plate">
                              Asymmetric Location Plate
                            </SelectItem>
                            <SelectItem value="prop_sheet">
                              Hero Prop Sheet
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-xs font-medium">Name</label>
                      <Input
                        placeholder="e.g., Mara Chen"
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        required
                      />
                    </div>
                  </div>

                  {newType === "location_plate" && (
                    <div className="grid grid-cols-2 gap-3 rounded-xl border border-blue-400/25 bg-blue-500/5 p-3">
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-sky-300">
                          Left Landmark
                        </label>
                        <Input
                          placeholder="Camera-left anchor"
                          value={newLeft}
                          onChange={(e) => setNewLeft(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[11px] font-medium text-blue-200">
                          Right Landmark
                        </label>
                        <Input
                          placeholder="Opposing camera-right anchor"
                          value={newRight}
                          onChange={(e) => setNewRight(e.target.value)}
                        />
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Description</label>
                    <Textarea
                      placeholder="Physical features, wardrobe, materials, lighting..."
                      value={newPrompt}
                      onChange={(e) => setNewPrompt(e.target.value)}
                      rows={3}
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setAddOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit">Create Asset</Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>

            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => onAdvanceStage(3)}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white"
            >
              <span>Episodes</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </motion.button>
          </div>
        </div>

        {/* Collapsible 60:30:10 Visual Palette */}
        <div className="overflow-hidden rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120]">
          <button
            type="button"
            onClick={() => setPaletteOpen((v) => !v)}
            className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9]"
          >
            <span className="flex items-center gap-2">
              <Palette className="h-3.5 w-3.5 text-blue-400" />
              <span>60 : 30 : 10 Visual Palette &amp; Kelvin White Balance</span>
            </span>
            <ChevronDown
              className={cn(
                "h-4 w-4 text-[#94a3b8] transition-transform duration-150",
                paletteOpen && "rotate-180"
              )}
            />
          </button>

          <AnimatePresence initial={false}>
            {paletteOpen && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden border-t border-[rgba(148,179,224,0.1)]"
              >
                <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#94a3b8]">
                      60% Dominant World
                    </label>
                    <Input
                      value={pal60}
                      onChange={(e) => setPal60(e.target.value)}
                      onBlur={() => void savePaletteFields()}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#94a3b8]">
                      30% Secondary Practicals
                    </label>
                    <Input
                      value={pal30}
                      onChange={(e) => setPal30(e.target.value)}
                      onBlur={() => void savePaletteFields()}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-[#94a3b8]">
                      10% Hero Contrast
                    </label>
                    <Input
                      value={pal10}
                      onChange={(e) => setPal10(e.target.value)}
                      onBlur={() => void savePaletteFields()}
                    />
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {primaryAssets.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[rgba(148,179,224,0.2)] bg-[#0b1120]/60 px-6 py-16 text-center">
            <User className="h-8 w-8 text-[#94a3b8]/60" />
            <p className="mt-3 text-sm font-medium text-[#e2e8f0]">
              No assets extracted yet
            </p>
            <p className="mt-1 max-w-md text-xs text-[#94a3b8]">
              Run Analyze Script with Co-Director on Stage 1 to automatically
              extract characters, locations, and props, or add an asset manually.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <Button
                variant="outline"
                size="sm"
                onClick={handleOpenSyncModal}
                className="border-[rgba(147,197,253,0.35)] bg-blue-500/10 text-blue-100 hover:bg-blue-500/20"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync from Script
                {recoverableDeleted.length > 0 &&
                  ` (${recoverableDeleted.length} deleted)`}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setAddOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Asset
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Group 1: Characters (Humans -> 4-Face Picker + 3-Slot; Animals -> 2-Slot) */}
            {(characterAssets.length > 0 ||
              Boolean(projectMeta.castExtractionError) ||
              primaryAssets.length > 0) && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Characters ({characterAssets.length})
                  </h2>
                </div>

                {(characterAssets.length === 0 ||
                  Boolean(projectMeta.castExtractionError)) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/25 px-4 py-3 text-xs text-rose-200">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-medium text-rose-100">
                        {characterAssets.length === 0
                          ? "No story characters extracted yet"
                          : "Cast extraction warning"}
                      </div>
                      <p className="text-[11px] text-rose-200/80">
                        {projectMeta.castExtractionError ||
                          "Run a focused cast extraction grounded in your manuscript and Stage 1 Audit to pull the real story characters."}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={retryingCast}
                      onClick={async () => {
                        setRetryingCast(true);
                        try {
                          await onRetryCastExtraction();
                        } finally {
                          setRetryingCast(false);
                        }
                      }}
                      className="h-8 shrink-0 border-rose-400/35 bg-rose-950/50 text-xs text-rose-100 hover:bg-rose-900/60"
                    >
                      {retryingCast ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Retry Cast Extraction
                    </Button>
                  </div>
                )}

                {characterAssets.length > 0 && (
                <div className="space-y-4">
                  {characterAssets.map((char) => {
                    const m = projectMeta.assetMeta?.[char.id];
                    const isAnimal =
                      char.type === "animal_sheet" ||
                      m?.entityKind === "animal";
                    const childVariants = assets.filter(
                      (v) =>
                        projectMeta.assetMeta?.[v.id]?.parentAssetId === char.id
                    );

                    if (isAnimal) {
                      return (
                        <TwoSlotEntityCard
                          key={char.id}
                          asset={char}
                          meta={m}
                          variants={childVariants}
                          kind="animal"
                          singleCostUsd={singleSheetCost}
                          providerLabel={activeProviderLabel}
                          isGenerating={generatingAssetIds.includes(char.id)}
                          onSetGenerating={(act) =>
                            onSetAssetGenerating(char.id, act)
                          }
                          onMutate={onMutateAsset}
                          onCreateVariant={async (variantLabel) => {
                            await onCreateAsset({
                              type: "character_variant",
                              label: `${char.label} — ${variantLabel}`,
                              imagePrompt: `Changed-state variant of ${char.label}: ${variantLabel}. Preserve exact creature anatomy and coat.`,
                              entityKind: "animal",
                              parentAssetId: char.id,
                            });
                          }}
                          onDelete={onDeleteAsset}
                          onOpenMediaPicker={() =>
                            setPickerState({
                              open: true,
                              assetId: char.id,
                              targetSlot: "sheet",
                              title: `Upload Sheet for ${char.label}`,
                            })
                          }
                          onOpenLightbox={(label, path) =>
                            setLightboxMedia({ label, path })
                          }
                          onEditWithCoDirector={onEditWithCoDirector}
                        />
                      );
                    }

                    return (
                      <HumanCharacterCard
                        key={char.id}
                        asset={char}
                        meta={m}
                        variants={childVariants}
                        episodeLabel={
                          episodeFilter === "all"
                            ? "Ep. 1"
                            : `Ep. ${episodeFilter}`
                        }
                        singleSheetCostUsd={singleSheetCost}
                        fourFacesCostUsd={fourFacesCost}
                        providerLabel={activeProviderLabel}
                        isGenerating={generatingAssetIds.includes(char.id)}
                        onSetGenerating={(act) =>
                          onSetAssetGenerating(char.id, act)
                        }
                        onMutate={onMutateAsset}
                        onConfirmBatch={onConfirmBatch}
                        onNotify={onNotify}
                        onRefresh={onRefresh}
                        onCreateVariant={async (variantLabel) => {
                          await onCreateAsset({
                            type: "character_variant",
                            label: `${char.label} — ${variantLabel}`,
                            imagePrompt: `Surgical outfit/state variant of ${char.label}: ${variantLabel}. PRESERVE EXACT FACE AND PROPORTIONS.`,
                            entityKind: "human",
                            parentAssetId: char.id,
                          });
                        }}
                        onDelete={onDeleteAsset}
                        onOpenMediaPicker={(targetSlot) =>
                          setPickerState({
                            open: true,
                            assetId: char.id,
                            targetSlot,
                            title:
                              targetSlot === "face"
                                ? `Select Face for ${char.label}`
                                : `Select Main Sheet for ${char.label}`,
                          })
                        }
                        onOpenLightbox={(label, path) =>
                          setLightboxMedia({ label, path })
                        }
                        onEditWithCoDirector={onEditWithCoDirector}
                      />
                    );
                  })}
                </div>
                )}
              </section>
            )}

            {/* Group 2: Locations (16:9 Master Plates + Left/Right Asymmetric Landmarks) */}
            {(locationAssets.length > 0 ||
              Boolean(projectMeta.locationExtractionError) ||
              primaryAssets.length > 0) && (
              <section className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Locations ({locationAssets.length})
                  </h2>
                </div>

                {(locationAssets.length === 0 ||
                  Boolean(projectMeta.locationExtractionError)) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-950/25 px-4 py-3 text-xs text-rose-200">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="font-medium text-rose-100">
                        {locationAssets.length === 0
                          ? "No story locations extracted yet"
                          : "Location extraction warning"}
                      </div>
                      <p className="text-[11px] text-rose-200/80">
                        {projectMeta.locationExtractionError ||
                          "Run a focused location pass grounded in your manuscript and Stage 1 Audit to extract concrete story sets and left/right landmarks."}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={retryingLocations}
                      onClick={async () => {
                        setRetryingLocations(true);
                        try {
                          await onRetryLocationExtraction();
                        } finally {
                          setRetryingLocations(false);
                        }
                      }}
                      className="h-8 shrink-0 border-rose-400/35 bg-rose-950/50 text-xs text-rose-100 hover:bg-rose-900/60"
                    >
                      {retryingLocations ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Retry Location Extraction
                    </Button>
                  </div>
                )}

                {locationAssets.length > 0 && (
                  <div className="space-y-4">
                    {locationAssets.map((loc) => {
                      const m = projectMeta.assetMeta?.[loc.id];
                      const childVariants = assets.filter(
                        (v) =>
                          projectMeta.assetMeta?.[v.id]?.parentAssetId ===
                          loc.id
                      );
                      return (
                        <TwoSlotEntityCard
                          key={loc.id}
                          asset={loc}
                          meta={m}
                          variants={childVariants}
                          kind="location"
                          singleCostUsd={singleSheetCost}
                          providerLabel={activeProviderLabel}
                          isGenerating={generatingAssetIds.includes(loc.id)}
                          generatingIds={generatingAssetIds}
                          onSetGenerating={(act) =>
                            onSetAssetGenerating(loc.id, act)
                          }
                          onSetAssetIdGenerating={onSetAssetGenerating}
                          onMutate={onMutateAsset}
                          onCreateVariant={async (variantLabel) => {
                            await onCreateAsset({
                              type: "character_variant",
                              label: `${loc.label} — ${variantLabel}`,
                              imagePrompt: variantLabel,
                              landmarkLeft: loc.landmarkLeft || undefined,
                              landmarkRight: loc.landmarkRight || undefined,
                              entityKind: "location",
                              parentAssetId: loc.id,
                            });
                          }}
                          onDelete={onDeleteAsset}
                          onOpenMediaPicker={() =>
                            setPickerState({
                              open: true,
                              assetId: loc.id,
                              targetSlot: "sheet",
                              title: `Select Location Plate for ${loc.label}`,
                            })
                          }
                          onOpenLightbox={(label, path) =>
                            setLightboxMedia({ label, path })
                          }
                          onEditWithCoDirector={onEditWithCoDirector}
                        />
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* Group 3: Props (2-Slot) */}
            {propAssets.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                  Props ({propAssets.length})
                </h2>
                <div className="space-y-4">
                  {propAssets.map((prop) => {
                    const m = projectMeta.assetMeta?.[prop.id];
                    const childVariants = assets.filter(
                      (v) =>
                        projectMeta.assetMeta?.[v.id]?.parentAssetId === prop.id
                    );
                    return (
                      <TwoSlotEntityCard
                        key={prop.id}
                        asset={prop}
                        meta={m}
                        variants={childVariants}
                        kind="prop"
                        singleCostUsd={singleSheetCost}
                        providerLabel={activeProviderLabel}
                        isGenerating={generatingAssetIds.includes(prop.id)}
                        onSetGenerating={(act) =>
                          onSetAssetGenerating(prop.id, act)
                        }
                        onMutate={onMutateAsset}
                        onCreateVariant={async (variantLabel) => {
                          await onCreateAsset({
                            type: "character_variant",
                            label: `${prop.label} — ${variantLabel}`,
                            imagePrompt: `State variant of ${prop.label}: ${variantLabel}.`,
                            entityKind: "prop",
                            parentAssetId: prop.id,
                          });
                        }}
                        onDelete={onDeleteAsset}
                        onOpenMediaPicker={() =>
                          setPickerState({
                            open: true,
                            assetId: prop.id,
                            targetSlot: "sheet",
                            title: `Select Prop Sheet for ${prop.label}`,
                          })
                        }
                        onOpenLightbox={(label, path) =>
                          setLightboxMedia({ label, path })
                        }
                        onEditWithCoDirector={onEditWithCoDirector}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        )}

        {/* Floating Bottom Readiness / Cast Ready Dock (centered over main Stage 2 workspace) */}
        {requiredPrimaryAssets.length > 0 && (
          <div className="pointer-events-none sticky bottom-6 z-40 mt-6 flex w-full justify-center">
            <AnimatePresence mode="wait">
              {isCastReady ? (
                <motion.div
                  key="cast-ready-dock"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.24, ease: "easeOut" }}
                  className="pointer-events-auto flex flex-col items-center gap-3 rounded-2xl border border-slate-700/50 bg-[#0A1020]/92 px-6 py-4 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#22C55E] text-[#070B14]">
                      <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                    </span>
                    <span className="text-[15px] font-semibold tracking-tight text-white">
                      Episode {resolvedEpisodeNumber} cast is ready
                    </span>
                  </div>

                  <motion.button
                    type="button"
                    whileHover={{ y: -1 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={async () => {
                      await savePaletteFields();
                      onAdvanceStage(3, resolvedEpisodeNumber);
                    }}
                    className="flex items-center gap-2 rounded-xl bg-white px-7 py-2.5 text-sm font-semibold text-[#090D16] shadow-[0_4px_20px_rgba(255,255,255,0.18)] transition-all hover:bg-slate-100 active:scale-[0.98]"
                  >
                    <span>Go to episodes</span>
                    <ChevronRight className="h-4 w-4" strokeWidth={2.2} />
                  </motion.button>
                </motion.div>
              ) : (
                <motion.div
                  key="cast-pending-dock"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 8 }}
                  transition={{ duration: 0.2, ease: "easeOut" }}
                  className="pointer-events-auto flex items-center gap-4 rounded-full border border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.92)] px-5 py-2.5 shadow-2xl backdrop-blur-2xl"
                >
                  <span className="text-xs text-[#cbd5e1]">
                    {batchRunning && batchProgressLabel ? (
                      <span className="inline-flex items-center gap-2 text-sky-200">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                        <span>Generating {batchProgressLabel}</span>
                      </span>
                    ) : (
                      <>
                        <strong className="font-mono text-[#f1f5f9] tabular-nums">
                          {ungeneratedPrimary.length}
                        </strong>{" "}
                        of {requiredPrimaryAssets.length} asset
                        {requiredPrimaryAssets.length === 1 ? "" : "s"} left
                        {episodeFilter !== "all" ? ` (Ep ${episodeFilter})` : ""}
                      </>
                    )}
                  </span>

                  {batchRunning ? (
                    <button
                      type="button"
                      onClick={handleCancelBatch}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-rose-400/40 bg-rose-950/60 px-4 text-xs font-semibold text-rose-100 transition-colors hover:border-rose-300/70 hover:bg-rose-900/70"
                    >
                      <X className="h-3.5 w-3.5" />
                      <span>Cancel batch</span>
                    </button>
                  ) : (
                    <motion.button
                      type="button"
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.97 }}
                      onClick={() => void handleBatchGenerateAll()}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>
                        Generate remaining ({formatUsd(batchEstCost)} est.)
                      </span>
                    </motion.button>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {/* Option B: Sync from Script Quick Checklist Modal */}
        <Dialog open={syncOpen} onOpenChange={setSyncOpen}>
          <DialogContent className="max-w-xl border border-slate-700/50 bg-[#0A1020]/96 text-[#f1f5f9] shadow-[0_20px_60px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-semibold text-white">
                <RefreshCw
                  className={cn(
                    "h-4 w-4 text-sky-400",
                    syncScanning && "animate-spin"
                  )}
                />
                <span>Sync from Script</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-[#94a3b8]">
                Restore previously deleted cards instantly or add missing
                characters, locations, and props found in your script. Existing
                assets and generated sheets are never modified.
              </DialogDescription>
            </DialogHeader>

            <div className="max-h-[58vh] space-y-5 overflow-y-auto pr-1">
              {/* Section 1: Previously Deleted (Instant Local Restore — 0s, 0 tokens) */}
              {recoverableDeleted.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                      Previously Deleted ({recoverableDeleted.length}) · Instant
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          selectedRestoreIds.size === recoverableDeleted.length
                        ) {
                          setSelectedRestoreIds(new Set());
                        } else {
                          setSelectedRestoreIds(
                            new Set(recoverableDeleted.map((d) => d.id))
                          );
                        }
                      }}
                      className="text-[11px] text-sky-300 hover:text-sky-200"
                    >
                      {selectedRestoreIds.size === recoverableDeleted.length
                        ? "Clear"
                        : "Select all"}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {recoverableDeleted.map((item) => {
                      const checked = selectedRestoreIds.has(item.id);
                      const thumbPath =
                        item.localFilePath || item.meta?.lockedFacePath;
                      const kindLabel =
                        item.entityKind === "location"
                          ? "Location"
                          : item.entityKind === "prop"
                            ? "Prop"
                            : item.entityKind === "animal"
                              ? "Creature"
                              : "Character";

                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            setSelectedRestoreIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            });
                          }}
                          className={cn(
                            "flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition-colors",
                            checked
                              ? "border-sky-400/60 bg-sky-500/10"
                              : "border-slate-700/45 bg-slate-900/50 hover:border-slate-600/70"
                          )}
                        >
                          <span
                            className={cn(
                              "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                              checked
                                ? "border-sky-400 bg-sky-400 text-[#070B14]"
                                : "border-slate-500/70 bg-transparent"
                            )}
                          >
                            {checked && (
                              <Check className="h-3 w-3" strokeWidth={3} />
                            )}
                          </span>

                          {thumbPath ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={`/api/media?path=${encodeURIComponent(thumbPath)}`}
                              alt={item.label}
                              className="h-9 w-9 shrink-0 rounded-lg border border-white/10 object-cover"
                            />
                          ) : (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-700/50 bg-[#050811] text-slate-400">
                              {item.entityKind === "location" ? (
                                <MapPin className="h-4 w-4" />
                              ) : item.entityKind === "prop" ? (
                                <Package className="h-4 w-4" />
                              ) : item.entityKind === "animal" ? (
                                <PawPrint className="h-4 w-4" />
                              ) : (
                                <User className="h-4 w-4" />
                              )}
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-xs font-semibold text-white">
                                {item.label}
                              </span>
                              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                                {kindLabel}
                              </span>
                              <span className="rounded-md border border-amber-400/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                                Previously deleted
                              </span>
                              {thumbPath && (
                                <span className="rounded-md border border-emerald-400/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">
                                  Keeps art
                                </span>
                              )}
                            </div>
                            {item.actingProfile && (
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-[#94a3b8]">
                                {item.actingProfile}
                              </p>
                            )}
                          </div>

                          <button
                            type="button"
                            title="Forget this deleted card permanently"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRestoreIds((prev) => {
                                const next = new Set(prev);
                                next.delete(item.id);
                                return next;
                              });
                              void onDismissDeletedAsset(item.id);
                            }}
                            className="shrink-0 rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Section 2: Missing from Script (LLM Diff) */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Missing from Script
                    {!syncScanning && ` (${syncMissingItems.length})`}
                  </span>
                  {syncMissingItems.length > 0 && !syncScanning && (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          selectedMissingKeys.size === syncMissingItems.length
                        ) {
                          setSelectedMissingKeys(new Set());
                        } else {
                          setSelectedMissingKeys(
                            new Set(syncMissingItems.map((i) => i.key))
                          );
                        }
                      }}
                      className="text-[11px] text-sky-300 hover:text-sky-200"
                    >
                      {selectedMissingKeys.size === syncMissingItems.length
                        ? "Clear"
                        : "Select all"}
                    </button>
                  )}
                </div>

                {syncScanning ? (
                  <div className="flex items-center gap-3 rounded-xl border border-slate-700/45 bg-slate-900/40 px-4 py-5 text-xs text-[#cbd5e1]">
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                    <div>
                      <div className="font-medium text-white">
                        Scanning manuscript &amp; Stage 1 Audit...
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#94a3b8]">
                        Checking for missing Characters, Locations, and Props.
                        {recoverableDeleted.length > 0
                          ? " You can restore any deleted card above immediately without waiting."
                          : ""}
                      </p>
                    </div>
                  </div>
                ) : syncScanError ? (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-950/25 px-4 py-3 text-xs text-rose-200">
                    {syncScanError}
                  </div>
                ) : syncMissingItems.length === 0 ? (
                  <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-950/20 px-4 py-3.5 text-xs text-emerald-200">
                    <Check className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      All characters, locations, and props from your script are
                      already in Cast &amp; Sets.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {syncMissingItems.map((item) => {
                      const checked = selectedMissingKeys.has(item.key);
                      const kindLabel =
                        item.kind === "location"
                          ? "Location"
                          : item.kind === "prop"
                            ? "Prop"
                            : item.kind === "animal"
                              ? "Creature"
                              : "Character";

                      return (
                        <div
                          key={item.key}
                          onClick={() => {
                            setSelectedMissingKeys((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.key)) next.delete(item.key);
                              else next.add(item.key);
                              return next;
                            });
                          }}
                          className={cn(
                            "flex cursor-pointer items-start gap-3 rounded-xl border p-2.5 transition-colors",
                            checked
                              ? "border-sky-400/60 bg-sky-500/10"
                              : "border-slate-700/45 bg-slate-900/50 hover:border-slate-600/70"
                          )}
                        >
                          <span
                            className={cn(
                              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
                              checked
                                ? "border-sky-400 bg-sky-400 text-[#070B14]"
                                : "border-slate-500/70 bg-transparent"
                            )}
                          >
                            {checked && (
                              <Check className="h-3 w-3" strokeWidth={3} />
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-white">
                                {item.name}
                              </span>
                              <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                                {kindLabel}
                              </span>
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-[#94a3b8]">
                              {item.summary}
                            </p>
                            {item.kind === "location" &&
                              (item.landmarkLeft || item.landmarkRight) && (
                                <p className="mt-1 line-clamp-1 text-[10px] text-sky-300/80">
                                  L: {item.landmarkLeft || "—"} · R:{" "}
                                  {item.landmarkRight || "—"}
                                </p>
                              )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-slate-700/40 pt-3">
              <Button
                variant="outline"
                size="sm"
                disabled={syncScanning || syncCommitting}
                onClick={() => void runScriptSyncScan()}
                className="h-8 text-xs"
              >
                <RefreshCw
                  className={cn("h-3.5 w-3.5", syncScanning && "animate-spin")}
                />
                Re-scan
              </Button>

              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setSyncOpen(false)}
                  className="h-8 text-xs"
                >
                  Cancel
                </Button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  disabled={totalSyncSelected === 0 || syncCommitting}
                  onClick={() => void handleCommitSync()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-4 text-xs font-semibold text-[#090D16] shadow-sm transition-all hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {syncCommitting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Add Selected
                    {totalSyncSelected > 0 ? ` (${totalSyncSelected})` : ""}
                  </span>
                </motion.button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Reusable Media Picker Modal */}
        <MediaPickerModal
          open={Boolean(pickerState?.open)}
          onClose={() => setPickerState(null)}
          title={pickerState?.title}
          projectId={project.id}
          uploads={projectMeta.uploads ?? []}
          generations={generationGallery}
          likedPaths={projectMeta.likedPaths ?? []}
          onToggleLike={handleToggleLike}
          onUploaded={() => {
            void onRefresh();
          }}
          onSelectMedia={async (mediaPath) => {
            if (!pickerState) return;
            await onMutateAsset(pickerState.assetId, {
              action: "assign_media",
              mediaPath,
              targetSlot: pickerState.targetSlot,
            });
          }}
        />

        {/* Full-View Lightbox Modal */}
        <MediaLightboxModal
          media={lightboxMedia}
          onClose={() => setLightboxMedia(null)}
        />
      </div>
    </TooltipProvider>
  );
}

/* ============================================================================
 * Human Character Card — 4-State Machine:
 * State A: Empty (`No faces yet`)
 * State B: Generating 4 Faces (4 parallel skeletons + Cancel)
 * State C: 4-Face Picker (`Pick a face` -> sapphire selection -> `Generate main sheet`)
 * State D: Locked Face + 3-Slot Horizontal Layout (`Face` | `Main Sheet` | `+ Additional Looks`)
 * ========================================================================== */
function HumanCharacterCard({
  asset,
  meta,
  variants,
  episodeLabel,
  singleSheetCostUsd,
  fourFacesCostUsd,
  providerLabel,
  isGenerating,
  onSetGenerating,
  onMutate,
  onConfirmBatch,
  onNotify,
  onRefresh,
  onCreateVariant,
  onDelete,
  onOpenMediaPicker,
  onOpenLightbox,
  onEditWithCoDirector,
}: {
  asset: AssetRow;
  meta?: AssetV2Meta;
  variants: AssetRow[];
  episodeLabel: string;
  singleSheetCostUsd: number;
  fourFacesCostUsd: number;
  providerLabel: string;
  isGenerating: boolean;
  onSetGenerating: (active: boolean) => void;
  onMutate: Stage2AssetsProps["onMutateAsset"];
  onConfirmBatch: Stage2AssetsProps["onConfirmBatch"];
  onNotify: Stage2AssetsProps["onNotify"];
  onRefresh: () => Promise<void>;
  onCreateVariant: (label: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpenMediaPicker: (targetSlot: "face" | "sheet") => void;
  onOpenLightbox: (label: string, path: string) => void;
  onEditWithCoDirector: (att: CoDirectorAttachment) => void;
}) {
  const [generatingFaces, setGeneratingFaces] = React.useState(false);
  const [streamingSlots, setStreamingSlots] = React.useState<
    (string | null)[]
  >([null, null, null, null]);
  const [slotErrors, setSlotErrors] = React.useState<(string | null)[]>([
    null,
    null,
    null,
    null,
  ]);
  const [generatingSheet, setGeneratingSheet] = React.useState(false);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [actingDrawerOpen, setActingDrawerOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [addingLook, setAddingLook] = React.useState(false);
  const [newLookName, setNewLookName] = React.useState("");
  const [promptDraft, setPromptDraft] = React.useState(asset.imagePrompt || "");
  const [bioDraft, setBioDraft] = React.useState(asset.actingProfile || "");
  const [voiceDraft, setVoiceDraft] = React.useState(asset.lockedVoice || "");

  const parsedActingProfile = React.useMemo<CharacterActingProfile>(() => {
    const parsed = parseActingProfileJson(asset.actingProfileJson);
    if (parsed) return parsed;
    return {
      source: "inferred",
      baselineMask:
        "Composed, grounded posture with steady eye tracking and measured physical tempo.",
      tacticUnderPressure:
        "Holds ground quietly, lowers volume instead of shouting, and locks gaze under pressure.",
      crackPoint:
        "A brief sharp breath and subtle jaw tightening before looking momentarily away.",
      optionalTells: [],
    };
  }, [asset.actingProfileJson]);

  const [profileSource, setProfileSource] =
    React.useState<CharacterActingProfile["source"]>(
      parsedActingProfile.source
    );
  const [baselineMaskDraft, setBaselineMaskDraft] = React.useState(
    parsedActingProfile.baselineMask
  );
  const [tacticDraft, setTacticDraft] = React.useState(
    parsedActingProfile.tacticUnderPressure
  );
  const [crackPointDraft, setCrackPointDraft] = React.useState(
    parsedActingProfile.crackPoint
  );
  const [optionalTellsDraft, setOptionalTellsDraft] = React.useState(
    parsedActingProfile.optionalTells.join("\n")
  );

  const cancelRef = React.useRef(false);

  React.useEffect(() => {
    setPromptDraft(asset.imagePrompt || "");
    setBioDraft(asset.actingProfile || "");
    setVoiceDraft(asset.lockedVoice || "");
    setProfileSource(parsedActingProfile.source);
    setBaselineMaskDraft(parsedActingProfile.baselineMask);
    setTacticDraft(parsedActingProfile.tacticUnderPressure);
    setCrackPointDraft(parsedActingProfile.crackPoint);
    setOptionalTellsDraft(parsedActingProfile.optionalTells.join("\n"));
  }, [
    asset.imagePrompt,
    asset.actingProfile,
    asset.lockedVoice,
    parsedActingProfile,
  ]);

  const persistActingProfileEdits = async (
    overrides?: Partial<{
      baselineMask: string;
      tacticUnderPressure: string;
      crackPoint: string;
      optionalTellsText: string;
    }>
  ) => {
    const nextBaseline = (
      overrides?.baselineMask ?? baselineMaskDraft
    ).trim();
    const nextTactic = (
      overrides?.tacticUnderPressure ?? tacticDraft
    ).trim();
    const nextCrack = (overrides?.crackPoint ?? crackPointDraft).trim();
    const tellsText = overrides?.optionalTellsText ?? optionalTellsDraft;
    const nextTells = tellsText
      .split(/\r?\n/)
      .map((t) => t.trim())
      .filter(Boolean);

    const isUnchanged =
      nextBaseline === parsedActingProfile.baselineMask &&
      nextTactic === parsedActingProfile.tacticUnderPressure &&
      nextCrack === parsedActingProfile.crackPoint &&
      nextTells.join("\n") === parsedActingProfile.optionalTells.join("\n");

    if (isUnchanged) return;

    const nextPayload: CharacterActingProfile = {
      source: "user_edited",
      baselineMask: nextBaseline,
      tacticUnderPressure: nextTactic,
      crackPoint: nextCrack,
      optionalTells: nextTells,
    };
    setProfileSource("user_edited");
    await onMutate(asset.id, {
      actingProfileJson: JSON.stringify(nextPayload),
    });
  };

  const faceCandidates = meta?.faceCandidates ?? [];
  const selectedFace =
    meta?.selectedFaceCandidate ?? faceCandidates[0] ?? null;
  const lockedFace = meta?.lockedFacePath ?? null;
  const historyPaths = meta?.historyPaths ?? [];

  const statusText = asset.localFilePath
    ? "Ready"
    : lockedFace
      ? "No sheets yet"
      : faceCandidates.length > 0
        ? "Pick a face"
        : "No faces yet";

  const handleGenerate4Faces = async () => {
    await onConfirmBatch(
      {
        title: `Generate 4 Face Options: ${asset.label}`,
        estimatedCostUsd: fourFacesCostUsd,
        providerLabel: `${providerLabel} · 4× Portrait Batch`,
      },
      async () => {
        cancelRef.current = false;
        setStreamingSlots([null, null, null, null]);
        setSlotErrors([null, null, null, null]);
        setGeneratingFaces(true);
        onSetGenerating(true);

        try {
          await Promise.all(
            [0, 1, 2, 3].map(async (slotIndex) => {
              try {
                const res = await fetch("/api/assets", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    id: asset.id,
                    action: "generate_face_slot",
                    slotIndex,
                  }),
                });
                if (!res.ok) {
                  const payload = (await res
                    .json()
                    .catch(() => ({}))) as { error?: string };
                  if (!cancelRef.current) {
                    setSlotErrors((prev) => {
                      const next = [...prev];
                      next[slotIndex] =
                        payload.error || `Slot ${slotIndex + 1} failed (${res.status})`;
                      return next;
                    });
                  }
                  return;
                }
                const data = (await res.json()) as { facePath?: string };
                if (!cancelRef.current && data.facePath) {
                  setStreamingSlots((prev) => {
                    const next = [...prev];
                    next[slotIndex] = data.facePath!;
                    return next;
                  });
                }
              } catch (err) {
                if (!cancelRef.current) {
                  setSlotErrors((prev) => {
                    const next = [...prev];
                    next[slotIndex] =
                      err instanceof Error ? err.message : "Network error";
                    return next;
                  });
                }
              }
            })
          );
          if (!cancelRef.current) {
            await onRefresh();
          }
        } finally {
          if (!cancelRef.current) {
            setGeneratingFaces(false);
            onSetGenerating(false);
          }
        }
      }
    );
  };

  const handleGenerateMainSheet = async () => {
    const faceToUse = lockedFace || selectedFace || undefined;
    await onConfirmBatch(
      {
        title: `Generate Main Sheet: ${asset.label}`,
        estimatedCostUsd: singleSheetCostUsd,
        providerLabel: `${providerLabel} · 3-View Reference Sheet`,
      },
      async () => {
        setGeneratingSheet(true);
        onSetGenerating(true);
        try {
          const res = await fetch("/api/assets", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: asset.id,
              action: "generate",
              facePath: faceToUse,
            }),
          });
          if (res.ok) {
            await onRefresh();
          } else {
            const payload = (await res
              .json()
              .catch(() => ({}))) as { error?: string };
            onNotify(
              `${asset.label} sheet failed: ${payload.error || `HTTP ${res.status}`}`
            );
          }
        } finally {
          setGeneratingSheet(false);
          onSetGenerating(false);
        }
      }
    );
  };

  return (
    <motion.div
      id={`asset-card-${asset.id}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-[rgba(148,179,224,0.15)] bg-[#0b1120] p-5 space-y-4"
    >
      {/* Card Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[rgba(148,179,224,0.2)] bg-[#050811]">
            {lockedFace ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/media?path=${encodeURIComponent(lockedFace)}`}
                alt={asset.label}
                className="h-full w-full object-cover"
              />
            ) : isGenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
            ) : (
              <User className="h-4 w-4 text-blue-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-[#f1f5f9]">
                {asset.label}
              </span>
              {asset.roleTier === "lead" && (
                <span className="rounded-full border border-slate-700/60 bg-slate-900/75 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                  Lead
                </span>
              )}
              <Badge
                variant={
                  statusText === "Ready"
                    ? "emerald"
                    : statusText === "Pick a face"
                      ? "sapphire"
                      : "outline"
                }
              >
                {statusText}
              </Badge>
            </div>
            {asset.actingProfile && (
              <p className="mt-0.5 line-clamp-1 text-xs text-[#94a3b8]">
                {asset.actingProfile}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onDelete(asset.id)}
          className="rounded-lg p-1.5 text-[#94a3b8] hover:bg-rose-500/15 hover:text-rose-300"
          title="Delete character"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* STATE B: Generating 4 Parallel Skeleton Cards */}
      {generatingFaces ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-blue-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Generating 4 face options for {asset.label}...
            </span>
            <button
              type="button"
              onClick={() => {
                cancelRef.current = true;
                setGeneratingFaces(false);
                onSetGenerating(false);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-[rgba(148,179,224,0.2)] px-3 py-1 text-xs text-[#cbd5e1] hover:border-rose-400/40 hover:text-rose-200"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
          </div>
          <div className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
            {[0, 1, 2, 3].map((slotIdx) => {
              const streamPath = streamingSlots[slotIdx];
              const slotErr = slotErrors[slotIdx];
              return streamPath ? (
                <div
                  key={slotIdx}
                  className="relative aspect-[3/4] overflow-hidden rounded-xl border border-[rgba(147,197,253,0.45)] bg-[#050811]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?path=${encodeURIComponent(streamPath)}`}
                    alt={`Face option ${slotIdx + 1}`}
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-medium text-[#34d399] backdrop-blur-md">
                    Ready {slotIdx + 1}/4
                  </span>
                </div>
              ) : slotErr ? (
                <div
                  key={slotIdx}
                  className="flex aspect-[3/4] flex-col items-center justify-center rounded-xl border border-rose-500/35 bg-rose-950/30 p-3 text-center"
                >
                  <span className="text-[11px] font-medium text-rose-200">
                    Slot {slotIdx + 1} failed
                  </span>
                  <span className="mt-1 line-clamp-3 text-[10px] text-rose-300/80">
                    {slotErr}
                  </span>
                </div>
              ) : (
                <div
                  key={slotIdx}
                  className="flex aspect-[3/4] animate-pulse flex-col items-center justify-center rounded-xl border border-[rgba(147,197,253,0.2)] bg-[#050811]/90"
                >
                  <Loader2 className="h-5 w-5 animate-spin text-blue-400/70" />
                  <span className="mt-2 text-[11px] text-[#94a3b8]">
                    Generating {slotIdx + 1}/4
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : lockedFace || asset.localFilePath ? (
        /* STATE D: Shrink-wrapped horizontal media rail (`Face` | `Main Sheet` | `+ Additional Looks`) */
        <div className="flex items-start gap-3 overflow-x-auto pb-1">
          {/* Slot 1: Left (`Face`) — shrink-wrapped to exact native ratio */}
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            {lockedFace ? (
              <div className="group relative inline-flex h-[240px] w-fit shrink-0 overflow-hidden rounded-xl border border-slate-700/50 bg-transparent sm:h-[260px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/media?path=${encodeURIComponent(lockedFace)}`}
                  alt={`${asset.label} Face`}
                  className="block h-full w-auto max-w-full object-cover"
                />

                {/* 3 Stacked Top-Right Circular Hover Icons anchored to actual image corner */}
                <div className="absolute right-2 top-2 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenLightbox(`${asset.label} — Face`, lockedFace)
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Full view</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <a
                        href={`/api/media?path=${encodeURIComponent(lockedFace)}`}
                        download={`${asset.label}-face.png`}
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Download {asset.label}
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() =>
                          onEditWithCoDirector({
                            assetId: asset.id,
                            label: `${asset.label} (Face)`,
                            path: lockedFace,
                          })
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Bot className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Edit with Co-Director
                    </TooltipContent>
                  </Tooltip>
                </div>

                {/* Bottom `Change` Pill */}
                <div className="absolute inset-x-0 bottom-2 flex justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => {
                      if (faceCandidates.length > 0) {
                        void onMutate(asset.id, { action: "unlock_face" });
                      } else {
                        onOpenMediaPicker("face");
                      }
                    }}
                    className="rounded-full border border-white/15 bg-slate-950/75 px-3 py-1 text-[11px] font-medium text-[#f1f5f9] backdrop-blur-md hover:border-blue-300/60"
                  >
                    Change
                  </button>
                </div>
              </div>
            ) : (
              <div className="relative flex aspect-[3/4] h-[240px] shrink-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border border-dashed border-slate-700/50 bg-[#050811]/70 p-3 text-center sm:h-[260px]">
                <User className="h-6 w-6 text-[#94a3b8]/60" />
                <span className="text-[11px] text-[#94a3b8]">No face locked</span>
                <button
                  type="button"
                  onClick={() => void handleGenerate4Faces()}
                  className="rounded-full bg-[#e2e8f0] px-2.5 py-1 text-[10px] font-semibold text-[#050811] hover:bg-white"
                >
                  Cast ({formatUsd(fourFacesCostUsd)})
                </button>
                <button
                  type="button"
                  onClick={() => onOpenMediaPicker("face")}
                  className="rounded-full border border-[rgba(148,179,224,0.24)] px-2.5 py-0.5 text-[10px] text-[#cbd5e1] hover:border-blue-300/50"
                >
                  Upload
                </button>

                {(isGenerating || generatingSheet) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                    <span className="text-[11px] font-medium text-blue-200">
                      Generating...
                    </span>
                  </div>
                )}
              </div>
            )}
            <span className="text-[11px] font-medium text-[#cbd5e1]">Face</span>
          </div>

          {/* Slot 2: Middle (`Main Sheet`) — shrink-wrapped to exact native ratio */}
          <div className="flex shrink-0 flex-col items-center gap-1.5">
            {asset.localFilePath ? (
              <div className="group relative inline-flex h-[240px] w-fit shrink-0 overflow-hidden rounded-xl border border-slate-700/50 bg-transparent sm:h-[260px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                  alt={`Sheet ${asset.label}`}
                  className="block h-full w-auto max-w-full object-cover"
                />

                <div
                  className={cn(
                    "absolute right-2 top-2 flex flex-col gap-1.5 transition-opacity duration-150",
                    generatingSheet
                      ? "opacity-100"
                      : "opacity-0 group-hover:opacity-100"
                  )}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenLightbox(
                            `Sheet ${asset.label}`,
                            asset.localFilePath!
                          )
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Maximize2 className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Full view</TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <a
                        href={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                        download={`${asset.label}-sheet.png`}
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </a>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Download {asset.label}
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        onClick={() =>
                          onEditWithCoDirector({
                            assetId: asset.id,
                            label: `Sheet ${asset.label}`,
                            path: asset.localFilePath!,
                          })
                        }
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Bot className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Edit with Co-Director
                    </TooltipContent>
                  </Tooltip>

                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        disabled={generatingSheet || isGenerating}
                        onClick={() => void handleGenerateMainSheet()}
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <RefreshCw
                          className={cn(
                            "h-3.5 w-3.5",
                            generatingSheet && "animate-spin text-blue-300"
                          )}
                        />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Regenerate sheet · {formatUsd(singleSheetCostUsd)}
                    </TooltipContent>
                  </Tooltip>
                </div>

                {(isGenerating || generatingSheet) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                    <span className="text-xs font-medium text-blue-200">
                      Regenerating sheet...
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="group relative flex aspect-[16/9] h-[240px] shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-700/50 bg-[#050811]/70 p-4 text-center sm:h-[260px]">
                <div className="flex h-9 w-9 items-center justify-center rounded-full border border-slate-700/60 bg-slate-900/70">
                  <User className="h-4 w-4 text-slate-400" />
                </div>
                <span className="mt-2 text-[11px] text-[#94a3b8]">
                  16:9 headless character sheet
                </span>

                {/* Quiet when unhovered; reveals Generate & Upload directly on hover */}
                <div className="mt-3 flex items-center gap-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    disabled={generatingSheet}
                    onClick={() => void handleGenerateMainSheet()}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-3 text-[11px] font-semibold text-[#050811] hover:bg-white"
                  >
                    {generatingSheet ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>Generate ({formatUsd(singleSheetCostUsd)})</span>
                  </motion.button>

                  <button
                    type="button"
                    onClick={() => onOpenMediaPicker("sheet")}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-[rgba(148,179,224,0.24)] bg-[#0b1120] px-3 text-[11px] text-[#e2e8f0] hover:border-[rgba(147,197,253,0.5)]"
                  >
                    <Upload className="h-3 w-3" />
                    <span>Upload</span>
                  </button>
                </div>

                {(isGenerating || generatingSheet) && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                    <span className="text-xs font-medium text-blue-200">
                      Generating Main Sheet...
                    </span>
                  </div>
                )}
              </div>
            )}
            <span className="truncate text-[11px] text-[#94a3b8]">
              <strong className="font-medium text-[#e2e8f0]">Sheet</strong>{" "}
              {asset.label} {episodeLabel}
            </span>
          </div>

          {/* Slot 3: Right (`+ Additional Looks`) — fixed 180px beside image */}
          <div className="flex w-[180px] shrink-0 flex-col gap-2">
            {variants.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/70 px-3 py-1.5 text-xs"
              >
                <span className="truncate text-[#e2e8f0]">
                  {v.label.replace(`${asset.label} — `, "")}
                </span>
                <button
                  type="button"
                  onClick={() => void onDelete(v.id)}
                  className="text-[#94a3b8] hover:text-rose-300"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}

            {addingLook ? (
              <div className="flex h-[240px] w-[180px] shrink-0 flex-col justify-center gap-2 rounded-xl border border-dashed border-[rgba(147,197,253,0.45)] bg-[rgba(24,39,72,0.3)] p-3 sm:h-[260px]">
                <Input
                  value={newLookName}
                  onChange={(e) => setNewLookName(e.target.value)}
                  placeholder="e.g., Rain-Soaked Coat"
                  className="h-7 text-xs"
                  autoFocus
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingLook(false)}
                    className="px-2 py-1 text-[11px] text-[#94a3b8]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!newLookName.trim()) return;
                      await onCreateVariant(newLookName.trim());
                      setNewLookName("");
                      setAddingLook(false);
                    }}
                    className="rounded-md bg-[#e2e8f0] px-2.5 py-1 text-[11px] font-semibold text-[#050811]"
                  >
                    Add Look
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingLook(true)}
                className="flex h-[240px] w-[180px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[rgba(148,179,224,0.22)] bg-[rgba(24,39,72,0.2)] p-3 text-center text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.5)] hover:bg-[rgba(24,39,72,0.38)] hover:text-[#f1f5f9] sm:h-[260px]"
              >
                <Plus className="h-5 w-5 text-blue-300" />
                <span className="text-xs font-medium">Additional Looks</span>
                <span className="text-[10px] opacity-75">
                  Alternate outfits or states
                </span>
              </button>
            )}
          </div>
        </div>
      ) : faceCandidates.length > 0 ? (
        /* STATE C: 4-Face Picker (`Pick a face`, 3:4 portraits) */
        <div className="space-y-3.5">
          <div className="grid max-w-3xl grid-cols-2 gap-3 sm:grid-cols-4">
            {faceCandidates.map((fp, idx) => {
              const isSelected = selectedFace === fp;
              return (
                <motion.div
                  key={fp}
                  whileHover={{ y: -2 }}
                  onClick={() =>
                    void onMutate(asset.id, {
                      action: "select_face",
                      facePath: fp,
                    })
                  }
                  className={cn(
                    "group relative aspect-[3/4] cursor-pointer overflow-hidden rounded-xl border-2 transition-all",
                    isSelected
                      ? "border-[#60a5fa] shadow-[0_0_24px_rgba(96,165,250,0.28)]"
                      : "border-[rgba(148,179,224,0.16)] hover:border-[rgba(147,197,253,0.45)]"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?path=${encodeURIComponent(fp)}`}
                    alt={`Face option ${idx + 1}`}
                    className="h-full w-full object-cover"
                  />

                  {isSelected && (
                    <span className="absolute left-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full bg-blue-500 text-white shadow">
                      <Check className="h-3.5 w-3.5" />
                    </span>
                  )}

                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute right-2 top-2 flex flex-col gap-1 opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onOpenLightbox(
                          `${asset.label} — Option ${idx + 1}`,
                          fp
                        )
                      }
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white"
                      title="Full view"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                </motion.div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              disabled={!selectedFace || generatingSheet}
              onClick={() => void handleGenerateMainSheet()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white disabled:opacity-50"
            >
              {generatingSheet ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>
                Generate main sheet ({formatUsd(singleSheetCostUsd)})
              </span>
            </motion.button>

            {selectedFace && (
              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={() =>
                  void onMutate(asset.id, {
                    action: "lock_face",
                    facePath: selectedFace,
                  })
                }
              >
                <Check className="h-3.5 w-3.5 text-[#34d399]" />
                Use selected face
              </Button>
            )}

            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => void handleGenerate4Faces()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Regenerate ({formatUsd(fourFacesCostUsd)})
            </Button>

            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => onOpenMediaPicker("face")}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </Button>
          </div>
        </div>
      ) : isGenerating ? (
        /* STATE A (Generating via Batch): Clear pulsing spinner directly on the card */
        <div className="flex flex-col items-center justify-center rounded-xl border border-[rgba(147,197,253,0.35)] bg-[#050811]/85 px-6 py-12 text-center animate-pulse">
          <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
          <span className="mt-3 text-xs font-semibold text-blue-200">
            Generating 4 face options for {asset.label}...
          </span>
          <span className="mt-1 text-[11px] text-[#94a3b8]">
            {providerLabel} · Live-action casting portraits
          </span>
        </div>
      ) : (
        /* STATE A: Empty (`No faces yet`) */
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[rgba(148,179,224,0.18)] bg-[#050811]/70 px-6 py-9 text-center">
          <User className="h-7 w-7 text-[#94a3b8]/50" />
          <span className="mt-2 text-xs font-medium text-[#cbd5e1]">
            No faces yet
          </span>
          <span className="mt-0.5 text-[11px] text-[#94a3b8]">
            Generate 4 portrait candidates to cast {asset.label} before building
            their 3-view sheet
          </span>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => void handleGenerate4Faces()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Generate faces ({formatUsd(fourFacesCostUsd)})</span>
            </motion.button>

            <Button
              variant="outline"
              size="sm"
              className="rounded-full"
              onClick={() => onOpenMediaPicker("face")}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload
            </Button>
          </div>
        </div>
      )}

      {/* Footer Actions (`Generate`/`Upload` when in 3-slot mode + `Edit manually` | `History` | `Edit with Co-Director`) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[rgba(148,179,224,0.1)] pt-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-[#94a3b8]">
          <button
            type="button"
            onClick={() => setManualOpen((v) => !v)}
            className="inline-flex items-center gap-1 hover:text-[#f1f5f9]"
          >
            <Edit3 className="h-3 w-3" />
            <span>Edit manually</span>
          </button>

          <button
            type="button"
            onClick={() => setActingDrawerOpen((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1 transition-colors",
              actingDrawerOpen
                ? "text-sky-300"
                : "text-[#94a3b8] hover:text-[#f1f5f9]"
            )}
          >
            <span>Voice &amp; Acting Profile</span>
            <ChevronDown
              className={cn(
                "h-3 w-3 transition-transform duration-150",
                actingDrawerOpen && "rotate-180"
              )}
            />
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className="inline-flex items-center gap-1 hover:text-[#f1f5f9]"
          >
            <History className="h-3 w-3" />
            <span>History ({historyPaths.length})</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onEditWithCoDirector({
                assetId: asset.id,
                label: asset.label,
                path:
                  asset.localFilePath ||
                  lockedFace ||
                  selectedFace ||
                  "unrendered",
              })
            }
            className="inline-flex items-center gap-1 text-blue-300 hover:text-blue-200"
          >
            <Bot className="h-3 w-3" />
            <span>Edit with Co-Director</span>
          </button>
        </div>

        {lockedFace && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={() => onOpenMediaPicker("sheet")}
            >
              <Upload className="h-3 w-3" />
              Upload Sheet
            </Button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={generatingSheet}
              onClick={() => void handleGenerateMainSheet()}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#e2e8f0] px-3 text-[11px] font-semibold text-[#050811] hover:bg-white disabled:opacity-50"
            >
              {generatingSheet ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3" />
              )}
              <span>Generate ({formatUsd(singleSheetCostUsd)})</span>
            </motion.button>
          </div>
        )}
      </div>

      {/* Collapsible Layer 1: Voice & Acting Profile Drawer (Stage 3 Video Direction Only) */}
      <AnimatePresence initial={false}>
        {actingDrawerOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="space-y-3 rounded-xl border border-slate-700/45 bg-[#050811]/85 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#f1f5f9]">
                    Voice &amp; Acting Profile
                  </span>
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-medium",
                      profileSource === "script_extracted"
                        ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
                        : profileSource === "user_edited"
                          ? "border-sky-400/30 bg-sky-500/10 text-sky-200"
                          : "border-slate-700/60 bg-slate-900/80 text-slate-400"
                    )}
                  >
                    {profileSource === "script_extracted"
                      ? "From script"
                      : profileSource === "user_edited"
                        ? "Edited"
                        : "Inferred"}
                  </span>
                </div>
                <span className="text-[10px] text-slate-500">
                  Stage 3 video direction only · never sent to Stage 2 image prompts
                </span>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-300">
                  Locked Voice Anchor
                </label>
                <Input
                  value={voiceDraft}
                  onChange={(e) => setVoiceDraft(e.target.value)}
                  onBlur={() =>
                    void onMutate(asset.id, { lockedVoice: voiceDraft })
                  }
                  placeholder="Permanent vocal timbre, register, pacing, and stress shift..."
                  className="h-8 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    Baseline Mask (Wardrobe-Agnostic)
                  </label>
                  <Textarea
                    value={baselineMaskDraft}
                    onChange={(e) => setBaselineMaskDraft(e.target.value)}
                    onBlur={() => void persistActingProfileEdits()}
                    rows={2}
                    spellCheck={false}
                    placeholder="Default posture, eye contact, and physical tempo..."
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    Tactic Under Pressure
                  </label>
                  <Textarea
                    value={tacticDraft}
                    onChange={(e) => setTacticDraft(e.target.value)}
                    onBlur={() => void persistActingProfileEdits()}
                    rows={2}
                    spellCheck={false}
                    placeholder="How they push back, deflect, or control a confrontation..."
                    className="text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    Crack Point
                  </label>
                  <Textarea
                    value={crackPointDraft}
                    onChange={(e) => setCrackPointDraft(e.target.value)}
                    onBlur={() => void persistActingProfileEdits()}
                    rows={2}
                    spellCheck={false}
                    placeholder="Subtle physical shift revealing composure slipping..."
                    className="text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    Optional Tells (One per line · max 1x/episode)
                  </label>
                  <Textarea
                    value={optionalTellsDraft}
                    onChange={(e) => setOptionalTellsDraft(e.target.value)}
                    onBlur={() => void persistActingProfileEdits()}
                    rows={2}
                    spellCheck={false}
                    placeholder="Conditional micro-habit (only used when scene & wardrobe allow)..."
                    className="text-xs"
                  />
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Collapsible Manual Visual Prompt Inspector (separated from Story Bio / Notes) */}
      {manualOpen && (
        <div className="space-y-3 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/75 p-3.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#e2e8f0]">
              Clean Visual Prompt (Camera-Visible Only)
            </label>
            <Textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              onBlur={() =>
                void onMutate(asset.id, { imagePrompt: promptDraft })
              }
              rows={3}
              spellCheck={false}
              placeholder="Pure physical appearance, clothing, materials, and condition (no lore, names, or hex codes)..."
              className="font-mono text-xs"
            />
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Physical Summary Subtitle (Card Header)
              </label>
              <Input
                value={bioDraft}
                onChange={(e) => setBioDraft(e.target.value)}
                onBlur={() =>
                  void onMutate(asset.id, { actingProfile: bioDraft })
                }
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Locked Voice Anchor (Stage 3 Only)
              </label>
              <Input
                value={voiceDraft}
                onChange={(e) => setVoiceDraft(e.target.value)}
                onBlur={() =>
                  void onMutate(asset.id, { lockedVoice: voiceDraft })
                }
                className="font-mono text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 border-t border-slate-800/70 pt-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Baseline Mask (Stage 3 Acting Profile)
              </label>
              <Input
                value={baselineMaskDraft}
                onChange={(e) => setBaselineMaskDraft(e.target.value)}
                onBlur={() => void persistActingProfileEdits()}
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Tactic Under Pressure
              </label>
              <Input
                value={tacticDraft}
                onChange={(e) => setTacticDraft(e.target.value)}
                onBlur={() => void persistActingProfileEdits()}
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Crack Point
              </label>
              <Input
                value={crackPointDraft}
                onChange={(e) => setCrackPointDraft(e.target.value)}
                onBlur={() => void persistActingProfileEdits()}
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Optional Tells (One per line)
              </label>
              <Textarea
                value={optionalTellsDraft}
                onChange={(e) => setOptionalTellsDraft(e.target.value)}
                onBlur={() => void persistActingProfileEdits()}
                rows={1}
                className="text-xs"
              />
            </div>
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/75 p-3">
          {historyPaths.length === 0 ? (
            <span className="text-[11px] text-[#94a3b8]">
              No renders in history yet.
            </span>
          ) : (
            <div className="flex flex-wrap gap-2">
              {historyPaths.map((hp, i) => (
                <button
                  key={`${hp}-${i}`}
                  type="button"
                  onClick={() =>
                    onOpenLightbox(`${asset.label} History #${i + 1}`, hp)
                  }
                  className="h-14 w-14 overflow-hidden rounded-lg border border-[rgba(148,179,224,0.2)]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?path=${encodeURIComponent(hp)}`}
                    alt="History"
                    className="h-full w-full object-cover"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}

/* ============================================================================
 * 2-Slot Horizontal Card for Animals/Creatures, Asymmetric Locations, and Props
 * ========================================================================== */
function TwoSlotEntityCard({
  asset,
  variants,
  kind,
  singleCostUsd,
  providerLabel,
  isGenerating,
  generatingIds = [],
  onSetGenerating,
  onSetAssetIdGenerating,
  onMutate,
  onCreateVariant,
  onDelete,
  onOpenMediaPicker,
  onOpenLightbox,
  onEditWithCoDirector,
}: {
  asset: AssetRow;
  meta?: AssetV2Meta;
  variants: AssetRow[];
  kind: "animal" | "location" | "prop";
  singleCostUsd: number;
  providerLabel: string;
  isGenerating: boolean;
  generatingIds?: string[];
  onSetGenerating: (active: boolean) => void;
  onSetAssetIdGenerating?: (id: string, active: boolean) => void;
  onMutate: Stage2AssetsProps["onMutateAsset"];
  onCreateVariant: (label: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpenMediaPicker: () => void;
  onOpenLightbox: (label: string, path: string) => void;
  onEditWithCoDirector: (att: CoDirectorAttachment) => void;
}) {
  const [landmarkLeft, setLandmarkLeft] = React.useState(
    asset.landmarkLeft || ""
  );
  const [landmarkRight, setLandmarkRight] = React.useState(
    asset.landmarkRight || ""
  );
  const [manualOpen, setManualOpen] = React.useState(false);
  const [promptDraft, setPromptDraft] = React.useState(asset.imagePrompt || "");
  const [bioDraft, setBioDraft] = React.useState(asset.actingProfile || "");
  const [addingVariant, setAddingVariant] = React.useState(false);
  const [variantName, setVariantName] = React.useState("");

  React.useEffect(() => {
    setLandmarkLeft(asset.landmarkLeft || "");
    setLandmarkRight(asset.landmarkRight || "");
    setPromptDraft(asset.imagePrompt || "");
    setBioDraft(asset.actingProfile || "");
  }, [asset.landmarkLeft, asset.landmarkRight, asset.imagePrompt, asset.actingProfile]);

  const handleGenerate = async () => {
    onSetGenerating(true);
    try {
      await onMutate(
        asset.id,
        {
          landmarkLeft: kind === "location" ? landmarkLeft : asset.landmarkLeft,
          landmarkRight:
            kind === "location" ? landmarkRight : asset.landmarkRight,
          action: "generate",
        },
        {
          title: `Generate ${kind === "location" ? "Location Plate" : "Reference Sheet"}: ${asset.label}`,
          estimatedCostUsd: singleCostUsd,
          providerLabel: `${providerLabel} · Reference Render`,
        }
      );
    } finally {
      onSetGenerating(false);
    }
  };

  const Icon =
    kind === "location" ? MapPin : kind === "animal" ? PawPrint : Package;

  return (
    <motion.div
      id={`asset-card-${asset.id}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      className="rounded-2xl border border-[rgba(148,179,224,0.15)] bg-[#0b1120] p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[rgba(148,179,224,0.2)] bg-[#050811]">
            {isGenerating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
            ) : (
              <Icon className="h-4 w-4 text-sky-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-[#f1f5f9]">
                {asset.label}
              </span>
              {asset.roleTier === "lead" && (
                <span className="rounded-full border border-slate-700/60 bg-slate-900/75 px-2 py-0.5 text-[10px] font-medium text-slate-400">
                  Lead
                </span>
              )}
              <Badge variant={asset.localFilePath ? "emerald" : "outline"}>
                {asset.localFilePath ? "Ready" : "No plate yet"}
              </Badge>
            </div>
            {asset.actingProfile && (
              <p className="mt-0.5 line-clamp-1 text-xs text-[#94a3b8]">
                {asset.actingProfile}
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onDelete(asset.id)}
          className="rounded-lg p-1.5 text-[#94a3b8] hover:bg-rose-500/15 hover:text-rose-300"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Asymmetric Left / Right Landmarks for Locations (responsive 2-col grid, zero overflow) */}
      {kind === "location" && (
        <div className="grid w-full min-w-0 grid-cols-1 gap-3 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/65 p-3 md:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <label className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              <ArrowLeftRight className="h-3 w-3 shrink-0" />
              <span>Left Landmark</span>
            </label>
            <Input
              value={landmarkLeft}
              onChange={(e) => setLandmarkLeft(e.target.value)}
              onBlur={() => void onMutate(asset.id, { landmarkLeft })}
              placeholder="Camera-left architectural anchor..."
              className="h-8 w-full min-w-0 text-xs"
            />
          </div>
          <div className="min-w-0 space-y-1">
            <label className="block text-[10px] font-semibold uppercase tracking-wider text-blue-200">
              Right Landmark
            </label>
            <Input
              value={landmarkRight}
              onChange={(e) => setLandmarkRight(e.target.value)}
              onBlur={() => void onMutate(asset.id, { landmarkRight })}
              placeholder="Opposing camera-right landmark..."
              className="h-8 w-full min-w-0 text-xs"
            />
          </div>
        </div>
      )}

      {/* Shrink-Wrapped Horizontal Media Rail: Primary Plate/Sheet + Rendered Variants + `+ Variant/State` */}
      <div className="flex items-stretch gap-3 overflow-x-auto pb-1">
        {asset.localFilePath ? (
          <div className="group relative inline-flex h-[240px] w-fit shrink-0 overflow-hidden rounded-xl border border-slate-700/50 bg-transparent sm:h-[260px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
              alt={asset.label}
              className="block h-full w-auto max-w-full object-cover"
            />
            <div className="absolute right-2 top-2 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <button
                type="button"
                onClick={() =>
                  onOpenLightbox(asset.label, asset.localFilePath!)
                }
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-white backdrop-blur-md hover:bg-blue-500/40"
                title="Full view"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <a
                href={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                download={`${asset.label}.png`}
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-white backdrop-blur-md hover:bg-blue-500/40"
                title={`Download ${asset.label}`}
              >
                <Download className="h-3.5 w-3.5" />
              </a>
              <button
                type="button"
                onClick={() =>
                  onEditWithCoDirector({
                    assetId: asset.id,
                    label: asset.label,
                    path: asset.localFilePath!,
                  })
                }
                className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-white backdrop-blur-md hover:bg-blue-500/40"
                title="Edit with Co-Director"
              >
                <Bot className="h-3.5 w-3.5" />
              </button>
            </div>

            {isGenerating && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span className="text-xs font-medium text-blue-200">
                  Generating {kind === "location" ? "16:9 Location Plate" : "Sheet"}...
                </span>
              </div>
            )}
          </div>
        ) : (
          <div
            className={cn(
              "relative flex h-[240px] shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border border-dashed border-slate-700/50 bg-[#050811]/70 p-5 text-center sm:h-[260px]",
              kind === "prop" ? "aspect-[4/3]" : "aspect-video"
            )}
          >
            <ImageIcon className="h-5 w-5 text-[#94a3b8]/50" />
            <span className="mt-1.5 text-xs font-medium text-[#cbd5e1]">
              {kind === "location"
                ? "16:9 master location plate"
                : kind === "prop"
                  ? "Prop photo (1–2 views)"
                  : "Primary Sheet"}
            </span>
            <div className="mt-3.5 flex items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                disabled={isGenerating}
                onClick={() => void handleGenerate()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-3.5 text-xs font-semibold text-[#050811] hover:bg-white"
              >
                {isGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>Generate ({formatUsd(singleCostUsd)})</span>
              </motion.button>

              <Button
                variant="outline"
                size="sm"
                className="rounded-full"
                onClick={onOpenMediaPicker}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload
              </Button>
            </div>

            {isGenerating && (
              <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span className="text-xs font-medium text-blue-200">
                  Generating {kind === "location" ? "16:9 Location Plate" : "Sheet"}...
                </span>
              </div>
            )}
          </div>
        )}

        {/* Rendered Variant / State cards on the media rail */}
        {variants
          .filter((v) => Boolean(v.localFilePath))
          .map((v) => {
            const vGenerating = generatingIds.includes(v.id);
            return (
              <div
                key={v.id}
                className="group relative inline-flex h-[240px] w-fit shrink-0 overflow-hidden rounded-xl border border-slate-700/50 bg-transparent sm:h-[260px]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/media?path=${encodeURIComponent(v.localFilePath!)}`}
                  alt={v.label}
                  className="block h-full w-auto max-w-full object-cover"
                />
                <span className="pointer-events-none absolute bottom-2 left-2 rounded-md border border-white/15 bg-slate-950/75 px-2 py-0.5 text-[10px] font-medium text-[#e2e8f0] backdrop-blur-md">
                  {v.label.replace(`${asset.label} — `, "")}
                </span>
                <div className="absolute right-2 top-2 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <button
                    type="button"
                    onClick={() => onOpenLightbox(v.label, v.localFilePath!)}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-white backdrop-blur-md hover:bg-blue-500/40"
                    title="Full view"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(v.id)}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-slate-950/75 text-rose-200 backdrop-blur-md hover:bg-rose-500/40"
                    title="Remove variant"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {vGenerating && (
                  <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-[#050811]/80 backdrop-blur-sm">
                    <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                    <span className="text-xs font-medium text-blue-200">
                      Generating...
                    </span>
                  </div>
                )}
              </div>
            );
          })}

        {/* Slot 2: `+` Variant / State — fixed 190px beside image */}
        <div className="flex w-[190px] shrink-0 flex-col gap-2">
          {variants
            .filter((v) => !v.localFilePath)
            .map((v) => {
              const vGenerating = generatingIds.includes(v.id);
              return (
                <div
                  key={v.id}
                  className="flex items-center justify-between gap-1.5 rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/80 px-2.5 py-2 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate text-[#e2e8f0]">
                    {v.label.replace(`${asset.label} — `, "")}
                  </span>
                  <button
                    type="button"
                    disabled={vGenerating}
                    onClick={async () => {
                      onSetAssetIdGenerating?.(v.id, true);
                      try {
                        await onMutate(
                          v.id,
                          { action: "generate" },
                          {
                            title: `Generate Variant: ${v.label}`,
                            estimatedCostUsd: singleCostUsd,
                            providerLabel: `${providerLabel} · 16:9 State Variant`,
                          }
                        );
                      } finally {
                        onSetAssetIdGenerating?.(v.id, false);
                      }
                    }}
                    className="shrink-0 rounded-md bg-[#e2e8f0] px-2 py-0.5 text-[10px] font-semibold text-[#050811] hover:bg-white disabled:opacity-50"
                  >
                    {vGenerating ? "..." : formatUsd(singleCostUsd)}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDelete(v.id)}
                    className="shrink-0 text-[#94a3b8] hover:text-rose-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              );
            })}

          {addingVariant ? (
            <div className="flex h-[240px] w-[190px] shrink-0 flex-col justify-center gap-2 rounded-xl border border-dashed border-[rgba(147,197,253,0.45)] bg-[rgba(24,39,72,0.3)] p-3 sm:h-[260px]">
              <Input
                value={variantName}
                onChange={(e) => setVariantName(e.target.value)}
                placeholder={
                  kind === "location" ? "e.g., Night Rain" : "e.g., Damaged State"
                }
                className="h-7 text-xs"
                autoFocus
              />
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setAddingVariant(false)}
                  className="px-2 py-1 text-[11px] text-[#94a3b8]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!variantName.trim()) return;
                    await onCreateVariant(variantName.trim());
                    setVariantName("");
                    setAddingVariant(false);
                  }}
                  className="rounded-md bg-[#e2e8f0] px-2.5 py-1 text-[11px] font-semibold text-[#050811]"
                >
                  Add State
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setAddingVariant(true)}
              className="flex h-[240px] w-[190px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[rgba(148,179,224,0.22)] bg-[rgba(24,39,72,0.2)] p-4 text-center text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.5)] hover:text-[#f1f5f9] sm:h-[260px]"
            >
              <Plus className="h-5 w-5 text-blue-300" />
              <span className="text-xs font-medium">Variant / State</span>
              <span className="text-[10px] opacity-75">
                {kind === "location"
                  ? "Night, storm, or alternate lighting"
                  : "Alternate state or angle"}
              </span>
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[rgba(148,179,224,0.1)] pt-2.5 text-xs">
        <button
          type="button"
          onClick={() => setManualOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[#94a3b8] hover:text-[#f1f5f9]"
        >
          <Edit3 className="h-3 w-3" />
          <span>Edit manually</span>
        </button>

        {asset.localFilePath && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-[11px]"
              onClick={onOpenMediaPicker}
            >
              <Upload className="h-3 w-3" />
              Replace
            </Button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              disabled={isGenerating}
              onClick={() => void handleGenerate()}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[#e2e8f0] px-3 text-[11px] font-semibold text-[#050811] hover:bg-white"
            >
              <Clock className="h-3 w-3" />
              <span>Regenerate ({formatUsd(singleCostUsd)})</span>
            </motion.button>
          </div>
        )}
      </div>

      {manualOpen && (
        <div className="space-y-2.5 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/75 p-3.5">
          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#e2e8f0]">
              Clean Visual Prompt (Camera-Visible Only)
            </label>
            <Textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              onBlur={() =>
                void onMutate(asset.id, { imagePrompt: promptDraft })
              }
              rows={3}
              spellCheck={false}
              placeholder="Pure physical shape, materials, color, wear, and lighting (no lore, text, or sheet labels)..."
              className="font-mono text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[11px] text-[#94a3b8]">
              Story Bio / Notes (Not Sent to Image Model)
            </label>
            <Input
              value={bioDraft}
              onChange={(e) => setBioDraft(e.target.value)}
              onBlur={() =>
                void onMutate(asset.id, { actingProfile: bioDraft })
              }
              className="text-xs"
            />
          </div>
        </div>
      )}
    </motion.div>
  );
}
