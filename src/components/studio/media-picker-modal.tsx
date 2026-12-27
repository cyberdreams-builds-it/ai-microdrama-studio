"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  Download,
  Heart,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { UploadedMediaItem } from "@/types/studio";

export interface MediaGalleryEntry {
  id: string;
  label: string;
  path: string;
  source: "uploads" | "generations";
  createdAt: number;
}

interface MediaPickerModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  projectId: string;
  uploads: UploadedMediaItem[];
  generations: MediaGalleryEntry[];
  likedPaths: string[];
  onToggleLike: (path: string) => Promise<void>;
  onUploaded: (item: UploadedMediaItem) => void;
  onSelectMedia: (path: string) => Promise<void>;
}

export function MediaPickerModal({
  open,
  onClose,
  title = "Select or Upload Media",
  projectId,
  uploads,
  generations,
  likedPaths,
  onToggleLike,
  onUploaded,
  onSelectMedia,
}: MediaPickerModalProps) {
  const [activeTab, setActiveTab] = React.useState<
    "uploads" | "generations" | "liked"
  >("uploads");
  const [rangeFilter, setRangeFilter] = React.useState<"recent" | "all">(
    "all"
  );
  const [sortBy, setSortBy] = React.useState<"newest" | "name">("newest");
  const [uploading, setUploading] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const allEntries = React.useMemo<MediaGalleryEntry[]>(() => {
    const uList: MediaGalleryEntry[] = uploads.map((u) => ({
      id: u.id,
      label: u.label,
      path: u.path,
      source: "uploads",
      createdAt: u.createdAt,
    }));
    return [...uList, ...generations];
  }, [uploads, generations]);

  const visibleEntries = React.useMemo(() => {
    let list =
      activeTab === "uploads"
        ? allEntries.filter((e) => e.source === "uploads")
        : activeTab === "generations"
          ? allEntries.filter((e) => e.source === "generations")
          : allEntries.filter((e) => likedPaths.includes(e.path));

    if (rangeFilter === "recent") {
      list = list.slice(0, 8);
    }

    return [...list].sort((a, b) =>
      sortBy === "name"
        ? a.label.localeCompare(b.label)
        : b.createdAt - a.createdAt
    );
  }, [activeTab, allEntries, likedPaths, rangeFilter, sortBy]);

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("projectId", projectId);
      fd.append("file", file);

      const res = await fetch("/api/upload-media", {
        method: "POST",
        body: fd,
      });
      if (!res.ok) return;
      const data = (await res.json()) as { item?: UploadedMediaItem };
      if (data.item) {
        onUploaded(data.item);
        await onSelectMedia(data.item.path);
        onClose();
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{
              type: "spring",
              stiffness: 350,
              damping: 30,
              mass: 0.85,
            }}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[rgba(148,179,224,0.22)] bg-[rgba(11,17,32,0.95)] shadow-2xl backdrop-blur-2xl"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.14)] px-5 py-4">
              <h2 className="text-sm font-semibold text-[#f1f5f9]">{title}</h2>
              <button
                type="button"
                aria-label="Close media picker"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[#94a3b8] hover:bg-[rgba(24,39,72,0.5)] hover:text-[#f1f5f9]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Tabs + Recent/All + Sort By Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[rgba(148,179,224,0.1)] px-5 py-3">
              <div className="inline-flex rounded-lg border border-[rgba(148,179,224,0.16)] bg-[#050811] p-0.5">
                {(
                  [
                    { id: "uploads", label: "Uploads" },
                    { id: "generations", label: "Generations" },
                    { id: "liked", label: "Liked" },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={cn(
                      "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                      activeTab === t.id
                        ? "bg-blue-500/20 text-blue-100"
                        : "text-[#94a3b8] hover:text-[#f1f5f9]"
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2.5">
                <div className="inline-flex rounded-full border border-[rgba(148,179,224,0.14)] bg-[#050811] p-0.5 text-[11px]">
                  {(["recent", "all"] as const).map((rf) => (
                    <button
                      key={rf}
                      type="button"
                      onClick={() => setRangeFilter(rf)}
                      className={cn(
                        "rounded-full px-2.5 py-0.5 capitalize transition-colors",
                        rangeFilter === rf
                          ? "bg-[#e2e8f0] font-semibold text-[#050811]"
                          : "text-[#94a3b8] hover:text-[#f1f5f9]"
                      )}
                    >
                      {rf}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-[#94a3b8]">
                  <span>Sort by</span>
                  <select
                    value={sortBy}
                    onChange={(e) =>
                      setSortBy(e.target.value as "newest" | "name")
                    }
                    className="rounded-md border border-[rgba(148,179,224,0.16)] bg-[#050811] px-2 py-1 text-[11px] text-[#e2e8f0] focus:outline-none"
                  >
                    <option value="newest">Newest</option>
                    <option value="name">Name</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Grid with Upload Media Dropzone Tile */}
            <div className="flex-1 overflow-y-auto p-5">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleUploadFile(f);
                }}
              />

              <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
                {/* Upload Media Dropzone Tile */}
                <motion.button
                  type="button"
                  whileHover={{ y: -1 }}
                  whileTap={{ scale: 0.98 }}
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const f = e.dataTransfer.files?.[0];
                    if (f) void handleUploadFile(f);
                  }}
                  className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[rgba(147,197,253,0.35)] bg-[rgba(24,39,72,0.32)] p-4 text-center transition-colors hover:border-[rgba(147,197,253,0.7)] hover:bg-[rgba(24,39,72,0.5)]"
                >
                  {uploading ? (
                    <Loader2 className="h-6 w-6 animate-spin text-blue-300" />
                  ) : (
                    <Upload className="h-6 w-6 text-blue-300" />
                  )}
                  <span className="text-xs font-semibold text-[#f1f5f9]">
                    {uploading ? "Uploading..." : "Upload media"}
                  </span>
                  <span className="text-[10px] text-[#94a3b8]">
                    PNG, JPG, WEBP from SSD
                  </span>
                </motion.button>

                {visibleEntries.map((entry) => {
                  const liked = likedPaths.includes(entry.path);
                  return (
                    <div
                      key={`${entry.id}-${entry.path}`}
                      className="group relative aspect-square overflow-hidden rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`/api/media?path=${encodeURIComponent(entry.path)}`}
                        alt={entry.label}
                        className="h-full w-full object-cover"
                      />

                      <button
                        type="button"
                        onClick={() => void onToggleLike(entry.path)}
                        aria-label="Toggle like"
                        className={cn(
                          "absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-full border backdrop-blur-md transition-opacity",
                          liked
                            ? "border-blue-400/50 bg-blue-500/30 text-blue-200 opacity-100"
                            : "border-white/15 bg-black/55 text-slate-300 opacity-0 group-hover:opacity-100"
                        )}
                      >
                        <Heart className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          await onSelectMedia(entry.path);
                          onClose();
                        }}
                        className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/90 via-black/65 to-transparent px-3 pb-2.5 pt-7 text-left"
                      >
                        <span className="truncate text-[11px] font-medium text-[#f1f5f9]">
                          {entry.label}
                        </span>
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-blue-500/80 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Check className="h-3 w-3" />
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function MediaLightboxModal({
  media,
  onClose,
}: {
  media: { label: string; path: string } | null;
  onClose: () => void;
}) {
  React.useEffect(() => {
    if (!media) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [media, onClose]);

  return (
    <AnimatePresence>
      {media && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6 backdrop-blur-lg"
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.95, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="relative max-h-[90vh] max-w-4xl overflow-hidden rounded-2xl border border-[rgba(148,179,224,0.22)] bg-[#0b1120] p-3 shadow-2xl"
          >
            <div className="mb-2.5 flex items-center justify-between px-2">
              <span className="text-xs font-semibold text-[#f1f5f9]">
                {media.label}
              </span>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/media?path=${encodeURIComponent(media.path)}`}
                  download
                  className="inline-flex items-center gap-1 rounded-lg border border-[rgba(148,179,224,0.18)] bg-[#050811] px-2.5 py-1 text-xs text-[#e2e8f0] hover:border-[rgba(147,197,253,0.45)]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </a>
                <button
                  type="button"
                  aria-label="Close full view"
                  onClick={onClose}
                  className="rounded-lg p-1 text-[#94a3b8] hover:text-[#f1f5f9]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/media?path=${encodeURIComponent(media.path)}`}
              alt={media.label}
              className="max-h-[78vh] w-auto rounded-xl object-contain"
            />
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
