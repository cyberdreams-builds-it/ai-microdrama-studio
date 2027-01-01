"use client";

import * as React from "react";
import { motion } from "framer-motion";
import {
  Check,
  ClipboardList,
  FileText,
  Film,
  Loader2,
  MapPin,
  Merge,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scissors,
  User,
} from "lucide-react";
import { ScrollArea } from "@/components/ui/scroll-area";
import type { AssetRow, ClipRow, EpisodeRow, ProjectRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import { parseProjectMeta, type StudioStage } from "@/types/studio";

interface LeftSidebarProps {
  project: ProjectRow | null;
  assets: AssetRow[];
  episodes: EpisodeRow[];
  clips: ClipRow[];
  activeStage: StudioStage;
  activeEpisodeId: string | null;
  generatingAssetIds: string[];
  planningEpisodeIds?: string[];
  generatingClipIds?: string[];
  onSelectEpisode: (episodeId: string) => void;
  onCreateEpisode: () => Promise<void>;
  onSplitEpisode: (episodeId: string) => Promise<void>;
  onMergeEpisode: (episodeId: string) => Promise<void>;
  onJumpToStage: (stage: StudioStage) => void;
  onOpenContinuity: () => void;
}

export function LeftSidebar({
  project,
  assets,
  episodes,
  clips,
  activeStage,
  activeEpisodeId,
  generatingAssetIds,
  planningEpisodeIds = [],
  generatingClipIds = [],
  onSelectEpisode,
  onCreateEpisode,
  onSplitEpisode,
  onMergeEpisode,
  onJumpToStage,
  onOpenContinuity,
}: LeftSidebarProps) {
  const [collapsed, setCollapsed] = React.useState(false);

  const activeEpisode =
    episodes.find((e) => e.id === activeEpisodeId) ?? episodes[0] ?? null;

  const projectMeta = React.useMemo(
    () => parseProjectMeta(project?.paletteJson),
    [project?.paletteJson]
  );

  const primaryAssets = React.useMemo(
    () =>
      assets
        .filter(
          (a) =>
            a.type !== "character_variant" &&
            !projectMeta.assetMeta?.[a.id]?.parentAssetId
        )
        .sort((a, b) => {
          const prioDiff = (a.riskPriority ?? 50) - (b.riskPriority ?? 50);
          if (prioDiff !== 0) return prioDiff;
          const rankA = projectMeta.assetMeta?.[a.id]?.screenTimeRank ?? 999;
          const rankB = projectMeta.assetMeta?.[b.id]?.screenTimeRank ?? 999;
          if (rankA !== rankB) return rankA - rankB;
          return a.id.localeCompare(b.id);
        }),
    [assets, projectMeta.assetMeta]
  );

  const characters = primaryAssets.filter(
    (a) => a.type === "character_sheet" || a.type === "animal_sheet"
  );
  const locations = primaryAssets.filter((a) => a.type === "location_plate");
  const props = primaryAssets.filter((a) => a.type === "prop_sheet");

  const scrollToAsset = (assetId: string) => {
    const el = document.getElementById(`asset-card-${assetId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <aside
      className={cn(
        "flex shrink-0 flex-col border-r border-[rgba(148,179,224,0.14)] bg-[#0b1120]/65 transition-[width] duration-200 [transition-timing-function:var(--ease-out)]",
        collapsed ? "w-14" : activeStage === 3 ? "w-[220px]" : "w-56"
      )}
    >
      <div className="flex h-11 items-center justify-between border-b border-[rgba(148,179,224,0.1)] px-3">
        {!collapsed && (
          <span className="text-[11px] font-medium text-[#94a3b8]">
            {activeStage === 2
              ? "Visual Bible"
              : activeStage === 3
                ? "All episodes"
                : "Navigator"}
          </span>
        )}
        <div className="flex items-center gap-1">
          {!collapsed && activeStage === 3 && (
            <button
              type="button"
              onClick={() => void onCreateEpisode()}
              title="Add Episode"
              className="rounded-md p-1 text-[#94a3b8] transition-colors hover:bg-[rgba(24,39,72,0.45)] hover:text-[#f1f5f9]"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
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
      </div>

      <ScrollArea className="flex-1">
        {activeStage === 2 ? (
          /* Stage 2 Tree: Grouped Characters (with Circular Face Avatars / Spinners), Locations, Props */
          <div className="p-2 space-y-5">
            {characters.length > 0 && (
              <div className="space-y-1">
                {!collapsed && (
                  <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Characters ({characters.length})
                  </div>
                )}
                {characters.map((c) => {
                  const m = projectMeta.assetMeta?.[c.id];
                  const avatarSrc = m?.lockedFacePath || c.localFilePath;
                  const spinning = generatingAssetIds.includes(c.id);

                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => scrollToAsset(c.id)}
                      title={c.label}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs text-[#cbd5e1] transition-colors hover:bg-[rgba(24,39,72,0.4)] hover:text-[#f1f5f9]",
                        collapsed && "justify-center px-0"
                      )}
                    >
                      <span className="relative flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[rgba(148,179,224,0.25)] bg-[#050811]">
                        {spinning ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
                        ) : avatarSrc ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media?path=${encodeURIComponent(avatarSrc)}`}
                            alt={c.label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <User className="h-3 w-3 text-[#94a3b8]" />
                        )}
                      </span>
                      {!collapsed && (
                        <span className="flex flex-1 items-center justify-between gap-1 truncate">
                          <span className="truncate">{c.label}</span>
                          {c.localFilePath && !spinning && (
                            <Check className="h-3 w-3 shrink-0 text-[#34d399]" />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {locations.length > 0 && (
              <div className="space-y-1">
                {!collapsed && (
                  <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Locations ({locations.length})
                  </div>
                )}
                {locations.map((loc) => {
                  const spinning = generatingAssetIds.includes(loc.id);
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => scrollToAsset(loc.id)}
                      title={loc.label}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs text-[#cbd5e1] transition-colors hover:bg-[rgba(24,39,72,0.4)] hover:text-[#f1f5f9]",
                        collapsed && "justify-center px-0"
                      )}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[rgba(148,179,224,0.2)] bg-[#050811]">
                        {spinning ? (
                          <Loader2 className="h-3 w-3 animate-spin text-blue-400" />
                        ) : loc.localFilePath ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media?path=${encodeURIComponent(loc.localFilePath)}`}
                            alt={loc.label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <MapPin className="h-3 w-3 text-sky-300" />
                        )}
                      </span>
                      {!collapsed && (
                        <span className="flex flex-1 items-center justify-between gap-1 truncate">
                          <span className="truncate">{loc.label}</span>
                          {loc.localFilePath && !spinning && (
                            <Check className="h-3 w-3 shrink-0 text-[#34d399]" />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {props.length > 0 && (
              <div className="space-y-1">
                {!collapsed && (
                  <div className="px-2 text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
                    Props ({props.length})
                  </div>
                )}
                {props.map((p) => {
                  const spinning = generatingAssetIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => scrollToAsset(p.id)}
                      title={p.label}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs text-[#cbd5e1] transition-colors hover:bg-[rgba(24,39,72,0.4)] hover:text-[#f1f5f9]",
                        collapsed && "justify-center px-0"
                      )}
                    >
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[rgba(148,179,224,0.2)] bg-[#050811]">
                        {spinning ? (
                          <Loader2 className="h-3 w-3 animate-spin text-blue-400" />
                        ) : p.localFilePath ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={`/api/media?path=${encodeURIComponent(p.localFilePath)}`}
                            alt={p.label}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Package className="h-3 w-3 text-[#94a3b8]" />
                        )}
                      </span>
                      {!collapsed && (
                        <span className="flex flex-1 items-center justify-between gap-1 truncate">
                          <span className="truncate">{p.label}</span>
                          {p.localFilePath && !spinning && (
                            <Check className="h-3 w-3 shrink-0 text-[#34d399]" />
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {primaryAssets.length === 0 && !collapsed && (
              <p className="px-2.5 py-4 text-xs text-[#94a3b8]">
                No cast or location assets yet.
              </p>
            )}
          </div>
        ) : (
          /* Stage 1 / 3 / 4 Navigator: Full Manuscript + Episodes */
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
                  {episodes.map((ep, idx) => {
                    const epClips = clips.filter((c) => c.episodeId === ep.id);
                    const readyCount = epClips.filter(
                      (c) =>
                        c.status === "passed" ||
                        c.status === "upscaled" ||
                        Boolean(c.localVideoPath)
                    ).length;
                    const isPlanning =
                      planningEpisodeIds.includes(ep.id) ||
                      ep.planStatus === "splitting" ||
                      ep.planStatus === "writing_prompts";
                    const isGenerating = epClips.some(
                      (c) =>
                        generatingClipIds.includes(c.id) ||
                        c.status === "generating"
                    );
                    const totalSec = epClips.reduce(
                      (acc, c) => acc + (c.durationSec || 0),
                      0
                    );
                    const isSelected =
                      activeStage >= 3 && activeEpisode?.id === ep.id;
                    const canMerge = idx < episodes.length - 1;

                    return (
                      <div key={ep.id} className="group relative">
                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.98 }}
                          onClick={() => {
                            onSelectEpisode(ep.id);
                            const el = document.getElementById(
                              `episode-card-${ep.id}`
                            );
                            el?.scrollIntoView({
                              behavior: "smooth",
                              block: "start",
                            });
                          }}
                          title={`Episode ${ep.episodeNumber}: ${ep.title}`}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors",
                            isSelected
                              ? "border-[rgba(147,197,253,0.45)] bg-blue-500/12 text-[#f1f5f9]"
                              : "border-transparent text-[#94a3b8] hover:bg-[rgba(24,39,72,0.35)] hover:text-[#f1f5f9]",
                            collapsed && "justify-center px-0"
                          )}
                        >
                          {isPlanning || isGenerating ? (
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
                          ) : (
                            <Film
                              className={cn(
                                "h-3.5 w-3.5 shrink-0",
                                isSelected ? "text-blue-400" : "text-[#94a3b8]"
                              )}
                            />
                          )}
                          {!collapsed && (
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="flex items-center justify-between gap-1 text-xs font-medium">
                                <span>Episode {ep.episodeNumber}</span>
                                <span
                                  className={cn(
                                    "font-mono text-[10px] tabular-nums transition-opacity",
                                    readyCount > 0 &&
                                      readyCount === epClips.length
                                      ? "text-emerald-400"
                                      : "text-[#94a3b8]",
                                    activeStage !== 3 &&
                                      "group-hover:opacity-0"
                                  )}
                                >
                                  {activeStage === 3
                                    ? `${readyCount}/${epClips.length}`
                                    : totalSec > 0
                                      ? `${totalSec}s`
                                      : "60s"}
                                </span>
                              </span>
                              <span className="truncate text-[11px] opacity-80">
                                {ep.title}
                              </span>
                            </span>
                          )}
                        </motion.button>

                        {!collapsed && activeStage !== 3 && (
                          <div className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onSplitEpisode(ep.id);
                              }}
                              title="Split episode into two"
                              className="inline-flex items-center gap-0.5 rounded border border-[rgba(148,179,224,0.25)] bg-[#0b1120] px-1.5 py-0.5 text-[9px] font-medium text-blue-200 hover:border-blue-400/60 hover:text-white"
                            >
                              <Scissors className="h-2.5 w-2.5" />
                              Split
                            </button>
                            {canMerge && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onMergeEpisode(ep.id);
                                }}
                                title="Merge with next episode"
                                className="inline-flex items-center gap-0.5 rounded border border-[rgba(148,179,224,0.25)] bg-[#0b1120] px-1.5 py-0.5 text-[9px] font-medium text-blue-200 hover:border-blue-400/60 hover:text-white"
                              >
                                <Merge className="h-2.5 w-2.5" />
                                Merge
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </ScrollArea>

      {/* Bottom-Pinned Collapsed Continuity Drawer Trigger */}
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
