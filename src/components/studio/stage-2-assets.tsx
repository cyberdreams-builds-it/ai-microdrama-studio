"use client";

import * as React from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  Mic,
  Package,
  Plus,
  Sparkles,
  Trash2,
  Unlock,
  User,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { AssetRow, ProjectRow } from "@/db/schema";
import { estimateImageCostUsd } from "@/lib/pricing";
import { formatUsd } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

interface Stage2AssetsProps {
  project: ProjectRow;
  assets: AssetRow[];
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
  { label: string; badge: "default" | "sky" | "amber" | "violet" | "secondary" }
> = {
  character_sheet: { label: "Character Sheet", badge: "default" },
  character_variant: { label: "State Variant", badge: "violet" },
  location_plate: { label: "Asymmetric Location", badge: "sky" },
  prop_sheet: { label: "Hero Prop Sheet", badge: "amber" },
  group_extras: { label: "Group Extras", badge: "secondary" },
};

export function Stage2Assets({
  project,
  assets,
  onCreateAsset,
  onUpdateAsset,
  onDeleteAsset,
  onAdvanceStage,
}: Stage2AssetsProps) {
  const [filterTab, setFilterTab] = React.useState("all");
  const [addOpen, setAddOpen] = React.useState(false);
  const [newType, setNewType] = React.useState("character_sheet");
  const [newLabel, setNewLabel] = React.useState("");
  const [newLeft, setNewLeft] = React.useState("");
  const [newRight, setNewRight] = React.useState("");
  const [newPrompt, setNewPrompt] = React.useState("");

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

  const lockedCount = assets.filter((a) => Boolean(a.isLocked)).length;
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
    <div className="p-5 space-y-5 max-w-6xl mx-auto">
      {/* Stage 2 Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/80 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Badge variant="default">Stage 2 · Visual Bible</Badge>
            <h1 className="text-sm font-semibold">
              Cast Reference Sheets, Locked Voices &amp; Asymmetric Location
              Plates
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            Gate 5 Rule: Lock clean reference sheets (zero film grain) and
            opposing Left/Right location landmarks before generating video clips.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant={lockedCount === assets.length && assets.length > 0 ? "emerald" : "amber"}>
            {lockedCount}/{assets.length} Sheets Locked
          </Badge>

          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5" />
                Add Asset Sheet
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>New Visual Bible Asset</DialogTitle>
                <DialogDescription>
                  Use plain human-readable labels (e.g., &ldquo;Arthur —
                  Cashmere Overcoat&rdquo;).
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreate} className="space-y-3 pt-1">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-xs font-medium">Asset Type</label>
                    <Select value={newType} onValueChange={setNewType}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="character_sheet">
                          Character Sheet (3-View 16:9)
                        </SelectItem>
                        <SelectItem value="character_variant">
                          Changed-Look Variant
                        </SelectItem>
                        <SelectItem value="location_plate">
                          Asymmetric Location Plate
                        </SelectItem>
                        <SelectItem value="prop_sheet">
                          Hero Prop Sheet (4-View)
                        </SelectItem>
                        <SelectItem value="group_extras">
                          Group Extras Sheet
                        </SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">
                      Human-Readable Label
                    </label>
                    <Input
                      placeholder="e.g., Julian — Navy Dinner Jacket"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      required
                    />
                  </div>
                </div>

                {newType === "location_plate" && (
                  <div className="grid grid-cols-2 gap-3 rounded-md border border-sky-500/30 bg-sky-500/5 p-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-sky-300">
                        LEFT Landmark (Camera-Left Anchor)
                      </label>
                      <Input
                        placeholder="e.g., Wrought-iron lake railing (6500K)"
                        value={newLeft}
                        onChange={(e) => setNewLeft(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-amber-300">
                        RIGHT Landmark (Camera-Right Anchor)
                      </label>
                      <Input
                        placeholder="e.g., Warm 3200K limestone French doors"
                        value={newRight}
                        onChange={(e) => setNewRight(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-1">
                  <label className="text-xs font-medium">
                    Reference Sheet Image Prompt
                  </label>
                  <Textarea
                    placeholder="Clean neutral studio sheet or empty architectural establishing plate..."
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
                  <Button type="submit">Create Asset</Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Button size="sm" onClick={() => onAdvanceStage(3)}>
            Stage 3: Episodes &amp; Clips
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Filter Tabs */}
      <Tabs value={filterTab} onValueChange={setFilterTab}>
        <TabsList>
          <TabsTrigger value="all">All ({assets.length})</TabsTrigger>
          <TabsTrigger value="cast">
            Cast &amp; Variants (
            {
              assets.filter(
                (a) =>
                  a.type === "character_sheet" ||
                  a.type === "character_variant" ||
                  a.type === "group_extras"
              ).length
            }
            )
          </TabsTrigger>
          <TabsTrigger value="locations">
            Asymmetric Locations (
            {assets.filter((a) => a.type === "location_plate").length})
          </TabsTrigger>
          <TabsTrigger value="props">
            Hero Props ({assets.filter((a) => a.type === "prop_sheet").length})
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {/* Asset Cards Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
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
      </div>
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
    setBusy(true);
    try {
      await onUpdate(asset.id, {
        landmarkLeft: isLocation ? landmarkLeft : asset.landmarkLeft,
        landmarkRight: isLocation ? landmarkRight : asset.landmarkRight,
        actingProfile: isCharacter ? actingProfile : asset.actingProfile,
        lockedVoice: isCharacter ? lockedVoice : asset.lockedVoice,
        imagePrompt,
      });
    } finally {
      setBusy(false);
    }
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
          title: `Generate Reference Sheet: ${asset.label}`,
          estimatedCostUsd,
          providerLabel: `Tein · ${imageModel}`,
        }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(imagePrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Card className="overflow-hidden flex flex-col">
      <CardHeader className="pb-3 bg-secondary/25 border-b border-border/70">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {isLocation ? (
              <MapPin className="h-4 w-4 text-sky-400 shrink-0" />
            ) : isCharacter ? (
              <User className="h-4 w-4 text-primary shrink-0" />
            ) : (
              <Package className="h-4 w-4 text-amber-400 shrink-0" />
            )}
            <CardTitle className="text-sm truncate">{asset.label}</CardTitle>
            <Badge variant={meta.badge}>{meta.label}</Badge>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              variant={asset.isLocked ? "default" : "outline"}
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() =>
                onUpdate(asset.id, { isLocked: asset.isLocked ? 0 : 1 })
              }
            >
              {asset.isLocked ? (
                <>
                  <Lock className="h-3 w-3" />
                  Locked
                </>
              ) : (
                <>
                  <Unlock className="h-3 w-3" />
                  Unlocked
                </>
              )}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-red-400"
              onClick={() => onDelete(asset.id)}
              title="Delete Asset"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-4 space-y-3 flex-1 flex flex-col">
        {/* Local Media Vault Image Preview */}
        <div className="relative flex h-36 w-full items-center justify-center overflow-hidden rounded-md border border-border bg-background/80">
          {asset.localFilePath ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/media?path=${encodeURIComponent(asset.localFilePath)}&v=${encodeURIComponent(asset.localFilePath)}`}
              alt={asset.label}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-1 text-muted-foreground">
              <ImageIcon className="h-6 w-6 opacity-40" />
              <span className="text-[11px]">
                No local sheet rendered yet — click Generate below
              </span>
            </div>
          )}
          {asset.localFilePath && (
            <Badge
              variant="emerald"
              className="absolute bottom-2 right-2 bg-black/75 backdrop-blur-xs"
            >
              Saved in Local Vault
            </Badge>
          )}
        </div>

        {/* Asymmetric Anti-Flip Location Landmarks (Left vs Right) */}
        {isLocation && (
          <div className="rounded-md border border-sky-500/25 bg-sky-500/5 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Asymmetric Location Anti-Flip Landmarks (Prevents 180° Reverse-Cut
              Flips)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                  Left Landmark (Camera-Left)
                </label>
                <Input
                  value={landmarkLeft}
                  onChange={(e) => setLandmarkLeft(e.target.value)}
                  onBlur={handleSaveFields}
                  placeholder="Left physical landmark + Kelvin"
                  className="h-7 text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                  Right Landmark (Camera-Right)
                </label>
                <Input
                  value={landmarkRight}
                  onChange={(e) => setLandmarkRight(e.target.value)}
                  onBlur={handleSaveFields}
                  placeholder="Opposing right landmark + Kelvin"
                  className="h-7 text-xs"
                />
              </div>
            </div>
          </div>
        )}

        {/* Character Master Acting Profile & Permanent Locked Voice */}
        {isCharacter && (
          <div className="space-y-2.5">
            <div className="space-y-1">
              <label className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                <Mic className="h-3 w-3" />
                Permanent Locked Voice Anchor (Verbatim in Every Spoken Clip)
              </label>
              <Input
                value={lockedVoice}
                onChange={(e) => setLockedVoice(e.target.value)}
                onBlur={handleSaveFields}
                placeholder='"Low baritone, 38, crisp mid-Atlantic restraint..."'
                className="h-7 text-xs font-mono"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Acting Master Profile (Physique, Triggered Tics, Eye Life &amp;
                Crack)
              </label>
              <Textarea
                value={actingProfile}
                onChange={(e) => setActingProfile(e.target.value)}
                onBlur={handleSaveFields}
                rows={3}
                className="text-xs leading-relaxed"
              />
            </div>
          </div>
        )}

        {/* Reference Sheet Prompt */}
        <div className="space-y-1 flex-1">
          <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Reference Sheet Prompt ({imageModel})
          </label>
          <Textarea
            value={imagePrompt}
            onChange={(e) => setImagePrompt(e.target.value)}
            onBlur={handleSaveFields}
            rows={3}
            className="font-mono text-[11px] leading-relaxed"
          />
        </div>

        {/* Card Footer Actions */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={handleCopy}>
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copy Prompt
              </>
            )}
          </Button>

          <Button size="sm" onClick={handleGenerate} disabled={busy}>
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Generate Sheet ({formatUsd(estimatedCostUsd)})
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
