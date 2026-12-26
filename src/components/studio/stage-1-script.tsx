"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  Check,
  FileUp,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { ProjectRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

interface Stage1ScriptProps {
  project: ProjectRow;
  onSaveProject: (patch: {
    sourceText?: string;
    auditMd?: string;
  }) => Promise<void>;
  onAnalyzeScript: (sourceText: string) => Promise<string | null>;
  onAdvanceStage: (stage: StudioStage) => void;
}

export function Stage1Script({
  project,
  onSaveProject,
  onAnalyzeScript,
  onAdvanceStage,
}: Stage1ScriptProps) {
  const [sourceText, setSourceText] = React.useState(project.sourceText || "");
  const [auditMd, setAuditMd] = React.useState(project.auditMd || "");
  const [activeTab, setActiveTab] = React.useState<"manuscript" | "audit">(
    "manuscript"
  );
  const [analyzing, setAnalyzing] = React.useState(false);
  const [savedNotice, setSavedNotice] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setSourceText(project.sourceText || "");
    setAuditMd(project.auditMd || "");
  }, [project.id, project.sourceText, project.auditMd]);

  const hasAudit = Boolean(auditMd.trim());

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

  const handleAnalyze = async () => {
    if (!sourceText.trim()) return;
    setAnalyzing(true);
    try {
      const generatedAudit = await onAnalyzeScript(sourceText);
      if (generatedAudit) {
        setAuditMd(generatedAudit);
        setActiveTab("audit");
      }
    } finally {
      setAnalyzing(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-6 py-10">
      {/* Top Gliding Pill Toggle — Appears ONLY after analysis has been run */}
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
            transition={{ duration: 0.18 }}
            className="flex flex-1 flex-col"
          >
            {/* Single Spacious Manuscript Canvas */}
            <div className="flex flex-1 flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] shadow-[0_20px_50px_rgba(2,6,23,0.45)]">
              <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-6 py-3.5">
                <div className="flex items-center gap-3 text-xs text-[#94a3b8]">
                  <span>Manuscript Canvas</span>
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

                <div>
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
                placeholder="Paste or type your chapter, scene, or screenplay here..."
                className="smooth-scroll min-h-[460px] w-full flex-1 resize-none bg-transparent px-8 py-7 font-mono text-[13px] leading-[1.8] text-[#f1f5f9] placeholder:text-[#94a3b8]/55 focus:outline-none"
              />
            </div>

            {/* Single Centered Primary CTA with Subtle Emerald Glow */}
            <div className="mt-7 flex justify-center">
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 400, damping: 28 }}
                disabled={analyzing || !sourceText.trim()}
                onClick={handleAnalyze}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e2e8f0] px-7 text-xs font-semibold text-[#050811] shadow-[0_0_26px_rgba(52,211,153,0.18)] transition-colors hover:bg-white disabled:pointer-events-none disabled:opacity-45"
              >
                {analyzing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Analyzing Script...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 text-[#050811]" />
                    <span>Analyze Script with Co-Director →</span>
                  </>
                )}
              </motion.button>
            </div>
          </motion.div>
        ) : (
          <motion.div
            key="audit-canvas"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="flex flex-1 flex-col"
          >
            {/* Audit & Episode Map View */}
            <div className="flex flex-1 flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] shadow-[0_20px_50px_rgba(2,6,23,0.45)]">
              <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-6 py-3.5">
                <span className="text-xs font-medium text-[#94a3b8]">
                  Adaptation Audit &amp; Serialized Episode Map
                </span>
                <button
                  type="button"
                  onClick={handleAnalyze}
                  disabled={analyzing}
                  className="text-xs text-blue-300 hover:text-blue-200"
                >
                  {analyzing ? "Re-analyzing..." : "Re-run Analysis"}
                </button>
              </div>

              <textarea
                value={auditMd}
                onChange={(e) => setAuditMd(e.target.value)}
                onBlur={() => void onSaveProject({ auditMd })}
                className="smooth-scroll min-h-[460px] w-full flex-1 resize-none bg-transparent px-8 py-7 font-mono text-[13px] leading-[1.75] text-[#e2e8f0] focus:outline-none"
              />
            </div>

            <div className="mt-7 flex justify-center">
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                transition={{ type: "spring", stiffness: 400, damping: 28 }}
                onClick={async () => {
                  await onSaveProject({ auditMd });
                  onAdvanceStage(2);
                }}
                className="inline-flex h-10 items-center gap-2 rounded-full bg-[#e2e8f0] px-7 text-xs font-semibold text-[#050811] shadow-[0_0_26px_rgba(52,211,153,0.18)] transition-colors hover:bg-white"
              >
                <span>Continue to Cast &amp; Sets</span>
                <ArrowRight className="h-4 w-4" />
              </motion.button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
