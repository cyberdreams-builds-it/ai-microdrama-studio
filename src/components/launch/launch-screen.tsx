"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { ProjectRow } from "@/db/schema";
import { cn } from "@/lib/utils";

interface LaunchScreenProps {
  initialProjects: ProjectRow[];
}

const ACCEPTED_EXTENSIONS = ".pdf,.docx,.fdx,.txt,.md";
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export function LaunchScreen({ initialProjects }: LaunchScreenProps) {
  const router = useRouter();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [projects, setProjects] = React.useState<ProjectRow[]>(initialProjects);
  const [recentModalOpen, setRecentModalOpen] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [busyMessage, setBusyMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!recentModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setRecentModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [recentModalOpen]);

  const createAndOpenProject = async (params: {
    title: string;
    sourceText: string;
  }) => {
    const res = await fetch("/api/studio", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });

    const data = (await res.json()) as {
      ok?: boolean;
      projectId?: string;
      error?: string;
    };

    if (!res.ok || !data.projectId) {
      throw new Error(data.error || "Could not create project.");
    }

    router.push(`/project/${data.projectId}`);
  };

  const handleFileSelected = async (file: File) => {
    setErrorMessage(null);

    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage("File exceeds the 10 MB limit.");
      return;
    }

    setBusyMessage(`Importing ${file.name}...`);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const parseRes = await fetch("/api/parse-script", {
        method: "POST",
        body: formData,
      });

      const parsed = (await parseRes.json()) as {
        ok?: boolean;
        title?: string;
        text?: string;
        error?: string;
      };

      if (!parseRes.ok) {
        throw new Error(parsed.error || "Failed to read script file.");
      }

      await createAndOpenProject({
        title: parsed.title || "Untitled Script",
        sourceText: parsed.text || "",
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to import script."
      );
      setBusyMessage(null);
    }
  };

  const handleStartWithoutScript = async () => {
    setErrorMessage(null);
    setBusyMessage("Opening studio workspace...");
    try {
      await createAndOpenProject({
        title: "Untitled Project",
        sourceText: "",
      });
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to start project."
      );
      setBusyMessage(null);
    }
  };

  const handleDeleteProject = async (
    e: React.MouseEvent,
    projectId: string
  ) => {
    e.stopPropagation();
    setDeletingId(projectId);
    try {
      const res = await fetch(
        `/api/studio?projectId=${encodeURIComponent(projectId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        setProjects((prev) => {
          const next = prev.filter((p) => p.id !== projectId);
          if (next.length === 0) setRecentModalOpen(false);
          return next;
        });
      }
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="launch-starry-bg relative flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden px-6 py-16">
      {/* Subtle Sparse Starlight Layer */}
      <div
        aria-hidden="true"
        className="launch-starfield pointer-events-none absolute inset-0 opacity-85"
      />

      <motion.main
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ type: "spring", stiffness: 280, damping: 28, mass: 0.9 }}
        className="relative z-10 flex w-full max-w-xl flex-col items-center text-center"
      >
        {/* Metallic Silver-White Geometric Title */}
        <h1 className="bg-gradient-to-b from-[#ffffff] via-[#e2e8f0] to-[#94a3b8] bg-clip-text text-4xl font-bold tracking-[-0.035em] text-transparent sm:text-5xl">
          AI MICRODRAMA STUDIO
        </h1>

        <p className="mt-4 max-w-md text-sm leading-relaxed text-[#94a3b8] text-balance">
          Transform chapters, novels, and screenplays into serialized vertical
          episodes with frame-accurate cast, location, and shot continuity.
        </p>

        {/* Primary Action Card: Frosted Slate-Blue Glass Dropzone */}
        <div className="mt-10 w-full">
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_EXTENSIONS}
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFileSelected(file);
            }}
          />

          <motion.button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => fileInputRef.current?.click()}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.985 }}
            animate={
              dragging
                ? {
                    borderColor: "rgba(147, 197, 253, 0.8)",
                    boxShadow: "0 20px 64px rgba(59, 130, 246, 0.28)",
                  }
                : {
                    borderColor: "rgba(148, 179, 224, 0.24)",
                    boxShadow: "0 24px 64px rgba(2, 6, 23, 0.65)",
                  }
            }
            transition={{ type: "spring", stiffness: 340, damping: 28 }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) void handleFileSelected(file);
            }}
            className={cn(
              "group relative flex w-full flex-col items-center justify-center rounded-2xl border border-dashed px-8 py-14 text-center backdrop-blur-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60",
              dragging
                ? "bg-[rgba(30,52,96,0.56)]"
                : "bg-[rgba(24,39,72,0.42)] hover:bg-[rgba(28,46,84,0.5)]"
            )}
          >
            <motion.span
              animate={
                dragging ? { y: -5, scale: 1.08 } : { y: 0, scale: 1 }
              }
              transition={{ type: "spring", stiffness: 360, damping: 24 }}
              className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[rgba(147,197,253,0.3)] bg-blue-500/10 text-blue-300 shadow-[0_0_32px_rgba(96,165,250,0.26)]"
            >
              {busyMessage ? (
                <Loader2 className="h-6 w-6 animate-spin text-blue-200" />
              ) : (
                <FileText className="h-6 w-6" />
              )}
            </motion.span>

            <span className="mt-5 text-base font-semibold tracking-tight text-[#f1f5f9]">
              {busyMessage ?? "Upload your script or novel"}
            </span>

            <span className="mt-1.5 text-xs text-[#94a3b8]">
              PDF, DOCX, FDX, TXT, or MD · up to 10 MB
            </span>
          </motion.button>
        </div>

        <AnimatePresence>
          {errorMessage && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="mt-4 w-full rounded-xl border border-rose-500/35 bg-rose-950/50 px-4 py-2.5 text-xs text-rose-200"
            >
              {errorMessage}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Secondary Action Pills */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <motion.button
            type="button"
            disabled={Boolean(busyMessage)}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.97 }}
            transition={{ type: "spring", stiffness: 400, damping: 28 }}
            onClick={handleStartWithoutScript}
            className="inline-flex items-center gap-2 rounded-full border border-[rgba(148,179,224,0.2)] bg-[rgba(15,23,42,0.65)] px-4 py-2 text-xs font-medium text-[#e2e8f0] backdrop-blur-md transition-colors hover:border-[rgba(147,197,253,0.45)] hover:bg-[rgba(24,39,72,0.55)] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-blue-300" />
            <span>Start without script</span>
          </motion.button>

          {projects.length > 0 && (
            <motion.button
              type="button"
              disabled={Boolean(busyMessage)}
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: "spring", stiffness: 400, damping: 28 }}
              onClick={() => setRecentModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-full border border-[rgba(148,179,224,0.2)] bg-[rgba(15,23,42,0.65)] px-4 py-2 text-xs font-medium text-[#cbd5e1] backdrop-blur-md transition-colors hover:border-[rgba(147,197,253,0.45)] hover:bg-[rgba(24,39,72,0.55)] hover:text-[#f1f5f9]"
            >
              <FolderOpen className="h-3.5 w-3.5 text-blue-300" />
              <span>Browse recent projects ({projects.length})</span>
            </motion.button>
          )}
        </div>
      </motion.main>

      {/* Glass Recent Projects Modal */}
      <AnimatePresence>
        {recentModalOpen && projects.length > 0 && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => setRecentModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4 backdrop-blur-sm"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{
                type: "spring",
                stiffness: 350,
                damping: 30,
                mass: 0.85,
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md overflow-hidden rounded-2xl border border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.88)] shadow-2xl backdrop-blur-2xl"
            >
              <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.14)] px-5 py-4">
                <div className="text-left">
                  <h2 className="text-sm font-semibold text-[#f1f5f9]">
                    Recent Projects
                  </h2>
                  <p className="text-xs text-[#94a3b8]">
                    Stored locally in SQLite (`./data/studio.db`)
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close recent projects"
                  onClick={() => setRecentModalOpen(false)}
                  className="rounded-lg p-1.5 text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.5)] hover:text-[#f1f5f9]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="max-h-72 divide-y divide-[rgba(148,179,224,0.1)] overflow-y-auto">
                {projects.map((proj) => (
                  <div
                    key={proj.id}
                    onClick={() => router.push(`/project/${proj.id}`)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        router.push(`/project/${proj.id}`);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[rgba(24,39,72,0.45)]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#f1f5f9]">
                        {proj.title}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#94a3b8]">
                        <span className="font-mono">
                          {proj.defaultAspectRatio}
                        </span>
                        <span>·</span>
                        <span>{proj.defaultVideoModel.replace(/_/g, " ")}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => void handleDeleteProject(e, proj.id)}
                        disabled={deletingId === proj.id}
                        title="Delete project"
                        className="rounded-md p-1.5 text-[#94a3b8] transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        {deletingId === proj.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </button>
                      <ArrowRight className="h-3.5 w-3.5 text-[#94a3b8]" />
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
