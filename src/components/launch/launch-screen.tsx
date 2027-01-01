"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  Edit3,
  FileText,
  FolderOpen,
  Loader2,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { LaunchHeroBackdrop } from "@/components/LaunchHeroBackdrop";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import type { ProjectRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import { parseProjectMeta } from "@/types/studio";

export interface HubProjectCard extends ProjectRow {
  totalEpisodes: number;
  completedEpisodes: number;
}

interface LaunchScreenProps {
  initialProjects: HubProjectCard[];
  hasHeroVideo: boolean;
  hasHeroWebm: boolean;
}

const ACCEPTED_EXTENSIONS = ".pdf,.docx,.fdx,.txt,.md";
const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

function formatEpisodeProgress(completed: number, total: number): string {
  const denom = Math.max(0, total);
  const label = denom === 1 ? "episode" : "episodes";
  return `${completed}/${denom} ${label}`;
}

export function LaunchScreen({
  initialProjects,
  hasHeroVideo,
  hasHeroWebm,
}: LaunchScreenProps) {
  const router = useRouter();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [projects, setProjects] =
    React.useState<HubProjectCard[]>(initialProjects);
  const [activeTab, setActiveTab] = React.useState<"open" | "completed">(
    "open"
  );
  const [searchQuery, setSearchQuery] = React.useState("");
  const [dragging, setDragging] = React.useState(false);
  const [busyMessage, setBusyMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [toastMessage, setToastMessage] = React.useState<string | null>(null);

  // Per-card dropdown, rename modal & delete confirmation modal
  const [openMenuId, setOpenMenuId] = React.useState<string | null>(null);
  const [renamingProject, setRenamingProject] =
    React.useState<HubProjectCard | null>(null);
  const [renameDraft, setRenameDraft] = React.useState("");
  const [confirmDeleteProject, setConfirmDeleteProject] =
    React.useState<HubProjectCard | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

  const autoTriggeredRef = React.useRef<Set<string>>(new Set());

  const showToast = React.useCallback((msg: string) => {
    setToastMessage(msg);
    window.setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  // Close open card overflow menu on outside click
  React.useEffect(() => {
    if (!openMenuId) return;
    const onDocClick = () => setOpenMenuId(null);
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [openMenuId]);

  const triggerPosterGeneration = React.useCallback(
    async (projectId: string, force = false) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId ? { ...p, posterStatus: "generating" } : p
        )
      );

      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/poster`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ force }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          spendCapReached?: boolean;
          error?: string;
          project?: ProjectRow;
        };

        if (data.project) {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === projectId
                ? {
                    ...p,
                    posterPath: data.project!.posterPath,
                    posterStatus: data.project!.posterStatus,
                    posterPrompt: data.project!.posterPrompt,
                  }
                : p
            )
          );
        } else if (!res.ok) {
          setProjects((prev) =>
            prev.map((p) =>
              p.id === projectId ? { ...p, posterStatus: "failed" } : p
            )
          );
        }

        if (force) {
          if (data.spendCapReached) {
            showToast(
              data.error || "Session Spend Cap reached — poster paused."
            );
          } else if (data.ok) {
            showToast("Series poster updated");
          } else if (data.error) {
            showToast(data.error);
          }
        }
      } catch {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId ? { ...p, posterStatus: "failed" } : p
          )
        );
      }
    },
    [showToast]
  );

  // Quietly trigger background poster generation for pending existing projects (max 2 concurrent)
  React.useEffect(() => {
    const pendingQueue = projects.filter(
      (p) =>
        p.posterStatus === "pending" &&
        !autoTriggeredRef.current.has(p.id) &&
        Boolean(p.title?.trim()) &&
        Boolean(p.sourceText?.trim() || p.auditMd?.trim())
    );
    if (pendingQueue.length === 0) return;

    let cancelled = false;
    const runPool = async () => {
      const queue = [...pendingQueue];
      for (const p of queue) {
        autoTriggeredRef.current.add(p.id);
      }

      const worker = async () => {
        while (queue.length > 0 && !cancelled) {
          const next = queue.shift();
          if (!next) break;
          await triggerPosterGeneration(next.id, false);
        }
      };

      await Promise.all([worker(), worker()]);
    };

    void runPool();
    return () => {
      cancelled = true;
    };
  }, [projects, triggerPosterGeneration]);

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

    // Fire-and-forget automatic background poster generation when script text is provided
    if (params.sourceText.trim().length > 0) {
      void fetch(`/api/projects/${encodeURIComponent(data.projectId)}/poster`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: false }),
      }).catch(() => {});
    }

    router.push(`/project/${data.projectId}`);
  };

  const handleFileSelected = async (file: File) => {
    setErrorMessage(null);

    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage("File exceeds the 50 MB limit.");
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

  const handleToggleProjectStatus = async (proj: HubProjectCard) => {
    const nextStatus: "open" | "completed" =
      proj.status === "completed" ? "open" : "completed";
    setOpenMenuId(null);

    setProjects((prev) =>
      prev.map((p) => (p.id === proj.id ? { ...p, status: nextStatus } : p))
    );

    const res = await fetch("/api/studio", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: { id: proj.id, status: nextStatus },
      }),
    });

    if (res.ok) {
      showToast(
        nextStatus === "completed"
          ? `Moved "${proj.title}" to Completed projects`
          : `Moved "${proj.title}" back to Open projects`
      );
    }
  };

  const handleCommitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingProject) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) return;

    const targetId = renamingProject.id;
    setProjects((prev) =>
      prev.map((p) => (p.id === targetId ? { ...p, title: trimmed } : p))
    );
    setRenamingProject(null);

    const res = await fetch("/api/studio", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        project: { id: targetId, title: trimmed },
      }),
    });
    if (res.ok) {
      showToast(`Renamed series to "${trimmed}"`);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDeleteProject) return;
    const target = confirmDeleteProject;
    setDeletingId(target.id);
    try {
      const res = await fetch(
        `/api/studio?projectId=${encodeURIComponent(target.id)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        setProjects((prev) => prev.filter((p) => p.id !== target.id));
        setConfirmDeleteProject(null);
        showToast(`Deleted "${target.title}"`);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const openProjectsCount = projects.filter(
    (p) => p.status !== "completed"
  ).length;
  const completedProjectsCount = projects.filter(
    (p) => p.status === "completed"
  ).length;

  const filteredProjects = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      const inTab =
        activeTab === "completed"
          ? p.status === "completed"
          : p.status !== "completed";
      if (!inTab) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.auditMd || "").toLowerCase().includes(q) ||
        (p.sourceText || "").slice(0, 600).toLowerCase().includes(q)
      );
    });
  }, [projects, activeTab, searchQuery]);

  return (
    <div className="min-h-dvh w-full bg-[#07090F] text-white">
      {/* Upper Atmospheric Midnight-Blue Silhouette Hero Band */}
      <section className="relative flex min-h-[430px] w-full flex-col items-center justify-center overflow-hidden bg-[#060911] px-6 pb-12 pt-14">
        <LaunchHeroBackdrop
          hasHeroVideo={hasHeroVideo}
          hasHeroWebm={hasHeroWebm}
        />

        {/* Centered Hero Stack over Open Cobalt Sky */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            type: "spring",
            stiffness: 280,
            damping: 28,
            mass: 0.9,
          }}
          className="relative z-10 flex w-full max-w-[580px] flex-col items-center text-center"
        >
          {/* Two-Line Stacked Geometric Studio Title Lockup */}
          <h1 className="bg-gradient-to-b from-white via-[#E6EFFC] to-[#9AB5DC] bg-clip-text text-4xl font-bold leading-[1.06] tracking-[-0.035em] text-transparent sm:text-5xl">
            <span className="block">AI MICRODRAMA</span>
            <span className="block">STUDIO</span>
          </h1>

          <p className="mt-3.5 max-w-md text-sm leading-relaxed text-slate-300/90">
            Turn your script into a complete series, from cast and scenes to
            finished episodes.
          </p>

          {/* Frosted Midnight-Blue Glass Upload Dropzone */}
          <div className="mt-8 w-full max-w-[540px]">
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
              whileTap={{ scale: 0.99 }}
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
                "group relative flex w-full flex-col items-center justify-center rounded-2xl border px-8 py-9 text-center shadow-[0_24px_60px_rgba(2,6,23,0.55)] backdrop-blur-xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/60",
                dragging
                  ? "border-sky-300/65 bg-[#193059]/70"
                  : "border-sky-200/15 bg-[#13223F]/55 hover:border-sky-300/35 hover:bg-[#16294B]/65"
              )}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full border border-sky-200/20 bg-white/10 text-sky-100 shadow-[0_0_24px_rgba(96,165,250,0.22)] transition-transform duration-200 group-hover:scale-105">
                {busyMessage ? (
                  <Loader2 className="h-5 w-5 animate-spin text-sky-200" />
                ) : (
                  <FileText className="h-5 w-5" />
                )}
              </span>

              <span className="mt-4 text-base font-semibold tracking-tight text-white">
                {busyMessage ?? "Upload your script"}
              </span>

              <span className="mt-1 text-xs text-slate-300/80">
                PDF, DOCX, FDX, TXT or MD · up to 50 MB
              </span>
            </motion.button>
          </div>

          <AnimatePresence>
            {errorMessage && (
              <motion.div
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="mt-3.5 w-full max-w-[540px] rounded-xl border border-rose-500/35 bg-rose-950/60 px-4 py-2.5 text-xs text-rose-200 backdrop-blur-md"
              >
                {errorMessage}
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Secondary Pill Action Directly Beneath Dropzone */}
          <motion.button
            type="button"
            disabled={Boolean(busyMessage)}
            whileHover={{ y: -1 }}
            whileTap={{ scale: 0.98 }}
            onClick={handleStartWithoutScript}
            className="mt-5 inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#0D1322]/80 px-4 py-2 text-xs font-medium text-slate-200 backdrop-blur-md transition-colors hover:border-sky-300/40 hover:bg-[#141E36]/90 hover:text-white disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-sky-300" />
            <span>Start without script</span>
          </motion.button>
        </motion.div>
      </section>

      {/* Two-Tab Projects Toolbar & 5-Column Square Poster Grid */}
      <main className="mx-auto w-full max-w-[1440px] px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-6 pt-4">
          {/* Segmented Two-Tab Pill (Open projects & Completed projects ONLY — NO Drafts tab) */}
          <div
            role="tablist"
            aria-label="Project status filter"
            className="inline-flex items-center rounded-full border border-slate-800/80 bg-[#111520] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "open"}
              onClick={() => setActiveTab("open")}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs transition-all",
                activeTab === "open"
                  ? "bg-white font-semibold text-[#090D16] shadow-sm"
                  : "font-medium text-slate-400 hover:text-slate-200"
              )}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>Open projects</span>
              <span
                className={cn(
                  "font-mono text-[10px] tabular-nums",
                  activeTab === "open" ? "text-slate-600" : "text-slate-500"
                )}
              >
                {openProjectsCount}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "completed"}
              onClick={() => setActiveTab("completed")}
              className={cn(
                "inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-xs transition-all",
                activeTab === "completed"
                  ? "bg-white font-semibold text-[#090D16] shadow-sm"
                  : "font-medium text-slate-400 hover:text-slate-200"
              )}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Completed projects</span>
              <span
                className={cn(
                  "font-mono text-[10px] tabular-nums",
                  activeTab === "completed"
                    ? "text-slate-600"
                    : "text-slate-500"
                )}
              >
                {completedProjectsCount}
              </span>
            </button>
          </div>

          {/* Live Search Series Pill */}
          <div className="relative w-[240px] sm:w-[280px]">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search series"
              aria-label="Search series"
              className="w-full rounded-full border border-slate-800/80 bg-[#111520] py-2 pl-10 pr-4 text-sm text-slate-200 placeholder:text-slate-500 transition-colors focus:border-sky-400/50 focus:outline-none"
            />
          </div>
        </div>

        {/* 5-Column Square Poster Project Grid */}
        {filteredProjects.length === 0 ? (
          <div className="mx-auto mb-12 mt-2 flex max-w-md flex-col items-center justify-center rounded-xl border border-dashed border-slate-800/80 bg-[#0D111C]/45 px-5 py-6 text-center">
            <p className="text-xs font-medium text-slate-300">
              {searchQuery.trim()
                ? `No series matching "${searchQuery.trim()}"`
                : activeTab === "completed"
                  ? "No completed projects yet"
                  : "No open projects yet"}
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              {searchQuery.trim()
                ? "Try a different title or clear your search filter."
                : activeTab === "completed"
                  ? "Finish all episodes in a series or use a card's ⋮ menu to mark it completed."
                  : "Upload a script above or click Start without script to begin your first series."}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-5 pb-16 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {filteredProjects.map((proj) => {
              const isMenuOpen = openMenuId === proj.id;
              const isGeneratingPoster = proj.posterStatus === "generating";
              const hasPoster =
                proj.posterStatus === "ready" && Boolean(proj.posterPath);
              const meta = parseProjectMeta(proj.paletteJson);
              const attentionStatus =
                meta.analysisStatus === "analyzing" ||
                meta.analysisStatus === "paused" ||
                meta.analysisStatus === "failed"
                  ? meta.analysisStatus
                  : null;

              return (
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
                  className="group flex cursor-pointer flex-col text-left focus-visible:outline-none"
                >
                  {/* Square 1:1 Poster Card */}
                  <div className="relative aspect-square w-full overflow-hidden rounded-2xl border border-white/[0.06] bg-[#14171F] transition-colors group-hover:border-sky-300/30">
                    {hasPoster ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={proj.posterPath!}
                        alt={proj.title}
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div
                        className={cn(
                          "relative flex h-full w-full items-center justify-center bg-[#161922]",
                          isGeneratingPoster && "overflow-hidden"
                        )}
                      >
                        {isGeneratingPoster && (
                          <div
                            aria-hidden="true"
                            className="absolute inset-0 animate-pulse bg-gradient-to-br from-sky-500/15 via-[#13223F]/45 to-slate-900/60"
                          />
                        )}
                        <div className="relative z-10 flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/[0.05] text-slate-400">
                          {isGeneratingPoster ? (
                            <Loader2 className="h-5 w-5 animate-spin text-sky-300" />
                          ) : (
                            <Play className="h-5 w-5 fill-current opacity-70" />
                          )}
                        </div>
                      </div>
                    )}

                    {/* Top-Left Conditional Attention Status Pill */}
                    {attentionStatus && (
                      <span className="absolute left-2.5 top-2.5 z-20 inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/75 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                        {attentionStatus === "analyzing" ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin text-sky-300" />
                            <span>Analyzing...</span>
                          </>
                        ) : attentionStatus === "paused" ? (
                          <>
                            <Pause className="h-3 w-3 text-amber-300" />
                            <span>Analysis paused</span>
                          </>
                        ) : (
                          <>
                            <X className="h-3 w-3 text-rose-400" />
                            <span>Analysis failed</span>
                          </>
                        )}
                      </span>
                    )}

                    {/* Top-Right Hover Overflow Menu (⋮) */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className={cn(
                        "absolute right-2.5 top-2.5 z-20 transition-opacity duration-150",
                        isMenuOpen
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100"
                      )}
                    >
                      <button
                        type="button"
                        aria-label={`Project options for ${proj.title}`}
                        onClick={() =>
                          setOpenMenuId((prev) =>
                            prev === proj.id ? null : proj.id
                          )
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-black/75 text-white backdrop-blur-md transition-colors hover:bg-black/90"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>

                      {isMenuOpen && (
                        <div className="absolute right-0 top-10 z-30 w-48 rounded-xl border border-slate-700/60 bg-[#0A1020]/96 p-1.5 shadow-2xl backdrop-blur-xl">
                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              void triggerPosterGeneration(proj.id, true);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                          >
                            <RefreshCw className="h-3.5 w-3.5 text-sky-300" />
                            <span>Regenerate poster ($0.01)</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleProjectStatus(proj)}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                          >
                            {proj.status === "completed" ? (
                              <>
                                <FolderOpen className="h-3.5 w-3.5 text-sky-300" />
                                <span>Move to Open projects</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                                <span>Mark as completed</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setRenamingProject(proj);
                              setRenameDraft(proj.title);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-slate-200 hover:bg-slate-800"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Rename series</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setOpenMenuId(null);
                              setConfirmDeleteProject(proj);
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-300 hover:bg-rose-950/60"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete project</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer Under Square Poster */}
                  <div className="px-0.5 pt-2.5">
                    <div className="truncate text-[15px] font-semibold text-white">
                      {proj.title}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-400">
                      {formatEpisodeProgress(
                        proj.completedEpisodes,
                        proj.totalEpisodes
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Rename Series Dialog */}
      <Dialog
        open={Boolean(renamingProject)}
        onOpenChange={(open) => {
          if (!open) setRenamingProject(null);
        }}
      >
        <DialogContent className="max-w-sm border border-slate-700/60 bg-[#0A1020]/96 text-white backdrop-blur-2xl">
          <DialogHeader>
            <DialogTitle className="text-base">Rename series</DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              Update the title shown on your Launch Hub card and workspace.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCommitRename} className="space-y-4">
            <Input
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Series title..."
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRenamingProject(null)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm">
                Save name
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Project Confirmation Dialog */}
      <Dialog
        open={Boolean(confirmDeleteProject)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteProject(null);
        }}
      >
        <DialogContent className="max-w-sm border border-slate-700/60 bg-[#0A1020]/96 text-white backdrop-blur-2xl">
          <DialogHeader>
            <DialogTitle className="text-base">Delete project?</DialogTitle>
            <DialogDescription className="text-xs text-slate-400">
              This will permanently remove{" "}
              <strong className="text-white">
                {confirmDeleteProject?.title}
              </strong>{" "}
              and its episodes, cast sheets, and clips from SQLite.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmDeleteProject(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={Boolean(deletingId)}
              onClick={() => void handleConfirmDelete()}
            >
              {deletingId ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              Delete project
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Subtle Toast */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.96 }}
            className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-slate-700/60 bg-[#0A1020]/95 px-4 py-2 text-xs font-medium text-white shadow-2xl backdrop-blur-xl"
          >
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="text-slate-400 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
