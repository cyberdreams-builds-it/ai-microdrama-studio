"use client";

import * as React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Download,
  Heart,
  Image as ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  Send,
  Wand2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  AssetRow,
  AudioTrackRow,
  ClipRow,
  EpisodeRow,
  ProjectRow,
  StudioSettingsRow,
} from "@/db/schema";
import {
  DEFAULT_OPENROUTER_MODELS,
  type OpenRouterModelOption,
} from "@/lib/pricing";
import { cn } from "@/lib/utils";
import {
  type AnalysisChecklistSummary,
  type CoDirectorAttachment,
  parseProjectMeta,
  type StudioStage,
} from "@/types/studio";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  liveApiUsed?: boolean;
}

export interface LiveChecklistProgress {
  running: boolean;
  stepIndex: number; // 0 = reading, 1 = splitting episodes, 2 = extracting entities, 3 = done
  summary: AnalysisChecklistSummary | null;
}

interface RightSidebarProps {
  project: ProjectRow | null;
  activeStage: StudioStage;
  episode: EpisodeRow | null;
  assets: AssetRow[];
  clips: ClipRow[];
  audioTracks: AudioTrackRow[];
  settings: StudioSettingsRow;
  openrouterLive: boolean;
  messages: ChatTurn[];
  sendingChat: boolean;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  onSendMessage: (text: string) => Promise<void>;
  onToggleAskBeforeGen: (checked: boolean) => Promise<void>;
  checklistProgress: LiveChecklistProgress;
  attachedAsset: CoDirectorAttachment | null;
  onClearAttachedAsset: () => void;
  onQuickPatchInsert: () => Promise<void>;
  onQuickExtractLastFrame: () => Promise<void>;
}

