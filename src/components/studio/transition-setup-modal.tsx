"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, Film, Layers, X } from "lucide-react";
import { ALL_ASPECT_RATIOS, type AspectRatio } from "@/lib/adapters/types";
import { cn } from "@/lib/utils";
import { STYLE_PRESETS } from "@/types/studio";

interface TransitionSetupModalProps {
  open: boolean;
  onClose: () => void;
  initialAspectRatio: AspectRatio;
  initialStylePreset: string;
  initialScope: "ep1" | "all";
  episodeCount: number;
  onConfirm: (selection: {
    aspectRatio: AspectRatio;
    stylePreset: string;
    visualLook: "cinematic_film" | "raw_documentary";
    buildScope: "ep1" | "all";
  }) => Promise<void>;
}

export function TransitionSetupModal({
  open,
  onClose,
  initialAspectRatio,
  initialStylePreset,
  initialScope,
  episodeCount,
  onConfirm,
}: TransitionSetupModalProps) {
  const [step, setStep] = React.useState<1 | 2>(1);
  const [aspectRatio, setAspectRatio] =
    React.useState<AspectRatio>(initialAspectRatio);
  const [styleId, setStyleId] = React.useState<string>(
    initialStylePreset || "cinematic_film"
  );
  const [scope, setScope] = React.useState<"ep1" | "all">(initialScope);
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setStep(1);
      setAspectRatio(initialAspectRatio);
      setStyleId(initialStylePreset || "cinematic_film");
      setScope(initialScope);
    }
  }, [open, initialAspectRatio, initialStylePreset, initialScope]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleStartBuilding = async () => {
    setSubmitting(true);
    try {
      const preset =
        STYLE_PRESETS.find((s) => s.id === styleId) ?? STYLE_PRESETS[0];
      await onConfirm({
        aspectRatio,
        stylePreset: preset.id,
        visualLook: preset.visualLook,
        buildScope: scope,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{
              type: "spring",
              stiffness: 340,
              damping: 30,
              mass: 0.85,
            }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.95)] shadow-2xl backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.14)] px-6 py-4">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-6 items-center rounded-full border border-[rgba(147,197,253,0.35)] bg-blue-500/12 px-2.5 font-mono text-[11px] font-medium text-blue-200">
                  Step {step} of 2
                </span>
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  {step === 1
                    ? "Select Format & Visual Style"
                    : "What should we make first?"}
                </h2>
              </div>

              <button
                type="button"
                aria-label="Close setup modal"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.5)] hover:text-[#f1f5f9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              <AnimatePresence mode="wait">
                {step === 1 ? (
                  <motion.div
                    key="modal-step-1"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -16 }}
                    transition={{ duration: 0.16 }}
                    className="space-y-6"
                  >
                    {/* All 11 Aspect Ratios */}
                    <div className="space-y-2.5">
                      <label className="text-xs font-medium text-[#cbd5e1]">
                        Select aspect ratio
                      </label>
                      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                        {ALL_ASPECT_RATIOS.map((r) => {
                          const selected = aspectRatio === r.value;
                          return (
                            <motion.button
                              key={r.value}
                              type="button"
                              whileTap={{ scale: 0.96 }}
                              onClick={() => setAspectRatio(r.value)}
                              className={cn(
                                "flex flex-col items-center justify-center rounded-xl border px-2.5 py-2.5 text-center transition-colors",
                                selected
                                  ? "border-[rgba(147,197,253,0.65)] bg-blue-500/18 text-[#f1f5f9]"
                                  : "border-[rgba(148,179,224,0.14)] bg-[#050811]/70 text-[#94a3b8] hover:border-[rgba(148,179,224,0.3)] hover:text-[#f1f5f9]"
                              )}
                            >
                              <span className="font-mono text-xs font-semibold">
                                {r.value}
                              </span>
                              <span className="mt-0.5 text-[10px] opacity-75">
                                Tier {r.tier}
                              </span>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Visual Style Preview Grid */}
                    <div className="space-y-2.5">
                      <label className="text-xs font-medium text-[#cbd5e1]">
                        Select style
                      </label>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        {STYLE_PRESETS.map((preset) => {
                          const selected = styleId === preset.id;
                          return (
                            <motion.button
                              key={preset.id}
                              type="button"
                              whileHover={{ y: -1 }}
                              whileTap={{ scale: 0.97 }}
                              onClick={() => setStyleId(preset.id)}
                              className={cn(
                                "group relative flex flex-col overflow-hidden rounded-xl border text-left transition-colors",
                                selected
                                  ? "border-[rgba(147,197,253,0.75)] ring-1 ring-blue-400/50"
                                  : "border-[rgba(148,179,224,0.14)] hover:border-[rgba(148,179,224,0.35)]"
                              )}
                            >
                              <div
                                className={cn(
                                  "relative h-20 w-full bg-gradient-to-br",
                                  preset.gradientClass
                                )}
                              >
                                <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(147,197,253,0.22),transparent_60%)]" />
                                {selected && (
                                  <span className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white shadow">
                                    <Check className="h-3 w-3" />
                                  </span>
                                )}
                              </div>
                              <div className="flex-1 bg-[#050811]/90 p-2.5">
                                <div className="text-xs font-semibold text-[#f1f5f9]">
                                  {preset.label}
                                </div>
                                <div className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[#94a3b8]">
                                  {preset.tagline}
                                </div>
                              </div>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
                  </motion.div>
                ) : (
                  <motion.div
                    key="modal-step-2"
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.16 }}
                    className="grid grid-cols-1 gap-4 py-2 sm:grid-cols-2"
                  >
                    <motion.button
                      type="button"
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setScope("ep1")}
                      className={cn(
                        "relative flex flex-col justify-between rounded-2xl border p-5 text-left transition-colors",
                        scope === "ep1"
                          ? "border-[rgba(147,197,253,0.7)] bg-[rgba(24,39,72,0.55)]"
                          : "border-[rgba(148,179,224,0.16)] bg-[#050811]/70 hover:border-[rgba(148,179,224,0.35)]"
                      )}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[rgba(147,197,253,0.3)] bg-blue-500/12 text-blue-300">
                            <Film className="h-4 w-4" />
                          </span>
                          {scope === "ep1" && (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <div className="text-base font-semibold text-[#f1f5f9]">
                            Episode 1
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-[#94a3b8]">
                            Cast, shots, and edit for Episode 1 to test the flow
                            for less
                          </p>
                        </div>
                      </div>
                      <div className="mt-5 text-[11px] font-medium text-[#34d399]">
                        Recommended · Lowest API spend
                      </div>
                    </motion.button>

                    <motion.button
                      type="button"
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => setScope("all")}
                      className={cn(
                        "relative flex flex-col justify-between rounded-2xl border p-5 text-left transition-colors",
                        scope === "all"
                          ? "border-[rgba(147,197,253,0.7)] bg-[rgba(24,39,72,0.55)]"
                          : "border-[rgba(148,179,224,0.16)] bg-[#050811]/70 hover:border-[rgba(148,179,224,0.35)]"
                      )}
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[rgba(148,179,224,0.22)] bg-slate-800/70 text-[#cbd5e1]">
                            <Layers className="h-4 w-4" />
                          </span>
                          {scope === "all" && (
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-500 text-white">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </div>
                        <div>
                          <div className="text-base font-semibold text-[#f1f5f9]">
                            All episodes
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-[#94a3b8]">
                            Cast, shots, and edit for the whole script (
                            {Math.max(1, episodeCount)} episode
                            {episodeCount === 1 ? "" : "s"})
                          </p>
                        </div>
                      </div>
                      <div className="mt-5 text-[11px] text-[#94a3b8]">
                        Full series build
                      </div>
                    </motion.button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-[rgba(148,179,224,0.14)] px-6 py-4">
              {step === 2 ? (
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94a3b8] hover:text-[#f1f5f9]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Format &amp; Style
                </button>
              ) : (
                <span className="font-mono text-xs text-[#94a3b8]">
                  {aspectRatio} ·{" "}
                  {STYLE_PRESETS.find((s) => s.id === styleId)?.label}
                </span>
              )}

              {step === 1 ? (
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={() => setStep(2)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-5 text-xs font-semibold text-[#050811] hover:bg-white"
                >
                  <span>Continue</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.97 }}
                  disabled={submitting}
                  onClick={handleStartBuilding}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#e2e8f0] px-6 text-xs font-semibold text-[#050811] shadow-[0_0_24px_rgba(52,211,153,0.2)] hover:bg-white disabled:opacity-50"
                >
                  <span>{submitting ? "Preparing..." : "Start building"}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </motion.button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
