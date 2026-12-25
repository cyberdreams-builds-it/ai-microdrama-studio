"use client";

import * as React from "react";
import { AlertTriangle, Loader2, ShieldAlert, Sparkles, X } from "lucide-react";
import { LeftSidebar } from "@/components/studio/left-sidebar";
import {
  type ChatTurn,
  RightSidebar,
} from "@/components/studio/right-sidebar";
import { Stage1Script } from "@/components/studio/stage-1-script";
import { Stage2Assets } from "@/components/studio/stage-2-assets";
import { Stage3Clips } from "@/components/studio/stage-3-clips";
import { Stage4Edit } from "@/components/studio/stage-4-edit";
import { TopBar } from "@/components/studio/top-bar";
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
import type {
  ContinuityLedgerData,
  PendingGenerationConfirm,
  SpendAlertState,
  StudioSnapshot,
  StudioStage,
} from "@/types/studio";

export function StudioWorkspace({
  initialSnapshot,
}: {
  initialSnapshot: StudioSnapshot;
}) {
  const [snapshot, setSnapshot] =
    React.useState<StudioSnapshot>(initialSnapshot);
  const [activeStage, setActiveStage] = React.useState<StudioStage>(1);
  const [activeEpisodeId, setActiveEpisodeId] = React.useState<string | null>(
    initialSnapshot.episodes[0]?.id ?? null
  );
  const [spendDialogOpen, setSpendDialogOpen] = React.useState(false);
  const [spendAlert, setSpendAlert] = React.useState<SpendAlertState | null>(
    null
  );
  const [pendingConfirm, setPendingConfirm] =
    React.useState<PendingGenerationConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = React.useState(false);
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);

  const [selectedModel, setSelectedModel] = React.useState(
    "google/gemini-2.0-flash-exp:free"
  );
  const [sendingChat, setSendingChat] = React.useState(false);
  const [messages, setMessages] = React.useState<ChatTurn[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Co-Director ready (Engine 1: Literary-to-Microdrama v3.0 loaded).\n\nWe operate strictly one step at a time:\n1. Lock Manuscript & Adaptation Audit\n2. Lock Cast Sheets & Asymmetric Left/Right Landmarks\n3. Route Clips (R2V / CONT / I2V) with World-Side Lock\n4. Assemble Rough Cut & Kie.ai Score (-20 dB dialogue ducking).",
    },
  ]);

  const showToast = React.useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const refreshStudio = React.useCallback(async (projectId?: string) => {
    const query = projectId
      ? `?projectId=${encodeURIComponent(projectId)}`
      : "";
    const res = await fetch(`/api/studio${query}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as StudioSnapshot;
    setSnapshot(data);
    setActiveEpisodeId((prev) => {
      if (prev && data.episodes.some((e) => e.id === prev)) return prev;
      return data.episodes[0]?.id ?? null;
    });
  }, []);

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
            message: `Spend Guard pre-check blocked dispatch: ${formatUsd(confirmMeta.estimatedCostUsd)} would push session total to ${formatUsd(projected)}, exceeding your ${formatUsd(snapshot.settings.maxSessionSpendUsd)} cap.`,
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

  const activeProject = snapshot.activeProject;
  const activeEpisode =
    snapshot.episodes.find((e) => e.id === activeEpisodeId) ??
    snapshot.episodes[0] ??
    null;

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

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-background text-foreground">
      {/* Top Directing Bar */}
      <TopBar
        snapshot={snapshot}
        activeStage={activeStage}
        onStageChange={setActiveStage}
        onSwitchProject={(pid) => refreshStudio(pid)}
        onCreateProject={async (title) => {
          const res = await fetch("/api/studio", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title }),
          });
          if (!(await handleApiError(res))) {
            const data = (await res.json()) as { projectId: string };
            await refreshStudio(data.projectId);
            setActiveStage(1);
            showToast(`Created project "${title}"`);
          }
        }}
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
        spendDialogOpen={spendDialogOpen}
        setSpendDialogOpen={setSpendDialogOpen}
      />

      {/* Spend Guard Blocked Alert Banner */}
      {spendAlert && (
        <div className="flex items-center justify-between gap-3 border-b border-red-500/40 bg-red-950/80 px-4 py-2 text-xs text-red-100">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 text-red-400 shrink-0" />
            <span>{spendAlert.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              size="sm"
              variant="destructive"
              className="h-7 text-xs"
              onClick={() => setSpendDialogOpen(true)}
            >
              Adjust Spend Cap
            </Button>
            <button
              type="button"
              onClick={() => setSpendAlert(null)}
              className="text-red-300 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* Subtle Toast Banner */}
      {toastMessage && (
        <div className="fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border border-primary/40 bg-card/95 px-3.5 py-2 text-xs font-medium text-foreground shadow-xl backdrop-blur-xs">
          {toastMessage}
        </div>
      )}

      {/* 3-Column Studio Body */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left Column: Episodes & Master Continuity Ledger */}
        <LeftSidebar
          episodes={snapshot.episodes}
          clips={snapshot.clips}
          activeEpisodeId={activeEpisode?.id ?? null}
          onSelectEpisode={(epId) => {
            setActiveEpisodeId(epId);
            if (activeStage === 1 || activeStage === 2) {
              setActiveStage(3);
            }
          }}
          onCreateEpisode={async () => {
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
              showToast("Added new episode");
            }
          }}
          onUpdateLedger={async (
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
              showToast("Continuity Ledger updated");
            }
          }}
          onJumpToStage={setActiveStage}
        />

        {/* Center Main Workspace (Stages 1–4) */}
        <main className="flex-1 min-w-0 overflow-y-auto bg-background">
          {!activeProject ? (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              Create a project from the top bar to begin.
            </div>
          ) : activeStage === 1 ? (
            <Stage1Script
              project={activeProject}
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
              onAskCoDirectorAudit={(snippet) => {
                handleSendChat(
                  `Please run Engine 1 Step 2 Literary Adaptation Audit on this manuscript excerpt:\n\n${snippet}`
                );
              }}
              onAdvanceStage={setActiveStage}
            />
          ) : activeStage === 2 ? (
            <Stage2Assets
              project={activeProject}
              assets={snapshot.assets}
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
                  showToast(`Added asset "${payload.label}"`);
                }
              }}
              onUpdateAsset={async (id, patch, confirmMeta) => {
                await runWithOptionalConfirm(async () => {
                  const res = await fetch("/api/assets", {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ id, ...patch }),
                  });
                  if (!(await handleApiError(res))) {
                    await refreshStudio(activeProject.id);
                    if (patch.action === "generate") {
                      showToast("Reference sheet saved to Local Media Vault");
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
              onAdvanceStage={setActiveStage}
            />
          ) : activeStage === 3 ? (
            <Stage3Clips
              project={activeProject}
              episode={activeEpisode}
              assets={snapshot.assets}
              clips={snapshot.clips}
              defaultQueueTier={
                (snapshot.settings.defaultQueueTier as QueueTier) || "vip"
              }
              onUpdateEpisodeScript={async (episodeId, scriptMd) => {
                const res = await fetch("/api/episodes", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: episodeId, scriptMd }),
                });
                if (!(await handleApiError(res))) {
                  await refreshStudio(activeProject.id);
                  showToast("Episode script saved");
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
                  showToast(`Added Clip ${payload.sceneCode} [${payload.routerMode}]`);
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
                    if (patch.action === "generate") {
                      showToast(
                        "Clip rendered to Local Vault + CONT end-frame extracted via FFmpeg"
                      );
                    } else if (patch.action === "extract_last_frame") {
                      showToast("Extracted tack-sharp CONT end-frame (.png)");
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
                }
              }}
              onAdvanceStage={setActiveStage}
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
                      showToast("Kie.ai audio track saved to Local Media Vault");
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
                const data = (await res.json()) as { roughCutPath: string };
                showToast("Exported rough-cut MP4 with dialogue ducking");
                return data.roughCutPath;
              }}
            />
          )}
        </main>

        {/* Right Column: Co-Director Agent Chat & + Assets Drawer */}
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
          onOpenSpendDialog={() => setSpendDialogOpen(true)}
          onQuickPatchInsert={async () => {
            if (!activeProject || !activeEpisode) return;
            setActiveStage(3);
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
                  "INSERT RESCUE CLIP (4s · I2V · ZERO DIALOGUE): Tight cutaway insert rescuing flawed beat locally; exact handedness lock, matching Kelvin white balance and surface texture.",
              }),
            });
            await refreshStudio(activeProject.id);
            handleSendChat(
              "Draft a 4-second standalone Insert Clip prompt to patch a flawed prop handoff beat in this episode."
            );
          }}
          onQuickExtractLastFrame={async () => {
            const latestRendered = [...snapshot.clips]
              .reverse()
              .find((c) => Boolean(c.localVideoPath));
            if (!latestRendered) {
              showToast("Generate a clip in Stage 3 first to extract its end-frame");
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

      {/* Ask Before Generating Confirmation Modal */}
      <Dialog
        open={Boolean(pendingConfirm)}
        onOpenChange={(open) => {
          if (!open && !confirmBusy) setPendingConfirm(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-primary" />
              Confirm Paid Generation Dispatch
            </DialogTitle>
            <DialogDescription>
              Spend Guard pre-flight check passed. Review cost &amp; routing
              before dispatch:
            </DialogDescription>
          </DialogHeader>

          {pendingConfirm && (
            <div className="space-y-3 pt-1">
              <div className="rounded-md border border-border bg-background/80 p-3 space-y-1.5 text-xs">
                <div className="font-semibold text-foreground">
                  {pendingConfirm.title}
                </div>
                <div className="text-muted-foreground">
                  {pendingConfirm.providerLabel}
                </div>
                {pendingConfirm.aspectNote && (
                  <div className="text-amber-300 text-[11px]">
                    {pendingConfirm.aspectNote}
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-border/70 pt-2 mt-2 font-mono tabular-nums">
                  <span className="text-muted-foreground">Estimated Cost:</span>
                  <span className="font-bold text-primary">
                    {formatUsd(pendingConfirm.estimatedCostUsd)}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-muted-foreground">
                  <span>Projected Session Total:</span>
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
                  disabled={confirmBusy}
                >
                  Cancel
                </Button>
                <Button
                  disabled={confirmBusy}
                  onClick={async () => {
                    setConfirmBusy(true);
                    try {
                      await pendingConfirm.onConfirm();
                      setPendingConfirm(null);
                    } finally {
                      setConfirmBusy(false);
                    }
                  }}
                >
                  {confirmBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  Confirm &amp; Dispatch
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
