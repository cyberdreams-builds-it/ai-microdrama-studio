"use client";

import * as React from "react";
import { motion } from "framer-motion";
import {
  ClipboardList,
  FileText,
  Film,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { ClipRow, EpisodeRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

interface LeftSidebarProps {
  episodes: EpisodeRow[];
  clips: ClipRow[];
  activeStage: StudioStage;
  activeEpisodeId: string | null;
  onSelectEpisode: (episodeId: string) => void;
  onCreateEpisode: () => Promise<void>;
  onJumpToStage: (stage: StudioStage) => void;
  onOpenContinuity: () => void;
}

export function LeftSidebar({
  episodes,
  clips,
  activeStage,
  activeEpisodeId,
  onSelectEpisode,
  onCreateEpisode,
  onJumpToStage,
  onOpenContinuity,
}: LeftSidebarProps) {
  const [collapsed, setCollapsed] = React.useState(false);

  const activeEpisode =
    episodes.find((e) => e.id === activeEpisodeId) ?? episodes[0] ?? null;

  return (
    <aside
      className={cn(
        "flex shrink-0 flex-col border-r border-[rgba(148,179,224,0.14)] bg-[#0b1120]/65 transition-[width] duration-200 [transition-timing-function:var(--ease-out)]",
        collapsed ? "w-14" : "w-52"
      )}
    >
      <div className="flex h-11 items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-3">
        {!collapsed && (
          <span className="text-[11px] font-medium text-[#94a3b8]">
            Navigator
          </span>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          className="rounded-md p-1 text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.45)] hover:text-[#f1f5f9]"
        >
          {collapsed ? (
            <PanelLeftOpen className="h-4 w-4" />
          ) : (
            <PanelLeftClose className="h-4 w-4" />
          )}
        </button>
      </div>

      {/* Main Body: ONLY Full Manuscript + Post-Generation Episodes */}
      <ScrollArea className="flex-1">
        <div className="p-2 space-y-5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.98 }}
            onClick={() => onJumpToStage(1)}
            title="Full Manuscript"
            className={cn(
              "flex w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors",
              activeStage === 1
                ? "border-[rgba(147,197,253,0.45)] bg-blue-500/12 text-[#f1f5f9]"
                : "border-transparent text-[#94a3b8] hover:bg-[rgba(24,39,72,0.35)] hover:text-[#f1f5f9]",
              collapsed && "justify-center px-0"
            )}
          >
            <FileText
              className={cn(
                "h-4 w-4 shrink-0",
                activeStage === 1 ? "text-blue-400" : "text-[#94a3b8]"
              )}
            />
            {!collapsed && <span className="truncate">Full Manuscript</span>}
          </motion.button>

          {/* Episodes List — Appears ONLY after episodes are generated */}
          {episodes.length > 0 && (
            <div className="space-y-1.5">
              {!collapsed && (
                <div className="flex items-center justify-between px-2">
                  <span className="text-[11px] font-medium text-[#94a3b8]">
                    Episodes
                  </span>
                  <button
                    type="button"
                    onClick={() => void onCreateEpisode()}
                    title="Add Episode"
                    className="rounded p-0.5 text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.45)] hover:text-[#f1f5f9]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="space-y-1">
                {episodes.map((ep) => {
                  const epClips = clips.filter((c) => c.episodeId === ep.id);
                  const totalSec = epClips.reduce(
                    (acc, c) => acc + (c.durationSec || 0),
                    0
                  );
                  const isSelected =
                    activeStage >= 3 && activeEpisode?.id === ep.id;

                  return (
                    <motion.button
                      key={ep.id}
                      type="button"
                      whileTap={{ scale: 0.98 }}
                      onClick={() => onSelectEpisode(ep.id)}
                      title={`Episode ${ep.episodeNumber}: ${ep.title}`}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                        isSelected
                          ? "border-[rgba(147,197,253,0.45)] bg-blue-500/12 text-[#f1f5f9]"
                          : "border-transparent text-[#94a3b8] hover:bg-[rgba(24,39,72,0.35)] hover:text-[#f1f5f9]",
                        collapsed && "justify-center px-0"
                      )}
                    >
                      <Film
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isSelected ? "text-blue-400" : "text-[#94a3b8]"
                        )}
                      />
                      {!collapsed && (
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="flex items-center justify-between gap-1 text-xs font-medium">
                            <span>Ep {ep.episodeNumber}</span>
                            <span className="font-mono text-[10px] tabular-nums text-[#94a3b8]">
                              {totalSec > 0 ? `${totalSec}s` : "60s"}
                            </span>
                          </span>
                          <span className="truncate text-[11px] opacity-80">
                            {ep.title}
                          </span>
                        </span>
                      )}
                    </motion.button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </ScrollArea>

      {/* Bottom-Pinned Sleek Collapsed Continuity Drawer Trigger */}
      <div className="mt-auto border-t border-[rgba(148,179,224,0.1)] p-2">
        <motion.button
          type="button"
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.97 }}
          onClick={onOpenContinuity}
          title="Open Continuity Ledger"
          className={cn(
            "flex w-full items-center gap-2.5 rounded-lg border border-[rgba(148,179,224,0.14)] bg-[#050811]/60 px-2.5 py-2 text-left text-xs font-medium text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.4)] hover:text-[#f1f5f9]",
            collapsed && "justify-center px-0"
          )}
        >
          <ClipboardList className="h-3.5 w-3.5 shrink-0 text-blue-400" />
          {!collapsed && <span className="truncate">Continuity</span>}
        </motion.button>
      </div>
    </aside>
  );
}
