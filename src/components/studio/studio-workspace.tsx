"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ShieldAlert, Sparkles, X } from "lucide-react";
import { ContinuityDrawer } from "@/components/studio/continuity-drawer";
import { LeftSidebar } from "@/components/studio/left-sidebar";
import {
  type ChatTurn,
  type LiveChecklistProgress,
  RightSidebar,
} from "@/components/studio/right-sidebar";
import {
  type LiveAnalysisTelemetry,
  Stage1Script,
} from "@/components/studio/stage-1-script";
import { Stage2Assets } from "@/components/studio/stage-2-assets";
import { Stage3Clips } from "@/components/studio/stage-3-clips";
import { Stage4Edit } from "@/components/studio/stage-4-edit";
import { TopBar } from "@/components/studio/top-bar";
import { TransitionSetupModal } from "@/components/studio/transition-setup-modal";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AspectRatio, QueueTier } from "@/lib/adapters/types";
import { formatUsd } from "@/lib/utils";
import {
  type AnalysisChecklistSummary,
  type CoDirectorAttachment,
  type ContinuityLedgerData,
  type DeletedAssetSnapshot,
  type PacingTarget,
  parseProjectMeta,
  type PendingGenerationConfirm,
  type SpendAlertState,
  type StudioSnapshot,
  type StudioStage,
  type SyncMissingCandidate,
} from "@/types/studio";

const stageTransitionVariants = {
  enter: (direction: number) => ({
    x: direction >= 0 ? 24 : -24,
    opacity: 0,
    scale: 0.99,
  }),
  center: {
    x: 0,
    opacity: 1,
    scale: 1,
  },
  exit: (direction: number) => ({
    x: direction >= 0 ? -24 : 24,
    opacity: 0,
    scale: 0.99,
  }),
};

const ANALYSIS_PHASES: { upToPct: number; label: string; stepIndex: number }[] =
  [
    { upToPct: 24, label: "Reading raw manuscript", stepIndex: 0 },
    { upToPct: 58, label: "Finding the episodes", stepIndex: 1 },
    { upToPct: 86, label: "Finding places and props", stepIndex: 2 },
    { upToPct: 100, label: "Compiling visual bible audit", stepIndex: 2 },
  ];

