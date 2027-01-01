"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clapperboard,
  Film,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import type { GateBStateSnapshot } from "@/lib/narrative/gate-b";
import { cn } from "@/lib/utils";

interface Stage1GateBPanelProps {
  projectId: string;
  sourceDocumentId: string;
  selectedModel: string;
  reasoningEffort: string;
  initialGateBState: GateBStateSnapshot | null;
  onNotify?: (msg: string) => void;
}

export function Stage1GateBPanel({
  projectId,
  sourceDocumentId,
  selectedModel,
  reasoningEffort,
  initialGateBState,
  onNotify,
}: Stage1GateBPanelProps) {
  const [state, setState] = React.useState<GateBStateSnapshot | null>(
    initialGateBState
  );
  const [running, setRunning] = React.useState(false);
  const [approving, setApproving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<
    "screenplay" | "breakdown" | "qa"
  >("screenplay");
  const [acceptedKeys, setAcceptedKeys] = React.useState<Record<string, boolean>>(
    {}
  );
  const [producerNotes, setProducerNotes] = React.useState("");

  React.useEffect(() => {
    setState(initialGateBState);
  }, [initialGateBState]);

  const handleRunPasses4And5 = async () => {
    if (running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/stage1/run-screenplay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          sourceDocumentId,
          modelSlug: selectedModel,
          reasoningEffort: reasoningEffort || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        gateBState?: GateBStateSnapshot;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Pass 4–5 pipeline failed");
      }
      if (data.gateBState) setState(data.gateBState);
      onNotify?.("Passes 4–5 complete — Gate B ready for handoff review");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Pass 4–5 failed");
    } finally {
      setRunning(false);
    }
  };

  const handleResolveQa = async (issueId: string) => {
    setErrorMsg(null);
    try {
      const res = await fetch("/api/stage1/gate-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve_qa_issue",
          projectId,
          sourceDocumentId,
          issueId,
          resolutionStatus: "resolved",
          resolutionText: "Resolved by producer at Gate B",
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        gateBState?: GateBStateSnapshot;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to resolve QA issue");
      }
      if (data.gateBState) setState(data.gateBState);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Resolve failed");
    }
  };

  const handleApproveGateB = async () => {
    setApproving(true);
    setErrorMsg(null);
    try {
      const acceptedAdditionBlockKeys = Object.entries(acceptedKeys)
        .filter(([, checked]) => checked)
        .map(([key]) => key);

      const res = await fetch("/api/stage1/gate-b", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve",
          projectId,
          sourceDocumentId,
          acceptedAdditionBlockKeys,
          producerNotes: producerNotes.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        gateBState?: GateBStateSnapshot;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Gate B approval failed");
      }
      if (data.gateBState) setState(data.gateBState);
      onNotify?.("Gate B approved — projected to Stage 2 Cast & Stage 3 Episodes");
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Gate B approval failed"
      );
    } finally {
      setApproving(false);
    }
  };

  const pass4Data = state?.parsed.pass4 ?? null;
  const pass5Data = state?.parsed.pass5 ?? null;
  const gateBDecision = state?.parsed.gateB ?? null;
  const proposedAdditions = state?.proposedAdditions ?? [];
  const allAdditionsAccepted = proposedAdditions.every(
    (a) => acceptedKeys[a.block.block_key] === true
  );
  const canApproveNow =
    Boolean(state?.canApproveGateB) && allAdditionsAccepted;

  return (
    <div className="mt-5 rounded-xl border border-indigo-500/25 bg-[#080E1D]/90 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-indigo-400" />
            <h3 className="text-xs font-semibold tracking-tight text-white">
              Gate B · Screenplay &amp; Production Handoff (Passes 4–5)
            </h3>
            {state?.artifacts.gateB?.status === "approved" && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                <Lock className="h-3 w-3" />
                Handoff Approved
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Generate production-ready screenplays, audit scene breakdowns, accept
            any proposed additions, and project into Cast &amp; Episodes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRunPasses4And5()}
          disabled={running}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 text-xs font-semibold text-white hover:bg-indigo-400 disabled:opacity-50"
        >
          {running ? (
            <>
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              <span>Running Passes 4–5…</span>
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" />
              <span>Run Passes 4–5</span>
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!pass4Data || !pass5Data ? (
        <div className="mt-3 rounded-lg border border-dashed border-slate-800 px-4 py-5 text-center text-xs text-slate-400">
          Gate A is locked. Click{" "}
          <strong className="text-slate-200">Run Passes 4–5</strong> to generate
          authoritative screenplays and run the Production Breakdown &amp; QA
          Audit.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {/* Tabs */}
          <div className="flex items-center gap-2">
            {(
              [
                {
                  id: "screenplay",
                  label: `Screenplays (${pass4Data.episodes.length} ep)`,
                },
                {
                  id: "breakdown",
                  label: `Breakdown (${pass5Data.scenes.length} scenes)`,
                },
                {
                  id: "qa",
                  label: `QA & Additions (${state?.qaIssues.length ?? 0} · ${proposedAdditions.length} new)`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                  activeTab === t.id
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-slate-200"
                )}
              >
                {t.label}
              </button>
            ))}
          </div>

          {activeTab === "screenplay" && (
            <div className="max-h-[380px] space-y-3 overflow-y-auto pr-1 text-xs">
              {pass4Data.episodes.map((ep) => (
                <div
                  key={ep.episode_order}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div className="flex items-center justify-between font-semibold text-white">
                    <span>
                      Episode {ep.episode_order}: {ep.title}
                    </span>
                    {ep.estimated_runtime_seconds && (
                      <span className="text-[11px] font-normal text-slate-400">
                        ~{Math.round(ep.estimated_runtime_seconds)}s
                      </span>
                    )}
                  </div>
                  <div className="mt-2 space-y-2">
                    {ep.scenes.map((sc) => (
                      <div
                        key={`${ep.episode_order}-${sc.scene_order}`}
                        className="rounded border border-slate-800/70 bg-slate-900/40 p-2.5"
                      >
                        <div className="font-mono text-[11px] font-semibold text-sky-300">
                          {sc.scene_heading}
                        </div>
                        <div className="mt-1.5 space-y-1.5">
                          {sc.blocks.map((blk) => (
                            <div
                              key={blk.block_key}
                              className="text-[11px] leading-relaxed text-slate-300"
                            >
                              <span className="mr-1.5 rounded bg-slate-800 px-1 py-0.5 font-mono text-[9px] text-slate-400">
                                {blk.block_key}
                              </span>
                              <span
                                className={cn(
                                  "mr-1.5 rounded px-1 py-0.5 font-mono text-[9px]",
                                  blk.provenance_class ===
                                    "proposed_original_addition"
                                    ? "bg-amber-500/20 text-amber-300"
                                    : blk.provenance_class === "source_verbatim"
                                      ? "bg-emerald-500/15 text-emerald-300"
                                      : "bg-sky-500/15 text-sky-300"
                                )}
                              >
                                {blk.provenance_class}
                              </span>
                              {blk.block_type === "dialogue" && (
                                <strong className="mr-1 text-white">
                                  {blk.speaker}:
                                </strong>
                              )}
                              <span>{blk.text}</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === "breakdown" && (
            <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1 text-xs">
              {pass5Data.scenes.map((sc) => (
                <div
                  key={`${sc.episode_order}-${sc.scene_order}`}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] font-semibold text-sky-300">
                      Ep {sc.episode_order} · Sc {sc.scene_order} —{" "}
                      {sc.scene_heading}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {sc.location}
                      {sc.sublocation ? ` / ${sc.sublocation}` : ""}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[10px]">
                    {sc.cast.map((c, idx) => (
                      <span
                        key={`${c.name}-${idx}`}
                        className={cn(
                          "rounded px-1.5 py-0.5",
                          c.appearance_type === "mentioned"
                            ? "bg-slate-800/60 text-slate-500"
                            : "bg-indigo-500/15 text-indigo-200"
                        )}
                      >
                        {c.name} ({c.appearance_type})
                      </span>
                    ))}
                    {sc.props.map((p) => (
                      <span
                        key={p}
                        className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300"
                      >
                        Prop: {p}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {activeTab === "qa" && (
            <div className="space-y-3 text-xs">
              {proposedAdditions.length > 0 && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-3">
                  <div className="font-semibold text-amber-200">
                    Proposed Original Additions ({proposedAdditions.length} —
                    explicit acceptance required)
                  </div>
                  <div className="mt-2 space-y-2">
                    {proposedAdditions.map((item) => (
                      <label
                        key={item.block.block_key}
                        className="flex items-start gap-2 rounded border border-amber-500/20 bg-slate-950/70 p-2 text-[11px]"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(acceptedKeys[item.block.block_key])}
                          onChange={(e) =>
                            setAcceptedKeys((prev) => ({
                              ...prev,
                              [item.block.block_key]: e.target.checked,
                            }))
                          }
                          className="mt-0.5"
                        />
                        <div>
                          <span className="font-mono text-amber-300">
                            {item.block.block_key}
                          </span>{" "}
                          <span className="text-slate-200">
                            {item.block.text}
                          </span>
                          {item.block.rationale && (
                            <p className="mt-0.5 text-slate-400">
                              Rationale: {item.block.rationale}
                            </p>
                          )}
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {state?.blockingQaIssues.map((iss) => (
                <div
                  key={iss.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-950/25 p-3"
                >
                  <div>
                    <div className="flex items-center gap-1.5 font-semibold text-rose-200">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      <span>{iss.category}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-300">
                      {iss.description}
                    </p>
                  </div>
                  {iss.resolutionStatus === "open" && (
                    <button
                      type="button"
                      onClick={() => void handleResolveQa(iss.id)}
                      className="rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                    >
                      Resolve
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {gateBDecision && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-[11px] text-emerald-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <Film className="h-3.5 w-3.5" />
                <span>
                  Projected {gateBDecision.stage3_projection.projectedEpisodeNumbers.length}{" "}
                  episodes &amp;{" "}
                  {gateBDecision.stage2_projection.insertedAssetLabels.length}{" "}
                  new Stage 2 assets (
                  {gateBDecision.stage2_projection.preservedAssetLabels.length}{" "}
                  existing assets preserved).
                </span>
              </div>
            </div>
          )}

          {/* Gate B Approve Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
            <input
              type="text"
              value={producerNotes}
              onChange={(e) => setProducerNotes(e.target.value)}
              placeholder="Optional Gate B handoff notes..."
              className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950/70 px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={approving || !canApproveNow}
              onClick={() => void handleApproveGateB()}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition-all",
                canApproveNow
                  ? "bg-white text-[#070B14] hover:bg-slate-100"
                  : "cursor-not-allowed bg-slate-800 text-slate-500"
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>
                {approving
                  ? "Projecting Handoff…"
                  : !allAdditionsAccepted
                    ? "Accept Proposed Additions to Approve"
                    : "Approve Gate B & Project to Studio"}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
