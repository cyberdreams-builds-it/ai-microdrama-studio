"use client";

import * as React from "react";
import {
  ArrowLeftRight,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Paperclip,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { AssetRow, ClipRow, EpisodeRow, ProjectRow } from "@/db/schema";
import {
  ALL_ASPECT_RATIOS,
  type AspectRatio,
  normalizeVideoAspectRatio,
  type QueueTier,
  VIDEO_MODELS,
} from "@/lib/adapters/types";
import { estimateVideoCostUsd } from "@/lib/pricing";
import { cn, formatUsd } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

interface Stage3ClipsProps {
  project: ProjectRow;
  episode: EpisodeRow | null;
  assets: AssetRow[];
  clips: ClipRow[];
  defaultQueueTier: QueueTier;
  onUpdateEpisodeScript: (episodeId: string, scriptMd: string) => Promise<void>;
  onCreateClip: (payload: {
    episodeId: string;
    sceneCode: string;
    routerMode: string;
    aspectRatio: AspectRatio;
    videoModel: string;
    queueTier: QueueTier;
    durationSec: number;
  }) => Promise<void>;
  onUpdateClip: (
    id: string,
    patch: Partial<ClipRow> & {
      action?: "generate" | "extract_last_frame";
    },
    confirmMeta?: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
      aspectNote?: string;
    }
  ) => Promise<void>;
  onDeleteClip: (id: string) => Promise<void>;
  onAdvanceStage: (stage: StudioStage) => void;
}

const ROUTER_BADGE_VARIANT: Record<
  string,
  "sky" | "violet" | "amber" | "destructive"
> = {
  R2V: "sky",
  CONT: "violet",
  I2V: "amber",
  INSERT: "destructive",
};

const STATUS_PIPELINE = [
  { id: "draft", label: "Draft" },
  { id: "qc_review", label: "QC Review" },
  { id: "passed", label: "Pass" },
  { id: "upscaled", label: "Upscale" },
] as const;

export function Stage3Clips({
  project,
  episode,
  assets,
  clips,
  defaultQueueTier,
  onUpdateEpisodeScript,
  onCreateClip,
  onUpdateClip,
  onDeleteClip,
  onAdvanceStage,
}: Stage3ClipsProps) {
  const [showScript, setShowScript] = React.useState(false);
  const [scriptDraft, setScriptDraft] = React.useState(episode?.scriptMd || "");

  React.useEffect(() => {
    setScriptDraft(episode?.scriptMd || "");
  }, [episode?.id, episode?.scriptMd]);

  if (!episode) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        Select or create an Episode in the left sidebar to begin Clip Breakdown.
      </div>
    );
  }

  const epClips = clips.filter((c) => c.episodeId === episode.id);
  const totalSec = epClips.reduce((acc, c) => acc + c.durationSec, 0);
  const passedSec = epClips
    .filter((c) => c.status === "passed" || c.status === "upscaled")
    .reduce((acc, c) => acc + c.durationSec, 0);

  const handleAddClip = async (routerMode: "R2V" | "CONT" | "I2V" | "INSERT") => {
    const nextCode =
      routerMode === "INSERT"
        ? `${epClips.length}ins`
        : `${epClips.length + 1}`;
    await onCreateClip({
      episodeId: episode.id,
      sceneCode: nextCode,
      routerMode,
      aspectRatio: project.defaultAspectRatio as AspectRatio,
      videoModel: project.defaultVideoModel,
      queueTier: defaultQueueTier,
      durationSec: routerMode === "INSERT" ? 4 : 12,
    });
  };

  return (
    <div className="p-5 space-y-4 max-w-6xl mx-auto">
      {/* Stage 3 Top Bar & 30-Second Proof Gate */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/80 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Badge variant="default">
              Stage 3 · Ep {episode.episodeNumber} Shot Router
            </Badge>
            <h1 className="text-sm font-semibold">{episode.title}</h1>
            <Badge variant="outline" className="font-mono tabular-nums">
              {epClips.length} clips · {totalSec}s total
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            Three-Mode Shot Router (<code>R2V</code> / <code>CONT</code> /{" "}
            <code>I2V</code>) · Cap <code>CONT</code> chains at 2–3 clips before
            fresh <code>R2V</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={passedSec >= 30 ? "emerald" : "amber"} className="tabular-nums">
            30s Scene Proof Gate: {Math.min(30, passedSec)}s / 30s
          </Badge>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowScript((v) => !v)}
          >
            {showScript ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            Episode Script
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => handleAddClip("R2V")}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Clip
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => handleAddClip("INSERT")}
          >
            <Wand2 className="h-3.5 w-3.5 text-amber-400" />
            + Insert Rescue Clip
          </Button>

          <Button size="sm" onClick={() => onAdvanceStage(4)}>
            Stage 4: Edit &amp; Score
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {/* Collapsible Episode Script Drawer */}
      {showScript && (
        <Card className="border-primary/25">
          <CardContent className="p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">
                Episode {episode.episodeNumber} Beat Script (Visible-Only
                Muscle-Level Action)
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => onUpdateEpisodeScript(episode.id, scriptDraft)}
              >
                Save Script
              </Button>
            </div>
            <Textarea
              value={scriptDraft}
              onChange={(e) => setScriptDraft(e.target.value)}
              rows={7}
              className="font-mono text-xs leading-relaxed"
            />
          </CardContent>
        </Card>
      )}

      {/* Clip Cards List */}
      <div className="space-y-4">
        {epClips.map((clip) => (
          <ClipCard
            key={clip.id}
            clip={clip}
            assets={assets}
            onUpdate={onUpdateClip}
            onDelete={onDeleteClip}
          />
        ))}
      </div>
    </div>
  );
}