export function RightSidebar({
  project,
  activeStage,
  episode,
  assets,
  clips,
  audioTracks,
  settings,
  openrouterLive,
  messages,
  sendingChat,
  selectedModel,
  onSelectModel,
  onSendMessage,
  onToggleAskBeforeGen,
  checklistProgress,
  attachedAsset,
  onClearAttachedAsset,
  onQuickPatchInsert,
  onQuickExtractLastFrame,
}: RightSidebarProps) {
  const [input, setInput] = React.useState("");
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [modelOptions, setModelOptions] = React.useState<
    OpenRouterModelOption[]
  >(DEFAULT_OPENROUTER_MODELS);
  const [likedIds, setLikedIds] = React.useState<string[]>([]);
  const bottomRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    let active = true;
    fetch("/api/openrouter/models")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { models?: OpenRouterModelOption[] } | null) => {
        if (active && data?.models && data.models.length > 0) {
          setModelOptions(data.models);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sendingChat]);

  React.useEffect(() => {
    if (attachedAsset) {
      inputRef.current?.focus();
    }
  }, [attachedAsset]);

  const projectMeta = React.useMemo(
    () => parseProjectMeta(project?.paletteJson),
    [project?.paletteJson]
  );

  const toggleLiked = (id: string) => {
    setLikedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sendingChat) return;
    const prefix = attachedAsset
      ? `[Attached Asset: ${attachedAsset.label} (${attachedAsset.path})]\n`
      : "";
    const text = `${prefix}${input.trim()}`;
    setInput("");
    onClearAttachedAsset();
    await onSendMessage(text);
  };

  const autoModels = modelOptions.filter(
    (m) => m.id === "openrouter/auto" || m.id === "openrouter/free"
  );
  const freeModels = modelOptions.filter(
    (m) =>
      m.tier === "free" &&
      m.id !== "openrouter/auto" &&
      m.id !== "openrouter/free"
  );
  const paidModels = modelOptions.filter(
    (m) =>
      m.tier === "paid" &&
      m.id !== "openrouter/auto" &&
      m.id !== "openrouter/free"
  );

  const generatedItems = [
    ...assets
      .filter((a) => a.localFilePath)
      .map((a) => ({
        id: a.id,
        label: a.label,
        path: a.localFilePath!,
        kind: "PNG",
      })),
    ...clips
      .filter((c) => c.localVideoPath)
      .map((c) => ({
        id: c.id,
        label: `Clip ${c.sceneCode}`,
        path: c.localVideoPath!,
        kind: "MP4",
      })),
    ...audioTracks
      .filter((t) => t.localFilePath)
      .map((t) => ({
        id: t.id,
        label: t.title,
        path: t.localFilePath!,
        kind: "AUD",
      })),
  ];

  const uploadsList = projectMeta.uploads ?? [];

  const likedItems = [
    ...assets
      .filter((a) => likedIds.includes(a.id))
      .map((a) => ({ id: a.id, label: a.label })),
    ...generatedItems
      .filter(
        (g) => likedIds.includes(g.id) && !assets.some((a) => a.id === g.id)
      )
      .map((g) => ({ id: g.id, label: g.label })),
  ];

  const summary = checklistProgress.summary ?? projectMeta.checklist ?? null;
  const showChecklist = checklistProgress.running || Boolean(summary);

  return (
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-[rgba(148,179,224,0.14)] bg-[#0b1120]/80">
      {/* Header + Dynamic OpenRouter Model Picker */}
      <div className="border-b border-[rgba(148,179,224,0.12)] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold tracking-tight text-[#f1f5f9]">
            Co-Director
          </span>
          <Badge variant={openrouterLive ? "emerald" : "outline"}>
            {openrouterLive ? "OpenRouter Live" : "Local Engine"}
          </Badge>
        </div>

        <Select value={selectedModel} onValueChange={onSelectModel}>
          <SelectTrigger className="h-8 text-xs">
            <SelectValue placeholder="Select OpenRouter Model" />
          </SelectTrigger>
          <SelectContent>
            {autoModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>Automatic Routers</SelectLabel>
                {autoModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {freeModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>Free Models</SelectLabel>
                {freeModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
            {paidModels.length > 0 && (
              <SelectGroup>
                <SelectLabel>Flagship Reasoning</SelectLabel>
                {paidModels.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            )}
          </SelectContent>
        </Select>

        <div className="flex items-center justify-between pt-0.5 text-[11px] text-[#94a3b8]">
          <span>Ask before generating</span>
          <Switch
            checked={Boolean(settings.askBeforeGenerating)}
            onCheckedChange={onToggleAskBeforeGen}
          />
        </div>
      </div>

      {/* Live Step-by-Step Analysis / Build Progress Checklist */}
      {showChecklist && (
        <div className="border-b border-[rgba(148,179,224,0.12)] bg-[#050811]/55 px-3.5 py-3 space-y-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#94a3b8]">
            Analysis Checklist
          </div>

          <ChecklistRow
            done={
              !checklistProgress.running || checklistProgress.stepIndex >= 1
            }
            active={
              checklistProgress.running && checklistProgress.stepIndex === 0
            }
            text="Read the script"
          />

          <ChecklistRow
            done={
              (!checklistProgress.running && Boolean(summary)) ||
              checklistProgress.stepIndex >= 2
            }
            active={
              checklistProgress.running && checklistProgress.stepIndex === 1
            }
            text={
              summary
                ? `Split into ${summary.episodeCount} episode${summary.episodeCount === 1 ? "" : "s"}`
                : "Splitting into episodes"
            }
          />

          <ChecklistRow
            done={!checklistProgress.running && Boolean(summary)}
            active={
              checklistProgress.running && checklistProgress.stepIndex >= 2
            }
            text={
              summary
                ? `Found: ${summary.characterCount} characters, ${summary.locationCount} locations, ${summary.propCount} props`
                : "Extracting characters, locations & props"
            }
          />
        </div>
      )}

      {/* Chat Stream */}
      <ScrollArea className="flex-1">
        <div className="p-3.5 space-y-2.5">
          {messages.map((msg) => (
            <motion.div
              key={msg.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.16 }}
              className={cn(
                "rounded-xl border px-3 py-2.5 text-xs leading-relaxed whitespace-pre-wrap",
                msg.role === "user"
                  ? "ml-6 border-[rgba(147,197,253,0.35)] bg-blue-500/12 text-[#f1f5f9]"
                  : "mr-2 border-[rgba(148,179,224,0.12)] bg-[#050811]/75 text-[#cbd5e1]"
              )}
            >
              {msg.content}
            </motion.div>
          ))}
          {sendingChat && (
            <div className="mr-4 flex items-center gap-2 rounded-xl border border-[rgba(148,179,224,0.12)] bg-[#050811]/75 px-3 py-2.5 text-xs text-[#94a3b8]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-400" />
              Thinking...
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Strict Stage Gating: Quick Actions render ONLY on Stage 3 (Episodes) */}
      <AnimatePresence initial={false}>
        {activeStage === 3 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.18 }}
            className="overflow-hidden border-t border-[rgba(148,179,224,0.12)] bg-[#050811]/45"
          >
            <div className="px-3.5 py-2.5 space-y-1.5">
              <div className="text-[10px] font-medium text-[#94a3b8]">
                Episode Shot Tools
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[10px] justify-start"
                  onClick={onQuickPatchInsert}
                >
                  <Wand2 className="h-3 w-3 text-blue-400" />
                  Patch Insert
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[10px] justify-start"
                  onClick={onQuickExtractLastFrame}
                >
                  <Camera className="h-3 w-3 text-sky-400" />
                  Last Frame
                </Button>
                {episode ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[10px] justify-start"
                    asChild
                  >
                    <a
                      href={`/api/shotlist?episodeId=${encodeURIComponent(episode.id)}`}
                      download
                    >
                      <Download className="h-3 w-3 text-[#34d399]" />
                      shotlist.html
                    </a>
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[10px]"
                    disabled
                  >
                    shotlist.html
                  </Button>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* + Assets Drawer (Cast | Uploads | Generations | Liked) */}
      <div className="border-t border-[rgba(148,179,224,0.12)] bg-[#0b1120]">
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-medium text-[#cbd5e1] transition-colors hover:bg-[rgba(24,39,72,0.35)] hover:text-[#f1f5f9]"
        >
          <span className="flex items-center gap-1.5">
            <Plus className="h-3.5 w-3.5 text-blue-400" />
            <span>Assets Drawer</span>
          </span>
          {drawerOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#94a3b8]" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-[#94a3b8]" />
          )}
        </button>

        <AnimatePresence initial={false}>
          {drawerOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{
                type: "spring",
                stiffness: 340,
                damping: 32,
                mass: 0.85,
              }}
              className="overflow-hidden border-t border-[rgba(148,179,224,0.1)] bg-[rgba(11,17,32,0.92)] backdrop-blur-xl"
            >
              <div className="max-h-56 overflow-y-auto px-3.5 pb-3 pt-2">
                <Tabs defaultValue="cast">
                  <TabsList className="grid h-7 w-full grid-cols-4 bg-[#050811]">
                    <TabsTrigger value="cast" className="text-[10px]">
                      Cast
                    </TabsTrigger>
                    <TabsTrigger value="uploads" className="text-[10px]">
                      Uploads
                    </TabsTrigger>
                    <TabsTrigger value="generations" className="text-[10px]">
                      Generations
                    </TabsTrigger>
                    <TabsTrigger value="liked" className="text-[10px]">
                      Liked
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="cast" className="space-y-1.5 pt-2">
                    {assets.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-[#94a3b8]">
                        No cast or set sheets added yet.
                      </p>
                    ) : (
                      assets.map((a) => (
                        <div
                          key={a.id}
                          className="flex items-center justify-between rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/70 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="truncate text-[#e2e8f0]">
                            {a.label}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {a.isLocked ? (
                              <Lock className="h-3 w-3 text-[#34d399]" />
                            ) : (
                              <ImageIcon className="h-3 w-3 text-[#94a3b8]" />
                            )}
                            <button
                              type="button"
                              onClick={() => toggleLiked(a.id)}
                              className={cn(
                                "text-[#94a3b8] hover:text-blue-300",
                                likedIds.includes(a.id) && "text-blue-400"
                              )}
                            >
                              <Heart className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      ))
                    )}
                  </TabsContent>

                  <TabsContent value="uploads" className="space-y-1.5 pt-2">
                    {uploadsList.length === 0 && !project?.sourceText ? (
                      <p className="py-3 text-center text-[11px] text-[#94a3b8]">
                        No uploaded files yet.
                      </p>
                    ) : (
                      <>
                        {project?.sourceText && (
                          <div className="rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/70 px-2.5 py-1.5 text-[11px] text-[#cbd5e1]">
                            <span className="font-medium text-[#f1f5f9]">
                              {project.title} (Script)
                            </span>
                          </div>
                        )}
                        {uploadsList.map((u) => (
                          <div
                            key={u.id}
                            className="rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/70 px-2.5 py-1.5 text-[11px] text-[#e2e8f0] truncate"
                          >
                            {u.label}
                          </div>
                        ))}
                      </>
                    )}
                  </TabsContent>

                  <TabsContent value="generations" className="space-y-1.5 pt-2">
                    {generatedItems.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-[#94a3b8]">
                        No media rendered to local vault yet.
                      </p>
                    ) : (
                      generatedItems.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/70 px-2.5 py-1.5 text-[11px]"
                        >
                          <span className="truncate text-[#e2e8f0]">
                            <span className="mr-1.5 font-mono text-[10px] text-blue-300">
                              [{item.kind}]
                            </span>
                            {item.label}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleLiked(item.id)}
                            className={cn(
                              "text-[#94a3b8] hover:text-blue-300 shrink-0",
                              likedIds.includes(item.id) && "text-blue-400"
                            )}
                          >
                            <Heart className="h-3 w-3" />
                          </button>
                        </div>
                      ))
                    )}
                  </TabsContent>

                  <TabsContent value="liked" className="space-y-1.5 pt-2">
                    {likedItems.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-[#94a3b8]">
                        Click the heart icon on any asset or generation to pin
                        it here.
                      </p>
                    ) : (
                      likedItems.map((item) => (
                        <div
                          key={item.id}
                          className="rounded-lg border border-[rgba(147,197,253,0.3)] bg-blue-500/10 px-2.5 py-1.5 text-[11px] text-[#f1f5f9]"
                        >
                          {item.label}
                        </div>
                      ))
                    )}
                  </TabsContent>
                </Tabs>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Attached Asset Pill from `Edit with Co-Director` */}
      {attachedAsset && (
        <div className="flex items-center justify-between gap-2 border-t border-[rgba(147,197,253,0.3)] bg-blue-500/10 px-3 py-1.5 text-[11px] text-blue-100">
          <span className="flex items-center gap-1.5 truncate">
            <Paperclip className="h-3 w-3 shrink-0 text-blue-300" />
            <span className="truncate">{attachedAsset.label}</span>
          </span>
          <button
            type="button"
            onClick={onClearAttachedAsset}
            className="text-blue-200 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Chat Input */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-[rgba(148,179,224,0.12)] bg-[#0b1120] p-2.5"
      >
        <Input
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={
            attachedAsset
              ? `Describe edit for ${attachedAsset.label}...`
              : "Message Co-Director..."
          }
          className="h-8 text-xs"
        />
        <motion.button
          type="submit"
          whileHover={{ y: -1 }}
          whileTap={{ scale: 0.96 }}
          disabled={sendingChat || !input.trim()}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#e2e8f0] text-[#050811] transition-colors hover:bg-white disabled:opacity-45"
        >
          <Send className="h-3.5 w-3.5" />
        </motion.button>
      </form>
    </aside>
  );
}

function ChecklistRow({
  done,
  active,
  text,
}: {
  done: boolean;
  active: boolean;
  text: string;
}) {
  return (
    <div className="flex items-center gap-2 text-xs">
      {active ? (
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-400" />
      ) : done ? (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#34d399]" />
      ) : (
        <Circle className="h-3.5 w-3.5 shrink-0 text-[#94a3b8]/45" />
      )}
      <span
        className={cn(
          "truncate",
          done
            ? "text-[#e2e8f0]"
            : active
              ? "font-medium text-blue-200"
              : "text-[#94a3b8]"
        )}
      >
        {text}
      </span>
    </div>
  );
}
