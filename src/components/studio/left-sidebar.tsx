"use client";

import * as React from "react";
import {
  BookOpen,
  Check,
  Clock,
  Edit3,
  Film,
  Plus,
  Shield,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import type { ClipRow, EpisodeRow } from "@/db/schema";
import { cn } from "@/lib/utils";
import type {
  ContinuityCharacterEntry,
  ContinuityLedgerData,
  StudioStage,
} from "@/types/studio";

interface LeftSidebarProps {
  episodes: EpisodeRow[];
  clips: ClipRow[];
  activeEpisodeId: string | null;
  onSelectEpisode: (episodeId: string) => void;
  onCreateEpisode: () => Promise<void>;
  onUpdateLedger: (episodeId: string, ledger: ContinuityLedgerData) => Promise<void>;
  onJumpToStage: (stage: StudioStage) => void;
}

function parseLedger(raw: string | null): ContinuityLedgerData {
  if (!raw) {
    return { timeOfDay: "Night — Continuous", characters: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<ContinuityLedgerData>;
    return {
      timeOfDay: parsed.timeOfDay || "Continuous",
      characters: Array.isArray(parsed.characters) ? parsed.characters : [],
    };
  } catch {
    return { timeOfDay: "Continuous", characters: [] };
  }
}

export function LeftSidebar({
  episodes,
  clips,
  activeEpisodeId,
  onSelectEpisode,
  onCreateEpisode,
  onUpdateLedger,
  onJumpToStage,
}: LeftSidebarProps) {
  const activeEpisode =
    episodes.find((e) => e.id === activeEpisodeId) ?? episodes[0] ?? null;

  const [editingLedger, setEditingLedger] = React.useState(false);
  const [ledgerDraft, setLedgerDraft] = React.useState<ContinuityLedgerData>(
    () => parseLedger(activeEpisode?.continuityLedgerJson ?? null)
  );

  React.useEffect(() => {
    setLedgerDraft(parseLedger(activeEpisode?.continuityLedgerJson ?? null));
    setEditingLedger(false);
  }, [activeEpisode?.id, activeEpisode?.continuityLedgerJson]);

  const handleSaveLedger = async () => {
    if (!activeEpisode) return;
    await onUpdateLedger(activeEpisode.id, ledgerDraft);
    setEditingLedger(false);
  };

  const handleAddLedgerRow = () => {
    setLedgerDraft((prev) => ({
      ...prev,
      characters: [
        ...prev.characters,
        {
          name: "New Character",
          wardrobe: "Master sheet wardrobe",
          props: "None",
          state: "Baseline composure",
        },
      ],
    }));
    setEditingLedger(true);
  };

  const updateCharField = (
    index: number,
    field: keyof ContinuityCharacterEntry,
    value: string
  ) => {
    setLedgerDraft((prev) => {
      const next = [...prev.characters];
      next[index] = { ...next[index], [field]: value };
      return { ...prev, characters: next };
    });
  };

  return (
    <aside className="flex w-[256px] shrink-0 flex-col border-r border-border bg-card/60">
      <ScrollArea className="flex-1">
        <div className="p-3 space-y-4">
          {/* Full Script Shortcut & Episode List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Episodes
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px]"
                onClick={onCreateEpisode}
              >
                <Plus className="h-3 w-3" />
                Add Ep
              </Button>
            </div>

            <button
              type="button"
              onClick={() => onJumpToStage(1)}
              className="flex w-full items-center gap-2 rounded-md border border-border/70 bg-secondary/40 px-2.5 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <BookOpen className="h-3.5 w-3.5 text-primary shrink-0" />
              <span className="truncate">Full Manuscript & Audit</span>
            </button>

            <div className="space-y-1 pt-0.5">
              {episodes.map((ep) => {
                const epClips = clips.filter((c) => c.episodeId === ep.id);
                const totalSec = epClips.reduce(
                  (acc, c) => acc + (c.durationSec || 0),
                  0
                );
                const passedCount = epClips.filter(
                  (c) => c.status === "passed" || c.status === "upscaled"
                ).length;
                const isSelected = activeEpisode?.id === ep.id;

                return (
                  <button
                    key={ep.id}
                    type="button"
                    onClick={() => onSelectEpisode(ep.id)}
                    className={cn(
                      "group flex w-full flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-[background-color,border-color] duration-150",
                      isSelected
                        ? "border-primary/45 bg-primary/10 text-foreground"
                        : "border-transparent bg-background/40 text-muted-foreground hover:border-border hover:bg-accent/50 hover:text-foreground"
                    )}
                  >
                    <span className="flex w-full items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 text-xs font-semibold truncate">
                        <Film
                          className={cn(
                            "h-3.5 w-3.5 shrink-0",
                            isSelected ? "text-primary" : "text-muted-foreground"
                          )}
                        />
                        Ep {ep.episodeNumber}
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-muted-foreground">
                        {totalSec > 0 ? `${totalSec}s` : "~60s"}
                      </span>
                    </span>
                    <span className="block w-full text-[11px] truncate opacity-90">
                      {ep.title}
                    </span>
                    <span className="flex w-full items-center justify-between text-[10px] text-muted-foreground pt-0.5">
                      <span>{epClips.length} clips</span>
                      {epClips.length > 0 && (
                        <span className="text-emerald-400/90 tabular-nums">
                          {passedCount}/{epClips.length} passed
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <Separator />

          {/* Live Master Continuity Ledger */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5 text-primary" />
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Continuity Ledger
                </span>
              </div>
              {activeEpisode && (
                <div className="flex items-center gap-1">
                  {editingLedger ? (
                    <Button
                      variant="default"
                      size="sm"
                      className="h-6 px-2 text-[10px]"
                      onClick={handleSaveLedger}
                    >
                      <Check className="h-3 w-3" />
                      Save
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-1.5 text-[10px]"
                      onClick={() => setEditingLedger(true)}
                    >
                      <Edit3 className="h-3 w-3" />
                      Edit
                    </Button>
                  )}
                </div>
              )}
            </div>

            <p className="text-[10px] leading-relaxed text-muted-foreground">
              Actual accepted footage overrides the script. Track wardrobe,
              stains, hand-locked props &amp; knowledge state before every{" "}
              <code className="text-primary">CONT</code> clip.
            </p>

            {activeEpisode ? (
              <div className="space-y-2">
                {/* Time of Day / Lighting State */}
                <div className="rounded-md border border-border bg-background/70 p-2 space-y-1">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-muted-foreground">
                    <Clock className="h-3 w-3 text-amber-400" />
                    Scene Time &amp; Kelvin Light
                  </div>
                  {editingLedger ? (
                    <Input
                      value={ledgerDraft.timeOfDay}
                      onChange={(e) =>
                        setLedgerDraft((prev) => ({
                          ...prev,
                          timeOfDay: e.target.value,
                        }))
                      }
                      className="h-7 text-[11px]"
                    />
                  ) : (
                    <div className="text-[11px] text-foreground/90 leading-snug">
                      {ledgerDraft.timeOfDay}
                    </div>
                  )}
                </div>

                {/* Per-Character Continuity Cards */}
                {ledgerDraft.characters.map((char, idx) => (
                  <div
                    key={`${char.name}-${idx}`}
                    className="rounded-md border border-border bg-background/70 p-2.5 space-y-1.5"
                  >
                    {editingLedger ? (
                      <div className="space-y-1.5">
                        <Input
                          value={char.name}
                          onChange={(e) =>
                            updateCharField(idx, "name", e.target.value)
                          }
                          placeholder="Character"
                          className="h-6 text-[11px] font-semibold"
                        />
                        <Input
                          value={char.wardrobe}
                          onChange={(e) =>
                            updateCharField(idx, "wardrobe", e.target.value)
                          }
                          placeholder="Wardrobe / Hair / Stains"
                          className="h-6 text-[11px]"
                        />
                        <Input
                          value={char.props}
                          onChange={(e) =>
                            updateCharField(idx, "props", e.target.value)
                          }
                          placeholder="Carried Props & Hand Side"
                          className="h-6 text-[11px]"
                        />
                        <Input
                          value={char.state}
                          onChange={(e) =>
                            updateCharField(idx, "state", e.target.value)
                          }
                          placeholder="Emotional & Knowledge State"
                          className="h-6 text-[11px]"
                        />
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1 text-xs font-semibold text-foreground">
                            <UserCheck className="h-3 w-3 text-emerald-400" />
                            {char.name}
                          </span>
                          <Badge variant="outline" className="text-[9px] px-1 py-0">
                            Ep {activeEpisode.episodeNumber}
                          </Badge>
                        </div>
                        <div className="space-y-1 text-[11px] leading-snug">
                          <div>
                            <span className="text-muted-foreground">Look: </span>
                            <span className="text-foreground/90">
                              {char.wardrobe}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Props: </span>
                            <span className="text-sky-300/95">{char.props}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">State: </span>
                            <span className="text-amber-200/90">
                              {char.state}
                            </span>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ))}

                <Button
                  variant="outline"
                  size="sm"
                  className="w-full h-7 text-[11px]"
                  onClick={handleAddLedgerRow}
                >
                  <Plus className="h-3 w-3" />
                  Add Continuity Entry
                </Button>
              </div>
            ) : (
              <div className="text-xs text-muted-foreground">
                Select an episode to view continuity.
              </div>
            )}
          </div>
        </div>
      </ScrollArea>
    </aside>
  );
}
