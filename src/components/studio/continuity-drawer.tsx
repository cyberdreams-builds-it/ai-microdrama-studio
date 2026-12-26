"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Clock, Edit3, Plus, UserCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EpisodeRow } from "@/db/schema";
import type {
  ContinuityCharacterEntry,
  ContinuityLedgerData,
} from "@/types/studio";

interface ContinuityDrawerProps {
  open: boolean;
  onClose: () => void;
  episode: EpisodeRow | null;
  onSaveLedger: (
    episodeId: string,
    ledger: ContinuityLedgerData
  ) => Promise<void>;
}

function parseLedger(raw: string | null): ContinuityLedgerData {
  if (!raw) {
    return { timeOfDay: "Continuous", characters: [] };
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

export function ContinuityDrawer({
  open,
  onClose,
  episode,
  onSaveLedger,
}: ContinuityDrawerProps) {
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState<ContinuityLedgerData>(() =>
    parseLedger(episode?.continuityLedgerJson ?? null)
  );

  React.useEffect(() => {
    setDraft(parseLedger(episode?.continuityLedgerJson ?? null));
    setEditing(false);
  }, [episode?.id, episode?.continuityLedgerJson]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const updateCharField = (
    idx: number,
    field: keyof ContinuityCharacterEntry,
    value: string
  ) => {
    setDraft((prev) => {
      const next = [...prev.characters];
      next[idx] = { ...next[idx], [field]: value };
      return { ...prev, characters: next };
    });
  };

  const handleSave = async () => {
    if (!episode) return;
    await onSaveLedger(episode.id, draft);
    setEditing(false);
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
          className="fixed inset-0 z-50 flex justify-start bg-black/60 backdrop-blur-xs"
        >
          <motion.div
            initial={{ x: "-100%", opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "-100%", opacity: 0.6 }}
            transition={{
              type: "spring",
              stiffness: 340,
              damping: 32,
              mass: 0.85,
            }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-full w-full max-w-md flex-col border-r border-[rgba(148,179,224,0.2)] bg-[rgba(11,17,32,0.92)] shadow-2xl backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between border-b border-[rgba(148,179,224,0.14)] px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold text-[#f1f5f9]">
                  Continuity Ledger
                </h2>
                <p className="text-xs text-[#94a3b8]">
                  {episode
                    ? `Episode ${episode.episodeNumber} · ${episode.title}`
                    : "No active episode"}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {episode &&
                  (editing ? (
                    <Button size="sm" className="h-7" onClick={handleSave}>
                      <Check className="h-3.5 w-3.5" />
                      Save
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7"
                      onClick={() => setEditing(true)}
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  ))}
                <button
                  type="button"
                  aria-label="Close Continuity Ledger"
                  onClick={onClose}
                  className="rounded-md p-1 text-[#94a3b8] hover:bg-[rgba(24,39,72,0.45)] hover:text-[#f1f5f9]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <p className="text-xs leading-relaxed text-[#94a3b8]">
                Accepted footage overrides script prose. Track wardrobe,
                physical state, and hand-locked props before launching any{" "}
                <code className="font-mono text-blue-300">CONT</code> clip.
              </p>

              {episode ? (
                <>
                  <div className="rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/70 p-3.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#94a3b8]">
                      <Clock className="h-3.5 w-3.5 text-blue-400" />
                      Scene Time &amp; Kelvin White Balance
                    </div>
                    {editing ? (
                      <Input
                        value={draft.timeOfDay}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            timeOfDay: e.target.value,
                          }))
                        }
                      />
                    ) : (
                      <div className="text-xs text-[#f1f5f9]">
                        {draft.timeOfDay}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    {draft.characters.map((char, idx) => (
                      <div
                        key={`${char.name}-${idx}`}
                        className="rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/70 p-3.5 space-y-2"
                      >
                        {editing ? (
                          <div className="space-y-2">
                            <Input
                              value={char.name}
                              onChange={(e) =>
                                updateCharField(idx, "name", e.target.value)
                              }
                              placeholder="Character name"
                              className="font-semibold"
                            />
                            <Input
                              value={char.wardrobe}
                              onChange={(e) =>
                                updateCharField(idx, "wardrobe", e.target.value)
                              }
                              placeholder="Wardrobe & physical state"
                            />
                            <Input
                              value={char.props}
                              onChange={(e) =>
                                updateCharField(idx, "props", e.target.value)
                              }
                              placeholder="Carried props & hand side"
                            />
                            <Input
                              value={char.state}
                              onChange={(e) =>
                                updateCharField(idx, "state", e.target.value)
                              }
                              placeholder="Knowledge & emotional state"
                            />
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#f1f5f9]">
                                <UserCheck className="h-3.5 w-3.5 text-[#34d399]" />
                                {char.name}
                              </span>
                              <Badge variant="outline">
                                Ep {episode.episodeNumber}
                              </Badge>
                            </div>
                            <div className="space-y-1 text-xs leading-relaxed">
                              <div>
                                <span className="text-[#94a3b8]">
                                  Wardrobe:{" "}
                                </span>
                                <span className="text-[#e2e8f0]">
                                  {char.wardrobe}
                                </span>
                              </div>
                              <div>
                                <span className="text-[#94a3b8]">Props: </span>
                                <span className="text-blue-200">
                                  {char.props}
                                </span>
                              </div>
                              <div>
                                <span className="text-[#94a3b8]">State: </span>
                                <span className="text-[#cbd5e1]">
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
                      className="w-full"
                      onClick={() => {
                        setDraft((prev) => ({
                          ...prev,
                          characters: [
                            ...prev.characters,
                            {
                              name: "Lead Character",
                              wardrobe: "Master reference sheet look",
                              props: "None",
                              state: "Scene opening state",
                            },
                          ],
                        }));
                        setEditing(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add Character State
                    </Button>
                  </div>
                </>
              ) : (
                <div className="rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/50 p-4 text-xs text-[#94a3b8]">
                  Run Analyze Script on Stage 1 to generate episodes first.
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
