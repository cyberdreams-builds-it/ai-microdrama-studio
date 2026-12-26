"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Package,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  User,
} from "lucide-react";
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
import type { AssetRow, ProjectRow } from "@/db/schema";
import { estimateImageCostUsd } from "@/lib/pricing";
import { cn, formatUsd } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

interface Stage2AssetsProps {
  project: ProjectRow;
  assets: AssetRow[];
  onSavePalette: (paletteJson: string) => Promise<void>;
  onCreateAsset: (payload: {
    type: string;
    label: string;
    actingProfile?: string;
    lockedVoice?: string;
    landmarkLeft?: string;
    landmarkRight?: string;
    imagePrompt?: string;
  }) => Promise<void>;
  onUpdateAsset: (
    id: string,
    patch: Partial<AssetRow> & { action?: "generate" },
    confirmMeta?: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
    }
  ) => Promise<void>;
  onDeleteAsset: (id: string) => Promise<void>;
  onAdvanceStage: (stage: StudioStage) => void;
}

const ASSET_TYPE_META: Record<
  string,
  { label: string; badge: "default" | "sky" | "violet" | "secondary" }
> = {
  character_sheet: { label: "Character Sheet", badge: "default" },
  character_variant: { label: "State Variant", badge: "violet" },
  location_plate: { label: "Asymmetric Location", badge: "sky" },
  prop_sheet: { label: "Hero Prop", badge: "secondary" },
  group_extras: { label: "Group Extras", badge: "secondary" },
};

const gridStaggerVariants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
    },
  },
};

const cardItemVariants = {
  hidden: { opacity: 0, y: 10, scale: 0.99 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 320, damping: 28 },
  },
};

