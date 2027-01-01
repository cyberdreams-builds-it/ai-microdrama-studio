"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  MapPin,
  Maximize2,
  Merge,
  Minus,
  MoreVertical,
  Package,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Scissors,
  Settings,
  Sparkles,
  Trash2,
  User,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  AssetRow,
  ClipRow,
  ClipTakeRow,
  EpisodeRow,
  ProjectRow,
  StudioSettingsRow,
} from "@/db/schema";
import {
  type AspectRatio,
  OPENROUTER_VIDEO_MODELS,
  type OpenRouterVideoModelId,
  type QueueTier,
  type VideoModelId,
  type VideoProviderId,
  type VideoResolution,
} from "@/lib/adapters/types";
import { estimateImageCostUsd, estimateVideoCostUsd } from "@/lib/pricing";
import { getTeinModelRefLimit } from "@/lib/prompts/stage-3-planning";
import { cn, formatUsd } from "@/lib/utils";
import {
  type ClipContinuityMode,
  type ClipSizingMode,
  type EpisodePlanStatus,
  formatTimerMmSs,
  parseProjectMeta,
  type StudioStage,
} from "@/types/studio";

type LiveOpenRouterRatesMap = Partial<
  Record<OpenRouterVideoModelId, Record<VideoResolution, number>>
>;

function isOpenRouterModel(val: string | null | undefined): val is OpenRouterVideoModelId {
  return (
    val === "meta/muse-video-2" ||
    val === "alibaba/happywan" ||
    val === "alibaba/wan-3.0"
  );
}

export interface ClipPatchPayload extends Partial<ClipRow> {
  action?:
    | "generate"
    | "upscale_1080p"
    | "select_take"
    | "extract_last_frame"
    | "split_clip"
    | "merge_next"
    | "clear_takes";
  draftCount?: number;
  takeId?: string;
  resolution?: "480p" | "720p" | "1080p" | "4k";
}

interface Stage3ClipsProps {
  project: ProjectRow;
  episode: EpisodeRow | null;
  episodes: EpisodeRow[];
  assets: AssetRow[];
  clips: ClipRow[];
  clipTakes: ClipTakeRow[];
  settings: StudioSettingsRow;
  defaultQueueTier: QueueTier;
  selectedModel: string;
  planningEpisodeIds: string[];
  generatingClipIds: string[];
  onSetEpisodePlanning: (episodeId: string, active: boolean) => void;
  onSetClipGenerating: (clipId: string, active: boolean) => void;
  onSelectEpisode: (episodeId: string) => void;
  onCreateEpisode: () => Promise<void>;
  onUpdateEpisode: (
    episodeId: string,
    patch: {
      action?: "clear_clips";
      title?: string;
      synopsis?: string;
      scriptMd?: string;
      planStatus?: EpisodePlanStatus;
      targetClipDurationSec?: number;
      clipSizingMode?: ClipSizingMode;
    }
  ) => Promise<void>;
  onCreateClip: (payload: {
    episodeId: string;
    sceneCode?: string;
    title?: string;
    continuityMode?: ClipContinuityMode;
    aspectRatio: AspectRatio;
    videoModel: string;
    queueTier: QueueTier;
    durationSec: number;
    locationAssetId?: string | null;
    attachmentAssetIds?: string[];
  }) => Promise<void>;
  onUpdateClip: (
    id: string,
    patch: ClipPatchPayload,
    confirmMeta?: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
      aspectNote?: string;
    }
  ) => Promise<void>;
  onDeleteClip: (id: string) => Promise<void>;
  onConfirmPaid: (
    confirmMeta: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
      aspectNote?: string;
    },
    actionFn: () => Promise<void>
  ) => Promise<void>;
  onOpenSettings: () => void;
  onNotify: (msg: string) => void;
  onRefresh: () => Promise<void>;
  onAdvanceStage: (stage: StudioStage) => void;
}

const TEIN_STAGE3_MODELS: {
  id: VideoModelId;
  label: string;
  shortLabel: string;
  refLimit: number;
}[] = [
  { id: "seedance_2_5", label: "Seedance", shortLabel: "Seedance", refLimit: 4 },
  { id: "magi_2", label: "Magi-2", shortLabel: "Magi-2", refLimit: 3 },
  { id: "happywan", label: "Happy Wan", shortLabel: "Happy Wan", refLimit: 3 },
  {
    id: "muse_video_2",
    label: "Muse Video",
    shortLabel: "Muse Video",
    refLimit: 4,
  },
  { id: "kling_4_5", label: "Kling", shortLabel: "Kling", refLimit: 4 },
];

function getFilmstripRatioClass(ratio: string): string {
  switch (ratio) {
    case "16:9":
      return "h-[118px] aspect-video";
    case "21:9":
      return "h-[104px] aspect-[21/9]";
    case "3:2":
      return "h-[126px] aspect-[3/2]";
    case "4:3":
      return "h-[132px] aspect-[4/3]";
    case "5:4":
      return "h-[136px] aspect-[5/4]";
    case "1:1":
      return "h-[144px] aspect-square";
    case "4:5":
      return "h-[152px] aspect-[4/5]";
    case "3:4":
      return "h-[154px] aspect-[3/4]";
    case "2:3":
      return "h-[158px] aspect-[2/3]";
    case "9:16":
    default:
      return "h-[164px] aspect-[9/16]";
  }
}

function getInspectorVideoRatioClass(ratio: string): string {
  switch (ratio) {
    case "16:9":
      return "h-[240px] sm:h-[270px] aspect-video";
    case "21:9":
      return "h-[190px] sm:h-[220px] aspect-[21/9]";
    case "3:2":
      return "h-[260px] sm:h-[290px] aspect-[3/2]";
    case "4:3":
      return "h-[280px] sm:h-[310px] aspect-[4/3]";
    case "5:4":
      return "h-[290px] sm:h-[325px] aspect-[5/4]";
    case "1:1":
      return "h-[320px] sm:h-[360px] aspect-square";
    case "4:5":
      return "h-[360px] sm:h-[400px] aspect-[4/5]";
    case "3:4":
      return "h-[370px] sm:h-[410px] aspect-[3/4]";
    case "2:3":
      return "h-[380px] sm:h-[420px] aspect-[2/3]";
    case "9:16":
    default:
      return "h-[380px] sm:h-[420px] aspect-[9/16]";
  }
}

function toMediaSrc(rawPath: string | null | undefined): string {
  if (!rawPath) return "";
  if (
    rawPath.startsWith("/assets/videos/") ||
    rawPath.startsWith("/assets/frames/")
  ) {
    return rawPath;
  }
  if (rawPath.startsWith("http://") || rawPath.startsWith("https://")) {
    return rawPath;
  }
  return `/api/media?path=${encodeURIComponent(rawPath)}`;
}

function parseIdArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function isClipReady(clip: ClipRow): boolean {
  return (
    Boolean(clip.localVideoPath) ||
    clip.status === "passed" ||
    clip.status === "upscaled"
  );
}

