"use client";

import * as React from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  RotateCcw,
  Settings,
  Wallet,
} from "lucide-react";
import {
  getStudioCursorEnabled,
  setStudioCursorEnabled,
} from "@/components/StudioCustomCursor";
import {
  ASPECT_RATIO_DISPLAY_ORDER,
  AspectRatioShape,
} from "@/components/studio/aspect-ratio-shape";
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
import { Switch } from "@/components/ui/switch";
import {
  ALL_ASPECT_RATIOS,
  type AspectRatio,
  IMAGE_MODELS,
  type ImageModelId,
  type ImageProviderId,
  OPENROUTER_IMAGE_MODELS,
  type OpenRouterImageModelId,
  OPENROUTER_VIDEO_MODELS,
  type OpenRouterVideoModelId,
  type QueueTier,
  VIDEO_MODELS,
  type VideoModelId,
  type VideoProviderId,
  type VideoResolution,
} from "@/lib/adapters/types";
import { cn, formatUsd } from "@/lib/utils";
import {
  type ApiKeysStatus,
  formatTimerMmSs,
  parseProjectMeta,
  STYLE_PRESETS,
  type StudioSnapshot,
  type StudioStage,
} from "@/types/studio";

interface TopBarProps {
  snapshot: StudioSnapshot;
  activeStage: StudioStage;
  onStageChange: (stage: StudioStage) => void;
  scriptTimerSec: number | null;
  castTimerSec: number | null;
  episodesTimerSec?: number | null;
  onUpdateProjectDefaults: (patch: {
    title?: string;
    defaultAspectRatio?: AspectRatio;
    defaultImageModel?: ImageModelId;
    defaultVideoModel?: VideoModelId;
    visualLook?: string;
  }) => Promise<void>;
  onUpdateProjectMeta: (patch: {
    imageProvider?: ImageProviderId;
    openrouterImageModel?: OpenRouterImageModelId;
  }) => Promise<void>;
  onUpdateSettings: (patch: {
    maxSessionSpendUsd?: number;
    resetSessionSpend?: boolean;
    defaultQueueTier?: QueueTier;
    askBeforeGenerating?: boolean;
    videoProvider?: VideoProviderId;
    openrouterVideoModel?: OpenRouterVideoModelId;
    defaultVideoResolution?: VideoResolution;
  }) => Promise<void>;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
}