export function Stage2Assets({
  project,
  assets,
  onSavePalette,
  onCreateAsset,
  onUpdateAsset,
  onDeleteAsset,
  onAdvanceStage,
}: Stage2AssetsProps) {
  const [filterTab, setFilterTab] = React.useState<
    "all" | "cast" | "locations" | "props"
  >("all");
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [addOpen, setAddOpen] = React.useState(false);
  const [newType, setNewType] = React.useState("character_sheet");
  const [newLabel, setNewLabel] = React.useState("");
  const [newLeft, setNewLeft] = React.useState("");
  const [newRight, setNewRight] = React.useState("");
  const [newPrompt, setNewPrompt] = React.useState("");

  const parsedPalette = React.useMemo(() => {
    try {
      const p = JSON.parse(project.paletteJson || "{}");
      return {
        dominant60:
          p.dominant60 || "Deep slate shadow & natural window falloff (5600K)",
        secondary30:
          p.secondary30 || "Cool architectural steel & soft practicals (4000K)",
        accent10:
          p.accent10 || "Crisp specular catchlights & hero wardrobe contrast",
      };
    } catch {
      return {
        dominant60: "Deep slate shadow & natural window falloff (5600K)",
        secondary30: "Cool architectural steel & soft practicals (4000K)",
        accent10: "Crisp specular catchlights & hero wardrobe contrast",
      };
    }
  }, [project.paletteJson]);

  const [pal60, setPal60] = React.useState(parsedPalette.dominant60);
  const [pal30, setPal30] = React.useState(parsedPalette.secondary30);
  const [pal10, setPal10] = React.useState(parsedPalette.accent10);

  React.useEffect(() => {
    setPal60(parsedPalette.dominant60);
    setPal30(parsedPalette.secondary30);
    setPal10(parsedPalette.accent10);
  }, [parsedPalette]);

  const savePaletteFields = async () => {
    await onSavePalette(
      JSON.stringify({
        dominant60: pal60,
        secondary30: pal30,
        accent10: pal10,
      })
    );
  };

  const filteredAssets = React.useMemo(() => {
    if (filterTab === "cast") {
      return assets.filter(
        (a) =>
          a.type === "character_sheet" ||
          a.type === "character_variant" ||
          a.type === "group_extras"
      );
    }
    if (filterTab === "locations") {
      return assets.filter((a) => a.type === "location_plate");
    }
    if (filterTab === "props") {
      return assets.filter((a) => a.type === "prop_sheet");
    }
    return assets;
  }, [assets, filterTab]);

  const imgCost = estimateImageCostUsd(project.defaultImageModel);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    await onCreateAsset({
      type: newType,
      label: newLabel.trim(),
      landmarkLeft: newType === "location_plate" ? newLeft : undefined,
      landmarkRight: newType === "location_plate" ? newRight : undefined,
      imagePrompt: newPrompt,
    });
    setNewLabel("");
    setNewLeft("");
    setNewRight("");
    setNewPrompt("");
    setAddOpen(false);
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8 space-y-6">
      {/* Clean Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#f1f5f9]">
            Cast &amp; Asymmetric Sets
          </h1>
          <p className="mt-0.5 text-xs text-[#94a3b8]">
            Lock clean character reference sheets and opposing Left/Right
            location landmarks before clip routing.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5" />
                New Asset
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.92)] backdrop-blur-2xl">
              <DialogHeader>
                <DialogTitle>Add Visual Asset</DialogTitle>
                <DialogDescription className="text-[#94a3b8]">
                  Use plain human-readable names (e.g., &ldquo;Elena — Trench
                  Coat&rdquo;).
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreate} className="space-y-3.5 pt-1">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Type</label>
                    <Select value={newType} onValueChange={setNewType}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Asset Category</SelectLabel>
                          <SelectItem value="character_sheet">
                            Character Sheet (3-View)
                          </SelectItem>
                          <SelectItem value="character_variant">
                            Character State Variant
                          </SelectItem>
                          <SelectItem value="location_plate">
                            Asymmetric Location Plate
                          </SelectItem>
                          <SelectItem value="prop_sheet">
                            Hero Prop Sheet
                          </SelectItem>
                          <SelectItem value="group_extras">
                            Group Extras Sheet
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Label</label>
                    <Input
                      placeholder="e.g., Harbor Rooftop (Dusk)"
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
                        Left Landmark (Camera-Left)
                      </label>
                      <Input
                        placeholder="e.g., Steel railing & harbor water"
                        value={newLeft}
                        onChange={(e) => setNewLeft(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-medium text-blue-200">
                        Right Landmark (Camera-Right)
                      </label>
                      <Input
                        placeholder="e.g., Concrete stairwell & cool neon sign"
                        value={newRight}
                        onChange={(e) => setNewRight(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-medium">
                    Reference Image Prompt
                  </label>
                  <Textarea
                    placeholder="Clean neutral backdrop reference sheet or empty architectural plate..."
                    value={newPrompt}
                    onChange={(e) => setNewPrompt(e.target.value)}
                    rows={4}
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
                  <Button type="submit">Add Asset</Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => onAdvanceStage(3)}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#e2e8f0] px-3 text-xs font-semibold text-[#050811] transition-colors hover:bg-white"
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
          className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-[#cbd5e1] transition-colors hover:text-[#f1f5f9]"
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
              transition={{ duration: 0.2 }}
              className="overflow-hidden border-t border-[rgba(148,179,224,0.1)]"
            >
              <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-[#94a3b8]">
                    60% Dominant Surfaces &amp; Ambient Kelvin
                  </label>
                  <Input
                    value={pal60}
                    onChange={(e) => setPal60(e.target.value)}
                    onBlur={() => void savePaletteFields()}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#94a3b8]">
                    30% Secondary Architecture &amp; Practicals
                  </label>
                  <Input
                    value={pal30}
                    onChange={(e) => setPal30(e.target.value)}
                    onBlur={() => void savePaletteFields()}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#94a3b8]">
                    10% Hero Contrast &amp; Specular Accent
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

      {/* Filter Pills */}
      <div className="flex items-center gap-1.5">
        {(
          [
            { id: "all", label: `All (${assets.length})` },
            {
              id: "cast",
              label: `Cast (${assets.filter((a) => a.type.startsWith("character") || a.type === "group_extras").length})`,
            },
            {
              id: "locations",
              label: `Locations (${assets.filter((a) => a.type === "location_plate").length})`,
            },
            {
              id: "props",
              label: `Props (${assets.filter((a) => a.type === "prop_sheet").length})`,
            },
          ] as const
        ).map((tab) => (
          <motion.button
            key={tab.id}
            type="button"
            whileTap={{ scale: 0.97 }}
            onClick={() => setFilterTab(tab.id)}
            className={cn(
              "rounded-full px-3.5 py-1 text-xs font-medium transition-colors",
              filterTab === tab.id
                ? "bg-blue-500/20 text-blue-100 border border-[rgba(147,197,253,0.45)]"
                : "text-[#94a3b8] hover:text-[#f1f5f9] border border-transparent"
            )}
          >
            {tab.label}
          </motion.button>
        ))}
      </div>

      {/* Staggered Assets Grid or Clean Empty State */}
      {filteredAssets.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[rgba(148,179,224,0.2)] bg-[#0b1120]/60 px-6 py-16 text-center">
          <User className="h-8 w-8 text-[#94a3b8]/60" />
          <p className="mt-3 text-sm font-medium text-[#e2e8f0]">
            No cast or location sheets yet
          </p>
          <p className="mt-1 max-w-md text-xs text-[#94a3b8]">
            Create character reference sheets and asymmetric location plates
            with opposing Left/Right landmarks so reverse cuts stay locked.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={() => setAddOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            Add First Asset
          </Button>
        </div>
      ) : (
        <motion.div
          key={filterTab}
          variants={gridStaggerVariants}
          initial="hidden"
          animate="show"
          className="grid grid-cols-1 gap-5 lg:grid-cols-2"
        >
          {filteredAssets.map((asset) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              imageModel={project.defaultImageModel}
              estimatedCostUsd={imgCost}
              onUpdate={onUpdateAsset}
              onDelete={onDeleteAsset}
            />
          ))}
        </motion.div>
      )}
    </div>
  );
}