export function Stage3Clips({
  project,
  episode,
  episodes,
  assets,
  clips,
  clipTakes,
  settings,
  defaultQueueTier,
  selectedModel,
  planningEpisodeIds,
  generatingClipIds,
  onSetEpisodePlanning,
  onSetClipGenerating,
  onSelectEpisode,
  onCreateEpisode,
  onUpdateEpisode,
  onCreateClip,
  onUpdateClip,
  onDeleteClip,
  onConfirmPaid,
  onOpenSettings,
  onNotify,
  onRefresh,
  onAdvanceStage,
}: Stage3ClipsProps) {
  const projectMeta = React.useMemo(
    () => parseProjectMeta(project.paletteJson),
    [project.paletteJson]
  );

  const primaryAssets = React.useMemo(
    () =>
      assets.filter(
        (a) =>
          a.type !== "character_variant" &&
          !projectMeta.assetMeta?.[a.id]?.parentAssetId
      ),
    [assets, projectMeta.assetMeta]
  );

  const videoAspectRatio =
    project.defaultAspectRatio === "Auto"
      ? "9:16"
      : project.defaultAspectRatio || "9:16";

  const imageProvider = projectMeta.imageProvider ?? "openrouter";
  const activeImageModelId =
    imageProvider === "openrouter"
      ? (projectMeta.openrouterImageModel ?? "meta/muse-image-2")
      : project.defaultImageModel;
  const startFrameCostUsd = estimateImageCostUsd(activeImageModelId);

  // Per-episode planning phase override & AbortControllers for responsive Pause
  const [localPlanPhase, setLocalPlanPhase] = React.useState<
    Record<string, EpisodePlanStatus | undefined>
  >({});
  const abortControllersRef = React.useRef<Record<string, AbortController>>({});

  // Active selected clip per episode
  const [selectedClipByEp, setSelectedClipByEp] = React.useState<
    Record<string, string>
  >({});

  // Missing Tein API Key banner with quick Open Settings button
  const [missingTeinBanner, setMissingTeinBanner] = React.useState<
    string | null
  >(null);

  // Sequential episode preview player modal
  const [previewEpisodeId, setPreviewEpisodeId] = React.useState<string | null>(
    null
  );
  const [previewClipIdx, setPreviewClipIdx] = React.useState(0);

  // Full-view video lightbox modal
  const [lightboxVideo, setLightboxVideo] = React.useState<{
    title: string;
    src: string;
  } | null>(null);

  // Batch generation running flag
  const [batchGeneratingEpId, setBatchGeneratingEpId] = React.useState<
    string | null
  >(null);

  // Live OpenRouter video rates fetched from /api/openrouter/video-models
  const [liveOpenRouterRates, setLiveOpenRouterRates] =
    React.useState<LiveOpenRouterRatesMap>({});

  React.useEffect(() => {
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
            const next: LiveOpenRouterRatesMap = {};
            for (const key of Object.keys(data.models) as OpenRouterVideoModelId[]) {
              next[key] = data.models[key].ratesPerSecUsd;
            }
            setLiveOpenRouterRates(next);
          }
        }
      )
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const activeVideoProvider: VideoProviderId =
    settings.videoProvider === "tein" ? "tein" : "openrouter";
  const defaultOrModel: OpenRouterVideoModelId = isOpenRouterModel(
    settings.openrouterVideoModel
  )
    ? settings.openrouterVideoModel
    : "meta/muse-video-2";
  const defaultOrRes: VideoResolution =
    defaultOrModel === "meta/muse-video-2"
      ? "720p"
      : settings.defaultVideoResolution === "480p" ||
          settings.defaultVideoResolution === "1080p"
        ? settings.defaultVideoResolution
        : "720p";

  // Auto-resume polling for any clip with an active OpenRouter pending/in_progress take (survives page reload!)
  const activePollingClipKey = React.useMemo(() => {
    const ids = new Set<string>();
    for (const t of clipTakes) {
      if (
        t.provider === "openrouter" &&
        (t.jobStatus === "pending" || t.jobStatus === "in_progress")
      ) {
        ids.add(t.clipId);
      }
    }
    return Array.from(ids).sort().join(",");
  }, [clipTakes]);

  React.useEffect(() => {
    if (!activePollingClipKey) return;
    const activeIds = activePollingClipKey.split(",").filter(Boolean);
    let stopped = false;
    let timerId: number | null = null;

    const pollOnce = async () => {
      if (stopped) return;
      let nextDelayMs = 12000;
      let shouldRefresh = false;

      for (const cid of activeIds) {
        const clipObj = clips.find((c) => c.id === cid);
        if (!clipObj) continue;
        try {
          const res = await fetch(
            `/api/episodes/${clipObj.episodeId}/clips/${clipObj.id}/status`,
            { cache: "no-store" }
          );
          if (!res.ok) continue;
          const data = (await res.json().catch(() => ({}))) as {
            polling?: boolean;
            rateLimited?: boolean;
            retryAfterSec?: number;
            status?: string;
            errorMessage?: string | null;
          };
          if (data.rateLimited && data.retryAfterSec) {
            nextDelayMs = Math.max(nextDelayMs, data.retryAfterSec * 1000);
          }
          if (!data.polling) {
            shouldRefresh = true;
            if (data.status === "passed") {
              onNotify(
                `Clip ${clipObj.clipNumber || clipObj.sceneCode} video ready`
              );
            } else if (data.errorMessage) {
              onNotify(data.errorMessage);
            }
          }
        } catch {
          // Transient network error; retry next interval
        }
      }

      if (shouldRefresh && !stopped) {
        await onRefresh();
      }
      if (!stopped) {
        timerId = window.setTimeout(() => void pollOnce(), nextDelayMs);
      }
    };

    // Initial check after short delay, then every 12s
    timerId = window.setTimeout(() => void pollOnce(), 3500);
    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activePollingClipKey, clips, onNotify, onRefresh]);

  const resolveClipEffectiveConfig = React.useCallback(
    (c: ClipRow) => {
      const provider: VideoProviderId = activeVideoProvider;
      const model: VideoModelId =
        provider === "openrouter"
          ? isOpenRouterModel(c.videoModel)
            ? c.videoModel
            : defaultOrModel
          : !isOpenRouterModel(c.videoModel) && c.videoModel
            ? (c.videoModel as VideoModelId)
            : ((project.defaultVideoModel as VideoModelId) || "seedance_2_5");
      const resolution: VideoResolution =
        provider === "openrouter"
          ? model === "meta/muse-video-2"
            ? "720p"
            : c.resolution === "480p" ||
                c.resolution === "720p" ||
                c.resolution === "1080p"
              ? c.resolution
              : defaultOrRes
          : "720p";
      return { provider, model, resolution };
    },
    [activeVideoProvider, defaultOrModel, defaultOrRes, project.defaultVideoModel]
  );

  const activeEpisode = episode ?? episodes[0] ?? null;

  // Ensure every planned episode has a valid selected clip
  React.useEffect(() => {
    setSelectedClipByEp((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const ep of episodes) {
        const epClips = clips.filter((c) => c.episodeId === ep.id);
        if (epClips.length === 0) continue;
        const currentSel = next[ep.id];
        if (!currentSel || !epClips.some((c) => c.id === currentSel)) {
          next[ep.id] = epClips[0].id;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [episodes, clips]);

  // Two-step Episode Planning (Pass 1: Split -> Pass 2: Prompts) with AbortController
  const handlePlanEpisode = async (
    ep: EpisodeRow,
    clipSizingMode: ClipSizingMode
  ) => {
    if (planningEpisodeIds.includes(ep.id)) return;

    const controller = new AbortController();
    abortControllersRef.current[ep.id] = controller;

    onSelectEpisode(ep.id);
    onSetEpisodePlanning(ep.id, true);
    setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: "splitting" }));

    try {
      // Phase 1: Splitting into clips (1 of 2)
      const splitRes = await fetch(`/api/episodes/${ep.id}/plan/split`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          model: selectedModel,
          clipSizingMode,
        }),
      });

      const splitData = (await splitRes.json().catch(() => ({}))) as {
        ok?: boolean;
        aborted?: boolean;
        error?: string;
        clips?: ClipRow[];
      };

      if (!splitRes.ok || !splitData.ok) {
        if (!splitData.aborted) {
          onNotify(splitData.error || "Failed to split episode into clips");
        }
        setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: undefined }));
        await onRefresh();
        return;
      }

      if (splitData.clips?.[0]) {
        setSelectedClipByEp((prev) => ({
          ...prev,
          [ep.id]: splitData.clips![0].id,
        }));
      }

      // Phase 2: Writing prompts (2 of 2)
      setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: "writing_prompts" }));
      await onRefresh();

      const promptsRes = await fetch(`/api/episodes/${ep.id}/plan/prompts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ model: selectedModel }),
      });

      const promptsData = (await promptsRes.json().catch(() => ({}))) as {
        ok?: boolean;
        aborted?: boolean;
        error?: string;
      };

      if (!promptsRes.ok || !promptsData.ok) {
        if (!promptsData.aborted) {
          onNotify(promptsData.error || "Failed to compile clip prompts");
        }
      } else {
        onNotify(
          `Episode ${ep.episodeNumber} planned into ${splitData.clips?.length ?? 6} sequential clips`
        );
      }

      setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: undefined }));
      await onRefresh();
    } catch (err) {
      if ((err as Error)?.name === "AbortError") {
        onNotify(`Paused planning for Episode ${ep.episodeNumber}`);
      } else {
        onNotify(
          err instanceof Error ? err.message : "Episode planning interrupted"
        );
      }
      setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: undefined }));
      await onRefresh();
    } finally {
      delete abortControllersRef.current[ep.id];
      onSetEpisodePlanning(ep.id, false);
    }
  };

  const handlePausePlanning = async (ep: EpisodeRow) => {
    const ctrl = abortControllersRef.current[ep.id];
    if (ctrl) {
      ctrl.abort();
      delete abortControllersRef.current[ep.id];
    }
    setLocalPlanPhase((prev) => ({ ...prev, [ep.id]: undefined }));
    onSetEpisodePlanning(ep.id, false);
    await fetch(`/api/episodes/${ep.id}/plan/split`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ abortReset: true }),
    }).catch(() => {});
    await onRefresh();
  };

  // Single Clip Video Generation (OpenRouter Async 202 + Polling OR Tein)
  const dispatchClipGeneration = async (
    ep: EpisodeRow,
    clip: ClipRow,
    options: {
      provider: VideoProviderId;
      videoModel: VideoModelId;
      resolution: VideoResolution;
      durationSec: number;
      queueTier: QueueTier;
      variations: number;
      skipConfirm?: boolean;
      awaitCompletion?: boolean;
    }
  ): Promise<{ ok: boolean; missingKey?: boolean }> => {
    const effectiveRes: VideoResolution =
      options.videoModel === "meta/muse-video-2" ? "720p" : options.resolution;
    const singleEst = estimateVideoCostUsd({
      model: options.videoModel,
      queueTier: options.queueTier,
      durationSec: options.durationSec,
      resolution: effectiveRes,
      liveOpenRouterRates,
    });
    const totalEst = Number((singleEst.costUsd * options.variations).toFixed(4));
    const modelLabel =
      OPENROUTER_VIDEO_MODELS.find((m) => m.id === options.videoModel)?.shortLabel ??
      TEIN_STAGE3_MODELS.find((m) => m.id === options.videoModel)?.label ??
      options.videoModel;

    let result: { ok: boolean; missingKey?: boolean } = { ok: false };

    const run = async () => {
      onSetClipGenerating(clip.id, true);
      try {
        const res = await fetch(
          `/api/episodes/${ep.id}/clips/${clip.id}/generate`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "generate_video",
              provider: options.provider,
              videoModel: options.videoModel,
              resolution: effectiveRes,
              durationSec: options.durationSec,
              queueTier: options.queueTier,
              variations: options.variations,
            }),
          }
        );

        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          asyncPolling?: boolean;
          missingTeinKey?: boolean;
          missingOpenRouterKey?: boolean;
          message?: string;
          error?: string;
        };

        if (data.missingTeinKey || data.missingOpenRouterKey) {
          setMissingTeinBanner(
            data.message ||
              "Video provider API key not configured — open Settings to check provider settings."
          );
          result = { ok: false, missingKey: true };
          return;
        }

        if (!res.ok || !data.ok) {
          await onRefresh();
          onNotify(data.error || `Generation failed (${res.status})`);
          result = { ok: false };
          return;
        }

        await onRefresh();

        if (data.asyncPolling) {
          onNotify(
            `Submitted Clip ${clip.clipNumber || clip.sceneCode} to OpenRouter (${modelLabel} · ${effectiveRes}) — polling every 12s`
          );

          // For sequential batch queues (e.g. Generate all), wait for completion so Chain Last Frame is ready
          if (options.awaitCompletion) {
            const deadline = Date.now() + 15 * 60 * 1000;
            while (Date.now() < deadline) {
              await new Promise((r) => setTimeout(r, 12000));
              const stRes = await fetch(
                `/api/episodes/${ep.id}/clips/${clip.id}/status`,
                { cache: "no-store" }
              );
              if (!stRes.ok) continue;
              const stData = (await stRes.json().catch(() => ({}))) as {
                polling?: boolean;
                status?: string;
                errorMessage?: string | null;
              };
              if (!stData.polling) {
                await onRefresh();
                result = { ok: stData.status === "passed" };
                return;
              }
            }
            result = { ok: false };
            return;
          }

          result = { ok: true };
          return;
        }

        onNotify(
          `Clip ${clip.clipNumber || clip.sceneCode} rendered (${options.variations} take${options.variations > 1 ? "s" : ""})`
        );
        result = { ok: true };
      } finally {
        onSetClipGenerating(clip.id, false);
      }
    };

    if (options.skipConfirm) {
      await run();
    } else {
      await onConfirmPaid(
        {
          title: `Generate Clip ${clip.clipNumber || clip.sceneCode}: ${clip.title || "Shot"}`,
          estimatedCostUsd: totalEst,
          providerLabel:
            options.provider === "openrouter"
              ? `OpenRouter · ${modelLabel} · ${effectiveRes} · ${options.durationSec}s × ${options.variations}`
              : `Tein · ${modelLabel} · ${options.durationSec}s · ${options.queueTier === "vip" ? "VIP Slow-Queue" : "Standard"} × ${options.variations}`,
        },
        run
      );
    }

    return result;
  };

  // Sequential Episode Batch Queue (strict sequential order for Chain Last Frame)
  const handleGenerateEpisodeAll = async (ep: EpisodeRow) => {
    const epClips = clips
      .filter((c) => c.episodeId === ep.id)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const pending = epClips.filter((c) => !isClipReady(c));
    if (pending.length === 0) return;

    const totalCost = Number(
      pending
        .reduce((sum, c) => {
          const eff = resolveClipEffectiveConfig(c);
          const est = estimateVideoCostUsd({
            model: eff.model,
            queueTier: (c.queueTier as QueueTier) || defaultQueueTier,
            durationSec: c.durationSec || 10,
            resolution: eff.resolution,
            liveOpenRouterRates,
          });
          return sum + est.costUsd;
        }, 0)
        .toFixed(2)
    );

    await onConfirmPaid(
      {
        title: `Generate ${pending.length} clips for Episode ${ep.episodeNumber}`,
        estimatedCostUsd: totalCost,
        providerLabel:
          activeVideoProvider === "openrouter"
            ? `OpenRouter Sequential Queue · Auto Last-Frame Chaining`
            : `Tein Sequential Queue · Auto Last-Frame Chaining`,
      },
      async () => {
        setBatchGeneratingEpId(ep.id);
        try {
          for (const clip of pending) {
            const eff = resolveClipEffectiveConfig(clip);
            const res = await dispatchClipGeneration(ep, clip, {
              provider: eff.provider,
              videoModel: eff.model,
              resolution: eff.resolution,
              durationSec: clip.durationSec || 10,
              queueTier: (clip.queueTier as QueueTier) || defaultQueueTier,
              variations: 1,
              skipConfirm: true,
              awaitCompletion: true,
            });
            if (res.missingKey || !res.ok) break;
          }
        } finally {
          setBatchGeneratingEpId(null);
        }
      }
    );
  };

  // Floating Bottom Dock calculations
  const activeEpClips = activeEpisode
    ? clips.filter((c) => c.episodeId === activeEpisode.id)
    : [];
  const activeEpReadyCount = activeEpClips.filter(isClipReady).length;
  const activeEpPlanStatus: EpisodePlanStatus = activeEpisode
    ? (localPlanPhase[activeEpisode.id] ??
      ((activeEpisode.planStatus as EpisodePlanStatus) ||
        (activeEpClips.length > 0 ? "planned" : "not_planned")))
    : "not_planned";

  const allPendingClips = clips.filter((c) => !isClipReady(c));
  const allPendingTotalCost = Number(
    allPendingClips
      .reduce((sum, c) => {
        const eff = resolveClipEffectiveConfig(c);
        const est = estimateVideoCostUsd({
          model: eff.model,
          queueTier: (c.queueTier as QueueTier) || defaultQueueTier,
          durationSec: c.durationSec || 10,
          resolution: eff.resolution,
          liveOpenRouterRates,
        });
        return sum + est.costUsd;
      }, 0)
      .toFixed(2)
  );

  const isActiveEpisodeAllReady =
    activeEpisode !== null &&
    activeEpPlanStatus === "planned" &&
    activeEpClips.length > 0 &&
    activeEpReadyCount === activeEpClips.length;

  // Sequential Episode Preview Modal Clips
  const previewReadyClips = React.useMemo(() => {
    if (!previewEpisodeId) return [];
    return clips
      .filter((c) => c.episodeId === previewEpisodeId && Boolean(c.localVideoPath))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  }, [previewEpisodeId, clips]);

  return (
    <div className="mx-auto w-full max-w-6xl px-6 pb-40 pt-7 space-y-6">
      {/* Missing Tein API Key Inline Banner */}
      <AnimatePresence>
        {missingTeinBanner && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/35 bg-[#0A1020]/95 px-4 py-3 text-xs text-amber-100 shadow-[0_10px_30px_rgba(0,0,0,0.45)] backdrop-blur-xl"
          >
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>{missingTeinBanner}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMissingTeinBanner(null);
                  onOpenSettings();
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-white px-3 text-xs font-semibold text-[#090D16] hover:bg-slate-100"
              >
                <Settings className="h-3.5 w-3.5" />
                Open Settings
              </button>
              <button
                type="button"
                onClick={() => setMissingTeinBanner(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Empty Project Episodes Guard */}
      {episodes.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-700/50 bg-[#0A1020]/70 px-6 py-20 text-center">
          <Film className="h-8 w-8 text-sky-400/70" />
          <h2 className="mt-3 text-base font-semibold text-white">
            No episodes mapped yet
          </h2>
          <p className="mt-1 max-w-md text-xs text-[#94a3b8]">
            Run Stage 1 script analysis to split your manuscript into episodes,
            or add your first episode manually.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={() => void onCreateEpisode()}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Episode 1
          </Button>
        </div>
      ) : (
        <div className="space-y-7">
          {episodes.map((ep) => {
            const epClips = clips
              .filter((c) => c.episodeId === ep.id)
              .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

            const effectiveStatus: EpisodePlanStatus =
              localPlanPhase[ep.id] ??
              ((ep.planStatus as EpisodePlanStatus) ||
                (epClips.length > 0 ? "planned" : "not_planned"));

            const selectedClipId = selectedClipByEp[ep.id] || epClips[0]?.id;

            return (
              <EpisodeStoryboardCard
                key={ep.id}
                episode={ep}
                project={project}
                videoAspectRatio={videoAspectRatio}
                planStatus={effectiveStatus}
                epClips={epClips}
                clipTakes={clipTakes}
                primaryAssets={primaryAssets}
                selectedClipId={selectedClipId}
                selectedModel={selectedModel}
                settings={settings}
                liveOpenRouterRates={liveOpenRouterRates}
                defaultQueueTier={defaultQueueTier}
                startFrameCostUsd={startFrameCostUsd}
                generatingClipIds={generatingClipIds}
                isBatchGenerating={batchGeneratingEpId === ep.id}
                isFocused={activeEpisode?.id === ep.id}
                onFocusEpisode={() => onSelectEpisode(ep.id)}
                onSelectClip={(cid) => {
                  onSelectEpisode(ep.id);
                  setSelectedClipByEp((prev) => ({ ...prev, [ep.id]: cid }));
                }}
                onPlanEpisode={(mode) => void handlePlanEpisode(ep, mode)}
                onPausePlanning={() => void handlePausePlanning(ep)}
                onUpdateEpisode={(patch) => onUpdateEpisode(ep.id, patch)}
                onCreateClip={onCreateClip}
                onUpdateClip={onUpdateClip}
                onDeleteClip={onDeleteClip}
                onGenerateClip={(clip, opts) =>
                  dispatchClipGeneration(ep, clip, opts)
                }
                onGenerateAllClips={() => void handleGenerateEpisodeAll(ep)}
                onOpenSequentialPreview={() => {
                  setPreviewClipIdx(0);
                  setPreviewEpisodeId(ep.id);
                }}
                onOpenVideoLightbox={(title, src) =>
                  setLightboxVideo({ title, src })
                }
                onConfirmPaid={onConfirmPaid}
                onNotify={onNotify}
                onRefresh={onRefresh}
              />
            );
          })}
        </div>
      )}

      {/* Workspace-Centered Sticky Bottom Dock */}
      {activeEpisode && (
        <div className="pointer-events-none sticky bottom-6 z-40 mt-6 flex w-full justify-center">
          <AnimatePresence mode="wait">
            {isActiveEpisodeAllReady ? (
              <motion.div
                key="episodes-ready-dock"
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
                    Episode {activeEpisode.episodeNumber} clips are ready
                  </span>
                </div>

                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => onAdvanceStage(4)}
                  className="flex items-center gap-2 rounded-xl bg-white px-7 py-2.5 text-sm font-semibold text-[#090D16] shadow-[0_4px_20px_rgba(255,255,255,0.18)] transition-all hover:bg-slate-100 active:scale-[0.98]"
                >
                  <span>Go to Edit</span>
                  <ChevronRight className="h-4 w-4" strokeWidth={2.2} />
                </motion.button>
              </motion.div>
            ) : activeEpPlanStatus === "not_planned" ? (
              <motion.div
                key="plan-episode-dock"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.2, ease: "easeOut" }}
                className="pointer-events-auto rounded-2xl border border-slate-700/50 bg-[#0A1020]/92 p-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl"
              >
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() =>
                    void handlePlanEpisode(
                      activeEpisode,
                      (activeEpisode.clipSizingMode as ClipSizingMode) ||
                        "beat_sized"
                    )
                  }
                  className="flex items-center gap-2 rounded-xl bg-white px-7 py-2.5 text-sm font-semibold text-[#090D16] shadow-[0_4px_20px_rgba(255,255,255,0.18)] transition-all hover:bg-slate-100"
                >
                  <Sparkles className="h-4 w-4" />
                  <span>Plan episode {activeEpisode.episodeNumber}</span>
                </motion.button>
              </motion.div>
            ) : activeEpPlanStatus === "splitting" ||
              activeEpPlanStatus === "writing_prompts" ? (
              <motion.div
                key="planning-progress-dock"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="pointer-events-auto flex items-center gap-3 rounded-full border border-sky-400/35 bg-[#0A1020]/92 px-5 py-2.5 text-xs text-sky-100 shadow-2xl backdrop-blur-xl"
              >
                <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                <span className="font-medium">
                  {activeEpPlanStatus === "splitting"
                    ? "Splitting into clips · 1 of 2"
                    : "Writing prompts · 2 of 2"}
                </span>
                <button
                  type="button"
                  onClick={() => void handlePausePlanning(activeEpisode)}
                  className="inline-flex h-7 items-center gap-1 rounded-full border border-slate-600/60 bg-slate-900 px-3 text-[11px] font-medium text-slate-200 hover:border-slate-400 hover:text-white"
                >
                  <Pause className="h-3 w-3" />
                  Pause
                </button>
              </motion.div>
            ) : allPendingClips.length > 0 ? (
              <motion.div
                key="generate-all-episodes-dock"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                className="pointer-events-auto flex items-center gap-4 rounded-full border border-slate-700/50 bg-[#0A1020]/92 px-5 py-2.5 shadow-[0_12px_40px_rgba(0,0,0,0.55)] backdrop-blur-xl"
              >
                <span className="text-xs text-[#cbd5e1]">
                  <strong className="font-mono text-white tabular-nums">
                    {allPendingClips.length}
                  </strong>{" "}
                  of {clips.length} clip{clips.length === 1 ? "" : "s"} left
                </span>
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  disabled={Boolean(batchGeneratingEpId)}
                  onClick={() => void handleGenerateEpisodeAll(activeEpisode)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-5 text-xs font-semibold text-[#090D16] shadow-[0_4px_16px_rgba(255,255,255,0.16)] hover:bg-slate-100 disabled:opacity-50"
                >
                  {batchGeneratingEpId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Generate all episodes · {formatUsd(allPendingTotalCost)}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </motion.button>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      )}

      {/* Sequential Episode Preview Player Modal */}
      <Dialog
        open={Boolean(previewEpisodeId)}
        onOpenChange={(open) => {
          if (!open) setPreviewEpisodeId(null);
        }}
      >
        <DialogContent className="max-w-2xl border border-slate-700/50 bg-[#0A1020]/96 text-white backdrop-blur-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Play className="h-4 w-4 text-sky-400" />
              <span>Sequential Episode Preview</span>
            </DialogTitle>
            <DialogDescription className="text-xs text-[#94a3b8]">
              Playing {previewReadyClips.length} ready clip
              {previewReadyClips.length === 1 ? "" : "s"} back-to-back.
            </DialogDescription>
          </DialogHeader>

          {previewReadyClips[previewClipIdx] ? (
            <div className="space-y-3">
              <div className="flex justify-center rounded-xl border border-slate-800 bg-black/80 p-3">
                <video
                  key={previewReadyClips[previewClipIdx].id}
                  src={toMediaSrc(
                    previewReadyClips[previewClipIdx].localVideoPath
                  )}
                  controls
                  autoPlay
                  playsInline
                  onEnded={() => {
                    if (previewClipIdx < previewReadyClips.length - 1) {
                      setPreviewClipIdx((i) => i + 1);
                    }
                  }}
                  className="max-h-[60vh] rounded-lg"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-200">
                  Clip{" "}
                  {previewReadyClips[previewClipIdx].clipNumber ||
                    previewReadyClips[previewClipIdx].sceneCode}
                  : {previewReadyClips[previewClipIdx].title}
                </span>
                <div className="flex items-center gap-1.5">
                  {previewReadyClips.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setPreviewClipIdx(idx)}
                      className={cn(
                        "rounded-md px-2 py-1 text-[11px] font-medium transition-colors",
                        idx === previewClipIdx
                          ? "bg-sky-400 text-[#070B14]"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      )}
                    >
                      {c.clipNumber || idx + 1}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <p className="py-8 text-center text-xs text-slate-400">
              No generated clips available to preview yet.
            </p>
          )}
        </DialogContent>
      </Dialog>

      {/* Full-View Video Lightbox */}
      <Dialog
        open={Boolean(lightboxVideo)}
        onOpenChange={(open) => {
          if (!open) setLightboxVideo(null);
        }}
      >
        <DialogContent className="max-w-3xl border border-slate-700/50 bg-[#070B14]/96 text-white backdrop-blur-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">
              {lightboxVideo?.title}
            </DialogTitle>
          </DialogHeader>
          {lightboxVideo && (
            <div className="flex justify-center">
              <video
                src={lightboxVideo.src}
                controls
                autoPlay
                playsInline
                className="max-h-[75vh] rounded-xl"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ============================================================================
 * Episode Storyboard Card (States A / B / C / D)
 * ========================================================================== */
function EpisodeStoryboardCard({
  episode,
  project,
  videoAspectRatio,
  planStatus,
  epClips,
  clipTakes,
  primaryAssets,
  selectedClipId,
  selectedModel,
  settings,
  liveOpenRouterRates,
  defaultQueueTier,
  startFrameCostUsd,
  generatingClipIds,
  isBatchGenerating,
  isFocused,
  onFocusEpisode,
  onSelectClip,
  onPlanEpisode,
  onPausePlanning,
  onUpdateEpisode,
  onCreateClip,
  onUpdateClip,
  onDeleteClip,
  onGenerateClip,
  onGenerateAllClips,
  onOpenSequentialPreview,
  onOpenVideoLightbox,
  onConfirmPaid,
  onNotify,
  onRefresh,
}: {
  episode: EpisodeRow;
  project: ProjectRow;
  videoAspectRatio: string;
  planStatus: EpisodePlanStatus;
  epClips: ClipRow[];
  clipTakes: ClipTakeRow[];
  primaryAssets: AssetRow[];
  selectedClipId?: string;
  selectedModel: string;
  settings: StudioSettingsRow;
  liveOpenRouterRates: LiveOpenRouterRatesMap;
  defaultQueueTier: QueueTier;
  startFrameCostUsd: number;
  generatingClipIds: string[];
  isBatchGenerating: boolean;
  isFocused: boolean;
  onFocusEpisode: () => void;
  onSelectClip: (clipId: string) => void;
  onPlanEpisode: (clipSizingMode: ClipSizingMode) => void;
  onPausePlanning: () => void;
  onUpdateEpisode: (patch: {
    action?: "clear_clips";
    title?: string;
    synopsis?: string;
    scriptMd?: string;
    targetClipDurationSec?: number;
    clipSizingMode?: ClipSizingMode;
  }) => Promise<void>;
  onCreateClip: Stage3ClipsProps["onCreateClip"];
  onUpdateClip: Stage3ClipsProps["onUpdateClip"];
  onDeleteClip: Stage3ClipsProps["onDeleteClip"];
  onGenerateClip: (
    clip: ClipRow,
    opts: {
      provider: VideoProviderId;
      videoModel: VideoModelId;
      resolution: VideoResolution;
      durationSec: number;
      queueTier: QueueTier;
      variations: number;
    }
  ) => Promise<{ ok: boolean; missingKey?: boolean }>;
  onGenerateAllClips: () => void;
  onOpenSequentialPreview: () => void;
  onOpenVideoLightbox: (title: string, src: string) => void;
  onConfirmPaid: Stage3ClipsProps["onConfirmPaid"];
  onNotify: (msg: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [synopsisExpanded, setSynopsisExpanded] = React.useState(false);
  const [manualOpen, setManualOpen] = React.useState(false);
  const [epMenuOpen, setEpMenuOpen] = React.useState(false);
  const [clipSizingMode, setClipSizingMode] = React.useState<ClipSizingMode>(
    episode.clipSizingMode === "max_10s" ||
      episode.clipSizingMode === "max_15s" ||
      episode.clipSizingMode === "beat_sized"
      ? episode.clipSizingMode
      : "beat_sized"
  );

  const [titleDraft, setTitleDraft] = React.useState(episode.title);
  const [synopsisDraft, setSynopsisDraft] = React.useState(
    episode.synopsis || ""
  );
  const [scriptDraft, setScriptDraft] = React.useState(episode.scriptMd || "");

  React.useEffect(() => {
    setTitleDraft(episode.title);
    setSynopsisDraft(episode.synopsis || "");
    setScriptDraft(episode.scriptMd || "");
    setClipSizingMode(
      episode.clipSizingMode === "max_10s" ||
        episode.clipSizingMode === "max_15s" ||
        episode.clipSizingMode === "beat_sized"
        ? episode.clipSizingMode
        : "beat_sized"
    );
  }, [
    episode.id,
    episode.title,
    episode.synopsis,
    episode.scriptMd,
    episode.clipSizingMode,
  ]);

  const displaySynopsis =
    episode.synopsis?.trim() ||
    (episode.scriptMd || "")
      .replace(/^#+\s*[^\n]+\n*/m, "")
      .replace(/\s+/g, " ")
      .trim() ||
    "Ready to split into 4–8 sequential microdrama clips anchored to your Stage 2 Cast & Sets.";

  const activeVideoProvider: VideoProviderId =
    settings.videoProvider === "tein" ? "tein" : "openrouter";
  const defaultOrModel: OpenRouterVideoModelId = isOpenRouterModel(
    settings.openrouterVideoModel
  )
    ? settings.openrouterVideoModel
    : "meta/muse-video-2";
  const defaultOrRes: VideoResolution =
    defaultOrModel === "meta/muse-video-2"
      ? "720p"
      : settings.defaultVideoResolution === "480p" ||
          settings.defaultVideoResolution === "1080p"
        ? settings.defaultVideoResolution
        : "720p";

  const readyClipsCount = epClips.filter(isClipReady).length;
  const pendingEpClips = epClips.filter((c) => !isClipReady(c));
  const epPendingCost = Number(
    pendingEpClips
      .reduce((sum, c) => {
        const effModel =
          activeVideoProvider === "openrouter"
            ? isOpenRouterModel(c.videoModel)
              ? c.videoModel
              : defaultOrModel
            : c.videoModel || "seedance_2_5";
        const effRes: VideoResolution =
          activeVideoProvider === "openrouter"
            ? effModel === "meta/muse-video-2"
              ? "720p"
              : c.resolution === "480p" ||
                  c.resolution === "720p" ||
                  c.resolution === "1080p"
                ? c.resolution
                : defaultOrRes
            : "720p";
        const est = estimateVideoCostUsd({
          model: effModel,
          queueTier: (c.queueTier as QueueTier) || defaultQueueTier,
          durationSec: c.durationSec || 10,
          resolution: effRes,
          liveOpenRouterRates,
        });
        return sum + est.costUsd;
      }, 0)
      .toFixed(2)
  );

  const castAssets = primaryAssets.filter(
    (a) => a.type === "character_sheet" || a.type === "animal_sheet"
  );
  const readyCastCount = castAssets.filter((a) =>
    Boolean(a.localFilePath)
  ).length;

  const activeClip =
    epClips.find((c) => c.id === selectedClipId) ?? epClips[0] ?? null;
  const activeClipIdx = activeClip
    ? epClips.findIndex((c) => c.id === activeClip.id)
    : -1;
  const previousClip = activeClipIdx > 0 ? epClips[activeClipIdx - 1] : null;

  const isPlanningNow =
    planStatus === "splitting" || planStatus === "writing_prompts";
  const filmstripRatioCls = getFilmstripRatioClass(videoAspectRatio);

  const totalEpRuntimeSec = epClips.reduce(
    (sum, c) => sum + (c.durationSec || 8),
    0
  );

  const handleAddClip = async () => {
    const defaultLoc = primaryAssets.find((a) => a.type === "location_plate");
    const lastClip = epClips[epClips.length - 1];
    const defaultNewDur = clipSizingMode === "max_10s" ? 8 : 10;
    await onCreateClip({
      episodeId: episode.id,
      title: `Shot ${episode.episodeNumber}.${epClips.length + 1}`,
      continuityMode:
        epClips.length > 0 ? "last_frame_continuation" : "r2v",
      aspectRatio: videoAspectRatio as AspectRatio,
      videoModel:
        activeVideoProvider === "openrouter"
          ? defaultOrModel
          : project.defaultVideoModel || "seedance_2_5",
      queueTier: defaultQueueTier,
      durationSec: defaultNewDur,
      locationAssetId: lastClip?.locationAssetId ?? defaultLoc?.id ?? null,
      attachmentAssetIds: lastClip
        ? parseIdArray(lastClip.attachmentAssetIdsJson)
        : defaultLoc
          ? [defaultLoc.id]
          : [],
    });
  };

  return (
    <section
      id={`episode-card-${episode.id}`}
      onClick={onFocusEpisode}
      className={cn(
        "rounded-2xl border bg-[#0A1020]/90 p-5 shadow-[0_12px_40px_rgba(0,0,0,0.4)] backdrop-blur-xl transition-colors space-y-5",
        isFocused
          ? "border-slate-700/60"
          : "border-slate-800/70 hover:border-slate-700/50"
      )}
    >
      {/* Episode Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-tight text-white">
              {episode.episodeNumber}. {episode.title}
            </h2>

            {/* Live Episode State Pill */}
            {planStatus === "not_planned" ? (
              <span className="inline-flex items-center rounded-full border border-slate-700/70 bg-slate-900/80 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                Not planned
              </span>
            ) : planStatus === "splitting" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                Splitting into clips · 1 of 2
              </span>
            ) : planStatus === "writing_prompts" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
                <Loader2 className="h-3 w-3 animate-spin text-sky-400" />
                Writing prompts · 2 of 2
              </span>
            ) : (
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium tabular-nums",
                  epClips.length > 0 && readyClipsCount === epClips.length
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                    : "border-slate-700/60 bg-slate-900/80 text-slate-200"
                )}
              >
                {readyClipsCount} of {epClips.length} clips
              </span>
            )}

            {/* Live Derived or Summed Episode Runtime Badge */}
            {planStatus === "planned" && epClips.length > 0 ? (
              <span
                title="Live summed runtime across all clips in this episode"
                className="inline-flex items-center rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-200 tabular-nums"
              >
                {epClips.length} clip{epClips.length === 1 ? "" : "s"} ·{" "}
                {totalEpRuntimeSec}s total
              </span>
            ) : typeof episode.estimatedRuntimeSec === "number" &&
              episode.estimatedRuntimeSec > 0 ? (
              <span
                title="Honest bottom-up runtime derived from Stage 1 script beats"
                className="inline-flex items-center rounded-full border border-sky-400/25 bg-sky-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-200 tabular-nums"
              >
                ~{episode.estimatedRuntimeSec}s
              </span>
            ) : null}

            {/* Compact Cast Avatar Pill (Planned state) */}
            {planStatus === "planned" && castAssets.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-700/50 bg-slate-900/75 px-2 py-0.5 text-[11px] text-slate-300">
                <span className="flex -space-x-1.5">
                  {castAssets.slice(0, 3).map((c) => (
                    <span
                      key={c.id}
                      className="flex h-4 w-4 items-center justify-center overflow-hidden rounded-full border border-[#0A1020] bg-slate-800"
                    >
                      {c.localFilePath ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={toMediaSrc(c.localFilePath)}
                          alt={c.label}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <User className="h-2.5 w-2.5 text-slate-400" />
                      )}
                    </span>
                  ))}
                </span>
                <span className="font-mono text-[10px] tabular-nums">
                  {readyCastCount}/{castAssets.length} cast
                </span>
              </span>
            )}
          </div>

          {/* Expandable 1-Line Synopsis with More Toggle */}
          <div className="flex items-baseline gap-1.5 text-xs text-[#94a3b8]">
            <p
              className={cn(
                "min-w-0 leading-relaxed",
                !synopsisExpanded && "line-clamp-1"
              )}
            >
              {displaySynopsis}
            </p>
            {displaySynopsis.length > 90 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSynopsisExpanded((v) => !v);
                }}
                className="shrink-0 text-[11px] font-medium text-sky-300 hover:text-sky-200"
              >
                {synopsisExpanded ? "Less" : "More"}
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setManualOpen((v) => !v);
          }}
          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-700/50 bg-slate-900/70 px-3 text-xs font-medium text-slate-300 transition-colors hover:border-slate-500/70 hover:text-white"
        >
          <Edit3 className="h-3 w-3" />
          <span>Edit manually</span>
          <ChevronRight
            className={cn(
              "h-3.5 w-3.5 transition-transform",
              manualOpen && "rotate-90"
            )}
          />
        </button>
      </div>

      {/* Collapsible Episode Manual Editor */}
      <AnimatePresence>
        {manualOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="space-y-3 rounded-xl border border-slate-700/45 bg-slate-950/65 p-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    Episode Title
                  </label>
                  <Input
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() =>
                      void onUpdateEpisode({ title: titleDraft.trim() || episode.title })
                    }
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-slate-300">
                    One-Line Synopsis
                  </label>
                  <Input
                    value={synopsisDraft}
                    onChange={(e) => setSynopsisDraft(e.target.value)}
                    onBlur={() =>
                      void onUpdateEpisode({ synopsis: synopsisDraft.trim() })
                    }
                    placeholder="Concise episode hook & cliffhanger..."
                    className="h-8 text-xs"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-slate-300">
                  Episode Spine / Script Notes
                </label>
                <Textarea
                  value={scriptDraft}
                  onChange={(e) => setScriptDraft(e.target.value)}
                  onBlur={() => void onUpdateEpisode({ scriptMd: scriptDraft })}
                  rows={4}
                  spellCheck={false}
                  autoCorrect="off"
                  data-gramm="false"
                  data-gramm_editor="false"
                  data-enable-grammarly="false"
                  className="text-xs"
                />
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* STATE A / B / C: 6 Dashed Placeholders or Pulsing Skeleton Cards */}
      {planStatus !== "planned" || epClips.length === 0 ? (
        <div className="space-y-4">
          <div className="flex items-stretch gap-3 overflow-x-auto pb-2">
            {[1, 2, 3, 4, 5, 6].map((slot) => (
              <div
                key={slot}
                className={cn(
                  "relative flex shrink-0 flex-col items-center justify-between overflow-hidden rounded-xl p-2.5",
                  filmstripRatioCls,
                  isPlanningNow
                    ? "animate-pulse border border-sky-400/30 bg-slate-900/70"
                    : "border border-dashed border-slate-700/60 bg-slate-950/45"
                )}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="flex h-5 w-5 items-center justify-center rounded-md bg-slate-800/80 font-mono text-[10px] font-semibold text-slate-400">
                    {slot}
                  </span>
                  <span className="rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[9px] text-slate-500">
                    {clipSizingMode === "max_10s"
                      ? "≤10s"
                      : clipSizingMode === "max_15s"
                        ? "≤15s"
                        : "auto"}
                  </span>
                </div>
                {isPlanningNow ? (
                  <div className="flex flex-col items-center gap-1.5 text-center">
                    <Loader2 className="h-4 w-4 animate-spin text-sky-400/80" />
                    <span className="text-[10px] text-sky-200/80">
                      {planStatus === "splitting" ? "Splitting" : "Prompting"}
                    </span>
                  </div>
                ) : (
                  <span className="text-[10px] text-slate-600">
                    Clip {episode.episodeNumber}.{slot}
                  </span>
                )}
                <div className="h-1.5 w-10 rounded-full bg-slate-800/80" />
              </div>
            ))}
          </div>

          {/* Unplanned / Planning Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Compact Clip Sizing Selector (Auto Beat-Sized / Max 10s / Max 15s) */}
              <div className="inline-flex items-center rounded-lg border border-slate-700/60 bg-slate-950/80 p-0.5 text-[11px]">
                <span className="px-2 text-[10px] font-medium text-slate-400">
                  Clip Sizing
                </span>
                {(
                  [
                    { id: "beat_sized", label: "Auto (Beat-Sized)" },
                    { id: "max_10s", label: "Max 10s" },
                    { id: "max_15s", label: "Max 15s" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isPlanningNow}
                    onClick={() => {
                      setClipSizingMode(opt.id);
                      void onUpdateEpisode({ clipSizingMode: opt.id });
                    }}
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap",
                      clipSizingMode === opt.id
                        ? "bg-sky-400/20 text-sky-200"
                        : "text-slate-400 hover:text-slate-200"
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {isPlanningNow ? (
                <button
                  type="button"
                  onClick={() => void onPausePlanning()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-600/70 bg-slate-900 px-4 text-xs font-semibold text-white hover:border-slate-400"
                >
                  <Pause className="h-3.5 w-3.5" />
                  <span>Pause</span>
                </button>
              ) : (
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => onPlanEpisode(clipSizingMode)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-semibold text-[#090D16] shadow-[0_4px_16px_rgba(255,255,255,0.16)] hover:bg-slate-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Plan episode</span>
                </motion.button>
              )}
            </div>

            {/* Overflow Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEpMenuOpen((v) => !v);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/50 bg-slate-900/70 text-slate-400 hover:border-slate-500 hover:text-white"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
              {epMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-10 right-0 z-30 w-44 rounded-xl border border-slate-700/60 bg-[#0A1020] p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setEpMenuOpen(false);
                      setManualOpen(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit episode notes
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEpMenuOpen(false);
                      void handleAddClip();
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add manual clip
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* STATE D: Planned Master–Detail Storyboard & Clip Inspector */
        <div className="space-y-5">
          {/* Top Zone: Horizontal Clip Filmstrip (Master) */}
          <div className="flex items-start gap-3 overflow-x-auto pb-4 pt-1">
            {epClips.map((clip, idx) => {
              const isSelected = activeClip?.id === clip.id;
              const isGen =
                generatingClipIds.includes(clip.id) ||
                clip.status === "generating";
              const ready = isClipReady(clip);
              const isChained =
                clip.continuityMode === "last_frame_continuation";

              return (
                <div
                  key={clip.id}
                  className="relative flex shrink-0 flex-col items-center"
                >
                  <button
                    type="button"
                    onClick={() => onSelectClip(clip.id)}
                    className={cn(
                      "group relative flex shrink-0 flex-col justify-between overflow-hidden rounded-xl border bg-slate-950/80 p-2 text-left transition-all",
                      filmstripRatioCls,
                      isSelected
                        ? "border-sky-400 shadow-[0_0_16px_rgba(56,189,248,0.25)]"
                        : "border-slate-700/50 hover:border-slate-500/80"
                    )}
                  >
                    {/* Video / Start Frame Thumbnail Background */}
                    {clip.localVideoPath ? (
                      <video
                        src={toMediaSrc(clip.localVideoPath)}
                        muted
                        playsInline
                        preload="metadata"
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-80"
                      />
                    ) : clip.startFramePath ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={toMediaSrc(clip.startFramePath)}
                        alt={clip.title || `Clip ${idx + 1}`}
                        className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-65"
                      />
                    ) : null}

                    {/* Gradient readability overlay */}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-slate-950/75 via-transparent to-slate-950/85" />

                    {/* Top badges */}
                    <div className="relative z-10 flex w-full items-center justify-between gap-1">
                      <span
                        className={cn(
                          "flex h-5 min-w-[20px] items-center justify-center rounded-md px-1 font-mono text-[10px] font-semibold",
                          isSelected
                            ? "bg-sky-400 text-[#070B14]"
                            : "bg-slate-900/90 text-slate-200"
                        )}
                      >
                        {idx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        {isChained && (
                          <span
                            title="Chain Last Frame from previous clip"
                            className="flex h-4 w-4 items-center justify-center rounded bg-sky-500/25 text-sky-300"
                          >
                            <Link2 className="h-2.5 w-2.5" />
                          </span>
                        )}
                        <span className="rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                          {clip.durationSec}s
                        </span>
                      </div>
                    </div>

                    {/* Center status */}
                    <div className="relative z-10 flex flex-col items-center justify-center text-center">
                      {isGen ? (
                        <Loader2 className="h-4 w-4 animate-spin text-sky-400" />
                      ) : ready ? (
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-500/90 text-[#070B14] shadow">
                          <Check className="h-3.5 w-3.5" strokeWidth={2.8} />
                        </span>
                      ) : null}
                    </div>

                    {/* Bottom status label */}
                    <div className="relative z-10 w-full">
                      <div className="truncate text-[10px] font-medium text-slate-200">
                        {clip.title || `Clip ${clip.clipNumber || idx + 1}`}
                      </div>
                      <div
                        className={cn(
                          "text-[9px]",
                          isGen
                            ? "text-sky-300"
                            : ready
                              ? "text-emerald-300"
                              : "text-slate-400"
                        )}
                      >
                        {isGen
                          ? "Generating..."
                          : ready
                            ? "Ready"
                            : "Not started"}
                      </div>
                    </div>
                  </button>

                  {/* Downward pointer caret anchored under active clip pointing into Inspector */}
                  {isSelected && (
                    <div className="mt-1.5 h-0 w-0 border-x-[7px] border-t-[7px] border-x-transparent border-t-sky-400" />
                  )}
                </div>
              );
            })}

            {/* End-of-Filmstrip `+ Add clip` card */}
            <button
              type="button"
              onClick={() => void handleAddClip()}
              className={cn(
                "flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-700/60 bg-slate-950/40 p-2 text-center text-slate-400 transition-colors hover:border-sky-400/60 hover:bg-slate-900/60 hover:text-white",
                filmstripRatioCls
              )}
            >
              <Plus className="h-4 w-4 text-sky-300" />
              <span className="text-[11px] font-medium">Add clip</span>
            </button>
          </div>

          {/* Bottom Zone: Active Clip Inspector (Detail) */}
          {activeClip && (
            <ActiveClipInspector
              key={activeClip.id}
              episode={episode}
              clip={activeClip}
              clipIndex={activeClipIdx}
              totalClips={epClips.length}
              previousClip={previousClip}
              takes={clipTakes.filter((t) => t.clipId === activeClip.id)}
              primaryAssets={primaryAssets}
              videoAspectRatio={videoAspectRatio}
              selectedModel={selectedModel}
              settings={settings}
              liveOpenRouterRates={liveOpenRouterRates}
              defaultQueueTier={defaultQueueTier}
              startFrameCostUsd={startFrameCostUsd}
              isGenerating={
                generatingClipIds.includes(activeClip.id) ||
                activeClip.status === "generating" ||
                clipTakes.some(
                  (t) =>
                    t.clipId === activeClip.id &&
                    t.provider === "openrouter" &&
                    (t.jobStatus === "pending" || t.jobStatus === "in_progress")
                )
              }
              onUpdateClip={onUpdateClip}
              onDeleteClip={onDeleteClip}
              onGenerateClip={(opts) => onGenerateClip(activeClip, opts)}
              onApplySettingsToEpisode={async (settingsPatch) => {
                for (const c of epClips) {
                  await onUpdateClip(c.id, settingsPatch);
                }
                onNotify(
                  `Applied video settings to all ${epClips.length} clips in Episode ${episode.episodeNumber}`
                );
              }}
              onOpenVideoLightbox={onOpenVideoLightbox}
              onConfirmPaid={onConfirmPaid}
              onNotify={onNotify}
              onRefresh={onRefresh}
            />
          )}

          {/* Episode Card Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="outline"
                size="sm"
                disabled={readyClipsCount === 0}
                onClick={onOpenSequentialPreview}
                className="h-9 rounded-xl border-slate-700/60 bg-slate-900/80 px-4 text-xs text-slate-200 hover:border-slate-500 hover:text-white disabled:opacity-40"
              >
                <Play className="h-3.5 w-3.5" />
                <span>Play</span>
              </Button>

              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.98 }}
                disabled={pendingEpClips.length === 0 || isBatchGenerating}
                onClick={onGenerateAllClips}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white px-4 text-xs font-semibold text-[#090D16] shadow-[0_4px_16px_rgba(255,255,255,0.14)] hover:bg-slate-100 disabled:opacity-45"
              >
                {isBatchGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>
                  {pendingEpClips.length === 0
                    ? "All clips ready"
                    : `Generate all · ${formatUsd(epPendingCost)}`}
                </span>
                {pendingEpClips.length > 0 && (
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                )}
              </motion.button>
            </div>

            {/* Episode Overflow Menu */}
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEpMenuOpen((v) => !v);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/50 bg-slate-900/70 text-slate-400 hover:border-slate-500 hover:text-white"
              >
                <MoreVertical className="h-4 w-4" />
              </button>
              {epMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute bottom-10 right-0 z-30 w-44 rounded-xl border border-slate-700/60 bg-[#0A1020] p-1.5 shadow-2xl"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setEpMenuOpen(false);
                      onPlanEpisode(clipSizingMode);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
                    Re-plan episode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEpMenuOpen(false);
                      void onUpdateEpisode({ action: "clear_clips" });
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-950/50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear all clips
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

/* ============================================================================
 * Active Clip Inspector (Detail View — Shrink-Wrapped Video + Ref Strip + Prompt)
 * ========================================================================== */
function ActiveClipInspector({
  episode,
  clip,
  clipIndex,
  totalClips,
  previousClip,
  takes,
  primaryAssets,
  videoAspectRatio,
  selectedModel,
  settings,
  liveOpenRouterRates,
  defaultQueueTier,
  startFrameCostUsd,
  isGenerating,
  onUpdateClip,
  onDeleteClip,
  onGenerateClip,
  onApplySettingsToEpisode,
  onOpenVideoLightbox,
  onConfirmPaid,
  onNotify,
  onRefresh,
}: {
  episode: EpisodeRow;
  clip: ClipRow;
  clipIndex: number;
  totalClips: number;
  previousClip: ClipRow | null;
  takes: ClipTakeRow[];
  primaryAssets: AssetRow[];
  videoAspectRatio: string;
  selectedModel: string;
  settings: StudioSettingsRow;
  liveOpenRouterRates: LiveOpenRouterRatesMap;
  defaultQueueTier: QueueTier;
  startFrameCostUsd: number;
  isGenerating: boolean;
  onUpdateClip: Stage3ClipsProps["onUpdateClip"];
  onDeleteClip: Stage3ClipsProps["onDeleteClip"];
  onGenerateClip: (opts: {
    provider: VideoProviderId;
    videoModel: VideoModelId;
    resolution: VideoResolution;
    durationSec: number;
    queueTier: QueueTier;
    variations: number;
  }) => Promise<{ ok: boolean; missingKey?: boolean }>;
  onApplySettingsToEpisode: (patch: {
    provider: string;
    videoModel: string;
    resolution: VideoResolution;
    queueTier: QueueTier;
  }) => Promise<void>;
  onOpenVideoLightbox: (title: string, src: string) => void;
  onConfirmPaid: Stage3ClipsProps["onConfirmPaid"];
  onNotify: (msg: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const videoRef = React.useRef<HTMLVideoElement | null>(null);

  const [titleDraft, setTitleDraft] = React.useState(
    clip.title || `Shot ${clip.clipNumber || clip.sceneCode}`
  );
  const [promptDraft, setPromptDraft] = React.useState(
    clip.compiledPrompt || ""
  );
  const [promptExpanded, setPromptExpanded] = React.useState(false);

  const activeVideoProvider: VideoProviderId =
    settings.videoProvider === "tein" ? "tein" : "openrouter";
  const defaultOrModel: OpenRouterVideoModelId = isOpenRouterModel(
    settings.openrouterVideoModel
  )
    ? settings.openrouterVideoModel
    : "meta/muse-video-2";
  const defaultNonMuseRes: VideoResolution =
    settings.preferredNonMuseResolution === "480p" ||
    settings.preferredNonMuseResolution === "1080p"
      ? settings.preferredNonMuseResolution
      : settings.defaultVideoResolution === "480p" ||
          settings.defaultVideoResolution === "1080p"
        ? settings.defaultVideoResolution
        : "720p";

  const initialResolvedModel: VideoModelId =
    activeVideoProvider === "openrouter"
      ? isOpenRouterModel(clip.videoModel)
        ? clip.videoModel
        : defaultOrModel
      : !isOpenRouterModel(clip.videoModel) && clip.videoModel
        ? (clip.videoModel as VideoModelId)
        : "seedance_2_5";

  const initialResolvedRes: VideoResolution =
    activeVideoProvider === "openrouter"
      ? initialResolvedModel === "meta/muse-video-2"
        ? "720p"
        : clip.resolution === "480p" ||
            clip.resolution === "720p" ||
            clip.resolution === "1080p"
          ? clip.resolution
          : defaultNonMuseRes
      : "720p";

  const [videoModel, setVideoModel] =
    React.useState<VideoModelId>(initialResolvedModel);
  const [resolution, setResolution] =
    React.useState<VideoResolution>(initialResolvedRes);
  const [rememberedNonMuseRes, setRememberedNonMuseRes] =
    React.useState<VideoResolution>(
      initialResolvedModel === "meta/muse-video-2"
        ? defaultNonMuseRes
        : initialResolvedRes
    );
  const [durationSec, setDurationSec] = React.useState<number>(
    clip.durationSec || 10
  );
  const [queueTier, setQueueTier] = React.useState<QueueTier>(
    (clip.queueTier as QueueTier) || defaultQueueTier
  );
  const [variations, setVariations] = React.useState(1);

  const [settingsPopoverOpen, setSettingsPopoverOpen] = React.useState(false);
  const [overflowOpen, setOverflowOpen] = React.useState(false);
  const [attachPopoverOpen, setAttachPopoverOpen] = React.useState(false);
  const [rewritingPrompt, setRewritingPrompt] = React.useState(false);
  const [generatingStartFrame, setGeneratingStartFrame] = React.useState(false);
  const [extractingFrame, setExtractingFrame] = React.useState(false);
  const autoExtractedVideoRef = React.useRef<string | null>(null);

  const promptDebounceRef = React.useRef<number | null>(null);

  // Live elapsed timer while OpenRouter async video job is polling
  const activePendingTake = React.useMemo(
    () =>
      takes.find(
        (t) =>
          t.provider === "openrouter" &&
          (t.jobStatus === "pending" || t.jobStatus === "in_progress")
      ) ?? null,
    [takes]
  );
  const [elapsedGenSec, setElapsedGenSec] = React.useState(0);

  React.useEffect(() => {
    if (!isGenerating) {
      setElapsedGenSec(0);
      return;
    }
    const startMs = activePendingTake?.createdAt ?? Date.now();
    setElapsedGenSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    const iv = window.setInterval(() => {
      setElapsedGenSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(iv);
  }, [isGenerating, activePendingTake?.createdAt]);

  React.useEffect(() => {
    setTitleDraft(clip.title || `Shot ${clip.clipNumber || clip.sceneCode}`);
    setPromptDraft(clip.compiledPrompt || "");
    const nextModel: VideoModelId =
      activeVideoProvider === "openrouter"
        ? isOpenRouterModel(clip.videoModel)
          ? clip.videoModel
          : defaultOrModel
        : !isOpenRouterModel(clip.videoModel) && clip.videoModel
          ? (clip.videoModel as VideoModelId)
          : "seedance_2_5";
    const nextRes: VideoResolution =
      activeVideoProvider === "openrouter"
        ? nextModel === "meta/muse-video-2"
          ? "720p"
          : clip.resolution === "480p" ||
              clip.resolution === "720p" ||
              clip.resolution === "1080p"
            ? clip.resolution
            : defaultNonMuseRes
        : "720p";
    setVideoModel(nextModel);
    setResolution(nextRes);
    if (nextModel !== "meta/muse-video-2") {
      setRememberedNonMuseRes(nextRes);
    }
    setDurationSec(clip.durationSec || 10);
    setQueueTier((clip.queueTier as QueueTier) || defaultQueueTier);
  }, [
    clip.id,
    clip.title,
    clip.clipNumber,
    clip.sceneCode,
    clip.compiledPrompt,
    clip.videoModel,
    clip.resolution,
    clip.durationSec,
    clip.queueTier,
    activeVideoProvider,
    defaultOrModel,
    defaultNonMuseRes,
    defaultQueueTier,
  ]);

  const assetMap = React.useMemo(
    () => new Map(primaryAssets.map((a) => [a.id, a])),
    [primaryAssets]
  );

  const boundAssetIds = React.useMemo(
    () => parseIdArray(clip.attachmentAssetIdsJson),
    [clip.attachmentAssetIdsJson]
  );
  const inactiveAssetIds = React.useMemo(
    () => new Set(parseIdArray(clip.inactiveAssetIdsJson)),
    [clip.inactiveAssetIdsJson]
  );

  const continuityMode = (clip.continuityMode as ClipContinuityMode) || "r2v";
  const hasPrevLastFrame = Boolean(previousClip?.lastFramePath);

  const boundAssets = boundAssetIds
    .map((id) => assetMap.get(id))
    .filter((a): a is AssetRow => Boolean(a));

  const unattachedAssets = primaryAssets.filter(
    (a) => !boundAssetIds.includes(a.id)
  );

  const activeAssetCount =
    boundAssets.filter((a) => !inactiveAssetIds.has(a.id)).length +
    (continuityMode === "last_frame_continuation" && hasPrevLastFrame ? 1 : 0);
  const modelRefLimit = getTeinModelRefLimit(videoModel);
  const exceedsRefLimit = activeAssetCount > modelRefLimit;

  const effectiveRes: VideoResolution =
    videoModel === "meta/muse-video-2" ? "720p" : resolution;

  const singleEst = estimateVideoCostUsd({
    model: videoModel,
    queueTier,
    durationSec,
    resolution: effectiveRes,
    liveOpenRouterRates,
  });
  const totalGenCost = Number((singleEst.costUsd * variations).toFixed(2));
  const playableTakes = React.useMemo(
    () => takes.filter((t) => Boolean(t.videoPath)),
    [takes]
  );

  const persistPromptDebounced = (nextVal: string) => {
    setPromptDraft(nextVal);
    if (promptDebounceRef.current) {
      window.clearTimeout(promptDebounceRef.current);
    }
    promptDebounceRef.current = window.setTimeout(() => {
      void onUpdateClip(clip.id, { compiledPrompt: nextVal });
    }, 650);
  };

  const toggleRefAsset = async (assetId: string) => {
    const nextInactive = new Set(inactiveAssetIds);
    if (nextInactive.has(assetId)) {
      nextInactive.delete(assetId);
    } else {
      nextInactive.add(assetId);
    }
    await onUpdateClip(clip.id, {
      inactiveAssetIdsJson: JSON.stringify(Array.from(nextInactive)),
    });
  };

  const attachNewAsset = async (assetId: string) => {
    const nextBound = Array.from(new Set([...boundAssetIds, assetId]));
    const nextInactive = new Set(inactiveAssetIds);
    nextInactive.delete(assetId);
    await onUpdateClip(clip.id, {
      attachmentAssetIdsJson: JSON.stringify(nextBound),
      inactiveAssetIdsJson: JSON.stringify(Array.from(nextInactive)),
    });
    setAttachPopoverOpen(false);
  };

  const handleRewritePromptWithLLM = async () => {
    setOverflowOpen(false);
    setRewritingPrompt(true);
    try {
      const res = await fetch(`/api/episodes/${episode.id}/plan/prompts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: selectedModel, clipId: clip.id }),
      });
      if (!res.ok) {
        onNotify("Failed to rewrite clip prompt");
      } else {
        await onRefresh();
        onNotify(`Rewrote prompt for Clip ${clip.clipNumber || clip.sceneCode}`);
      }
    } finally {
      setRewritingPrompt(false);
    }
  };

  const handleGenerateStartFrame = async () => {
    await onConfirmPaid(
      {
        title: `Generate ${videoAspectRatio} Start Frame: Clip ${clip.clipNumber || clip.sceneCode}`,
        estimatedCostUsd: startFrameCostUsd,
        providerLabel: `Start Keyframe · ${videoAspectRatio} from 16:9 Location + Cast Refs`,
      },
      async () => {
        setGeneratingStartFrame(true);
        try {
          const res = await fetch(
            `/api/episodes/${episode.id}/clips/${clip.id}/generate`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "generate_start_frame" }),
            }
          );
          const data = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
          };
          if (!res.ok || !data.ok) {
            onNotify(data.error || "Start frame generation failed");
          } else {
            await onRefresh();
            onNotify(`Generated ${videoAspectRatio} Start Frame`);
          }
        } finally {
          setGeneratingStartFrame(false);
        }
      }
    );
  };

  const handleExtractLastFrame = async () => {
    setExtractingFrame(true);
    try {
      let frameDataUrl: string | undefined;
      const vid = videoRef.current;
      if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = vid.videoWidth;
          canvas.height = vid.videoHeight;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
            frameDataUrl = canvas.toDataURL("image/jpeg", 0.92);
          }
        } catch {
          // Fall back to server FFmpeg extraction
        }
      }

      const res = await fetch(
        `/api/episodes/${episode.id}/clips/${clip.id}/generate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "extract_last_frame",
            frameDataUrl,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onNotify(data.error || "Failed to extract last frame");
      } else {
        await onRefresh();
        onNotify("Last frame extracted and ready for Clip N+1");
      }
    } finally {
      setExtractingFrame(false);
    }
  };

  const videoSlotRatioCls = getInspectorVideoRatioClass(videoAspectRatio);
  const videoSrc = toMediaSrc(clip.localVideoPath);

  return (
    <div className="grid grid-cols-1 gap-5 rounded-2xl border border-slate-700/50 bg-[#070B14]/85 p-5 shadow-inner lg:grid-cols-[auto_1fr]">
      {/* Left Column: Shrink-Wrapped Video Slot Matching Exact Project Aspect Ratio */}
      <div className="flex flex-col items-center gap-2.5 lg:items-start">
        <div
          className={cn(
            "relative flex shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border bg-slate-950/80",
            videoSlotRatioCls,
            clip.localVideoPath
              ? "border-slate-700/60"
              : "border-dashed border-slate-700/70"
          )}
        >
          {clip.localVideoPath ? (
            <video
              ref={videoRef}
              key={clip.localVideoPath}
              src={videoSrc}
              controls
              playsInline
              crossOrigin="anonymous"
              onLoadedData={() => {
                // Automatic browser <canvas> last-frame fallback if FFmpeg wasn't available
                if (
                  !clip.lastFramePath &&
                  clip.localVideoPath &&
                  autoExtractedVideoRef.current !== clip.localVideoPath
                ) {
                  autoExtractedVideoRef.current = clip.localVideoPath;
                  const vid = videoRef.current;
                  if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
                    try {
                      const canvas = document.createElement("canvas");
                      canvas.width = vid.videoWidth;
                      canvas.height = vid.videoHeight;
                      const ctx = canvas.getContext("2d");
                      if (ctx) {
                        ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
                        const frameDataUrl = canvas.toDataURL("image/jpeg", 0.9);
                        void fetch(
                          `/api/episodes/${episode.id}/clips/${clip.id}/generate`,
                          {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "extract_last_frame",
                              frameDataUrl,
                            }),
                          }
                        )
                          .then((r) => (r.ok ? onRefresh() : undefined))
                          .catch(() => {});
                      }
                    } catch {
                      // Non-fatal
                    }
                  }
                }
              }}
              className="block h-full w-full object-cover"
            />
          ) : clip.startFramePath ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={toMediaSrc(clip.startFramePath)}
                alt="Start Frame"
                className="h-full w-full object-cover"
              />
              <span className="absolute left-2 top-2 rounded-md border border-white/15 bg-slate-950/80 px-2 py-0.5 text-[10px] font-medium text-sky-200 backdrop-blur-md">
                {videoAspectRatio} Start Frame
              </span>
            </>
          ) : (
            <div className="flex flex-col items-center justify-center px-4 text-center">
              <Film className="h-6 w-6 text-slate-600" />
              <span className="mt-2 text-xs font-medium text-slate-400">
                Not generated yet
              </span>
              <span className="mt-0.5 font-mono text-[10px] text-slate-600">
                {videoAspectRatio} · {durationSec}s
              </span>
            </div>
          )}

          {isGenerating && (
            <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-[#070B14]/88 px-3 text-center backdrop-blur-sm">
              <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
              <span className="text-xs font-medium text-sky-200">
                {activePendingTake?.jobStatus === "pending"
                  ? "Queued on OpenRouter..."
                  : activePendingTake
                    ? "Rendering video..."
                    : "Generating video..."}
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {formatTimerMmSs(elapsedGenSec)}
              </span>
            </div>
          )}
        </div>

        {/* I2V Start Frame Button (Before video generation when I2V mode active) */}
        {!clip.localVideoPath && continuityMode === "i2v_start_frame" && (
          <Button
            variant="outline"
            size="sm"
            disabled={generatingStartFrame}
            onClick={() => void handleGenerateStartFrame()}
            className="h-8 w-full rounded-lg border-sky-400/35 bg-sky-500/10 text-[11px] text-sky-100 hover:bg-sky-500/20"
          >
            {generatingStartFrame ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5" />
            )}
            <span>
              {clip.startFramePath
                ? `Regenerate Start Frame (${formatUsd(startFrameCostUsd)})`
                : `Generate Start Frame (${formatUsd(startFrameCostUsd)})`}
            </span>
          </Button>
        )}

        {/* Take Switcher Pills + Post-Generation Action Bar */}
        {clip.localVideoPath && (
          <div className="w-full space-y-2">
            {playableTakes.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {playableTakes.map((t) => {
                  const active = t.videoPath === clip.localVideoPath;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() =>
                        void onUpdateClip(clip.id, {
                          action: "select_take",
                          takeId: t.id,
                        })
                      }
                      className={cn(
                        "rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors",
                        active
                          ? "border-sky-400 bg-sky-400/20 text-sky-100"
                          : "border-slate-700/60 bg-slate-900/70 text-slate-400 hover:text-white"
                      )}
                    >
                      Take {t.takeNumber}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={extractingFrame}
                onClick={() => void handleExtractLastFrame()}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-900/80 px-2.5 text-[11px] font-medium text-slate-200 hover:border-sky-400/60 hover:text-white disabled:opacity-50"
              >
                {extractingFrame ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Camera className="h-3 w-3 text-sky-300" />
                )}
                <span>Extract Last Frame</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onOpenVideoLightbox(
                    `Clip ${clip.clipNumber || clip.sceneCode} — ${titleDraft}`,
                    videoSrc
                  )
                }
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-900/80 px-2 text-[11px] text-slate-300 hover:text-white"
                title="Full view"
              >
                <Maximize2 className="h-3 w-3" />
              </button>

              <a
                href={videoSrc}
                download={`clip-${clip.clipNumber || clip.sceneCode}.mp4`}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-900/80 px-2 text-[11px] text-slate-300 hover:text-white"
                title="Download MP4"
              >
                <Download className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Right Column: Header Controls, Interactive Ref Strip, Continuity Mode & Editable Prompt */}
      <div className="flex min-w-0 flex-col gap-4">
        {/* Clip Header Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 rounded-md bg-slate-800/90 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
              {clip.clipNumber || `${episode.episodeNumber}.${clipIndex + 1}`}
            </span>
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() =>
                void onUpdateClip(clip.id, {
                  title: titleDraft.trim() || `Shot ${clip.clipNumber}`,
                })
              }
              aria-label="Clip title"
              className="min-w-[120px] flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 py-1 text-sm font-semibold text-white hover:border-slate-700/60 focus:border-sky-400/60 focus:bg-slate-950/70 focus:outline-none"
            />
            <span className="shrink-0 rounded-full border border-slate-700/60 bg-slate-900/80 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              {durationSec}s
            </span>
          </div>

          {/* Right Controls: Generate Split-Button + Variation Counter + Overflow Menu */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Variation Counter (- 1 +) */}
            <div className="inline-flex h-9 items-center rounded-xl border border-slate-700/60 bg-slate-900/80 px-1 text-xs text-slate-200">
              <button
                type="button"
                disabled={variations <= 1}
                onClick={() => setVariations((v) => Math.max(1, v - 1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                title="Decrease variations"
              >
                <Minus className="h-3 w-3" />
              </button>
              <span className="w-5 text-center font-mono text-xs font-semibold tabular-nums">
                {variations}
              </span>
              <button
                type="button"
                disabled={variations >= 4}
                onClick={() => setVariations((v) => Math.min(4, v + 1))}
                className="flex h-7 w-6 items-center justify-center rounded-md text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                title="Increase variations"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>

            {/* Generate · $0.XX ▾ Split-Button */}
            <div className="relative flex items-center">
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                disabled={isGenerating}
                onClick={() =>
                  void onGenerateClip({
                    provider: activeVideoProvider,
                    videoModel,
                    resolution: effectiveRes,
                    durationSec,
                    queueTier,
                    variations,
                  })
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-l-xl bg-white px-4 text-xs font-semibold text-[#090D16] shadow-[0_4px_16px_rgba(255,255,255,0.16)] transition-colors hover:bg-slate-100 disabled:opacity-50"
              >
                {isGenerating ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                <span>Generate · {formatUsd(totalGenCost)}</span>
              </motion.button>
              <button
                type="button"
                onClick={() => setSettingsPopoverOpen((v) => !v)}
                className="inline-flex h-9 items-center justify-center rounded-r-xl border-l border-slate-300 bg-white px-2 text-[#090D16] hover:bg-slate-100"
                title="Clip video model, resolution & duration"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>

              {/* Clip Settings Popover */}
              {settingsPopoverOpen && (
                <div className="absolute right-0 top-11 z-40 w-80 space-y-3.5 rounded-2xl border border-slate-700/60 bg-[#0A1020]/98 p-4 shadow-2xl backdrop-blur-2xl">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-white">
                      {activeVideoProvider === "openrouter"
                        ? "Clip Video Settings (OpenRouter)"
                        : "Clip Video Settings (Tein)"}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSettingsPopoverOpen(false)}
                      className="rounded p-0.5 text-slate-400 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Video Model */}
                  <div className="space-y-1.5">
                    <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Video Model
                    </label>
                    {activeVideoProvider === "openrouter" ? (
                      <div className="space-y-1.5">
                        {OPENROUTER_VIDEO_MODELS.map((m) => {
                          const selected = videoModel === m.id;
                          const rateMap = liveOpenRouterRates[m.id];
                          const previewRate = rateMap
                            ? m.id === "meta/muse-video-2"
                              ? `$${rateMap["720p"].toFixed(2)}/s`
                              : `$${(rateMap[effectiveRes] ?? rateMap["720p"]).toFixed(2)}/s`
                            : m.rateBadge;
                          return (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                const nextRes: VideoResolution =
                                  m.id === "meta/muse-video-2"
                                    ? "720p"
                                    : rememberedNonMuseRes;
                                setVideoModel(m.id);
                                setResolution(nextRes);
                                void onUpdateClip(clip.id, {
                                  provider: "openrouter",
                                  videoModel: m.id,
                                  resolution: nextRes,
                                });
                              }}
                              className={cn(
                                "flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                                selected
                                  ? "border-sky-400 bg-sky-400/15 text-white"
                                  : "border-slate-700/50 bg-slate-900/60 text-slate-300 hover:border-slate-500"
                              )}
                            >
                              <span>{m.shortLabel}</span>
                              <span className="font-mono text-[10px] text-sky-200">
                                {previewRate}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-1.5">
                        {TEIN_STAGE3_MODELS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              setVideoModel(m.id);
                              void onUpdateClip(clip.id, {
                                provider: "tein",
                                videoModel: m.id,
                              });
                            }}
                            className={cn(
                              "rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors",
                              videoModel === m.id
                                ? "border-sky-400 bg-sky-400/15 text-white"
                                : "border-slate-700/50 bg-slate-900/60 text-slate-300 hover:border-slate-500"
                            )}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Resolution (OpenRouter) */}
                  {activeVideoProvider === "openrouter" && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Resolution
                        </label>
                        {videoModel === "meta/muse-video-2" && (
                          <span className="text-[10px] text-sky-300">
                            Native 720p only
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        {(["480p", "720p", "1080p"] as const).map((res) => {
                          const disabled =
                            videoModel === "meta/muse-video-2" && res !== "720p";
                          return (
                            <button
                              key={res}
                              type="button"
                              disabled={disabled}
                              onClick={() => {
                                setResolution(res);
                                if (videoModel !== "meta/muse-video-2") {
                                  setRememberedNonMuseRes(res);
                                }
                                void onUpdateClip(clip.id, { resolution: res });
                              }}
                              className={cn(
                                "rounded-lg border py-1.5 font-mono text-xs font-medium transition-colors",
                                effectiveRes === res
                                  ? "border-sky-400 bg-sky-400/15 text-white"
                                  : "border-slate-700/50 bg-slate-900/60 text-slate-300 hover:border-slate-500",
                                disabled && "cursor-not-allowed opacity-35"
                              )}
                            >
                              {res}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Dynamic Duration Stepper & Slider (bounded to active model supported_durations) */}
                  {(() => {
                    const minSec =
                      videoModel === "meta/muse-video-2"
                        ? 4
                        : videoModel === "alibaba/happywan" ||
                            videoModel === "alibaba/wan-3.0"
                          ? 2
                          : 4;
                    const maxSec = 15;
                    const clampedDur = Math.min(
                      maxSec,
                      Math.max(minSec, durationSec)
                    );
                    const applyDuration = (nextSec: number) => {
                      const safe = Math.min(
                        maxSec,
                        Math.max(minSec, Math.round(nextSec))
                      );
                      setDurationSec(safe);
                      void onUpdateClip(clip.id, { durationSec: safe });
                    };
                    return (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Duration ({minSec}s–{maxSec}s)
                          </label>
                          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-700/60 bg-slate-900/80 p-0.5">
                            <button
                              type="button"
                              disabled={clampedDur <= minSec}
                              onClick={() => applyDuration(clampedDur - 1)}
                              className="flex h-6 w-6 items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                              title="Decrease duration by 1s"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-8 text-center font-mono text-xs font-semibold text-white tabular-nums">
                              {clampedDur}s
                            </span>
                            <button
                              type="button"
                              disabled={clampedDur >= maxSec}
                              onClick={() => applyDuration(clampedDur + 1)}
                              className="flex h-6 w-6 items-center justify-center rounded text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-35"
                              title="Increase duration by 1s"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                        <input
                          type="range"
                          min={minSec}
                          max={maxSec}
                          step={1}
                          value={clampedDur}
                          onChange={(e) =>
                            applyDuration(Number.parseInt(e.target.value, 10))
                          }
                          aria-label="Clip duration in seconds"
                          className="h-1.5 w-full cursor-pointer accent-sky-400"
                        />
                      </div>
                    );
                  })()}

                  {/* Queue Tier (Tein only) */}
                  {activeVideoProvider === "tein" && (
                    <div className="space-y-1.5">
                      <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Queue Tier
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(
                          [
                            { id: "vip", label: "VIP Slow-Queue" },
                            { id: "standard", label: "Standard" },
                          ] as const
                        ).map((tier) => (
                          <button
                            key={tier.id}
                            type="button"
                            onClick={() => {
                              setQueueTier(tier.id);
                              void onUpdateClip(clip.id, { queueTier: tier.id });
                            }}
                            className={cn(
                              "rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                              queueTier === tier.id
                                ? "border-sky-400 bg-sky-400/15 text-white"
                                : "border-slate-700/50 bg-slate-900/60 text-slate-300 hover:border-slate-500"
                            )}
                          >
                            {tier.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-slate-800 pt-2.5">
                    <span className="font-mono text-[11px] text-slate-300">
                      Est: {formatUsd(singleEst.costUsd)} / take
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        setSettingsPopoverOpen(false);
                        await onApplySettingsToEpisode({
                          provider: activeVideoProvider,
                          videoModel,
                          resolution: effectiveRes,
                          queueTier,
                        });
                      }}
                      className="text-[11px] font-medium text-sky-300 hover:text-sky-200"
                    >
                      Apply to episode
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Clip Overflow Menu (⋮) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setOverflowOpen((v) => !v)}
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700/60 bg-slate-900/80 text-slate-400 hover:border-slate-500 hover:text-white"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {overflowOpen && (
                <div className="absolute right-0 top-11 z-40 w-48 rounded-xl border border-slate-700/60 bg-[#0A1020] p-1.5 shadow-2xl">
                  <button
                    type="button"
                    disabled={rewritingPrompt}
                    onClick={() => void handleRewritePromptWithLLM()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <Wand2 className="h-3.5 w-3.5 text-sky-300" />
                    Rewrite prompt with LLM
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOverflowOpen(false);
                      void onUpdateClip(clip.id, { action: "split_clip" });
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    Split clip into two
                  </button>
                  {clipIndex < totalClips - 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setOverflowOpen(false);
                        void onUpdateClip(clip.id, { action: "merge_next" });
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                    >
                      <Merge className="h-3.5 w-3.5" />
                      Merge with next clip
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setOverflowOpen(false);
                      void onUpdateClip(clip.id, { action: "clear_takes" });
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Clear video takes
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOverflowOpen(false);
                      void onDeleteClip(clip.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-950/50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete clip
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Verbatim OpenRouter Error Banner (if latest job failed/cancelled/expired) */}
        {clip.errorMessage && (
          <div className="flex items-start justify-between gap-2.5 rounded-xl border border-rose-500/35 bg-rose-950/45 px-3.5 py-2.5 text-xs text-rose-100">
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
              <span className="break-words leading-relaxed">
                {clip.errorMessage}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void onUpdateClip(clip.id, { errorMessage: null })}
              className="shrink-0 rounded p-0.5 text-rose-300 hover:bg-rose-900/50 hover:text-white"
              title="Dismiss error"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Interactive Reference Thumbnail Strip & Continuity Controls */}
        <div className="space-y-2.5 rounded-xl border border-slate-800/80 bg-slate-950/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-400">
              Active References (click to toggle)
            </span>
            <span
              className={cn(
                "font-mono text-[11px] font-medium tabular-nums",
                exceedsRefLimit ? "text-amber-300" : "text-slate-400"
              )}
            >
              {activeAssetCount} active ref{activeAssetCount === 1 ? "" : "s"}
              {exceedsRefLimit && ` (max ${modelRefLimit} for model)`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Locked Prev Frame Thumbnail at index 0 when Chain Last Frame is active */}
            {clipIndex > 0 && continuityMode === "last_frame_continuation" && (
              hasPrevLastFrame ? (
                <div
                  title="Locked previous clip last frame (Chain Last Frame)"
                  className="relative flex h-[44px] w-[44px] shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 border-sky-400 bg-slate-900"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={toMediaSrc(previousClip?.lastFramePath)}
                    alt="Prev Frame"
                    className="h-full w-full object-cover"
                  />
                  <span className="absolute inset-x-0 bottom-0 bg-slate-950/85 text-center text-[8px] font-semibold text-sky-300">
                    Prev
                  </span>
                </div>
              ) : (
                <div
                  title={`Generate Clip ${previousClip?.clipNumber || clipIndex} first to extract its last frame`}
                  className="inline-flex h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-dashed border-sky-400/45 bg-sky-500/10 px-2.5 text-[10px] font-medium text-sky-200"
                >
                  <Link2 className="h-3 w-3 shrink-0" />
                  <span>Waiting for Clip {previousClip?.clipNumber || clipIndex}</span>
                </div>
              )
            )}

            {/* Bound Stage 2 Asset Thumbnails (44x44 clickable toggle) */}
            {boundAssets.map((asset) => {
              const isInactive = inactiveAssetIds.has(asset.id);
              return (
                <button
                  key={asset.id}
                  type="button"
                  onClick={() => void toggleRefAsset(asset.id)}
                  title={`${asset.label} — click to ${isInactive ? "enable" : "disable"} for this clip`}
                  className={cn(
                    "group relative flex h-[44px] w-[44px] shrink-0 items-center justify-center overflow-hidden rounded-lg border transition-all",
                    isInactive
                      ? "border-slate-700/60 opacity-35 ring-1 ring-slate-600/50"
                      : "border-sky-400/60 hover:border-sky-300"
                  )}
                >
                  {asset.localFilePath ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={toMediaSrc(asset.localFilePath)}
                      alt={asset.label}
                      className="h-full w-full object-cover"
                    />
                  ) : asset.type === "location_plate" ? (
                    <MapPin className="h-4 w-4 text-sky-300" />
                  ) : asset.type === "prop_sheet" ? (
                    <Package className="h-4 w-4 text-slate-300" />
                  ) : (
                    <User className="h-4 w-4 text-slate-300" />
                  )}

                  {isInactive && (
                    <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <span className="h-[1.5px] w-10 -rotate-45 bg-rose-400/90" />
                    </span>
                  )}

                  <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-slate-950/80 px-1 text-center text-[8px] text-slate-200">
                    {asset.label.split(" ")[0]}
                  </span>
                </button>
              );
            })}

            {/* `+` Button Popover to attach any other Stage 2 asset */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setAttachPopoverOpen((v) => !v)}
                title="Attach another Stage 2 Character, Location, or Prop"
                className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-700/70 bg-slate-900/60 text-slate-400 transition-colors hover:border-sky-400/60 hover:text-white"
              >
                <Plus className="h-4 w-4" />
              </button>

              {attachPopoverOpen && (
                <div className="absolute left-0 top-12 z-40 max-h-60 w-56 overflow-y-auto rounded-xl border border-slate-700/60 bg-[#0A1020] p-1.5 shadow-2xl">
                  <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Attach Stage 2 Asset
                  </div>
                  {unattachedAssets.length === 0 ? (
                    <p className="px-2 py-3 text-[11px] text-slate-500">
                      All project assets are already bound to this clip.
                    </p>
                  ) : (
                    unattachedAssets.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => void attachNewAsset(a.id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                      >
                        {a.localFilePath ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={toMediaSrc(a.localFilePath)}
                            alt={a.label}
                            className="h-6 w-6 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-800 text-slate-400">
                            <User className="h-3 w-3" />
                          </span>
                        )}
                        <span className="truncate">{a.label}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Continuity Mode Row (Clip 2+) */}
          {clipIndex > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-2.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Continuity
              </span>
              <div className="inline-flex items-center rounded-lg border border-slate-700/60 bg-slate-900/80 p-0.5 text-[11px]">
                {(
                  [
                    { id: "r2v", label: "R2V" },
                    {
                      id: "last_frame_continuation",
                      label: "Chain Last Frame",
                    },
                    { id: "i2v_start_frame", label: "I2V Start Frame" },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() =>
                      void onUpdateClip(clip.id, { continuityMode: mode.id })
                    }
                    className={cn(
                      "rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors",
                      continuityMode === mode.id
                        ? "bg-sky-400/20 text-sky-200"
                        : "text-slate-400 hover:text-slate-200"
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Editable Prompt Box */}
        <div className="flex flex-1 flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-400">
              Compiled Video Prompt
            </span>
            <div className="flex items-center gap-2">
              {rewritingPrompt && (
                <span className="inline-flex items-center gap-1 text-[11px] text-sky-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Rewriting...
                </span>
              )}
              <button
                type="button"
                onClick={() => setPromptExpanded((v) => !v)}
                className="text-[11px] font-medium text-sky-300 hover:text-sky-200"
              >
                {promptExpanded ? "Less" : "More"}
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-700/40 bg-slate-950/60 p-3.5 transition-colors focus-within:border-sky-400/50">
            <textarea
              value={promptDraft}
              onChange={(e) => persistPromptDebounced(e.target.value)}
              onBlur={() => {
                if (promptDebounceRef.current) {
                  window.clearTimeout(promptDebounceRef.current);
                }
                void onUpdateClip(clip.id, { compiledPrompt: promptDraft });
              }}
              rows={promptExpanded ? 11 : 6}
              spellCheck={false}
              autoCorrect="off"
              data-gramm="false"
              data-gramm_editor="false"
              data-enable-grammarly="false"
              placeholder="Video generation prompt..."
              className="w-full resize-none bg-transparent font-sans text-[13px] leading-relaxed text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
