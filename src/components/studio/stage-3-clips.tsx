"use client";

import * as React from "react";
import { motion } from "framer-motion";
import {
  ArrowLeftRight,
  ArrowRight,
  Camera,
  Check,
  ChevronDown,
  Copy,
  Film,
  Link2,
  Loader2,
  Paperclip,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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
  onCreateEpisode: () => Promise<void>;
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
  "sky" | "violet" | "sapphire" | "destructive"
> = {
  R2V: "sky",
  CONT: "violet",
  I2V: "sapphire",
  INSERT: "destructive",
};

const STATUS_PIPELINE = [
  { id: "draft", label: "Draft" },
  { id: "qc_review", label: "QC" },
  { id: "passed", label: "Pass" },
  { id: "upscaled", label: "Upscale" },
] as const;

const clipListStagger = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.04 },
  },
};

const clipItemVariants = {
  hidden: { opacity: 0, y: 10, scale: 0.99 },
  show: {
    opacity: 1,
    y: 0,
    scale: 1,
    transition: { type: "spring" as const, stiffness: 320, damping: 28 },
  },
};

export function Stage3Clips({
  project,
  episode,
  assets,
  clips,
  defaultQueueTier,
  onCreateEpisode,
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
      <div className="mx-auto flex max-w-xl flex-col items-center justify-center px-6 py-24 text-center">
        <Film className="h-8 w-8 text-[#94a3b8]/60" />
        <h2 className="mt-3 text-base font-semibold text-[#f1f5f9]">
          No episodes generated yet
        </h2>
        <p className="mt-1 text-xs text-[#94a3b8]">
          Run Analyze Script on Stage 1 to generate an episode map, or start a
          manual episode now.
        </p>
        <div className="mt-5 flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => onAdvanceStage(1)}>
            Go to Script
          </Button>
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
            onClick={onCreateEpisode}
            className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#e2e8f0] px-3 text-xs font-semibold text-[#050811] hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Create Episode 1</span>
          </motion.button>
        </div>
      </div>
    );
  }

  const epClips = clips.filter((c) => c.episodeId === episode.id);
  const totalSec = epClips.reduce((acc, c) => acc + c.durationSec, 0);

  const handleAddClip = async (routerMode: "R2V" | "CONT" | "I2V") => {
    await onCreateClip({
      episodeId: episode.id,
      sceneCode: `${epClips.length + 1}`,
      routerMode,
      aspectRatio: project.defaultAspectRatio as AspectRatio,
      videoModel: project.defaultVideoModel,
      queueTier: defaultQueueTier,
      durationSec: 12,
    });
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-8 space-y-6">
      {/* Episode Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold tracking-tight text-[#f1f5f9]">
              Ep {episode.episodeNumber} · {episode.title}
            </h1>
            <Badge variant="outline" className="font-mono tabular-nums">
              {epClips.length} clips · {totalSec}s
            </Badge>
          </div>
          <p className="mt-0.5 text-xs text-[#94a3b8]">
            Route shots across <code className="font-mono">R2V</code>,{" "}
            <code className="font-mono">CONT</code>, and{" "}
            <code className="font-mono">I2V</code> with world-side landmark
            locks.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowScript((v) => !v)}
          >
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 transition-transform",
                showScript && "rotate-180"
              )}
            />
            Script
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleAddClip("R2V")}
          >
            <Plus className="h-3.5 w-3.5" />
            New Clip
          </Button>

          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
            onClick={() => onAdvanceStage(4)}
            className="inline-flex h-7 items-center gap-1.5 rounded-md bg-[#e2e8f0] px-3 text-[11px] font-semibold text-[#050811] hover:bg-white"
          >
            <span>Edit &amp; Score</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </motion.button>
        </div>
      </div>

      {/* Collapsible Episode Script Reference */}
      {showScript && (
        <div className="rounded-2xl border border-[rgba(148,179,224,0.16)] bg-[#0b1120] p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[#94a3b8]">
              Episode {episode.episodeNumber} Beat Script
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7"
              onClick={() => void onUpdateEpisodeScript(episode.id, scriptDraft)}
            >
              Save Script
            </Button>
          </div>
          <Textarea
            value={scriptDraft}
            onChange={(e) => setScriptDraft(e.target.value)}
            rows={6}
            className="font-mono text-xs leading-relaxed"
          />
        </div>
      )}

      {/* Staggered Clips List */}
      {epClips.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[rgba(148,179,224,0.2)] bg-[#0b1120]/60 px-6 py-16 text-center">
          <Film className="h-8 w-8 text-[#94a3b8]/60" />
          <p className="mt-3 text-sm font-medium text-[#e2e8f0]">
            No clips in Episode {episode.episodeNumber} yet
          </p>
          <p className="mt-1 max-w-md text-xs text-[#94a3b8]">
            Add your opening R2V establishing clip, then chain CONT or I2V
            shots.
          </p>
          <motion.button
            type="button"
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
            className="mt-5 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#e2e8f0] px-4 text-xs font-semibold text-[#050811] hover:bg-white"
            onClick={() => void handleAddClip("R2V")}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Clip 1 (R2V)</span>
          </motion.button>
        </div>
      ) : (
        <motion.div
          key={episode.id}
          variants={clipListStagger}
          initial="hidden"
          animate="show"
          className="space-y-4"
        >
          {epClips.map((clip) => (
            <ClipCard
              key={clip.id}
              clip={clip}
              assets={assets}
              onUpdate={onUpdateClip}
              onDelete={onDeleteClip}
            />
          ))}
        </motion.div>
      )}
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
  const [promptExpanded, setPromptExpanded] = React.useState(false);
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

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const aspectNote =
        aspectPlan.strategy === "safe_zone_fallback_crop"
          ? `Tier ${aspectPlan.tier} Matrix: Renders ${aspectPlan.providerRatio} + FFmpeg safe-zone center-crops to ${aspectPlan.requestedRatio}`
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

  return (
    <motion.div
      variants={clipItemVariants}
      whileHover={{ y: -1 }}
      className="rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] p-5 space-y-4 transition-colors hover:border-[rgba(147,197,253,0.28)]"
    >
      {/* Top Row: Clip ID + Router Badge + Per-Clip Model/VIP/Ratio Overrides + QC Stepper */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-[#f1f5f9]">
            Clip {clip.sceneCode}
          </span>

          <Badge
            variant={ROUTER_BADGE_VARIANT[clip.routerMode] ?? "sky"}
            className="font-mono font-semibold"
          >
            {clip.routerMode}
          </Badge>

          <Select
            value={clip.routerMode}
            onValueChange={(val) => void onUpdate(clip.id, { routerMode: val })}
          >
            <SelectTrigger className="h-7 w-[86px] text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Shot Mode</SelectLabel>
                <SelectItem value="R2V">R2V</SelectItem>
                <SelectItem value="CONT">CONT</SelectItem>
                <SelectItem value="I2V">I2V</SelectItem>
                <SelectItem value="INSERT">INSERT</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={clip.videoModel}
            onValueChange={(val) => void onUpdate(clip.id, { videoModel: val })}
          >
            <SelectTrigger className="h-7 w-[134px] text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Video Model</SelectLabel>
                {VIDEO_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={clip.queueTier}
            onValueChange={(val) =>
              void onUpdate(clip.id, { queueTier: val as QueueTier })
            }
          >
            <SelectTrigger className="h-7 w-[88px] text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Queue Tier</SelectLabel>
                <SelectItem value="vip">VIP</SelectItem>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="priority">Priority</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <Select
            value={clip.aspectRatio}
            onValueChange={(val) =>
              void onUpdate(clip.id, { aspectRatio: val as AspectRatio })
            }
          >
            <SelectTrigger className="h-7 w-[84px] font-mono text-[11px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Aspect Ratio</SelectLabel>
                {ALL_ASPECT_RATIOS.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.value}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>

          <div className="flex h-7 items-center gap-1 rounded-md border border-[rgba(148,179,224,0.16)] bg-[#050811]/70 px-2">
            <Input
              type="number"
              min={2}
              max={45}
              value={clip.durationSec}
              onChange={(e) => {
                const v = Number.parseInt(e.target.value, 10);
                if (!Number.isNaN(v) && v >= 2 && v <= 45) {
                  void onUpdate(clip.id, { durationSec: v });
                }
              }}
              className="h-5 w-9 border-none bg-transparent p-0 text-center font-mono text-[11px] shadow-none focus-visible:ring-0"
            />
            <span className="text-[10px] text-[#94a3b8]">s</span>
          </div>
        </div>

        {/* QC Pipeline: Draft -> QC -> Pass -> Upscale */}
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-[rgba(148,179,224,0.14)] bg-[#050811]/80 p-0.5">
            {STATUS_PIPELINE.map((st) => {
              const active = (clip.status || "draft") === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => void onUpdate(clip.id, { status: st.id })}
                  className={cn(
                    "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors",
                    active
                      ? st.id === "passed" || st.id === "upscaled"
                        ? "bg-emerald-500/18 text-[#34d399]"
                        : "bg-blue-500/20 text-blue-200"
                      : "text-[#94a3b8] hover:text-[#f1f5f9]"
                  )}
                >
                  {st.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void onDelete(clip.id)}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-rose-500/15 hover:text-rose-300"
            title="Delete clip"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {aspectPlan.tier > 1 && (
        <div>
          <Badge variant="sapphire">
            Tier {aspectPlan.tier} ({clip.aspectRatio}):{" "}
            {aspectPlan.strategy === "exact_i2v_start_frame"
              ? "Exact I2V start-frame inheritance"
              : `${aspectPlan.providerRatio} render + FFmpeg safe-zone crop`}
          </Badge>
        </div>
      )}

      {/* Attachment Pills */}
      {assets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] text-[#94a3b8]">
            <Paperclip className="h-3 w-3 text-blue-400" />
            Refs:
          </span>
          {assets.map((asset) => {
            const attached = attachedIds.includes(asset.id);
            return (
              <motion.button
                key={asset.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => void toggleAttachment(asset.id)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                  attached
                    ? "border-[rgba(147,197,253,0.45)] bg-blue-500/18 text-blue-100"
                    : "border-[rgba(148,179,224,0.14)] bg-[#050811]/50 text-[#94a3b8] hover:text-[#f1f5f9]"
                )}
              >
                {attached && <Check className="h-3 w-3 text-blue-300" />}
                {asset.label}
              </motion.button>
            );
          })}
        </div>
      )}

      {/* World-Side Landmark Lock + Optional CONT Start Frame */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        <div className="flex items-center gap-2 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/60 px-3 py-1.5">
          <ArrowLeftRight className="h-3.5 w-3.5 text-sky-300 shrink-0" />
          <Input
            value={worldSideLock}
            onChange={(e) => setWorldSideLock(e.target.value)}
            onBlur={() => void onUpdate(clip.id, { worldSideLock })}
            placeholder="World-Side Lock (e.g. Lead A = Left | Lead B = Right)"
            className="h-6 border-none bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
          />
        </div>

        {(clip.routerMode === "CONT" ||
          clip.routerMode === "I2V" ||
          clip.routerMode === "INSERT") && (
          <div className="flex items-center gap-2 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/60 px-3 py-1.5">
            <Link2 className="h-3.5 w-3.5 text-indigo-300 shrink-0" />
            <Input
              value={startFramePath}
              onChange={(e) => setStartFramePath(e.target.value)}
              onBlur={() =>
                void onUpdate(clip.id, {
                  startFramePath: startFramePath || null,
                })
              }
              placeholder="Start frame path (.png)"
              className="h-6 border-none bg-transparent px-0 font-mono text-xs shadow-none focus-visible:ring-0"
            />
          </div>
        )}
      </div>

      {/* Prompt Preview + Optional Local Video Monitor */}
      <div className="space-y-3">
        <div className="rounded-xl border border-[rgba(148,179,224,0.12)] bg-[#050811]/75 p-3.5">
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setPromptExpanded((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-[#cbd5e1] hover:text-[#f1f5f9]"
            >
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform",
                  promptExpanded && "rotate-180"
                )}
              />
              <span>Prompt Preview</span>
            </button>
            <span className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
              Est. {formatUsd(costUsd)}
            </span>
          </div>

          {promptExpanded ? (
            <Textarea
              value={compiledPrompt}
              onChange={(e) => setCompiledPrompt(e.target.value)}
              onBlur={() => void onUpdate(clip.id, { compiledPrompt })}
              rows={6}
              className="font-mono text-xs leading-relaxed"
            />
          ) : (
            <p
              onClick={() => setPromptExpanded(true)}
              className="line-clamp-2 cursor-pointer font-mono text-xs leading-relaxed text-[#94a3b8] hover:text-[#cbd5e1]"
            >
              {compiledPrompt}
            </p>
          )}
        </div>

        {clip.localVideoPath && (
          <div className="flex flex-wrap items-center gap-4 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/75 p-3">
            <video
              key={clip.localVideoPath}
              src={`/api/media?path=${encodeURIComponent(clip.localVideoPath)}`}
              controls
              className="h-32 w-52 rounded-lg bg-black object-contain"
            />
            <div className="flex min-w-[180px] flex-1 flex-col gap-2">
              <div className="flex items-center gap-2">
                <Play className="h-3.5 w-3.5 text-[#34d399]" />
                <span className="text-xs font-medium text-[#e2e8f0]">
                  Saved in Local Media Vault
                </span>
              </div>
              {clip.lastFramePath && (
                <div className="flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/media?path=${encodeURIComponent(clip.lastFramePath)}`}
                    alt="CONT last frame"
                    className="h-8 w-8 rounded border border-[rgba(148,179,224,0.2)] object-cover"
                  />
                  <span className="text-[11px] text-[#34d399]">
                    CONT Last Frame Ready
                  </span>
                </div>
              )}
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 text-[11px]"
                  onClick={() =>
                    void onUpdate(clip.id, { action: "extract_last_frame" })
                  }
                >
                  <Camera className="h-3 w-3" />
                  Re-extract End Frame
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Actions: Copy + Generate */}
      <div className="flex items-center justify-between pt-1">
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(compiledPrompt);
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
              Copy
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
          <span>Generate ({formatUsd(costUsd)})</span>
        </motion.button>
      </div>
    </motion.div>
  );
}
