"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  FileUp,
  Pause,
  Pencil,
  Play,
  Sparkles,
} from "lucide-react";
import { AuditMarkdownReport } from "@/components/studio/audit-markdown-report";
import { Stage1GateAPanel } from "@/components/studio/stage-1-gate-a";
import type { ProjectRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import {
  formatTimerMmSs,
  type PacingTarget,
  parseProjectMeta,
} from "@/types/studio";

export interface LiveAnalysisTelemetry {
  running: boolean;
  paused: boolean;
  percent: number;
  phaseText: string;
  elapsedSec: number;
}

const PACING_OPTIONS: {
  value: PacingTarget;
  label: string;
  helper: string;
}[] = [
  {
    value: "auto",
    label: "Auto (Content-Driven)",
    helper: "Runtime follows your script's real beats — zero invented filler.",
  },
  {
    value: "short",
    label: "Short",
    helper: "Split/merge guidance favoring brisk ~40–60s turns — zero invented filler.",
  },
  {
    value: "extended",
    label: "Extended",
    helper: "Split/merge guidance grouping connected beats into ~90–150s arcs — zero invented filler.",
  },
  {
    value: "exact",
    label: "Exact Count",
    helper: "Split/merge guidance dividing real story material into your chosen episode count — zero invented filler.",
  },
];

interface Stage1ScriptProps {
  project: ProjectRow;
  stage1EngineMode?: "legacy" | "v2";
  telemetry: LiveAnalysisTelemetry;
  onSaveProject: (patch: {
    sourceText?: string;
    auditMd?: string;
  }) => Promise<void>;
  onStartAnalyze: (
    sourceText: string,
    options: { pacingTarget: PacingTarget; exactEpisodeCount?: number }
  ) => Promise<string | null>;
  onTogglePauseAnalyze: () => void;
  onOpenTransitionModal: () => void;
  onNotify?: (msg: string) => void;
}

export function Stage1Script({
  project,
  stage1EngineMode = "legacy",
  telemetry,
  onSaveProject,
  onStartAnalyze,
  onTogglePauseAnalyze,
  onOpenTransitionModal,
  onNotify,
}: Stage1ScriptProps) {
  const projectMeta = React.useMemo(
    () => parseProjectMeta(project.paletteJson),
    [project.paletteJson]
  );

  const [sourceText, setSourceText] = React.useState(project.sourceText || "");
  const [auditMd, setAuditMd] = React.useState(project.auditMd || "");
  const [pacingTarget, setPacingTarget] = React.useState<PacingTarget>(
    projectMeta.pacingTarget ?? "auto"
  );
  const [exactEpisodeCount, setExactEpisodeCount] = React.useState<number>(
    projectMeta.exactEpisodeCount ?? 3
  );
  const [activeTab, setActiveTab] = React.useState<"manuscript" | "audit">(
    "manuscript"
  );
  const [editingAudit, setEditingAudit] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setSourceText(project.sourceText || "");
    setAuditMd(project.auditMd || "");
    setEditingAudit(false);
  }, [project.id, project.sourceText, project.auditMd]);

  React.useEffect(() => {
    setPacingTarget(projectMeta.pacingTarget ?? "auto");
    if (projectMeta.exactEpisodeCount) {
      setExactEpisodeCount(projectMeta.exactEpisodeCount);
    }
  }, [project.id, projectMeta.pacingTarget, projectMeta.exactEpisodeCount]);

  const hasAudit = (Boolean(auditMd.trim()) || editingAudit) && !telemetry.running;

  const wordCount = React.useMemo(() => {
    const trimmed = sourceText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [sourceText]);

  const handleUploadReplace = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch("/api/parse-script", {
      method: "POST",
      body: formData,
    });
    if (!res.ok) return;
    const parsed = (await res.json()) as { text?: string };
    const nextText = parsed.text || "";
    setSourceText(nextText);
    await onSaveProject({ sourceText: nextText });
  };

  const handleBlurSave = async () => {
    if (sourceText !== (project.sourceText || "")) {
      await onSaveProject({ sourceText });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1600);
    }
  };

  const handleAnalyzeClick = async () => {
    if (!sourceText.trim() || telemetry.running) return;
    setEditingAudit(false);
    const generated = await onStartAnalyze(sourceText, {
      pacingTarget,
      exactEpisodeCount:
        pacingTarget === "exact" ? exactEpisodeCount : undefined,
    });
    if (generated) {
      setAuditMd(generated);
    }
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 py-8">
      {/* Live Analysis Progress Bar & Pause Control */}
      <AnimatePresence>
        {telemetry.running && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="mb-5 rounded-2xl border border-[rgba(147,197,253,0.3)] bg-[rgba(24,39,72,0.42)] p-4 backdrop-blur-xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono text-xs font-semibold text-blue-200 tabular-nums">
                  {telemetry.percent}%
                </span>
                <span className="truncate text-xs font-medium text-[#f1f5f9]">
                  {telemetry.paused
                    ? `Paused · ${telemetry.phaseText}`
                    : telemetry.phaseText}
                </span>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <span className="font-mono text-xs text-[#94a3b8] tabular-nums">
                  {formatTimerMmSs(telemetry.elapsedSec)}
                </span>
                <button
                  type="button"
                  onClick={onTogglePauseAnalyze}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[rgba(148,179,224,0.24)] bg-[#050811]/75 px-3 py-1 text-xs font-medium text-[#e2e8f0] transition-colors hover:border-[rgba(147,197,253,0.5)]"
                >
                  {telemetry.paused ? (
                    <>
                      <Play className="h-3 w-3 text-[#34d399]" />
                      <span>Resume analyze</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3 w-3 text-blue-300" />
                      <span>Pause analyze</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#050811]/80">
              <motion.div
                animate={{ width: `${telemetry.percent}%` }}
                transition={{ duration: 0.25 }}
                className="h-full rounded-full bg-gradient-to-r from-blue-500 via-sky-400 to-[#34d399]"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post-Analysis Gliding Pill Toggle (`Manuscript | Audit & Episode Map`) */}
      {hasAudit && (
        <div className="mb-6 flex justify-center">
          <div className="inline-flex items-center rounded-full border border-[rgba(148,179,224,0.18)] bg-[#0b1120] p-1">
            {(
              [
                { id: "manuscript", label: "Manuscript" },
                { id: "audit", label: "Audit & Episode Map" },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "relative rounded-full px-4 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "text-[#050811] font-semibold"
                      : "text-[#94a3b8] hover:text-[#f1f5f9]"
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="stage1-canvas-tab"
                      transition={{
                        type: "spring",
                        stiffness: 380,
                        damping: 32,
                      }}
                      className="absolute inset-0 rounded-full bg-[#e2e8f0]"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <AnimatePresence mode="wait">
        {activeTab === "manuscript" || !hasAudit ? (
          <motion.div
            key="manuscript-canvas"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="flex flex-1 flex-col"
          >
            <div className="flex flex-1 flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] shadow-[0_20px_50px_rgba(2,6,23,0.45)]">
              <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-6 py-3.5">
                <div className="flex items-center gap-3 text-xs text-[#94a3b8]">
                  <span>Raw Manuscript</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {wordCount} words
                  </span>
                  {savedNotice && (
                    <span className="inline-flex items-center gap-1 text-[#34d399]">
                      <Check className="h-3 w-3" />
                      Saved
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  {hasAudit && (
                    <button
                      type="button"
                      onClick={() => void handleAnalyzeClick()}
                      className="text-xs text-blue-300 hover:text-blue-200"
                    >
                      Re-analyze
                    </button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,.fdx,.txt,.md"
                    className="hidden"
                    onChange={handleUploadReplace}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.45)] hover:text-[#f1f5f9]"
                  >
                    <FileUp className="h-3.5 w-3.5" />
                    Import File
                  </button>
                </div>
              </div>

              <textarea
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                onBlur={() => void handleBlurSave()}
                placeholder="Paste or type your raw chapter, scene, or screenplay here..."
                className="smooth-scroll min-h-[450px] w-full flex-1 resize-none bg-transparent px-8 py-7 font-mono text-[13px] leading-[1.8] text-[#f1f5f9] placeholder:text-[#94a3b8]/55 focus:outline-none"
              />
            </div>

            {/* Post-Analysis switches primary CTA to `Continue to Cast & Sets →` */}
            <div className="mt-7 flex flex-col items-center gap-2.5">
              {hasAudit ? (
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  transition={{ type: "spring", stiffness: 400, damping: 28 }}
                  onClick={onOpenTransitionModal}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e2e8f0] px-7 text-xs font-semibold text-[#050811] shadow-[0_0_26px_rgba(52,211,153,0.2)] transition-colors hover:bg-white"
                >
                  <span>Continue to Cast &amp; Sets →</span>
                </motion.button>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    <div
                      role="group"
                      aria-label="Episode pacing target"
                      className="inline-flex flex-wrap items-center gap-1 rounded-full border border-[rgba(148,179,224,0.18)] bg-[#0b1120] p-1"
                    >
                      {PACING_OPTIONS.map((opt) => {
                        const active = pacingTarget === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            disabled={telemetry.running}
                            onClick={() => setPacingTarget(opt.value)}
                            className={cn(
                              "rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap",
                              active
                                ? "bg-blue-500/20 text-blue-100 border border-[rgba(147,197,253,0.4)]"
                                : "border border-transparent text-[#94a3b8] hover:text-[#f1f5f9]"
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                      {pacingTarget === "exact" && (
                        <input
                          type="number"
                          min={1}
                          max={20}
                          aria-label="Exact episode count"
                          value={exactEpisodeCount}
                          onChange={(e) => {
                            const v = Number.parseInt(e.target.value, 10);
                            if (!Number.isNaN(v)) {
                              setExactEpisodeCount(Math.min(20, Math.max(1, v)));
                            }
                          }}
                          className="ml-0.5 mr-1 h-6 w-12 rounded-full border border-[rgba(147,197,253,0.4)] bg-[#050811] text-center font-mono text-[11px] text-[#f1f5f9] focus:outline-none"
                        />
                      )}
                    </div>

                    <motion.button
                      type="button"
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.97 }}
                      transition={{ type: "spring", stiffness: 400, damping: 28 }}
                      disabled={telemetry.running || !sourceText.trim()}
                      onClick={() => void handleAnalyzeClick()}
                      className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e2e8f0] px-7 text-xs font-semibold text-[#050811] shadow-[0_0_26px_rgba(52,211,153,0.18)] transition-colors hover:bg-white disabled:pointer-events-none disabled:opacity-45"
                    >
                      <Sparkles className="h-4 w-4 text-[#050811]" />
                      <span>
                        {telemetry.running
                          ? `Analyzing (${telemetry.percent}%)...`
                          : "Analyze Script with Co-Director →"}
                      </span>
                    </motion.button>
                  </div>

                  <p className="text-center text-[11px] text-[#94a3b8]">
                    {
                      PACING_OPTIONS.find((o) => o.value === pacingTarget)
                        ?.helper
                    }
                  </p>
                </>
              )}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="audit-canvas"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="flex flex-1 flex-col"
          >
            <div className="flex flex-1 flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] shadow-[0_20px_50px_rgba(2,6,23,0.45)]">
              <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-6 py-3.5">
                <span className="text-xs font-medium text-[#94a3b8]">
                  Adaptation Audit &amp; Serialized Episode Map
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={async () => {
                      if (editingAudit) {
                        await onSaveProject({ auditMd });
                        setEditingAudit(false);
                        setSavedNotice(true);
                        setTimeout(() => setSavedNotice(false), 1600);
                      } else {
                        setEditingAudit(true);
                      }
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      editingAudit
                        ? "border-emerald-400/40 bg-emerald-500/15 text-[#34d399] hover:bg-emerald-500/25"
                        : "border-slate-700/60 bg-slate-900/60 text-slate-200 hover:border-blue-400/45 hover:text-white"
                    )}
                  >
                    {editingAudit ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        <span>Done</span>
                      </>
                    ) : (
                      <>
                        <Pencil className="h-3 w-3" />
                        <span>Edit</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleAnalyzeClick()}
                    disabled={telemetry.running}
                    className="text-xs text-blue-300 hover:text-blue-200 disabled:opacity-50"
                  >
                    Re-run Analysis
                  </button>
                </div>
              </div>

              {editingAudit ? (
                <textarea
                  value={auditMd}
                  onChange={(e) => setAuditMd(e.target.value)}
                  onBlur={() => void onSaveProject({ auditMd })}
                  spellCheck={false}
                  autoCorrect="off"
                  data-gramm="false"
                  data-gramm_editor="false"
                  data-enable-grammarly="false"
                  className="smooth-scroll min-h-[450px] w-full flex-1 resize-none bg-transparent px-8 py-7 font-mono text-[13px] leading-[1.75] text-[#e2e8f0] focus:outline-none"
                />
              ) : (
                <div className="smooth-scroll min-h-[450px] flex-1 p-6">
                  <AuditMarkdownReport markdown={auditMd} />
                </div>
              )}
            </div>

            <div className="mt-7 flex justify-center">
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 400, damping: 28 }}
                onClick={async () => {
                  if (editingAudit) {
                    await onSaveProject({ auditMd });
                    setEditingAudit(false);
                  }
                  onOpenTransitionModal();
                }}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e2e8f0] px-7 text-xs font-semibold text-[#050811] shadow-[0_0_26px_rgba(52,211,153,0.2)] transition-colors hover:bg-white"
              >
                <span>Continue to Cast &amp; Sets</span>
                <ArrowRight className="h-4 w-4" />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {stage1EngineMode === "v2" && (
        <Stage1GateAPanel
          projectId={project.id}
          sourceText={sourceText}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
