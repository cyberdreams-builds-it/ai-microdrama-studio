"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeftRight,
  ArrowRight,
  Bot,
  Check,
  ChevronDown,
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
  type CoDirectorAttachment,
  formatTimerMmSs,
  parseProjectMeta,
  type StudioStage,
  type UploadedMediaItem,
} from "@/types/studio";

interface Stage2AssetsProps {
  project: ProjectRow;
  assets: AssetRow[];
  episodes: EpisodeRow[];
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
  onRefresh: () => Promise<void>;
  onAdvanceStage: (stage: StudioStage) => void;
}

export function Stage2Assets({
  project,
  assets,
  episodes,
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
  onRefresh,
  onAdvanceStage,
}: Stage2AssetsProps) {
  const projectMeta = React.useMemo(
    () => parseProjectMeta(project.paletteJson),
    [project.paletteJson]
  );

  const [episodeFilter, setEpisodeFilter] = React.useState<string>(
    projectMeta.buildScope === "all" ? "all" : "1"
  );
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [newType, setNewType] = React.useState("character_sheet");
  const [newLabel, setNewLabel] = React.useState("");
  const [newLeft, setNewLeft] = React.useState("");
  const [newRight, setNewRight] = React.useState("");
  const [newPrompt, setNewPrompt] = React.useState("");
  const [batchRunning, setBatchRunning] = React.useState(false);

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

  // Primary assets (exclude child variants which render inside parent Slot 3 / Slot 2)
  const primaryAssets = React.useMemo(() => {
    return assets.filter((a) => {
      const m = projectMeta.assetMeta?.[a.id];
      if (m?.parentAssetId) return false;
      if (a.type === "character_variant") return false;
      if (episodeFilter !== "all") {
        const epNum = Number.parseInt(episodeFilter, 10);
        const eps = m?.episodeNumbers ?? [1];
        if (!Number.isNaN(epNum) && !eps.includes(epNum)) return false;
      }
      return true;
    });
  }, [assets, projectMeta.assetMeta, episodeFilter]);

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

  const ungeneratedPrimary = primaryAssets.filter((a) => !a.localFilePath);
  const batchEstCost = Number(
    (ungeneratedPrimary.length * singleSheetCost).toFixed(2)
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

  const handleBatchGenerateAll = async () => {
    if (ungeneratedPrimary.length === 0 || batchRunning) return;
    setBatchRunning(true);
    try {
      for (const item of ungeneratedPrimary) {
        onSetAssetGenerating(item.id, true);
        try {
          await onMutateAsset(item.id, { action: "generate" });
        } finally {
          onSetAssetGenerating(item.id, false);
        }
      }
    } finally {
      setBatchRunning(false);
    }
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
      <div className="mx-auto w-full max-w-5xl px-6 pb-28 pt-8 space-y-7">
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
            <Button
              variant="outline"
              size="sm"
              className="mt-5"
              onClick={() => setAddOpen(true)}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Asset
            </Button>
          </div>
        ) : (
          <div className="space-y-8">
            {/* Group 1: Characters (Humans -> 4-Face Picker + 3-Slot; Animals -> 2-Slot) */}
            {characterAssets.length > 0 && (
              <section className="space-y-4">
                <div className="flex items-center gap-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Characters ({characterAssets.length})
                  </h2>
                </div>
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
              </section>
            )}

            {/* Group 2: Locations (2-Slot + Left/Right Asymmetric Landmarks) */}
            {locationAssets.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-[#94a3b8]">
                  Locations ({locationAssets.length})
                </h2>
                <div className="space-y-4">
                  {locationAssets.map((loc) => {
                    const m = projectMeta.assetMeta?.[loc.id];
                    const childVariants = assets.filter(
                      (v) =>
                        projectMeta.assetMeta?.[v.id]?.parentAssetId === loc.id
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
                        onSetGenerating={(act) =>
                          onSetAssetGenerating(loc.id, act)
                        }
                        onMutate={onMutateAsset}
                        onCreateVariant={async (variantLabel) => {
                          await onCreateAsset({
                            type: "character_variant",
                            label: `${loc.label} — ${variantLabel}`,
                            imagePrompt: `Lighting/time-of-day state variant of ${loc.label}: ${variantLabel}. Preserve exact left/right asymmetric landmarks.`,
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

        {/* Sticky Bottom Batch Bar */}
        {primaryAssets.length > 0 && (
          <div className="fixed bottom-4 left-1/2 z-30 -translate-x-1/2">
            <div className="flex items-center gap-4 rounded-full border border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.92)] px-5 py-2.5 shadow-2xl backdrop-blur-2xl">
              <span className="text-xs text-[#cbd5e1]">
                {ungeneratedPrimary.length === 0 ? (
                  <span className="text-[#34d399]">
                    All {primaryAssets.length} primary sheets ready
                  </span>
                ) : (
                  <>
                    <strong className="font-mono text-[#f1f5f9] tabular-nums">
                      {ungeneratedPrimary.length}
                    </strong>{" "}
                    ungenerated asset
                    {ungeneratedPrimary.length === 1 ? "" : "s"} remaining
                  </>
                )}
              </span>

              {ungeneratedPrimary.length > 0 && (
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={batchRunning}
                  onClick={() => void handleBatchGenerateAll()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white disabled:opacity-50"
                >
                  {batchRunning ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>Generate all ({formatUsd(batchEstCost)} est.)</span>
                </motion.button>
              )}
            </div>
          </div>
        )}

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
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [addingLook, setAddingLook] = React.useState(false);
  const [newLookName, setNewLookName] = React.useState("");
  const [promptDraft, setPromptDraft] = React.useState(asset.imagePrompt || "");
  const [voiceDraft, setVoiceDraft] = React.useState(asset.lockedVoice || "");
  const cancelRef = React.useRef(false);

  React.useEffect(() => {
    setPromptDraft(asset.imagePrompt || "");
    setVoiceDraft(asset.lockedVoice || "");
  }, [asset.imagePrompt, asset.lockedVoice]);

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
    setGeneratingSheet(true);
    onSetGenerating(true);
    try {
      if (selectedFace && !lockedFace) {
        await onMutate(asset.id, {
          action: "lock_face",
          facePath: selectedFace,
        });
      }
      await onMutate(
        asset.id,
        {
          action: "generate",
          facePath: lockedFace || selectedFace || undefined,
        },
        {
          title: `Generate Main Sheet: ${asset.label}`,
          estimatedCostUsd: singleSheetCostUsd,
          providerLabel: `${providerLabel} · 3-View Reference Sheet`,
        }
      );
    } finally {
      setGeneratingSheet(false);
      onSetGenerating(false);
    }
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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
      ) : lockedFace ? (
        /* STATE D: Locked Face + 3-Slot Horizontal Layout (`Face` | `Main Sheet` | `+ Additional Looks`) */
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
          {/* Slot 1: Left (`Face`) */}
          <div className="group relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-xl border border-[rgba(147,197,253,0.35)] bg-[#050811] md:col-span-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/media?path=${encodeURIComponent(lockedFace)}`}
              alt={`${asset.label} Face`}
              className="h-full w-full object-cover"
            />

            <span className="absolute left-2.5 top-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-medium text-[#e2e8f0] backdrop-blur-md">
              Face
            </span>

            {/* 3 Stacked Top-Right Circular Hover Icons with Tooltips */}
            <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenLightbox(`${asset.label} — Face`, lockedFace)
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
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
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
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
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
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
            <div className="absolute inset-x-0 bottom-2.5 flex justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
              <button
                type="button"
                onClick={() => {
                  if (faceCandidates.length > 0) {
                    void onMutate(asset.id, { action: "unlock_face" });
                  } else {
                    onOpenMediaPicker("face");
                  }
                }}
                className="rounded-full border border-white/20 bg-black/75 px-3 py-1 text-[11px] font-medium text-[#f1f5f9] backdrop-blur-md hover:border-blue-300/60"
              >
                Change
              </button>
            </div>
          </div>

          {/* Slot 2: Middle (`Main Sheet`) */}
          <div className="group relative flex min-h-[190px] flex-col justify-between overflow-hidden rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/85 md:col-span-6">
            {asset.localFilePath ? (
              <>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                  alt={`Sheet ${asset.label}`}
                  className="h-full w-full object-cover"
                />
                <span className="absolute left-3 top-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-medium text-[#e2e8f0] backdrop-blur-md">
                  Sheet {asset.label} {episodeLabel}
                </span>

                <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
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
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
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
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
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
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-white/15 bg-black/70 text-[#f1f5f9] backdrop-blur-md hover:bg-blue-500/40"
                      >
                        <Bot className="h-3.5 w-3.5" />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="left">
                      Edit with Co-Director
                    </TooltipContent>
                  </Tooltip>
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center p-5 text-center">
                <span className="text-xs font-medium text-[#cbd5e1]">
                  Sheet {asset.label} {episodeLabel}
                </span>
                <span className="mt-1 text-[11px] text-[#94a3b8]">
                  3-view headless character sheet
                </span>

                {/* Quiet when unhovered; reveals Generate & Upload directly on hover */}
                <div className="mt-4 flex items-center gap-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.97 }}
                    disabled={generatingSheet}
                    onClick={() => void handleGenerateMainSheet()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-3.5 text-xs font-semibold text-[#050811] hover:bg-white"
                  >
                    {generatingSheet ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>Generate ({formatUsd(singleSheetCostUsd)})</span>
                  </motion.button>

                  <button
                    type="button"
                    onClick={() => onOpenMediaPicker("sheet")}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[rgba(148,179,224,0.24)] bg-[#0b1120] px-3 text-xs text-[#e2e8f0] hover:border-[rgba(147,197,253,0.5)]"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Slot 3: Right (`+ Additional Looks`) */}
          <div className="flex flex-col gap-2 md:col-span-3">
            {variants.map((v) => (
              <div
                key={v.id}
                className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/70 px-3 py-2 text-xs"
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
              <div className="flex flex-1 flex-col justify-center gap-2 rounded-xl border border-dashed border-[rgba(147,197,253,0.45)] bg-[rgba(24,39,72,0.3)] p-3">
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
                className="flex min-h-[120px] flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[rgba(148,179,224,0.22)] bg-[rgba(24,39,72,0.2)] p-4 text-center text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.5)] hover:bg-[rgba(24,39,72,0.38)] hover:text-[#f1f5f9]"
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
        /* STATE C: 4-Face Picker (`Pick a face`) */
        <div className="space-y-3.5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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

      {/* Collapsible Manual Prompt & Locked Voice Editor */}
      {manualOpen && (
        <div className="space-y-2.5 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/75 p-3.5">
          <div className="space-y-1">
            <label className="text-[11px] text-[#94a3b8]">
              Locked Voice Description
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
          <div className="space-y-1">
            <label className="text-[11px] text-[#94a3b8]">
              Character Sheet Prompt
            </label>
            <Textarea
              value={promptDraft}
              onChange={(e) => setPromptDraft(e.target.value)}
              onBlur={() =>
                void onMutate(asset.id, { imagePrompt: promptDraft })
              }
              rows={3}
              className="font-mono text-xs"
            />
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
  onSetGenerating,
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
  onSetGenerating: (active: boolean) => void;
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
  const [addingVariant, setAddingVariant] = React.useState(false);
  const [variantName, setVariantName] = React.useState("");

  React.useEffect(() => {
    setLandmarkLeft(asset.landmarkLeft || "");
    setLandmarkRight(asset.landmarkRight || "");
  }, [asset.landmarkLeft, asset.landmarkRight]);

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

      {/* Asymmetric Left / Right Landmarks for Locations */}
      {kind === "location" && (
        <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/65 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              <ArrowLeftRight className="h-3 w-3" />
              Left Landmark
            </label>
            <Input
              value={landmarkLeft}
              onChange={(e) => setLandmarkLeft(e.target.value)}
              onBlur={() => void onMutate(asset.id, { landmarkLeft })}
              className="h-7 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-blue-200">
              Right Landmark
            </label>
            <Input
              value={landmarkRight}
              onChange={(e) => setLandmarkRight(e.target.value)}
              onBlur={() => void onMutate(asset.id, { landmarkRight })}
              className="h-7 text-xs"
            />
          </div>
        </div>
      )}

      {/* 2-Slot Horizontal Grid: Primary Plate/Sheet + `+ Variant/State` */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-12">
        <div className="group relative flex min-h-[175px] flex-col items-center justify-center overflow-hidden rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/85 md:col-span-8">
          {asset.localFilePath ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                alt={asset.label}
                className="h-full w-full object-cover"
              />
              <div className="absolute right-2.5 top-2.5 flex flex-col gap-1.5 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  onClick={() =>
                    onOpenLightbox(asset.label, asset.localFilePath!)
                  }
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
                  title="Full view"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                <a
                  href={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
                  download={`${asset.label}.png`}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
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
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/70 text-white"
                  title="Edit with Co-Director"
                >
                  <Bot className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center p-5 text-center">
              <ImageIcon className="h-5 w-5 text-[#94a3b8]/50" />
              <span className="mt-1.5 text-xs font-medium text-[#cbd5e1]">
                Primary {kind === "location" ? "Location Plate" : "Sheet"}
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
            </div>
          )}
        </div>

        {/* Slot 2: `+` Variant / State */}
        <div className="flex flex-col gap-2 md:col-span-4">
          {variants.map((v) => (
            <div
              key={v.id}
              className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/70 px-3 py-2 text-xs"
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

          {addingVariant ? (
            <div className="flex flex-1 flex-col justify-center gap-2 rounded-xl border border-dashed border-[rgba(147,197,253,0.45)] bg-[rgba(24,39,72,0.3)] p-3">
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
              className="flex min-h-[120px] flex-1 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-[rgba(148,179,224,0.22)] bg-[rgba(24,39,72,0.2)] p-4 text-center text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.5)] hover:text-[#f1f5f9]"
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

      {asset.localFilePath && (
        <div className="flex items-center justify-end gap-2 border-t border-[rgba(148,179,224,0.1)] pt-2.5">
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
    </motion.div>
  );
}
