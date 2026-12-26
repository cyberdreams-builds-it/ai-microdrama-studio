"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ChevronDown,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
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
  const [savedOpen, setSavedOpen] = React.useState(false);
  const [dragging, setDragging] = React.useState(false);
  const [busyMessage, setBusyMessage] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);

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
          if (next.length === 0) setSavedOpen(false);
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

      <main className="relative z-10 flex w-full max-w-xl flex-col items-center text-center">
        {/* Metallic Silver-White Geometric Title */}
        <h1 className="bg-gradient-to-b from-[#ffffff] via-[#e2e8f0] to-[#94a3b8] bg-clip-text text-4xl font-bold tracking-[-0.035em] text-transparent sm:text-5xl">
          MICRODRAMA STUDIO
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

          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => fileInputRef.current?.click()}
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
              "group relative flex w-full flex-col items-center justify-center rounded-2xl px-8 py-14 text-center transition-[transform,border-color,background-color,box-shadow] duration-200 [transition-timing-function:var(--ease-out)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60 active:scale-[0.99]",
              "bg-[rgba(24,39,72,0.42)] backdrop-blur-xl border border-dashed",
              dragging
                ? "border-[rgba(147,197,253,0.75)] bg-[rgba(30,52,96,0.56)] shadow-[0_20px_60px_rgba(37,99,235,0.22)]"
                : "border-[rgba(148,179,224,0.24)] hover:border-[rgba(147,197,253,0.5)] hover:bg-[rgba(28,46,84,0.5)] shadow-[0_24px_64px_rgba(2,6,23,0.65)]"
            )}
          >
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl border border-[rgba(147,197,253,0.3)] bg-blue-500/10 text-blue-300 shadow-[0_0_32px_rgba(96,165,250,0.24)] transition-transform duration-200 group-hover:scale-105">
              {busyMessage ? (
                <Loader2 className="h-6 w-6 animate-spin text-blue-200" />
              ) : (
                <FileText className="h-6 w-6" />
              )}
            </span>

            <span className="mt-5 text-base font-semibold tracking-tight text-[#f1f5f9]">
              {busyMessage ?? "Upload your script"}
            </span>

            <span className="mt-1.5 text-xs text-[#94a3b8]">
              PDF, DOCX, FDX, TXT, or MD · up to 10 MB
            </span>
          </button>
        </div>

        {errorMessage && (
          <div className="mt-4 w-full rounded-xl border border-rose-500/35 bg-rose-950/50 px-4 py-2.5 text-xs text-rose-200">
            {errorMessage}
          </div>
        )}

        {/* Secondary Action Pills */}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={handleStartWithoutScript}
            className="inline-flex items-center gap-2 rounded-full border border-[rgba(148,179,224,0.2)] bg-[rgba(15,23,42,0.65)] px-4 py-2 text-xs font-medium text-[#e2e8f0] backdrop-blur-md transition-[transform,border-color,background-color] duration-150 hover:border-[rgba(147,197,253,0.45)] hover:bg-[rgba(24,39,72,0.55)] active:scale-[0.98] disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5 text-blue-300" />
            <span>Start without script</span>
          </button>

          {projects.length > 0 && (
            <button
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={() => setSavedOpen((v) => !v)}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-4 py-2 text-xs font-medium backdrop-blur-md transition-[transform,border-color,background-color] duration-150 active:scale-[0.98]",
                savedOpen
                  ? "border-[rgba(147,197,253,0.45)] bg-[rgba(24,39,72,0.65)] text-[#f1f5f9]"
                  : "border-[rgba(148,179,224,0.2)] bg-[rgba(15,23,42,0.65)] text-[#cbd5e1] hover:border-[rgba(147,197,253,0.45)] hover:text-[#f1f5f9]"
              )}
            >
              <FolderOpen className="h-3.5 w-3.5 text-blue-300" />
              <span>Open Saved Project ({projects.length})</span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 text-[#94a3b8] transition-transform duration-150",
                  savedOpen && "rotate-180"
                )}
              />
            </button>
          )}
        </div>

        {/* Saved Projects List (only shown when toggled and projects exist) */}
        {savedOpen && projects.length > 0 && (
          <div className="mt-4 w-full overflow-hidden rounded-xl border border-[rgba(148,179,224,0.18)] bg-[rgba(11,17,32,0.88)] text-left shadow-2xl backdrop-blur-xl">
            <div className="divide-y divide-[rgba(148,179,224,0.1)] max-h-60 overflow-y-auto">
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
                  className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[rgba(24,39,72,0.45)]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-[#f1f5f9]">
                      {proj.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[#94a3b8]">
                      <span className="font-mono">{proj.defaultAspectRatio}</span>
                      <span>·</span>
                      <span>{proj.defaultVideoModel.replace(/_/g, " ")}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => void handleDeleteProject(e, proj.id)}
                      disabled={deletingId === proj.id}
                      title="Delete saved project"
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
          </div>
        )}
      </main>
    </div>
  );
}