function AssetCard({
  asset,
  imageModel,
  estimatedCostUsd,
  onUpdate,
  onDelete,
}: {
  asset: AssetRow;
  imageModel: string;
  estimatedCostUsd: number;
  onUpdate: Stage2AssetsProps["onUpdateAsset"];
  onDelete: (id: string) => Promise<void>;
}) {
  const [landmarkLeft, setLandmarkLeft] = React.useState(
    asset.landmarkLeft || ""
  );
  const [landmarkRight, setLandmarkRight] = React.useState(
    asset.landmarkRight || ""
  );
  const [actingProfile, setActingProfile] = React.useState(
    asset.actingProfile || ""
  );
  const [lockedVoice, setLockedVoice] = React.useState(asset.lockedVoice || "");
  const [imagePrompt, setImagePrompt] = React.useState(asset.imagePrompt || "");
  const [detailsOpen, setDetailsOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    setLandmarkLeft(asset.landmarkLeft || "");
    setLandmarkRight(asset.landmarkRight || "");
    setActingProfile(asset.actingProfile || "");
    setLockedVoice(asset.lockedVoice || "");
    setImagePrompt(asset.imagePrompt || "");
  }, [asset]);

  const meta = ASSET_TYPE_META[asset.type] ?? {
    label: asset.type,
    badge: "secondary",
  };
  const isCharacter =
    asset.type === "character_sheet" || asset.type === "character_variant";
  const isLocation = asset.type === "location_plate";

  const handleSaveFields = async () => {
    await onUpdate(asset.id, {
      landmarkLeft: isLocation ? landmarkLeft : asset.landmarkLeft,
      landmarkRight: isLocation ? landmarkRight : asset.landmarkRight,
      actingProfile: isCharacter ? actingProfile : asset.actingProfile,
      lockedVoice: isCharacter ? lockedVoice : asset.lockedVoice,
      imagePrompt,
    });
  };

  const handleGenerate = async () => {
    setBusy(true);
    try {
      await onUpdate(
        asset.id,
        {
          landmarkLeft: isLocation ? landmarkLeft : asset.landmarkLeft,
          landmarkRight: isLocation ? landmarkRight : asset.landmarkRight,
          imagePrompt,
          action: "generate",
        },
        {
          title: `Generate Sheet: ${asset.label}`,
          estimatedCostUsd,
          providerLabel: `Tein · ${imageModel}`,
        }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      variants={cardItemVariants}
      whileHover={{ y: -1 }}
      className="flex flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] p-4 space-y-3.5 transition-colors hover:border-[rgba(147,197,253,0.28)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isLocation ? (
            <MapPin className="h-4 w-4 text-sky-400 shrink-0" />
          ) : isCharacter ? (
            <User className="h-4 w-4 text-blue-400 shrink-0" />
          ) : (
            <Package className="h-4 w-4 text-slate-300 shrink-0" />
          )}
          <span className="truncate text-sm font-semibold text-[#f1f5f9]">
            {asset.label}
          </span>
          <Badge variant={meta.badge}>{meta.label}</Badge>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              void onUpdate(asset.id, { isLocked: asset.isLocked ? 0 : 1 })
            }
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
              asset.isLocked
                ? "border-emerald-400/35 bg-emerald-500/12 text-[#34d399]"
                : "border-[rgba(148,179,224,0.16)] text-[#94a3b8] hover:text-[#f1f5f9]"
            )}
          >
            {asset.isLocked ? (
              <>
                <Lock className="h-3 w-3" />
                Locked
              </>
            ) : (
              <>
                <Unlock className="h-3 w-3" />
                Lock
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onDelete(asset.id)}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-rose-500/15 hover:text-rose-300"
            title="Delete asset"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Preview Surface */}
      <div className="relative flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-[rgba(148,179,224,0.12)] bg-[#050811]/85">
        {asset.localFilePath ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}`}
            alt={asset.label}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-1.5 text-[#94a3b8]">
            <ImageIcon className="h-5 w-5 opacity-45" />
            <span className="text-[11px]">Reference sheet not rendered yet</span>
          </div>
        )}
      </div>

      {/* Asymmetric Location Left / Right Landmark Tags */}
      {isLocation && (
        <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/60 p-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              <ArrowLeftRight className="h-3 w-3" />
              Left Landmark
            </label>
            <Input
              value={landmarkLeft}
              onChange={(e) => setLandmarkLeft(e.target.value)}
              onBlur={() => void handleSaveFields()}
              placeholder="Camera-left physical anchor"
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
              onBlur={() => void handleSaveFields()}
              placeholder="Opposing camera-right anchor"
              className="h-7 text-xs"
            />
          </div>
        </div>
      )}

      {/* Progressive Disclosure for Prompt / Voice / Acting Profile */}
      <div>
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          className="flex items-center gap-1.5 text-xs text-[#94a3b8] hover:text-[#f1f5f9]"
        >
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 transition-transform duration-150",
              detailsOpen && "rotate-180"
            )}
          />
          <span>
            {isCharacter
              ? "Prompt, Locked Voice & Acting Profile"
              : "Reference Sheet Prompt"}
          </span>
        </button>

        {detailsOpen && (
          <div className="mt-2.5 space-y-2.5">
            {isCharacter && (
              <>
                <div className="space-y-1">
                  <label className="flex items-center gap-1 text-[11px] text-[#94a3b8]">
                    <Mic className="h-3 w-3 text-blue-400" />
                    Locked Voice Description
                  </label>
                  <Input
                    value={lockedVoice}
                    onChange={(e) => setLockedVoice(e.target.value)}
                    onBlur={() => void handleSaveFields()}
                    placeholder='"Measured mezzo-soprano, 32, crisp restraint..."'
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-[#94a3b8]">
                    Acting Master Profile
                  </label>
                  <Textarea
                    value={actingProfile}
                    onChange={(e) => setActingProfile(e.target.value)}
                    onBlur={() => void handleSaveFields()}
                    rows={3}
                  />
                </div>
              </>
            )}

            <div className="space-y-1">
              <label className="text-[11px] text-[#94a3b8]">
                Sheet Prompt ({imageModel})
              </label>
              <Textarea
                value={imagePrompt}
                onChange={(e) => setImagePrompt(e.target.value)}
                onBlur={() => void handleSaveFields()}
                rows={3}
                className="font-mono text-[11px]"
              />
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(imagePrompt);
            setCopied(true);
            setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[#34d399]" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              Copy Prompt
            </>
          )}
        </Button>

        <motion.button
          type="button"
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.97 }}
          onClick={handleGenerate}
          disabled={busy}
          className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#e2e8f0] px-3 text-[11px] font-semibold text-[#050811] transition-colors hover:bg-white disabled:opacity-50"
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          <span>Generate ({formatUsd(estimatedCostUsd)})</span>
        </motion.button>
      </div>
    </motion.div>
  );
}
