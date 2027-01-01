"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Info,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { Stage1GateBPanel } from "@/components/studio/stage-1-gate-b";
import type {
  AdaptationIssueRecord,
  GateAStateSnapshot,
} from "@/lib/narrative/gate-a";
import type { GateBStateSnapshot } from "@/lib/narrative/gate-b";
import type { Pass3EpisodeArchitectureData } from "@/lib/narrative/schemas";
import { cn } from "@/lib/utils";

const BENCHMARK_MODELS = [
  {
    slug: "z-ai/glm-5.3:free",
    label: "GLM 5.3 Free (Baseline)",
    badge: "Free",
  },
  {
    slug: "anthropic/claude-sonnet-5.6",
    label: "Claude Sonnet 5.6",
    badge: "Paid",
  },
  {
    slug: "openai/gpt-6-sol",
    label: "GPT-6 Sol",
    badge: "Paid",
  },
] as const;

const REASONING_EFFORTS = [
  { value: "", label: "Model Default" },
  { value: "none", label: "None" },
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

interface Stage1GateAPanelProps {
  projectId: string;
  sourceText: string;
  onNotify?: (msg: string) => void;
}

interface RunSummary {
  pass1Reused: boolean;
  pass2Reused: boolean;
  pass3Reused: boolean;
  totalCostUsd: number;
}

export function Stage1GateAPanel({
  projectId,
  sourceText,
  onNotify,
}: Stage1GateAPanelProps) {
  const [state, setState] = React.useState<GateAStateSnapshot | null>(null);
  const [gateBState, setGateBState] = React.useState<GateBStateSnapshot | null>(
    null
  );
  const [loading, setLoading] = React.useState(true);
  const [running, setRunning] = React.useState(false);
  const [approving, setApproving] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [runSummary, setRunSummary] = React.useState<RunSummary | null>(null);

  const [selectedModel, setSelectedModel] = React.useState<string>(
    "z-ai/glm-5.3:free"
  );
  const [reasoningEffort, setReasoningEffort] = React.useState<string>("");
  const [showConstraints, setShowConstraints] = React.useState(false);
  const [exactEpisodeCount, setExactEpisodeCount] = React.useState<string>("");
  const [targetDurationSec, setTargetDurationSec] = React.useState<string>("");

  const [resolutionDrafts, setResolutionDrafts] = React.useState<
    Record<string, string>
  >({});
  const [resolvingKey, setResolvingKey] = React.useState<string | null>(null);

  const [editedTitles, setEditedTitles] = React.useState<
    Record<number, string>
  >({});
  const [editorialNotes, setEditorialNotes] = React.useState("");

  const [showWarnings, setShowWarnings] = React.useState(false);
  const [showMapInspector, setShowMapInspector] = React.useState(false);

  const fetchState = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/stage1/state?projectId=${encodeURIComponent(projectId)}`
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || "Failed to load Stage 1 v2 state");
      }
      const data = (await res.json()) as GateAStateSnapshot & {
        ok: boolean;
        gateBState?: GateBStateSnapshot;
      };
      setState(data);
      if (data.gateBState) setGateBState(data.gateBState);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load Gate A state"
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  React.useEffect(() => {
    void fetchState();
  }, [fetchState]);

  const handleRunPasses = async (forceNewVersion = false) => {
    if (!sourceText.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      // 1. Ingest immutable source_documents snapshot (idempotent on identical hash)
      const ingestRes = await fetch("/api/stage1/ingest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          rawText: sourceText,
        }),
      });
      const ingestJson = (await ingestRes.json().catch(() => ({}))) as {
        ok?: boolean;
        sourceDocument?: { id: string };
        error?: string;
      };
      if (!ingestRes.ok || !ingestJson.sourceDocument?.id) {
        throw new Error(ingestJson.error || "Source ingestion failed");
      }

      // 2. Run Passes 1 -> 2 -> 3
      const constraints: {
        exactEpisodeCount?: number;
        targetDurationSec?: number;
      } = {};
      if (exactEpisodeCount.trim() && Number(exactEpisodeCount) >= 1) {
        constraints.exactEpisodeCount = Math.floor(Number(exactEpisodeCount));
      }
      if (targetDurationSec.trim() && Number(targetDurationSec) >= 20) {
        constraints.targetDurationSec = Math.floor(Number(targetDurationSec));
      }

      const runRes = await fetch("/api/stage1/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId,
          sourceDocumentId: ingestJson.sourceDocument.id,
          modelSlug: selectedModel,
          reasoningEffort: reasoningEffort || undefined,
          constraints:
            Object.keys(constraints).length > 0 ? constraints : undefined,
          forceNewVersion,
        }),
      });

      const runJson = (await runRes.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        pass1?: { reused: boolean; totalActualCostUsd: number };
        pass2?: { reused: boolean; totalActualCostUsd: number };
        pass3?: { reused: boolean; totalActualCostUsd: number };
        gateAState?: GateAStateSnapshot;
      };

      if (!runRes.ok || !runJson.ok) {
        throw new Error(runJson.error || "Narrative Intelligence run failed");
      }

      if (runJson.gateAState) {
        setState(runJson.gateAState);
      } else {
        await fetchState();
      }

      const totalCost =
        (runJson.pass1?.totalActualCostUsd ?? 0) +
        (runJson.pass2?.totalActualCostUsd ?? 0) +
        (runJson.pass3?.totalActualCostUsd ?? 0);

      setRunSummary({
        pass1Reused: Boolean(runJson.pass1?.reused),
        pass2Reused: Boolean(runJson.pass2?.reused),
        pass3Reused: Boolean(runJson.pass3?.reused),
        totalCostUsd: totalCost,
      });

      onNotify?.("Passes 1–3 complete — Gate A ready for review");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Pipeline failed");
    } finally {
      setRunning(false);
    }
  };

  const handleResolveIssue = async (
    issue: AdaptationIssueRecord,
    resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed"
  ) => {
    if (!state?.sourceDocument?.id) return;
    setResolvingKey(issue.issueKey);
    setErrorMsg(null);
    try {
      const text =
        resolutionDrafts[issue.issueKey]?.trim() ||
        (resolutionStatus === "accepted_unresolved"
          ? "Accepted as unresolved by producer"
          : "Resolved by producer");

      const res = await fetch("/api/stage1/gate-a", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "resolve_issue",
          projectId,
          sourceDocumentId: state.sourceDocument.id,
          issueId: issue.id,
          issueKey: issue.issueKey,
          resolutionStatus,
          resolutionText: text,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        gateAState?: GateAStateSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Failed to resolve issue");
      }
      if (data.gateAState) setState(data.gateAState);
      onNotify?.(`Updated issue ${issue.issueKey}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Resolve failed");
    } finally {
      setResolvingKey(null);
    }
  };

  const handleApproveGateA = async () => {
    if (!state?.sourceDocument?.id || !state.parsed.pass3) return;
    setApproving(true);
    setErrorMsg(null);
    try {
      let editedArchitecture: Pass3EpisodeArchitectureData | undefined;
      if (Object.keys(editedTitles).length > 0) {
        editedArchitecture = {
          ...state.parsed.pass3,
          episodes: state.parsed.pass3.episodes.map((ep) => ({
            ...ep,
            title: editedTitles[ep.episode_order]?.trim() || ep.title,
          })),
        };
      }

      const res = await fetch("/api/stage1/gate-a", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "approve",
          projectId,
          sourceDocumentId: state.sourceDocument.id,
          editedArchitecture,
          editorialNotes: editorialNotes.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        gateAState?: GateAStateSnapshot;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "Gate A approval failed");
      }
      if (data.gateAState) setState(data.gateAState);
      onNotify?.("Gate A approved — Story Architecture locked");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gate A approval failed");
    } finally {
      setApproving(false);
    }
  };

  const pass1Data = state?.parsed.pass1 ?? null;
  const pass2Data = state?.parsed.pass2 ?? null;
  const pass3Data =
    state?.parsed.gateA?.locked_architecture ?? state?.parsed.pass3 ?? null;
  const isLocked = state?.artifacts.gateA?.status === "approved";

  return (
    <section className="mt-6 rounded-2xl border border-sky-500/20 bg-[#0A1020]/90 p-5 shadow-[0_12px_40px_rgba(0,0,0,0.4)] backdrop-blur-xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold tracking-tight text-white">
              Narrative Intelligence v2 · Gate A
            </h2>
            <span className="rounded-full border border-sky-400/30 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-300">
              Balanced Adaptation
            </span>
            {isLocked && (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                <Lock className="h-3 w-3" />
                Story Locked
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Passes 1–3: Source Extraction → Narrative Map &amp; Audit → Balanced
            Episode Architecture → Resolve &amp; Lock Story.
          </p>
        </div>

        {/* Model + Reasoning + Run Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            disabled={running}
            className="h-8 rounded-lg border border-slate-700/70 bg-slate-900/90 px-2.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
          >
            {BENCHMARK_MODELS.map((m) => (
              <option key={m.slug} value={m.slug}>
                {m.label} ({m.badge})
              </option>
            ))}
          </select>

          <select
            value={reasoningEffort}
            onChange={(e) => setReasoningEffort(e.target.value)}
            disabled={running}
            className="h-8 rounded-lg border border-slate-700/70 bg-slate-900/90 px-2 text-xs text-slate-300 focus:border-sky-400 focus:outline-none"
          >
            {REASONING_EFFORTS.map((r) => (
              <option key={r.value} value={r.value}>
                Reasoning: {r.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowConstraints((v) => !v)}
            className="h-8 rounded-lg border border-slate-700/60 bg-slate-900/60 px-2.5 text-xs text-slate-300 hover:border-slate-500 hover:text-white"
          >
            Constraints
          </button>

          <button
            type="button"
            onClick={() => void handleRunPasses(false)}
            disabled={running || !sourceText.trim()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white px-3.5 text-xs font-semibold text-[#070B14] transition-colors hover:bg-slate-100 disabled:opacity-50"
          >
            {running ? (
              <>
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>Running Passes 1–3…</span>
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" />
                <span>Run Passes 1–3</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Optional Advanced Constraints (never mandatory, zero filler) */}
      {showConstraints && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl border border-slate-800/80 bg-slate-950/60 px-4 py-3 text-xs">
          <span className="text-slate-400">Optional Pass 3 constraints:</span>
          <label className="flex items-center gap-2 text-slate-300">
            <span>Exact episodes:</span>
            <input
              type="number"
              min={1}
              max={24}
              placeholder="Auto"
              value={exactEpisodeCount}
              onChange={(e) => setExactEpisodeCount(e.target.value)}
              className="w-16 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
            />
          </label>
          <label className="flex items-center gap-2 text-slate-300">
            <span>Target duration (s):</span>
            <input
              type="number"
              min={30}
              max={300}
              placeholder="Auto"
              value={targetDurationSec}
              onChange={(e) => setTargetDurationSec(e.target.value)}
              className="w-20 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
            />
          </label>
          <button
            type="button"
            onClick={() => void handleRunPasses(true)}
            disabled={running || !sourceText.trim()}
            className="ml-auto text-[11px] text-sky-300 hover:text-sky-200 disabled:opacity-50"
          >
            Force Fresh Version
          </button>
        </div>
      )}

      {/* Pass Status Strip */}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px]">
        {(
          [
            {
              label: "Pass 1 · Extract",
              artifact: state?.artifacts.pass1,
              reused: runSummary?.pass1Reused,
            },
            {
              label: "Pass 2 · Map & Audit",
              artifact: state?.artifacts.pass2,
              reused: runSummary?.pass2Reused,
            },
            {
              label: "Pass 3 · Architecture",
              artifact: state?.artifacts.pass3,
              reused: runSummary?.pass3Reused,
            },
            {
              label: "Gate A · Story Lock",
              artifact: state?.artifacts.gateA,
              reused: false,
            },
          ] as const
        ).map((step) => (
          <div
            key={step.label}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1",
              step.artifact?.status === "approved" ||
                step.artifact?.status === "completed"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : step.artifact?.status === "failed"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                  : "border-slate-800 bg-slate-900/60 text-slate-400"
            )}
          >
            <span>{step.label}</span>
            <span className="text-[10px] opacity-80">
              {step.artifact
                ? `v${step.artifact.artifactVersion} · ${step.reused ? "reused" : step.artifact.status}`
                : "pending"}
            </span>
          </div>
        ))}
        {runSummary && (
          <span className="ml-auto text-[11px] text-slate-400">
            Run cost: ${runSummary.totalCostUsd.toFixed(4)}
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="mt-3 flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {loading && !state ? (
        <div className="py-8 text-center text-xs text-slate-400">
          Loading Gate A state…
        </div>
      ) : !pass3Data ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-5 py-7 text-center text-xs text-slate-400">
          Click <strong className="text-slate-200">Run Passes 1–3</strong> to
          extract source facts, build the Narrative Map &amp; Audit, and
          generate a Balanced Episode Architecture for Gate A review.
        </div>
      ) : (
        <div className="mt-5 space-y-5">
          {/* 1. Blocking Issues */}
          {state && state.blockingIssues.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-200">
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                  <span>
                    Blocking Issues ({state.unresolvedBlockingCount} unresolved
                    of {state.blockingIssues.length})
                  </span>
                </div>
                <span className="text-[11px] text-amber-300/80">
                  Resolve all blocking issues to unlock Gate A approval
                </span>
              </div>

              <div className="mt-3 space-y-3">
                {state.blockingIssues.map((issue) => {
                  const isOpen = issue.resolutionStatus === "open";
                  return (
                    <div
                      key={issue.issueKey}
                      className={cn(
                        "rounded-lg border p-3 text-xs",
                        isOpen
                          ? "border-amber-500/30 bg-slate-950/70"
                          : "border-emerald-500/25 bg-emerald-950/20"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                            {issue.category}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {issue.issueKey}
                          </span>
                        </div>
                        <span
                          className={cn(
                            "rounded-full px-2 py-0.5 text-[10px] font-medium",
                            isOpen
                              ? "bg-amber-500/20 text-amber-200"
                              : "bg-emerald-500/20 text-emerald-300"
                          )}
                        >
                          {issue.resolutionStatus}
                        </span>
                      </div>
                      <p className="mt-1.5 text-slate-200">
                        {issue.description}
                      </p>
                      {issue.suggestedQuestion && (
                        <p className="mt-1 text-[11px] text-sky-300/90">
                          Question: {issue.suggestedQuestion}
                        </p>
                      )}
                      {issue.evidenceSegmentKeys.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {issue.evidenceSegmentKeys.map((k) => (
                            <span
                              key={k}
                              className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400"
                            >
                              {k}
                            </span>
                          ))}
                        </div>
                      )}

                      {isOpen ? (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={resolutionDrafts[issue.issueKey] ?? ""}
                            onChange={(e) =>
                              setResolutionDrafts((prev) => ({
                                ...prev,
                                [issue.issueKey]: e.target.value,
                              }))
                            }
                            placeholder="Enter producer resolution (e.g., Keep Jethro as speaker)..."
                            className="min-w-[240px] flex-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={resolvingKey === issue.issueKey}
                            onClick={() =>
                              void handleResolveIssue(issue, "resolved")
                            }
                            className="rounded-md bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                          >
                            Resolve
                          </button>
                          <button
                            type="button"
                            disabled={resolvingKey === issue.issueKey}
                            onClick={() =>
                              void handleResolveIssue(
                                issue,
                                "accepted_unresolved"
                              )
                            }
                            className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-300 hover:border-slate-500"
                          >
                            Accept Unresolved
                          </button>
                        </div>
                      ) : (
                        issue.resolutionText && (
                          <p className="mt-1.5 text-[11px] text-emerald-300">
                            Resolution: {issue.resolutionText}
                          </p>
                        )
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* 2. Non-Blocking Warnings & Notes */}
          {state && state.nonBlockingIssues.length > 0 && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/50">
              <button
                type="button"
                onClick={() => setShowWarnings((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs text-slate-300 hover:text-white"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Info className="h-3.5 w-3.5 text-sky-400" />
                  Non-Blocking Warnings &amp; Notes (
                  {state.nonBlockingIssues.length})
                </span>
                {showWarnings ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
              {showWarnings && (
                <div className="space-y-2 border-t border-slate-800 px-4 py-3 text-xs">
                  {state.nonBlockingIssues.map((issue) => (
                    <div
                      key={issue.issueKey}
                      className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                          {issue.severity}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500">
                          {issue.category}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{issue.description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 3. Balanced Episode Architecture (Pass 3) */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Balanced Episode Architecture ({pass3Data.episodes.length}{" "}
                episode{pass3Data.episodes.length === 1 ? "" : "s"})
              </h3>
              <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                <Clock className="h-3.5 w-3.5 text-sky-400" />
                Total:{" "}
                {pass3Data.episodes.reduce(
                  (acc, ep) => acc + ep.runtime_estimate.total_seconds_range[0],
                  0
                )}
                –
                {pass3Data.episodes.reduce(
                  (acc, ep) => acc + ep.runtime_estimate.total_seconds_range[1],
                  0
                )}
                s
              </span>
            </div>

            <p className="rounded-lg border border-slate-800/80 bg-slate-950/50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-300">
              {pass3Data.episode_count_rationale}
            </p>

            <div className="grid gap-3 md:grid-cols-2">
              {pass3Data.episodes.map((ep) => (
                <div
                  key={ep.episode_order}
                  className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-semibold text-sky-300">
                      Episode {ep.episode_order}
                    </span>
                    <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                      ~{ep.runtime_estimate.total_seconds_range[0]}–
                      {ep.runtime_estimate.total_seconds_range[1]}s
                    </span>
                  </div>

                  <input
                    type="text"
                    value={editedTitles[ep.episode_order] ?? ep.title}
                    onChange={(e) =>
                      setEditedTitles((prev) => ({
                        ...prev,
                        [ep.episode_order]: e.target.value,
                      }))
                    }
                    className="mt-1.5 w-full rounded-md border border-transparent bg-transparent px-1 py-0.5 text-sm font-semibold text-white hover:border-slate-700 focus:border-sky-400 focus:bg-slate-950/70 focus:outline-none"
                  />

                  <div className="mt-2.5 space-y-1.5 text-[11px] text-slate-300">
                    <p>
                      <strong className="text-slate-100">Hook:</strong>{" "}
                      {ep.opening_hook}
                    </p>
                    <p>
                      <strong className="text-slate-100">Escalation:</strong>{" "}
                      {ep.escalation.join(" → ")}
                    </p>
                    {ep.reveal_or_reversal && (
                      <p>
                        <strong className="text-slate-100">Turn:</strong>{" "}
                        {ep.reveal_or_reversal}
                      </p>
                    )}
                    <p>
                      <strong className="text-slate-100">Payoff:</strong>{" "}
                      {ep.payoff}
                    </p>
                    <p>
                      <strong className="text-slate-100">Cliffhanger:</strong>{" "}
                      {ep.cliffhanger}
                    </p>
                    <p className="text-slate-400">
                      <strong className="text-slate-300">Boundary:</strong>{" "}
                      {ep.boundary_rationale}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 4. Collapsible Narrative Map & Extracted Facts Inspector */}
          {(pass1Data || pass2Data) && (
            <div className="rounded-xl border border-slate-800 bg-slate-900/40">
              <button
                type="button"
                onClick={() => setShowMapInspector((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs text-slate-300 hover:text-white"
              >
                <span className="font-medium">
                  Narrative Map &amp; Extracted Facts (
                  {pass1Data?.characters.length ?? 0} characters ·{" "}
                  {pass2Data?.beats.length ?? 0} beats ·{" "}
                  {pass2Data?.knowledge_states.length ?? 0} knowledge states)
                </span>
                {showMapInspector ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </button>
              {showMapInspector && (
                <div className="space-y-4 border-t border-slate-800 p-4 text-xs">
                  {pass1Data && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Characters &amp; Appearance Classification
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {pass1Data.characters.map((ch) => (
                          <div
                            key={ch.name}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5"
                          >
                            <span className="font-semibold text-slate-100">
                              {ch.name}
                            </span>
                            {ch.appearance_classifications.map((cls) => (
                              <span
                                key={cls}
                                className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                              >
                                {cls}
                              </span>
                            ))}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {pass1Data && pass1Data.locations.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Normalized Locations ({pass1Data.locations.length})
                      </h4>
                      <div className="flex flex-wrap gap-2">
                        {pass1Data.locations.map((loc) => (
                          <div
                            key={`${loc.name}-${loc.location_type}`}
                            className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px]"
                          >
                            <span className="font-semibold text-slate-100">
                              {loc.name}
                            </span>
                            {loc.parent_location && (
                              <span className="ml-1.5 text-slate-400">
                                ↳ {loc.parent_location}
                              </span>
                            )}
                            <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                              {loc.location_type}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {pass2Data && pass2Data.knowledge_states.length > 0 && (
                    <div>
                      <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                        Time-Indexed Knowledge States
                      </h4>
                      <div className="space-y-1.5">
                        {pass2Data.knowledge_states
                          .slice(0, 10)
                          .map((ks, idx) => (
                            <div
                              key={`${ks.character}-${ks.beat_key}-${idx}`}
                              className="rounded-md border border-slate-800/80 bg-slate-950/60 px-3 py-1.5 text-[11px] text-slate-300"
                            >
                              <span className="font-semibold text-white">
                                {ks.character}
                              </span>{" "}
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                                {ks.knowledge_type}
                              </span>{" "}
                              <span>{ks.claim}</span>{" "}
                              <span className="font-mono text-[10px] text-slate-500">
                                @{ks.beat_key}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 5. Gate A Approval Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
            <input
              type="text"
              value={editorialNotes}
              onChange={(e) => setEditorialNotes(e.target.value)}
              placeholder="Optional producer editorial notes for Gate A lock..."
              className="min-w-[240px] flex-1 rounded-lg border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={approving || !state?.canApproveGateA}
              onClick={() => void handleApproveGateA()}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-5 py-2 text-xs font-semibold transition-all",
                state?.canApproveGateA
                  ? "bg-white text-[#070B14] hover:bg-slate-100"
                  : "cursor-not-allowed bg-slate-800 text-slate-500"
              )}
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {approving
                  ? "Locking Story…"
                  : state?.unresolvedBlockingCount
                    ? `Resolve ${state.unresolvedBlockingCount} Blocking Issue${state.unresolvedBlockingCount === 1 ? "" : "s"} to Lock`
                    : isLocked
                      ? "Re-Lock Story & Update Gate A"
                      : "Lock Story & Approve Gate A"}
              </span>
            </button>
          </div>
          {/* 6. Gate B Panel (unlocks once Gate A is locked) */}
          {isLocked && state?.sourceDocument?.id && (
            <Stage1GateBPanel
              projectId={projectId}
              sourceDocumentId={state.sourceDocument.id}
              selectedModel={selectedModel}
              reasoningEffort={reasoningEffort}
              initialGateBState={gateBState}
              onNotify={onNotify}
            />
          )}
        </div>
      )}
    </section>
  );
}