export function StudioWorkspace({
  initialSnapshot,
}: {
  initialSnapshot: StudioSnapshot;
}) {
  const [snapshot, setSnapshot] =
    React.useState<StudioSnapshot>(initialSnapshot);
  const [stageNav, setStageNav] = React.useState<{
    stage: StudioStage;
    direction: 1 | -1;
  }>({ stage: 1, direction: 1 });

  const activeStage = stageNav.stage;
  const stageDirection = stageNav.direction;

  const navigateToStage = React.useCallback((nextStage: StudioStage) => {
    setStageNav((prev) => {
      if (prev.stage === nextStage) return prev;
      return {
        stage: nextStage,
        direction: nextStage > prev.stage ? 1 : -1,
      };
    });
  }, []);

  const [activeEpisodeId, setActiveEpisodeId] = React.useState<string | null>(
    initialSnapshot.episodes[0]?.id ?? null
  );
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [continuityOpen, setContinuityOpen] = React.useState(false);
  const [transitionModalOpen, setTransitionModalOpen] = React.useState(false);
  const [spendAlert, setSpendAlert] = React.useState<SpendAlertState | null>(
    null
  );
  const [pendingConfirm, setPendingConfirm] =
    React.useState<PendingGenerationConfirm | null>(null);
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);

  const [selectedModel, setSelectedModel] = React.useState("z-ai/glm-5.3:free");
  const [sendingChat, setSendingChat] = React.useState(false);
  const [attachedAsset, setAttachedAsset] =
    React.useState<CoDirectorAttachment | null>(null);
  const [messages, setMessages] = React.useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Co-Director ready (Engine 1 v3.0).\n\nPaste or upload your script on Stage 1 and click Analyze Script with Co-Director when you are ready to map episodes.",
    },
  ]);

  // Stage 1 Live Analysis Telemetry + Pause Ref
  const activeProject = snapshot.activeProject;
  const projectMeta = React.useMemo(
    () => parseProjectMeta(activeProject?.paletteJson),
    [activeProject?.paletteJson]
  );

  const [analysisTelemetry, setAnalysisTelemetry] =
    React.useState<LiveAnalysisTelemetry>({
      running: false,
      paused: false,
      percent: 0,
      phaseText: "Reading raw manuscript",
      elapsedSec: projectMeta.analysisElapsedSec ?? 0,
    });
  const analysisPausedRef = React.useRef(false);

  const [checklistProgress, setChecklistProgress] =
    React.useState<LiveChecklistProgress>({
      running: false,
      stepIndex: projectMeta.checklist ? 3 : 0,
      summary: projectMeta.checklist ?? null,
    });

  // Sync persisted analysis elapsed time & checklist when switching projects
  React.useEffect(() => {
    if (!analysisTelemetry.running) {
      setAnalysisTelemetry((prev) => ({
        ...prev,
        elapsedSec: projectMeta.analysisElapsedSec ?? 0,
      }));
      setChecklistProgress({
        running: false,
        stepIndex: projectMeta.checklist ? 3 : 0,
        summary: projectMeta.checklist ?? null,
      });
    }
  }, [
    activeProject?.id,
    projectMeta.analysisElapsedSec,
    projectMeta.checklist,
    analysisTelemetry.running,
  ]);

  // Stage 2 Compiling Skeleton + Active Asset Generation Spinners & Live Timer
  const [compilingCast, setCompilingCast] = React.useState(false);
  const [compilingElapsedSec, setCompilingElapsedSec] = React.useState(0);
  const [generatingAssetIds, setGeneratingAssetIds] = React.useState<string[]>(
    []
  );
  const [castLiveSec, setCastLiveSec] = React.useState<number | null>(null);

  // Stage 3 Episode Planning Timer & Active Clip Generation Spinners
  const [planningEpisodeIds, setPlanningEpisodeIds] = React.useState<string[]>(
    []
  );
  const [generatingClipIds, setGeneratingClipIds] = React.useState<string[]>(
    []
  );
  const [episodesLiveSec, setEpisodesLiveSec] = React.useState<number | null>(
    null
  );

  const handleSetEpisodePlanning = React.useCallback(
    (episodeId: string, active: boolean) => {
      setPlanningEpisodeIds((prev) =>
        active
          ? prev.includes(episodeId)
            ? prev
            : [...prev, episodeId]
          : prev.filter((id) => id !== episodeId)
      );
    },
    []
  );

  const handleSetClipGenerating = React.useCallback(
    (clipId: string, active: boolean) => {
      setGeneratingClipIds((prev) =>
        active
          ? prev.includes(clipId)
            ? prev
            : [...prev, clipId]
          : prev.filter((id) => id !== clipId)
      );
    },
    []
  );

  const isEpisodesPlanningActive = planningEpisodeIds.length > 0;
  React.useEffect(() => {
    if (!isEpisodesPlanningActive) {
      setEpisodesLiveSec(null);
      return;
    }
    setEpisodesLiveSec((prev) => (prev === null ? 0 : prev));
    const timer = window.setInterval(() => {
      setEpisodesLiveSec((prev) => (prev ?? 0) + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isEpisodesPlanningActive]);

  const handleSetAssetGenerating = React.useCallback(
    (assetId: string, active: boolean) => {
      setGeneratingAssetIds((prev) => {
        if (active) {
          return prev.includes(assetId) ? prev : [...prev, assetId];
        }
        return prev.filter((id) => id !== assetId);
      });
    },
    []
  );

  const isCastActive = compilingCast || generatingAssetIds.length > 0;

  React.useEffect(() => {
    if (!isCastActive) {
      setCastLiveSec(null);
      return;
    }
    setCastLiveSec((prev) => (prev === null ? 0 : prev));
    const timer = window.setInterval(() => {
      setCastLiveSec((prev) => (prev ?? 0) + 1);
      if (compilingCast) {
        setCompilingElapsedSec((prev) => prev + 1);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isCastActive, compilingCast]);

  const showToast = React.useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const refreshStudio = React.useCallback(
    async (projectId?: string) => {
      const pid = projectId ?? snapshot.activeProject?.id;
      const query = pid ? `?projectId=${encodeURIComponent(pid)}` : "";
      const res = await fetch(`/api/studio${query}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as StudioSnapshot;
      setSnapshot(data);
      setActiveEpisodeId((prev) => {
        if (prev && data.episodes.some((e) => e.id === prev)) return prev;
        return data.episodes[0]?.id ?? null;
      });
    },
    [snapshot.activeProject?.id]
  );

  const handleApiError = React.useCallback(
    async (res: Response): Promise<boolean> => {
      if (res.ok) return false;
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        spendGuard?: SpendAlertState["check"];
      };
      if (res.status === 402) {
        setSpendAlert({
          message:
            payload.error ||
            "Spend Guard blocked request: session spend cap would be exceeded.",
          check: payload.spendGuard,
        });
        return true;
      }
      showToast(payload.error || `Request failed (${res.status})`);
      return true;
    },
    [showToast]
  );

  const runWithOptionalConfirm = React.useCallback(
    async (
      actionFn: () => Promise<void>,
      confirmMeta?: {
        title: string;
        estimatedCostUsd: number;
        providerLabel: string;
        aspectNote?: string;
      }
    ) => {
      if (confirmMeta && Boolean(snapshot.settings.askBeforeGenerating)) {
        const projected =
          snapshot.settings.currentSessionSpendUsd +
          confirmMeta.estimatedCostUsd;
        if (projected > snapshot.settings.maxSessionSpendUsd + 1e-9) {
          setSpendAlert({
            message: `Spend Guard blocked dispatch: ${formatUsd(confirmMeta.estimatedCostUsd)} would bring session spend to ${formatUsd(projected)}, above your ${formatUsd(snapshot.settings.maxSessionSpendUsd)} cap.`,
          });
          return;
        }
        setPendingConfirm({
          title: confirmMeta.title,
          subtitle: confirmMeta.providerLabel,
          estimatedCostUsd: confirmMeta.estimatedCostUsd,
          providerLabel: confirmMeta.providerLabel,
          aspectNote: confirmMeta.aspectNote,
          onConfirm: actionFn,
        });
        return;
      }
      await actionFn();
    },
    [snapshot.settings]
  );

  const activeEpisode =
    snapshot.episodes.find((e) => e.id === activeEpisodeId) ??
    snapshot.episodes[0] ??
    null;

  const handleStartAnalyze = async (
    sourceText: string,
    options: { pacingTarget: PacingTarget; exactEpisodeCount?: number }
  ): Promise<string | null> => {
    if (!activeProject || analysisTelemetry.running) return null;

    analysisPausedRef.current = false;
    let localElapsed = 0;
    let localPct = 4;

    setAnalysisTelemetry({
      running: true,
      paused: false,
      percent: 4,
      phaseText: ANALYSIS_PHASES[0].label,
      elapsedSec: 0,
    });
    setChecklistProgress({
      running: true,
      stepIndex: 0,
      summary: null,
    });

    const elapsedInterval = window.setInterval(() => {
      if (analysisPausedRef.current) return;
      localElapsed += 1;
      setAnalysisTelemetry((prev) => ({
        ...prev,
        elapsedSec: localElapsed,
      }));
    }, 1000);

    const progressInterval = window.setInterval(() => {
      if (analysisPausedRef.current) return;
      localPct = Math.min(92, localPct + (localPct < 55 ? 7 : 3));
      const phase =
        ANALYSIS_PHASES.find((p) => localPct <= p.upToPct) ??
        ANALYSIS_PHASES[ANALYSIS_PHASES.length - 1];

      setAnalysisTelemetry((prev) => ({
        ...prev,
        percent: localPct,
        phaseText: phase.label,
      }));
      setChecklistProgress((prev) => ({
        ...prev,
        stepIndex: phase.stepIndex,
      }));
    }, 380);

    try {
      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: activeProject.id,
          sourceText,
          model: selectedModel,
          pacingTarget: options.pacingTarget,
          exactEpisodeCount: options.exactEpisodeCount,
        }),
      });

      // Wait cleanly if user paused mid-flight before finishing 100%
      while (analysisPausedRef.current) {
        await new Promise((r) => setTimeout(r, 250));
      }

      window.clearInterval(elapsedInterval);
      window.clearInterval(progressInterval);

      if (await handleApiError(res)) {
        setAnalysisTelemetry((prev) => ({
          ...prev,
          running: false,
          paused: false,
        }));
        setChecklistProgress((prev) => ({
          ...prev,
          running: false,
        }));
        return null;
      }

      const data = (await res.json()) as {
        auditMd: string;
        checklist?: AnalysisChecklistSummary;
      };

      const finalElapsed = Math.max(1, localElapsed);

      // Persist final elapsed analysis timer in project paletteJson
      const refreshedRes = await fetch(
        `/api/studio?projectId=${encodeURIComponent(activeProject.id)}`,
        { cache: "no-store" }
      );
      if (refreshedRes.ok) {
        const refreshedSnap = (await refreshedRes.json()) as StudioSnapshot;
        if (refreshedSnap.activeProject) {
          const latestMeta = parseProjectMeta(
            refreshedSnap.activeProject.paletteJson
          );
          const mergedMeta = {
            ...latestMeta,
            analysisElapsedSec: finalElapsed,
            analysisStatus: "done" as const,
          };
          await fetch("/api/studio", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              project: {
                id: activeProject.id,
                paletteJson: JSON.stringify(mergedMeta),
              },
            }),
          });

          // Quietly kick off background 1:1 Launch Hub series poster if still pending
          if (refreshedSnap.activeProject.posterStatus === "pending") {
            void fetch(
              `/api/projects/${encodeURIComponent(activeProject.id)}/poster`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ force: false }),
              }
            ).catch(() => {});
          }
        }
      }

      setAnalysisTelemetry({
        running: false,
        paused: false,
        percent: 100,
        phaseText: "Analysis complete",
        elapsedSec: finalElapsed,
      });

      setChecklistProgress({
        running: false,
        stepIndex: 3,
        summary: data.checklist ?? null,
      });

      await refreshStudio(activeProject.id);
      showToast("Script analyzed — episodes, cast, locations & props extracted");
      return data.auditMd;
    } catch {
      window.clearInterval(elapsedInterval);
      window.clearInterval(progressInterval);
      setAnalysisTelemetry((prev) => ({
        ...prev,
        running: false,
        paused: false,
      }));
      setChecklistProgress((prev) => ({
        ...prev,
        running: false,
      }));
      showToast("Script analysis encountered an error");
      return null;
    }
  };

  const handleTogglePauseAnalyze = () => {
    analysisPausedRef.current = !analysisPausedRef.current;
    setAnalysisTelemetry((prev) => ({
      ...prev,
      paused: analysisPausedRef.current,
    }));
  };

  const handleConfirmTransitionModal = async (selection: {
    aspectRatio: AspectRatio;
    stylePreset: string;
    visualLook: "cinematic_film" | "raw_documentary";
    buildScope: "ep1" | "all";
  }) => {
    if (!activeProject) return;
    const nextMeta = {
      ...projectMeta,
      stylePreset: selection.stylePreset,
      buildScope: selection.buildScope,
      formatLocked: true,
    };

    const res = await fetch("/api/studio", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: {
          id: activeProject.id,
          defaultAspectRatio: selection.aspectRatio,
          visualLook: selection.visualLook,
          paletteJson: JSON.stringify(nextMeta),
        },
      }),
    });

    if (!(await handleApiError(res))) {
      await refreshStudio(activeProject.id);
      setTransitionModalOpen(false);
      setCompilingElapsedSec(0);
      setCompilingCast(true);
      navigateToStage(2);
      window.setTimeout(() => {
        setCompilingCast(false);
      }, 950);
    }
  };

  const handleSendChat = async (text: string) => {
    const userTurn: ChatTurn = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
    };
    const nextHistory = [...messages, userTurn];
    setMessages(nextHistory);
    setSendingChat(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: selectedModel,
          messages: nextHistory.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          context: activeProject
            ? {
                projectTitle: activeProject.title,
                activeStage,
                aspectRatio: activeProject.defaultAspectRatio,
                videoModel: activeProject.defaultVideoModel,
                imageModel: activeProject.defaultImageModel,
                queueTier: snapshot.settings.defaultQueueTier,
                episodeTitle: activeEpisode?.title,
                castLabels: snapshot.assets.map((a) => a.label),
                locationLandmarks: snapshot.assets
                  .filter((a) => a.type === "location_plate")
                  .map(
                    (a) =>
                      `${a.label} [L: ${a.landmarkLeft || "?"} | R: ${a.landmarkRight || "?"}]`
                  ),
                spendSummary: `${formatUsd(snapshot.settings.currentSessionSpendUsd)} / ${formatUsd(snapshot.settings.maxSessionSpendUsd)}`,
              }
            : undefined,
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        error?: string;
        liveApiUsed?: boolean;
      };

      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          content: data.reply || data.error || "No response received.",
          liveApiUsed: data.liveApiUsed,
        },
      ]);
    } finally {
      setSendingChat(false);
    }
  };

  const handleCreateEpisode = async () => {
    if (!activeProject) return;
    const res = await fetch("/api/episodes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: activeProject.id }),
    });
    if (!(await handleApiError(res))) {
      const data = (await res.json()) as { episode?: { id: string } };
      await refreshStudio(activeProject.id);
      if (data.episode?.id) setActiveEpisodeId(data.episode.id);
      showToast("Episode created");
    }
  };

  const handleSplitEpisode = async (episodeId: string) => {
    if (!activeProject) return;
    const res = await fetch("/api/episodes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: episodeId, action: "split" }),
    });
    if (!(await handleApiError(res))) {
      await refreshStudio(activeProject.id);
      showToast("Episode split into two");
    }
  };

  const handleMergeEpisode = async (episodeId: string) => {
    if (!activeProject) return;
    const res = await fetch("/api/episodes", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: episodeId, action: "merge_next" }),
    });
    if (!(await handleApiError(res))) {
      await refreshStudio(activeProject.id);
      showToast("Merged with next episode");
    }
  };

  const scriptTimerSec = analysisTelemetry.running
    ? Math.max(1, analysisTelemetry.elapsedSec)
    : projectMeta.analysisElapsedSec && projectMeta.analysisElapsedSec > 0
      ? projectMeta.analysisElapsedSec
      : null;

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-[#050811] text-[#f1f5f9]">
      {/* Minimal Top Bar with Gliding layoutId Stepper & Live Timers */}
      <TopBar
        snapshot={snapshot}
        activeStage={activeStage}
        onStageChange={navigateToStage}
        scriptTimerSec={scriptTimerSec}
        castTimerSec={castLiveSec}
        episodesTimerSec={episodesLiveSec}
        onUpdateProjectDefaults={async (patch) => {
          if (!activeProject) return;
          const res = await fetch("/api/studio", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              project: { id: activeProject.id, ...patch },
            }),
          });
          if (!(await handleApiError(res))) {
            await refreshStudio(activeProject.id);
          }
        }}
        onUpdateProjectMeta={async (patch) => {
          if (!activeProject) return;
          const nextMeta = { ...projectMeta, ...patch };
          const res = await fetch("/api/studio", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              project: {
                id: activeProject.id,
                paletteJson: JSON.stringify(nextMeta),
              },
            }),
          });
          if (!(await handleApiError(res))) {
            await refreshStudio(activeProject.id);
          }
        }}
        onUpdateSettings={async (patch) => {
          const res = await fetch("/api/studio", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ settings: patch }),
          });
          if (!(await handleApiError(res))) {
            setSpendAlert(null);
            await refreshStudio(activeProject?.id);
          }
        }}
        settingsOpen={settingsOpen}
        setSettingsOpen={setSettingsOpen}
      />

      {/* Spend Guard Alert Banner */}
      <AnimatePresence>
        {spendAlert && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex items-center justify-between gap-3 border-b border-rose-500/35 bg-rose-950/75 px-4 py-2 text-xs text-rose-100"
          >
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-rose-400 shrink-0" />
              <span>{spendAlert.message}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="destructive"
                className="h-7 text-xs"
                onClick={() => setSettingsOpen(true)}
              >
                Open Spend Settings
              </Button>
              <button
                type="button"
                onClick={() => setSpendAlert(null)}
                className="text-rose-300 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Animated Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 360, damping: 28 }}
            className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full border border-[rgba(147,197,253,0.35)] bg-[#0b1120]/95 px-4 py-2 text-xs font-medium text-[#f1f5f9] shadow-2xl backdrop-blur-md"
          >
            {toastMessage}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3-Column Decluttered Studio Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Quiet Collapsible Left Sidebar with Stage 2 Asset Tree + Continuity Trigger */}
        <LeftSidebar
          project={activeProject}
          assets={snapshot.assets}
          episodes={snapshot.episodes}
          clips={snapshot.clips}
          activeStage={activeStage}
          activeEpisodeId={activeEpisode?.id ?? null}
          generatingAssetIds={generatingAssetIds}
          planningEpisodeIds={planningEpisodeIds}
          generatingClipIds={generatingClipIds}
          onSelectEpisode={(epId) => {
            setActiveEpisodeId(epId);
            navigateToStage(3);
          }}
          onCreateEpisode={handleCreateEpisode}
          onSplitEpisode={handleSplitEpisode}
          onMergeEpisode={handleMergeEpisode}
          onJumpToStage={navigateToStage}
          onOpenContinuity={() => setContinuityOpen(true)}
        />

        {/* Spacious Center Stage Canvas with Directional Spring Transitions */}
        <main className="smooth-scroll relative flex-1 min-w-0 overflow-x-hidden overflow-y-auto bg-[#050811]">
          {!activeProject ? (
            <div className="flex h-full items-center justify-center text-xs text-[#94a3b8]">
              Project not found.
            </div>
          ) : (
            <AnimatePresence mode="wait" custom={stageDirection}>
              <motion.div
                key={activeStage}
                custom={stageDirection}
                variants={stageTransitionVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{
                  type: "spring",
                  stiffness: 320,
                  damping: 30,
                  mass: 0.8,
                }}
                className="min-h-full w-full"
              >
                {activeStage === 1 ? (
                  <Stage1Script
                    project={activeProject}
                    stage1EngineMode={snapshot.stage1EngineMode ?? "legacy"}
                    telemetry={analysisTelemetry}
                    onSaveProject={async (patch) => {
                      const res = await fetch("/api/studio", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          project: { id: activeProject.id, ...patch },
                        }),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                      }
                    }}
                    onStartAnalyze={handleStartAnalyze}
                    onTogglePauseAnalyze={handleTogglePauseAnalyze}
                    onOpenTransitionModal={() => setTransitionModalOpen(true)}
                    onNotify={showToast}
                  />
                ) : activeStage === 2 ? (
                  <Stage2Assets
                    project={activeProject}
                    assets={snapshot.assets}
                    episodes={snapshot.episodes}
                    activeEpisodeNumber={activeEpisode?.episodeNumber ?? 1}
                    compilingCast={compilingCast}
                    compilingElapsedSec={compilingElapsedSec}
                    generatingAssetIds={generatingAssetIds}
                    onSetAssetGenerating={handleSetAssetGenerating}
                    onSavePalette={async (paletteJson) => {
                      const res = await fetch("/api/studio", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          project: { id: activeProject.id, paletteJson },
                        }),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                      }
                    }}
                    onCreateAsset={async (payload) => {
                      const res = await fetch("/api/assets", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: activeProject.id,
                          ...payload,
                        }),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                        showToast(`Added "${payload.label}"`);
                      }
                    }}
                    onMutateAsset={async (id, payload, confirmMeta) => {
                      await runWithOptionalConfirm(async () => {
                        const res = await fetch("/api/assets", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ id, ...payload }),
                        });
                        if (!(await handleApiError(res))) {
                          await refreshStudio(activeProject.id);
                          if (payload.action === "generate") {
                            showToast(
                              "Reference sheet saved to Local Media Vault"
                            );
                          } else if (payload.action === "generate_faces") {
                            showToast("4 face candidates generated — pick one");
                          }
                        }
                      }, confirmMeta);
                    }}
                    onDeleteAsset={async (id) => {
                      const res = await fetch(
                        `/api/assets?id=${encodeURIComponent(id)}`,
                        { method: "DELETE" }
                      );
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                      }
                    }}
                    onEditWithCoDirector={(attachment) => {
                      setAttachedAsset(attachment);
                      showToast(`Attached "${attachment.label}" to Co-Director`);
                    }}
                    onConfirmBatch={async (confirmMeta, actionFn) => {
                      await runWithOptionalConfirm(actionFn, confirmMeta);
                    }}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onRetryCastExtraction={async () => {
                      const res = await fetch("/api/analyze", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: activeProject.id,
                          action: "extract_cast",
                          model: selectedModel,
                        }),
                      });
                      const data = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        extractedCount?: number;
                        error?: string;
                      };
                      await refreshStudio(activeProject.id);
                      if (res.ok && data.ok) {
                        showToast(
                          `Extracted ${data.extractedCount ?? 0} story character${data.extractedCount === 1 ? "" : "s"}`
                        );
                      } else {
                        showToast(
                          data.error ||
                            "Cast extraction could not find concrete characters"
                        );
                      }
                    }}
                    onRetryLocationExtraction={async () => {
                      const res = await fetch("/api/analyze", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: activeProject.id,
                          action: "extract_locations",
                          model: selectedModel,
                        }),
                      });
                      const data = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        extractedCount?: number;
                        error?: string;
                      };
                      await refreshStudio(activeProject.id);
                      if (res.ok && data.ok) {
                        showToast(
                          `Extracted ${data.extractedCount ?? 0} story location${data.extractedCount === 1 ? "" : "s"}`
                        );
                      } else {
                        showToast(
                          data.error || "Location extraction could not find concrete sets"
                        );
                      }
                    }}
                    onPreviewScriptSync={async () => {
                      const res = await fetch("/api/analyze", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: activeProject.id,
                          action: "sync_preview",
                          model: selectedModel,
                        }),
                      });
                      const data = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        missingFromScript?: SyncMissingCandidate[];
                        previouslyDeleted?: DeletedAssetSnapshot[];
                        error?: string;
                      };
                      return {
                        missingFromScript: data.missingFromScript ?? [],
                        previouslyDeleted: data.previouslyDeleted ?? [],
                        error: data.error,
                      };
                    }}
                    onCommitScriptSync={async ({ restoreIds, newEntities }) => {
                      const res = await fetch("/api/analyze", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          projectId: activeProject.id,
                          action: "sync_commit",
                          restoreIds,
                          newEntities,
                        }),
                      });
                      const data = (await res.json().catch(() => ({}))) as {
                        ok?: boolean;
                        restoredCount?: number;
                        addedCount?: number;
                        error?: string;
                      };
                      await refreshStudio(activeProject.id);
                      if (res.ok && data.ok) {
                        const parts: string[] = [];
                        if ((data.restoredCount ?? 0) > 0) {
                          parts.push(
                            `restored ${data.restoredCount} deleted`
                          );
                        }
                        if ((data.addedCount ?? 0) > 0) {
                          parts.push(`added ${data.addedCount} from script`);
                        }
                        showToast(
                          parts.length > 0
                            ? `Synced: ${parts.join(", ")}`
                            : "Cast & Sets is already up to date"
                        );
                      } else {
                        showToast(data.error || "Sync failed");
                      }
                    }}
                    onDismissDeletedAsset={async (deletedId) => {
                      await fetch(
                        `/api/assets?dismissDeletedId=${encodeURIComponent(deletedId)}&projectId=${encodeURIComponent(activeProject.id)}`,
                        { method: "DELETE" }
                      );
                      await refreshStudio(activeProject.id);
                    }}
                    onNotify={showToast}
                    onRefresh={async () => {
                      await refreshStudio(activeProject.id);
                    }}
                    onAdvanceStage={(stage, episodeNumber) => {
                      if (typeof episodeNumber === "number") {
                        const targetEp = snapshot.episodes.find(
                          (e) => e.episodeNumber === episodeNumber
                        );
                        if (targetEp) {
                          setActiveEpisodeId(targetEp.id);
                        }
                      }
                      navigateToStage(stage);
                    }}
                  />
                ) : activeStage === 3 ? (
                  <Stage3Clips
                    project={activeProject}
                    episode={activeEpisode}
                    episodes={snapshot.episodes}
                    assets={snapshot.assets}
                    clips={snapshot.clips}
                    clipTakes={snapshot.clipTakes ?? []}
                    settings={snapshot.settings}
                    defaultQueueTier={
                      (snapshot.settings.defaultQueueTier as QueueTier) || "vip"
                    }
                    selectedModel={selectedModel}
                    planningEpisodeIds={planningEpisodeIds}
                    generatingClipIds={generatingClipIds}
                    onSetEpisodePlanning={handleSetEpisodePlanning}
                    onSetClipGenerating={handleSetClipGenerating}
                    onSelectEpisode={(epId) => setActiveEpisodeId(epId)}
                    onCreateEpisode={handleCreateEpisode}
                    onUpdateEpisode={async (episodeId, patch) => {
                      const res = await fetch("/api/episodes", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ id: episodeId, ...patch }),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                        if (patch.action === "clear_clips") {
                          showToast("Cleared episode clips");
                        }
                      }
                    }}
                    onCreateClip={async (payload) => {
                      const res = await fetch("/api/clips", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                        showToast(`Added ${payload.title || "new clip"}`);
                      }
                    }}
                    onUpdateClip={async (id, patch, confirmMeta) => {
                      await runWithOptionalConfirm(async () => {
                        const res = await fetch("/api/clips", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ id, ...patch }),
                        });
                        if (!(await handleApiError(res))) {
                          await refreshStudio(activeProject.id);
                          if (patch.action === "select_take") {
                            showToast("Switched active clip take");
                          } else if (patch.action === "split_clip") {
                            showToast("Split clip into two sequential shots");
                          } else if (patch.action === "merge_next") {
                            showToast("Merged with next clip");
                          } else if (patch.action === "clear_takes") {
                            showToast("Cleared video takes");
                          }
                        }
                      }, confirmMeta);
                    }}
                    onDeleteClip={async (id) => {
                      const res = await fetch(
                        `/api/clips?id=${encodeURIComponent(id)}`,
                        { method: "DELETE" }
                      );
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                        showToast("Deleted clip");
                      }
                    }}
                    onConfirmPaid={async (confirmMeta, actionFn) => {
                      await runWithOptionalConfirm(actionFn, confirmMeta);
                    }}
                    onOpenSettings={() => setSettingsOpen(true)}
                    onNotify={showToast}
                    onRefresh={async () => {
                      await refreshStudio(activeProject.id);
                    }}
                    onAdvanceStage={navigateToStage}
                  />
                ) : (
                  <Stage4Edit
                    episode={activeEpisode}
                    clips={snapshot.clips}
                    audioTracks={snapshot.audioTracks}
                    onCreateAudioTrack={async (payload) => {
                      const res = await fetch("/api/audio", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify(payload),
                      });
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                        showToast(`Added ${payload.trackType} track`);
                      }
                    }}
                    onUpdateAudioTrack={async (id, patch, confirmMeta) => {
                      await runWithOptionalConfirm(async () => {
                        const res = await fetch("/api/audio", {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ id, ...patch }),
                        });
                        if (!(await handleApiError(res))) {
                          await refreshStudio(activeProject.id);
                          if (patch.action === "generate") {
                            showToast(
                              "Kie.ai audio saved to Local Media Vault"
                            );
                          }
                        }
                      }, confirmMeta);
                    }}
                    onDeleteAudioTrack={async (id) => {
                      const res = await fetch(
                        `/api/audio?id=${encodeURIComponent(id)}`,
                        { method: "DELETE" }
                      );
                      if (!(await handleApiError(res))) {
                        await refreshStudio(activeProject.id);
                      }
                    }}
                    onExportRoughCut={async (episodeId, duckingDb) => {
                      const res = await fetch("/api/audio", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          action: "export_rough_cut",
                          episodeId,
                          duckingDb,
                        }),
                      });
                      if (await handleApiError(res)) return null;
                      const data = (await res.json()) as {
                        roughCutPath: string;
                      };
                      showToast("Exported 1080p Episode MP4");
                      return data.roughCutPath;
                    }}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          )}
        </main>

        {/* Clean Right Panel (Co-Director Agent) */}
        <RightSidebar
          project={activeProject}
          activeStage={activeStage}
          episode={activeEpisode}
          assets={snapshot.assets}
          clips={snapshot.clips}
          audioTracks={snapshot.audioTracks}
          settings={snapshot.settings}
          openrouterLive={snapshot.apiKeysConfigured.openrouter}
          messages={messages}
          sendingChat={sendingChat}
          selectedModel={selectedModel}
          onSelectModel={setSelectedModel}
          onSendMessage={handleSendChat}
          onToggleAskBeforeGen={async (checked) => {
            await fetch("/api/studio", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                settings: { askBeforeGenerating: checked },
              }),
            });
            await refreshStudio(activeProject?.id);
          }}
          checklistProgress={checklistProgress}
          attachedAsset={attachedAsset}
          onClearAttachedAsset={() => setAttachedAsset(null)}
          onQuickPatchInsert={async () => {
            if (!activeProject || !activeEpisode) return;
            await fetch("/api/clips", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                episodeId: activeEpisode.id,
                sceneCode: "ins",
                routerMode: "INSERT",
                aspectRatio: activeProject.defaultAspectRatio as AspectRatio,
                videoModel: activeProject.defaultVideoModel,
                queueTier: snapshot.settings.defaultQueueTier,
                durationSec: 4,
                compiledPrompt:
                  "INSERT RESCUE CLIP (4s · I2V · ZERO DIALOGUE): Tight cutaway insert rescuing flawed beat locally; exact handedness lock, matching Kelvin white balance.",
              }),
            });
            await refreshStudio(activeProject.id);
            void handleSendChat(
              "Draft a 4-second standalone Insert Clip prompt to patch a flawed beat locally in this episode."
            );
          }}
          onQuickExtractLastFrame={async () => {
            const latestRendered = [...snapshot.clips]
              .reverse()
              .find((c) => Boolean(c.localVideoPath));
            if (!latestRendered) {
              showToast("Generate a clip first to extract its end-frame");
              return;
            }
            const res = await fetch("/api/clips", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: latestRendered.id,
                action: "extract_last_frame",
              }),
            });
            if (!(await handleApiError(res))) {
              await refreshStudio(activeProject?.id);
              showToast(
                `Extracted CONT end-frame from Clip ${latestRendered.sceneCode}`
              );
            }
          }}
        />
      </div>

      {/* Stage 1 -> Stage 2 Two-Step Transition Modal */}
      {activeProject && (
        <TransitionSetupModal
          open={transitionModalOpen}
          onClose={() => setTransitionModalOpen(false)}
          initialAspectRatio={activeProject.defaultAspectRatio as AspectRatio}
          initialStylePreset={projectMeta.stylePreset || "cinematic_film"}
          initialScope={projectMeta.buildScope || "ep1"}
          episodeCount={snapshot.episodes.length}
          onConfirm={handleConfirmTransitionModal}
        />
      )}

      {/* Animated Slide-Over Continuity Ledger Drawer */}
      <ContinuityDrawer
        open={continuityOpen}
        onClose={() => setContinuityOpen(false)}
        episode={activeEpisode}
        onSaveLedger={async (
          episodeId: string,
          ledger: ContinuityLedgerData
        ) => {
          const res = await fetch("/api/episodes", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: episodeId,
              continuityLedgerJson: JSON.stringify(ledger),
            }),
          });
          if (!(await handleApiError(res))) {
            await refreshStudio(activeProject?.id);
            showToast("Continuity Ledger saved");
          }
        }}
      />

      {/* Ask Before Generating Cost Confirmation Modal */}
      <Dialog
        open={Boolean(pendingConfirm)}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
      >
        <DialogContent className="max-w-md border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.92)] text-[#f1f5f9] backdrop-blur-2xl">
          <DialogHeader>
            <DialogTitle>Confirm Paid Generation</DialogTitle>
            <DialogDescription className="text-[#94a3b8]">
              Spend Guard check passed. Review estimated cost before dispatch:
            </DialogDescription>
          </DialogHeader>

          {pendingConfirm && (
            <div className="space-y-3.5 pt-1">
              <div className="rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/80 p-3.5 space-y-1.5 text-xs">
                <div className="font-semibold text-[#f1f5f9]">
                  {pendingConfirm.title}
                </div>
                <div className="text-[#94a3b8]">
                  {pendingConfirm.providerLabel}
                </div>
                {pendingConfirm.aspectNote && (
                  <div className="text-blue-200 text-[11px]">
                    {pendingConfirm.aspectNote}
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between border-t border-[rgba(148,179,224,0.12)] pt-2 font-mono tabular-nums">
                  <span className="text-[#94a3b8]">Estimated Cost:</span>
                  <span className="font-semibold text-[#f1f5f9]">
                    {formatUsd(pendingConfirm.estimatedCostUsd)}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-[#94a3b8]">
                  <span>Projected Session Spend:</span>
                  <span>
                    {formatUsd(
                      snapshot.settings.currentSessionSpendUsd +
                        pendingConfirm.estimatedCostUsd
                    )}{" "}
                    / {formatUsd(snapshot.settings.maxSessionSpendUsd)}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => setPendingConfirm(null)}
                >
                  Cancel
                </Button>
                <Button
                  className="bg-[#e2e8f0] text-[#050811] hover:bg-white"
                  onClick={() => {
                    const run = pendingConfirm.onConfirm;
                    setPendingConfirm(null);
                    void run();
                  }}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Confirm
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