function ClipCard({
  clip,
  assets,
  onUpdate,
  onDelete,
}: {
  clip: ClipRow;
  assets: AssetRow[];
  onUpdate: Stage3ClipsProps["onUpdateClip"];
  onDelete: (id: string) => Promise<void>;
}) {
  const [worldSideLock, setWorldSideLock] = React.useState(
    clip.worldSideLock || ""
  );
  const [compiledPrompt, setCompiledPrompt] = React.useState(
    clip.compiledPrompt
  );
  const [startFramePath, setStartFramePath] = React.useState(
    clip.startFramePath || ""
  );
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    setWorldSideLock(clip.worldSideLock || "");
    setCompiledPrompt(clip.compiledPrompt);
    setStartFramePath(clip.startFramePath || "");
  }, [clip]);

  const attachedIds = React.useMemo<string[]>(() => {
    try {
      const parsed = JSON.parse(clip.attachmentAssetIdsJson || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }, [clip.attachmentAssetIdsJson]);

  const toggleAttachment = async (assetId: string) => {
    const next = attachedIds.includes(assetId)
      ? attachedIds.filter((id) => id !== assetId)
      : [...attachedIds, assetId];
    await onUpdate(clip.id, {
      attachmentAssetIdsJson: JSON.stringify(next),
    });
  };

  const routerModeNorm: "R2V" | "CONT" | "I2V" =
    clip.routerMode === "CONT"
      ? "CONT"
      : clip.routerMode === "I2V" || clip.routerMode === "INSERT"
        ? "I2V"
        : "R2V";

  const aspectPlan = normalizeVideoAspectRatio(
    (clip.aspectRatio as AspectRatio) || "9:16",
    routerModeNorm,
    Boolean(startFramePath)
  );

  const { costUsd } = estimateVideoCostUsd({
    model: clip.videoModel,
    queueTier: (clip.queueTier as QueueTier) || "vip",
    durationSec: clip.durationSec,
  });

  const handleCopyPrompt = () => {
    navigator.clipboard.writeText(compiledPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const aspectNote =
        aspectPlan.strategy === "safe_zone_fallback_crop"
          ? `Tier ${aspectPlan.tier} Matrix: Sends ${aspectPlan.providerRatio} w/ safe-zone framing + FFmpeg center-crops to ${aspectPlan.requestedRatio}`
          : aspectPlan.strategy === "exact_i2v_start_frame"
            ? `Tier ${aspectPlan.tier} Matrix: Exact ${aspectPlan.requestedRatio} start-frame inheritance`
            : `Tier 1 Native ${aspectPlan.providerRatio}`;

      await onUpdate(
        clip.id,
        {
          worldSideLock,
          compiledPrompt,
          startFramePath: startFramePath || null,
          action: "generate",
        },
        {
          title: `Generate Clip ${clip.sceneCode} [${clip.routerMode}]`,
          estimatedCostUsd: costUsd,
          providerLabel: `${clip.provider.toUpperCase()} · ${clip.videoModel} (${clip.queueTier.toUpperCase()}) · ${clip.durationSec}s`,
          aspectNote,
        }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleExtractEndFrame = async () => {
    setBusy(true);
    try {
      await onUpdate(clip.id, { action: "extract_last_frame" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="overflow-hidden">
      {/* Clip Header Strip */}
      <CardHeader className="p-3.5 bg-secondary/30 border-b border-border/80">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-sm font-bold tracking-tight">
              <Film className="h-4 w-4 text-primary" />
              Clip {clip.sceneCode}
            </span>

            {/* Router Mode Badge + Selector */}
            <Badge
              variant={ROUTER_BADGE_VARIANT[clip.routerMode] ?? "sky"}
              className="font-mono font-bold"
            >
              {clip.routerMode}
            </Badge>

            <Select
              value={clip.routerMode}
              onValueChange={(val) => onUpdate(clip.id, { routerMode: val })}
            >
              <SelectTrigger className="h-7 w-[88px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="R2V">R2V</SelectItem>
                <SelectItem value="CONT">CONT</SelectItem>
                <SelectItem value="I2V">I2V</SelectItem>
                <SelectItem value="INSERT">INSERT</SelectItem>
              </SelectContent>
            </Select>

            {/* Provider Selector */}
            <Select
              value={clip.provider}
              onValueChange={(val) => onUpdate(clip.id, { provider: val })}
            >
              <SelectTrigger className="h-7 w-[104px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tein">Tein</SelectItem>
                <SelectItem value="kie">Kie.ai</SelectItem>
                <SelectItem value="higgsfield">Higgsfield</SelectItem>
                <SelectItem value="manual">Manual Flow</SelectItem>
              </SelectContent>
            </Select>

            {/* Video Model Selector */}
            <Select
              value={clip.videoModel}
              onValueChange={(val) => onUpdate(clip.id, { videoModel: val })}
            >
              <SelectTrigger className="h-7 w-[136px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VIDEO_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Queue Tier Selector */}
            <Select
              value={clip.queueTier}
              onValueChange={(val) =>
                onUpdate(clip.id, { queueTier: val as QueueTier })
              }
            >
              <SelectTrigger className="h-7 w-[92px] text-[11px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="vip">VIP</SelectItem>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="priority">Priority</SelectItem>
              </SelectContent>
            </Select>

            {/* Per-Clip 11-Aspect-Ratio Selector */}
            <Select
              value={clip.aspectRatio}
              onValueChange={(val) =>
                onUpdate(clip.id, { aspectRatio: val as AspectRatio })
              }
            >
              <SelectTrigger className="h-7 w-[94px] text-[11px] font-mono">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ALL_ASPECT_RATIOS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {/* Duration Input */}
            <div className="flex items-center gap-1 rounded-md border border-border bg-secondary/70 px-2 h-7">
              <Input
                type="number"
                min={2}
                max={45}
                value={clip.durationSec}
                onChange={(e) => {
                  const v = Number.parseInt(e.target.value, 10);
                  if (!Number.isNaN(v) && v >= 2 && v <= 45) {
                    onUpdate(clip.id, { durationSec: v });
                  }
                }}
                className="h-5 w-10 border-none bg-transparent p-0 text-center font-mono text-[11px] shadow-none focus-visible:ring-0"
              />
              <span className="text-[10px] text-muted-foreground">sec</span>
            </div>
          </div>

          {/* Draft -> QC Review -> Pass -> Upscale Status Stepper */}
          <div className="flex items-center gap-1.5">
            <div className="flex items-center rounded-md border border-border bg-background/80 p-0.5">
              {STATUS_PIPELINE.map((st, idx) => {
                const active = (clip.status || "draft") === st.id;
                return (
                  <React.Fragment key={st.id}>
                    <button
                      type="button"
                      onClick={() => onUpdate(clip.id, { status: st.id })}
                      className={cn(
                        "rounded px-2 py-0.5 text-[11px] font-medium transition-colors",
                        active
                          ? st.id === "passed" || st.id === "upscaled"
                            ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                            : st.id === "qc_review"
                              ? "bg-amber-500/20 text-amber-300 border border-amber-500/40"
                              : "bg-secondary text-foreground"
                          : "text-muted-foreground hover:text-foreground"
                      )}
                    >
                      {st.label}
                    </button>
                    {idx < STATUS_PIPELINE.length - 1 && (
                      <span className="text-[9px] text-muted-foreground/40 px-0.5">
                        →
                      </span>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-muted-foreground hover:text-red-400"
              onClick={() => onDelete(clip.id)}
              title="Delete Clip"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Aspect Normalization Matrix Hint if Tier 2/3 Editorial Ratio */}
        {aspectPlan.tier > 1 && (
          <div className="pt-1.5">
            <Badge variant="amber" className="text-[10px]">
              Tier {aspectPlan.tier} Editorial Ratio ({clip.aspectRatio}):{" "}
              {aspectPlan.strategy === "exact_i2v_start_frame"
                ? "Exact-ratio I2V/CONT start-frame inheritance"
                : `Fallback ${aspectPlan.providerRatio} render + automatic FFmpeg safe-zone center-crop to ${clip.aspectRatio}`}
            </Badge>
          </div>
        )}
      </CardHeader>

      <CardContent className="p-4 space-y-3.5">
        {/* Attachment Manifest Pills + Start Frame for CONT / I2V */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            <Paperclip className="h-3 w-3 text-primary" />
            Per-Clip Attachment Manifest (Click to Attach / Detach Visual Bible
            Sheets)
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {assets.map((asset) => {
              const attached = attachedIds.includes(asset.id);
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => toggleAttachment(asset.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-[background-color,border-color,color] duration-150",
                    attached
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {attached && <Check className="h-3 w-3" />}
                  {asset.label}
                </button>
              );
            })}
          </div>
        </div>

        {(clip.routerMode === "CONT" ||
          clip.routerMode === "I2V" ||
          clip.routerMode === "INSERT") && (
          <div className="flex items-center gap-2 rounded-md border border-violet-500/25 bg-violet-500/5 px-3 py-2">
            <Link2 className="h-3.5 w-3.5 text-violet-300 shrink-0" />
            <span className="text-[11px] font-medium text-violet-200 shrink-0">
              Start Frame ({clip.routerMode}):
            </span>
            <Input
              value={startFramePath}
              onChange={(e) => setStartFramePath(e.target.value)}
              onBlur={() =>
                onUpdate(clip.id, { startFramePath: startFramePath || null })
              }
              placeholder="./storage/projects/.../clip_prev_last_frame.png"
              className="h-7 text-xs font-mono"
            />
          </div>
        )}

        {/* World-Side Landmark Lock */}
        <div className="flex items-center gap-2 rounded-md border border-sky-500/25 bg-sky-500/5 px-3 py-2">
          <ArrowLeftRight className="h-3.5 w-3.5 text-sky-300 shrink-0" />
          <span className="text-[11px] font-semibold text-sky-200 shrink-0">
            World-Side Lock:
          </span>
          <Input
            value={worldSideLock}
            onChange={(e) => setWorldSideLock(e.target.value)}
            onBlur={() => onUpdate(clip.id, { worldSideLock })}
            placeholder="Arthur=Left(Wrought-Iron Railing) | Rachel=Right(French Doors & Boxwood Hedge)"
            className="h-7 text-xs"
          />
        </div>

        {/* Prompt + Media Preview Split */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          <div className="lg:col-span-2 space-y-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              Sealed Compiled Video Prompt (Strict Context Isolation)
            </label>
            <Textarea
              value={compiledPrompt}
              onChange={(e) => setCompiledPrompt(e.target.value)}
              onBlur={() => onUpdate(clip.id, { compiledPrompt })}
              rows={7}
              className="font-mono text-xs leading-relaxed"
            />
          </div>

          {/* Local Media Vault Video & FFmpeg Last-Frame Preview */}
          <div className="rounded-md border border-border bg-background/80 p-2.5 flex flex-col justify-between gap-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground flex items-center justify-between">
              <span>Local Vault Monitor</span>
              {clip.localVideoPath && (
                <Badge variant="emerald" className="text-[9px]">
                  MP4 Ready
                </Badge>
              )}
            </div>

            {clip.localVideoPath ? (
              <video
                key={clip.localVideoPath}
                src={`/api/media?path=${encodeURIComponent(clip.localVideoPath)}`}
                controls
                className="h-32 w-full rounded bg-black object-contain"
              />
            ) : (
              <div className="flex h-32 flex-col items-center justify-center rounded border border-dashed border-border text-muted-foreground gap-1">
                <Play className="h-5 w-5 opacity-40" />
                <span className="text-[11px]">Draft — Not generated yet</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              {clip.lastFramePath ? (
                <div className="flex items-center gap-2 min-w-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?path=${encodeURIComponent(clip.lastFramePath)}`}
                    alt="Extracted CONT End Frame"
                    className="h-7 w-7 rounded border border-border object-cover shrink-0"
                  />
                  <span className="text-[10px] text-emerald-300 truncate">
                    CONT End-Frame Ready
                  </span>
                </div>
              ) : (
                <span className="text-[10px] text-muted-foreground flex items-center gap-1">
                  <ImageIcon className="h-3 w-3" />
                  End-frame auto-extracted on render
                </span>
              )}

              {clip.localVideoPath && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[10px]"
                  onClick={handleExtractEndFrame}
                  disabled={busy}
                >
                  <Camera className="h-3 w-3" />
                  Re-Extract
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Action Bar: Copy Prompt + Generate via Unified Adapter */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60">
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleCopyPrompt}>
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied Sealed Prompt
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy Prompt
                </>
              )}
            </Button>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              Est. Cost:{" "}
              <strong className="text-foreground">{formatUsd(costUsd)}</strong>{" "}
              ({clip.queueTier.toUpperCase()} tier)
            </span>
          </div>

          <Button size="sm" onClick={handleGenerate} disabled={busy}>
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Generate Clip ({formatUsd(costUsd)})
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