export function TopBar({
  snapshot,
  activeStage,
  onStageChange,
  scriptTimerSec,
  castTimerSec,
  episodesTimerSec = null,
  onUpdateProjectDefaults,
  onUpdateProjectMeta,
  onUpdateSettings,
  settingsOpen,
  setSettingsOpen,
}: TopBarProps) {
  const { activeProject, settings, apiKeysConfigured } = snapshot;

  const [titleDraft, setTitleDraft] = React.useState(
    activeProject?.title ?? "Untitled Script"
  );
  const [capInput, setCapInput] = React.useState(
    settings.maxSessionSpendUsd.toFixed(2)
  );
  const [customCursorOn, setCustomCursorOn] = React.useState(true);
  const [liveVideoRates, setLiveVideoRates] = React.useState<
    Record<
      OpenRouterVideoModelId,
      { ratesPerSecUsd: Record<VideoResolution, number> }
    > | null
  >(null);

  React.useEffect(() => {
    setCustomCursorOn(getStudioCursorEnabled());
  }, []);

  React.useEffect(() => {
    if (!settingsOpen) return;
    let cancelled = false;
    fetch("/api/openrouter/video-models", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          data: {
            models?: Record<
              OpenRouterVideoModelId,
              { ratesPerSecUsd: Record<VideoResolution, number> }
            >;
          } | null
        ) => {
          if (!cancelled && data?.models) {
            setLiveVideoRates(data.models);
          }
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [settingsOpen]);

  React.useEffect(() => {
    setTitleDraft(activeProject?.title ?? "Untitled Script");
  }, [activeProject?.id, activeProject?.title]);

  React.useEffect(() => {
    setCapInput(settings.maxSessionSpendUsd.toFixed(2));
  }, [settings.maxSessionSpendUsd]);

  const meta = React.useMemo(
    () => parseProjectMeta(activeProject?.paletteJson),
    [activeProject?.paletteJson]
  );

  const lockedStyleLabel = React.useMemo(() => {
    if (!meta.formatLocked) return null;
    const preset = STYLE_PRESETS.find((s) => s.id === meta.stylePreset);
    return preset?.label ?? "Cinematic Film";
  }, [meta.formatLocked, meta.stylePreset]);

  const primaryAssets = snapshot.assets.filter(
    (a) =>
      a.type !== "character_variant" &&
      !meta.assetMeta?.[a.id]?.parentAssetId
  );
  const readyAssetsCount = primaryAssets.filter((a) =>
    Boolean(a.localFilePath)
  ).length;

  const readyClipsCount = snapshot.clips.filter(
    (c) =>
      c.status === "passed" ||
      c.status === "upscaled" ||
      Boolean(c.localVideoPath)
  ).length;

  const commitTitle = async () => {
    const trimmed = titleDraft.trim() || "Untitled Script";
    setTitleDraft(trimmed);
    if (activeProject && trimmed !== activeProject.title) {
      await onUpdateProjectDefaults({ title: trimmed });
    }
  };

  const spendRatio =
    settings.maxSessionSpendUsd > 0
      ? Math.min(
          1,
          settings.currentSessionSpendUsd / settings.maxSessionSpendUsd
        )
      : 1;

  const isAtCap =
    settings.currentSessionSpendUsd >= settings.maxSessionSpendUsd;

  const handleSaveCap = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(capInput);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      await onUpdateSettings({ maxSessionSpendUsd: parsed });
    }
  };

  const stages: {
    id: StudioStage;
    label: string;
    badgeText?: string | null;
  }[] = [
    {
      id: 1,
      label: "Script",
      badgeText:
        scriptTimerSec !== null && scriptTimerSec > 0
          ? formatTimerMmSs(scriptTimerSec)
          : null,
    },
    {
      id: 2,
      label: "Cast & Sets",
      badgeText:
        primaryAssets.length > 0
          ? `${readyAssetsCount}/${primaryAssets.length}${
              castTimerSec !== null ? ` ${formatTimerMmSs(castTimerSec)}` : ""
            }`
          : castTimerSec !== null
            ? formatTimerMmSs(castTimerSec)
            : null,
    },
    {
      id: 3,
      label: "Episodes",
      badgeText:
        snapshot.clips.length > 0
          ? `${readyClipsCount}/${snapshot.clips.length}${
              episodesTimerSec !== null
                ? ` ${formatTimerMmSs(episodesTimerSec)}`
                : ""
            }`
          : episodesTimerSec !== null
            ? formatTimerMmSs(episodesTimerSec)
            : null,
    },
    {
      id: 4,
      label: "Edit",
      badgeText: null,
    },
  ];

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[rgba(148,179,224,0.14)] bg-[#0b1120]/90 px-4 backdrop-blur-md">
      {/* Left: [← Home] + Editable Project Title + Subtle Format/Style Subtitle */}
      <div className="flex flex-1 items-center gap-2.5 min-w-0">
        <Link
          href="/"
          title="Back to Launch Screen"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[rgba(148,179,224,0.16)] bg-[#050811]/70 px-2.5 text-xs font-medium text-[#94a3b8] transition-[transform,border-color,color] duration-150 hover:border-[rgba(147,197,253,0.4)] hover:text-[#f1f5f9] active:scale-[0.97]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Home</span>
        </Link>

        <div className="flex min-w-0 flex-col">
          <input
            type="text"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={() => void commitTitle()}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.currentTarget.blur();
              }
            }}
            aria-label="Project title"
            className="h-6 min-w-[96px] w-full max-w-[14rem] truncate rounded border border-transparent bg-transparent px-1.5 text-xs font-semibold text-[#f1f5f9] transition-colors hover:border-[rgba(148,179,224,0.16)] hover:bg-[#050811]/50 focus:border-[rgba(147,197,253,0.45)] focus:bg-[#050811]/80 focus:outline-none"
          />
          {lockedStyleLabel && activeProject && (
            <span className="flex items-center gap-1 truncate px-1 text-[10px] text-[#94a3b8]">
              <AspectRatioShape
                ratio={activeProject.defaultAspectRatio as AspectRatio}
                size="compact"
                className="-ml-1"
              />
              <span>
                {activeProject.defaultAspectRatio} · {lockedStyleLabel}
              </span>
            </span>
          )}
        </div>
      </div>

      {/* Center: Animated 4-Stage Stepper with Live MM:SS Timers & Ready/Total Counts */}
      <nav
        aria-label="Production stages"
        className="flex items-center gap-1 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/85 p-1"
      >
        {stages.map((stage, idx) => {
          const isActive = activeStage === stage.id;
          return (
            <React.Fragment key={stage.id}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={() => onStageChange(stage.id)}
                className={cn(
                  "relative flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 lg:px-3.5 py-1.5 text-xs font-medium transition-colors duration-150",
                  isActive
                    ? "text-[#f1f5f9] font-semibold"
                    : "text-[#94a3b8] hover:text-[#f1f5f9]"
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId="active-stage-pill"
                    transition={{
                      type: "spring",
                      stiffness: 380,
                      damping: 32,
                      mass: 0.8,
                    }}
                    className="absolute inset-0 rounded-lg border border-[rgba(147,197,253,0.42)] bg-[rgba(30,52,96,0.62)] shadow-[0_0_20px_rgba(59,130,246,0.18)]"
                  />
                )}
                <span className="relative z-10 font-mono text-[11px] tabular-nums opacity-75">
                  {stage.id}
                </span>
                <span className="relative z-10">{stage.label}</span>
                {stage.badgeText && (
                  <span className="relative z-10 rounded bg-black/35 px-1.5 py-0.5 font-mono text-[10px] text-blue-200 tabular-nums">
                    {stage.badgeText}
                  </span>
                )}
                {isActive && (
                  <motion.span
                    layoutId="active-stage-dot"
                    transition={{
                      type: "spring",
                      stiffness: 380,
                      damping: 32,
                      mass: 0.8,
                    }}
                    className="absolute -bottom-0.5 left-1/2 z-20 h-1 w-3 -translate-x-1/2 rounded-full bg-[#60a5fa] shadow-[0_0_8px_#60a5fa]"
                  />
                )}
              </motion.button>
              {idx < stages.length - 1 && (
                <span className="px-0.5 text-[10px] text-[#94a3b8]/35 select-none">
                  →
                </span>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Right: Compact [Spend: $0.00 / $5.00] Badge + [Settings ⚙] */}
      <div className="flex flex-1 items-center justify-end gap-2">
        <motion.button
          type="button"
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.97 }}
          onClick={() => setSettingsOpen(true)}
          className={cn(
            "inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors",
            isAtCap
              ? "border-rose-500/45 bg-rose-500/12 text-rose-200"
              : "border-[rgba(148,179,224,0.16)] bg-[#050811]/70 text-[#e2e8f0] hover:border-[rgba(147,197,253,0.4)]"
          )}
        >
          <Wallet
            className={cn(
              "h-3.5 w-3.5",
              isAtCap ? "text-rose-400" : "text-[#34d399]"
            )}
          />
          <span className="font-mono text-[11px]">
            Spend: {formatUsd(settings.currentSessionSpendUsd)} /{" "}
            {formatUsd(settings.maxSessionSpendUsd)}
          </span>
        </motion.button>

        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 border-[rgba(148,179,224,0.16)] bg-[#050811]/70 text-[#e2e8f0] hover:border-[rgba(147,197,253,0.45)]"
            >
              <Settings className="h-3.5 w-3.5 text-[#94a3b8]" />
              <span className="hidden sm:inline">Settings</span>
            </Button>
          </DialogTrigger>

          <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.94)] text-[#f1f5f9] backdrop-blur-2xl">
            <DialogHeader>
              <DialogTitle>Studio Settings &amp; Spend Guard</DialogTitle>
              <DialogDescription className="text-[#94a3b8]">
                Project-wide aspect ratio, OpenRouter &amp; Tein adapters,
                resolution defaults, and hard session spend cap.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              {/* Video Generation Provider, Model & Resolution Controls */}
              {(() => {
                const activeVideoProvider: VideoProviderId =
                  settings.videoProvider === "tein" ? "tein" : "openrouter";
                const activeOrModel: OpenRouterVideoModelId =
                  settings.openrouterVideoModel === "alibaba/happywan" ||
                  settings.openrouterVideoModel === "alibaba/wan-3.0"
                    ? settings.openrouterVideoModel
                    : "meta/muse-video-2";
                const isMuse = activeOrModel === "meta/muse-video-2";
                const activeRes: VideoResolution = isMuse
                  ? "720p"
                  : settings.defaultVideoResolution === "480p" ||
                      settings.defaultVideoResolution === "1080p"
                    ? settings.defaultVideoResolution
                    : "720p";

                return (
                  <div className="space-y-3 rounded-xl border border-[rgba(148,179,224,0.18)] bg-[#050811]/75 p-3.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#f1f5f9]">
                        Video Generation
                      </span>
                      <Badge
                        variant={
                          activeVideoProvider === "openrouter"
                            ? apiKeysConfigured.openrouter
                              ? "emerald"
                              : "outline"
                            : apiKeysConfigured.tein
                              ? "emerald"
                              : "outline"
                        }
                      >
                        {activeVideoProvider === "openrouter"
                          ? apiKeysConfigured.openrouter
                            ? "OpenRouter Live"
                            : "Add OpenRouter Key"
                          : apiKeysConfigured.tein
                            ? "Tein Live"
                            : "Tein Key Missing"}
                      </Badge>
                    </div>

                    {/* Active Video Provider Toggle */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSettings({ videoProvider: "openrouter" })
                        }
                        className={cn(
                          "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors",
                          activeVideoProvider === "openrouter"
                            ? "border-sky-400/70 bg-sky-500/12 text-white"
                            : "border-slate-700/50 bg-slate-900/50 text-slate-300 hover:border-slate-500"
                        )}
                      >
                        <span className="text-xs font-semibold">OpenRouter</span>
                        <span className="text-[10px] text-[#94a3b8]">
                          Primary · Uses OPENROUTER_API_KEY
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateSettings({ videoProvider: "tein" })
                        }
                        className={cn(
                          "flex flex-col items-start rounded-lg border px-3 py-2 text-left transition-colors",
                          activeVideoProvider === "tein"
                            ? "border-sky-400/70 bg-sky-500/12 text-white"
                            : "border-slate-700/50 bg-slate-900/50 text-slate-300 hover:border-slate-500"
                        )}
                      >
                        <span className="text-xs font-semibold">Tein</span>
                        <span className="text-[10px] text-[#94a3b8]">
                          {apiKeysConfigured.tein
                            ? "Connected · Secondary provider"
                            : "Optional — add Tein key to enable"}
                        </span>
                      </button>
                    </div>

                    {activeVideoProvider === "openrouter" ? (
                      <>
                        {/* Default OpenRouter Video Model Cards */}
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-medium text-[#cbd5e1]">
                            Default OpenRouter Video Model
                          </label>
                          <div className="space-y-1.5">
                            {OPENROUTER_VIDEO_MODELS.map((m) => {
                              const selected = activeOrModel === m.id;
                              const liveRates =
                                liveVideoRates?.[m.id]?.ratesPerSecUsd;
                              const rateDisplay = liveRates
                                ? m.id === "meta/muse-video-2"
                                  ? `$${liveRates["720p"].toFixed(2)}/sec`
                                  : `from $${Math.min(
                                      liveRates["480p"],
                                      liveRates["720p"],
                                      liveRates["1080p"]
                                    ).toFixed(2)}/sec`
                                : m.rateBadge;
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() =>
                                    void onUpdateSettings({
                                      openrouterVideoModel: m.id,
                                    })
                                  }
                                  className={cn(
                                    "flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors",
                                    selected
                                      ? "border-sky-400/70 bg-sky-500/15 text-white"
                                      : "border-slate-700/50 bg-slate-900/55 text-slate-300 hover:border-slate-500"
                                  )}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-xs font-semibold">
                                      <span>{m.label}</span>
                                      {m.id === "meta/muse-video-2" && (
                                        <span className="rounded bg-sky-400/20 px-1.5 py-0.5 text-[9px] font-medium text-sky-200">
                                          Primary
                                        </span>
                                      )}
                                    </div>
                                    <div className="truncate text-[10px] text-[#94a3b8]">
                                      {m.specsText}
                                    </div>
                                  </div>
                                  <span className="shrink-0 rounded-md bg-slate-950/80 px-2 py-0.5 font-mono text-[10px] font-medium text-sky-200">
                                    {rateDisplay}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Default Video Resolution Selector with Smart Model Guard */}
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <label className="text-[11px] font-medium text-[#cbd5e1]">
                              Default Video Resolution
                            </label>
                            {isMuse && (
                              <span className="text-[10px] text-sky-300">
                                Muse Video 2 renders natively at 720p
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: "480p", label: "480p", sub: "Draft / Cheap" },
                                { id: "720p", label: "720p", sub: "Standard" },
                                { id: "1080p", label: "1080p", sub: "Master" },
                              ] as const
                            ).map((res) => {
                              const disabled = isMuse && res.id !== "720p";
                              const selected = activeRes === res.id;
                              return (
                                <button
                                  key={res.id}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() =>
                                    void onUpdateSettings({
                                      defaultVideoResolution: res.id,
                                    })
                                  }
                                  className={cn(
                                    "flex flex-col items-center rounded-lg border py-1.5 text-center transition-colors",
                                    selected
                                      ? "border-sky-400 bg-sky-400/20 text-white"
                                      : "border-slate-700/50 bg-slate-900/60 text-slate-300 hover:border-slate-500",
                                    disabled &&
                                      "cursor-not-allowed opacity-35 hover:border-slate-700/50"
                                  )}
                                >
                                  <span className="font-mono text-xs font-semibold">
                                    {res.label}
                                  </span>
                                  <span className="text-[9px] text-[#94a3b8]">
                                    {res.sub}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </>
                    ) : (
                      activeProject && (
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="text-[11px] font-medium text-[#cbd5e1]">
                              Tein Video Model
                            </label>
                            <Select
                              value={activeProject.defaultVideoModel}
                              onValueChange={(val) =>
                                onUpdateProjectDefaults({
                                  defaultVideoModel: val as VideoModelId,
                                })
                              }
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectLabel>Tein Video Adapters</SelectLabel>
                                  {VIDEO_MODELS.map((m) => (
                                    <SelectItem key={m.id} value={m.id}>
                                      {m.label}
                                    </SelectItem>
                                  ))}
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1">
                            <label className="text-[11px] font-medium text-[#cbd5e1]">
                              Tein Queue Tier
                            </label>
                            <Select
                              value={settings.defaultQueueTier}
                              onValueChange={(val) =>
                                onUpdateSettings({
                                  defaultQueueTier: val as QueueTier,
                                })
                              }
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectGroup>
                                  <SelectLabel>Tein Queue</SelectLabel>
                                  <SelectItem value="vip">
                                    VIP Slow-Queue (Lowest Cost)
                                  </SelectItem>
                                  <SelectItem value="standard">
                                    Standard
                                  </SelectItem>
                                  <SelectItem value="priority">
                                    Priority
                                  </SelectItem>
                                </SelectGroup>
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                      )
                    )}
                  </div>
                );
              })()}

              {activeProject && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Default Aspect Ratio
                    </label>
                    <Select
                      value={activeProject.defaultAspectRatio}
                      onValueChange={(val) =>
                        onUpdateProjectDefaults({
                          defaultAspectRatio: val as AspectRatio,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Aspect Ratio</SelectLabel>
                          {ASPECT_RATIO_DISPLAY_ORDER.map((ratio) => (
                            <SelectItem key={ratio} value={ratio}>
                              <span className="flex items-center gap-2">
                                <AspectRatioShape
                                  ratio={ratio}
                                  size="compact"
                                  selected={
                                    activeProject.defaultAspectRatio === ratio
                                  }
                                />
                                <span>{ratio}</span>
                              </span>
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Image Provider
                    </label>
                    <Select
                      value={meta.imageProvider ?? "openrouter"}
                      onValueChange={(val) =>
                        onUpdateProjectMeta({
                          imageProvider: val as ImageProviderId,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Stage 2 Image Backend</SelectLabel>
                          <SelectItem value="openrouter">
                            OpenRouter (Testing)
                          </SelectItem>
                          <SelectItem value="tein">
                            Tein (Production)
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      {(meta.imageProvider ?? "openrouter") === "openrouter"
                        ? "OpenRouter Image Model"
                        : "Tein Image Model"}
                    </label>
                    {(meta.imageProvider ?? "openrouter") === "openrouter" ? (
                      <Select
                        value={
                          meta.openrouterImageModel ?? "meta/muse-image-2"
                        }
                        onValueChange={(val) =>
                          onUpdateProjectMeta({
                            openrouterImageModel:
                              val as OpenRouterImageModelId,
                          })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>
                              OpenRouter /api/v1/images
                            </SelectLabel>
                            {OPENROUTER_IMAGE_MODELS.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    ) : (
                      <Select
                        value={activeProject.defaultImageModel}
                        onValueChange={(val) =>
                          onUpdateProjectDefaults({
                            defaultImageModel: val as ImageModelId,
                          })
                        }
                      >
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectLabel>Tein Image Adapters</SelectLabel>
                            {IMAGE_MODELS.map((m) => (
                              <SelectItem key={m.id} value={m.id}>
                                {m.label}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  </div>
                </div>
              )}

              {/* Hard Session Spend Guard */}
              <div className="rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/75 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#94a3b8]">Session Spend Meter</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatUsd(settings.currentSessionSpendUsd)} /{" "}
                    {formatUsd(settings.maxSessionSpendUsd)}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#111a2e]">
                  <div
                    className={cn(
                      "h-full transition-all duration-200",
                      isAtCap ? "bg-rose-500" : "bg-[#34d399]"
                    )}
                    style={{ width: `${Math.round(spendRatio * 100)}%` }}
                  />
                </div>

                <form
                  onSubmit={handleSaveCap}
                  className="flex items-center justify-between gap-2 pt-1"
                >
                  <div className="flex flex-1 items-center gap-2">
                    <span className="whitespace-nowrap text-xs text-[#94a3b8]">
                      Cap (USD):
                    </span>
                    <Input
                      type="number"
                      step="0.10"
                      min="0"
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value)}
                      className="h-7 w-24 font-mono tabular-nums"
                    />
                    <Button type="submit" size="sm" className="h-7">
                      Update
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7"
                    onClick={() =>
                      onUpdateSettings({ resetSessionSpend: true })
                    }
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </Button>
                </form>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/50 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-medium">
                    Ask before generating
                  </div>
                  <div className="text-[11px] text-[#94a3b8]">
                    Confirm USD cost before dispatching paid Tein or Kie.ai jobs
                  </div>
                </div>
                <Switch
                  checked={Boolean(settings.askBeforeGenerating)}
                  onCheckedChange={(checked) =>
                    onUpdateSettings({ askBeforeGenerating: checked })
                  }
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/50 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-medium">
                    Custom Studio Cursor
                  </div>
                  <div className="text-[11px] text-[#94a3b8]">
                    Notched dart pointer with soft borderless shade (desktop mouse)
                  </div>
                </div>
                <Switch
                  checked={customCursorOn}
                  onCheckedChange={(checked) => {
                    setCustomCursorOn(checked);
                    setStudioCursorEnabled(checked);
                  }}
                />
              </div>

              <GatewayStatusGrid status={apiKeysConfigured} />
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </header>
  );
}

function GatewayStatusGrid({ status }: { status: ApiKeysStatus }) {
  const items = [
    { key: "openrouter", label: "OpenRouter", live: status.openrouter },
    { key: "tein", label: "Tein Media", live: status.tein },
    { key: "kie", label: "Kie.ai Audio", live: status.kie },
    { key: "higgsfield", label: "Higgsfield", live: status.higgsfield },
  ];
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((item) => (
        <div
          key={item.key}
          className="flex items-center justify-between rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/60 px-2.5 py-1.5 text-[11px]"
        >
          <span className="text-[#cbd5e1]">{item.label}</span>
          <Badge variant={item.live ? "emerald" : "outline"}>
            {item.live ? "Live" : "Local Sim"}
          </Badge>
        </div>
      ))}
    </div>
  );
}
