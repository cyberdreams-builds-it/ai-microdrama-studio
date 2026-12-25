"use client";

import * as React from "react";
import {
  Bot,
  Camera,
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Lock,
  Send,
  Wand2,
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
import { OPENROUTER_MODELS } from "@/lib/pricing";
import { cn, formatUsd } from "@/lib/utils";
import type { StudioStage } from "@/types/studio";

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  content: string;
  liveApiUsed?: boolean;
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
  onOpenSpendDialog: () => void;
  onQuickPatchInsert: () => Promise<void>;
  onQuickExtractLastFrame: () => Promise<void>;
}

export function RightSidebar({
  project,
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
  onOpenSpendDialog,
  onQuickPatchInsert,
  onQuickExtractLastFrame,
}: RightSidebarProps) {
  const [input, setInput] = React.useState("");
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const bottomRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sendingChat]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || sendingChat) return;
    const text = input.trim();
    setInput("");
    await onSendMessage(text);
  };

  const generatedVaultCount =
    assets.filter((a) => Boolean(a.localFilePath)).length +
    clips.filter((c) => Boolean(c.localVideoPath)).length +
    audioTracks.filter((t) => Boolean(t.localFilePath)).length;

  return (
    <aside className="flex w-[336px] shrink-0 flex-col border-l border-border bg-card/70">
      {/* Co-Director Header & OpenRouter Model Picker */}
      <div className="border-b border-border p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Bot className="h-4 w-4 text-primary" />
            <span className="text-xs font-semibold tracking-tight">
              Co-Director Agent
            </span>
            <Badge variant="outline" className="text-[9px] px-1.5 py-0">
              Engine 1 v3.0
            </Badge>
          </div>
          <Badge variant={openrouterLive ? "emerald" : "secondary"} className="text-[10px]">
            {openrouterLive ? "OpenRouter Live" : "Local Engine"}
          </Badge>
        </div>

        <Select value={selectedModel} onValueChange={onSelectModel}>
          <SelectTrigger className="h-7 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Free Models ($0.00)</SelectLabel>
              {OPENROUTER_MODELS.filter((m) => m.tier === "free").map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectGroup>
              <SelectLabel>Flagship Reasoning Models</SelectLabel>
              {OPENROUTER_MODELS.filter((m) => m.tier === "paid").map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>

        {/* Ask before generating + Spend Cap Quick Strip */}
        <div className="flex items-center justify-between rounded-md border border-border bg-background/60 px-2.5 py-1.5 text-[11px]">
          <div className="flex items-center gap-2">
            <Switch
              checked={Boolean(settings.askBeforeGenerating)}
              onCheckedChange={onToggleAskBeforeGen}
            />
            <span className="text-muted-foreground">Ask before gen</span>
          </div>
          <button
            type="button"
            onClick={onOpenSpendDialog}
            className="font-mono text-[11px] font-medium text-primary hover:underline tabular-nums"
          >
            Cap: {formatUsd(settings.maxSessionSpendUsd)}
          </button>
        </div>
      </div>

      {/* Chat Messages Stream */}
      <ScrollArea className="flex-1">
        <div className="p-3 space-y-2.5">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={cn(
                "rounded-lg border px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap",
                msg.role === "user"
                  ? "ml-5 border-primary/35 bg-primary/10 text-foreground"
                  : "mr-2 border-border bg-background/80 text-foreground/95"
              )}
            >
              {msg.content}
            </div>
          ))}
          {sendingChat && (
            <div className="mr-4 flex items-center gap-2 rounded-lg border border-border bg-background/80 px-3 py-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              Co-Director is checking Engine 1 rules...
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Quick Actions Bar (Spec §6 Wireframe) */}
      <div className="border-t border-border bg-background/50 px-3 py-2 space-y-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Quick Actions
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[10px] justify-start"
            onClick={onQuickPatchInsert}
            title="Create a 4s I2V rescue Insert Clip"
          >
            <Wand2 className="h-3 w-3 text-amber-400" />
            Patch Insert
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[10px] justify-start"
            onClick={onQuickExtractLastFrame}
            title="Extract tack-sharp FFmpeg end-frame from latest rendered clip"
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
                <Download className="h-3 w-3 text-emerald-400" />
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

      {/* Collapsible + Assets Drawer (Cast | Locations | Props | Vault) */}
      <div className="border-t border-border bg-card">
        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2 text-xs font-semibold hover:bg-accent/50 transition-colors"
        >
          <span className="flex items-center gap-1.5">
            <FolderOpen className="h-3.5 w-3.5 text-primary" />+ Assets Drawer
            <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
              {assets.length} sheets · {generatedVaultCount} vault files
            </Badge>
          </span>
          {drawerOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-muted-foreground" />
          )}
        </button>

        {drawerOpen && (
          <div className="border-t border-border/70 px-3 pb-3 pt-1 max-h-56 overflow-y-auto">
            <Tabs defaultValue="cast">
              <TabsList className="w-full grid grid-cols-3 h-7">
                <TabsTrigger value="cast" className="text-[10px]">
                  Cast
                </TabsTrigger>
                <TabsTrigger value="sets" className="text-[10px]">
                  Sets &amp; Props
                </TabsTrigger>
                <TabsTrigger value="vault" className="text-[10px]">
                  Gen Vault
                </TabsTrigger>
              </TabsList>

              <TabsContent value="cast" className="space-y-1.5 pt-1">
                {assets
                  .filter((a) => a.type.startsWith("character"))
                  .map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between rounded border border-border bg-background/70 px-2 py-1 text-[11px]"
                    >
                      <span className="truncate">{a.label}</span>
                      {a.isLocked ? (
                        <Lock className="h-3 w-3 text-emerald-400 shrink-0" />
                      ) : (
                        <ImageIcon className="h-3 w-3 text-muted-foreground shrink-0" />
                      )}
                    </div>
                  ))}
              </TabsContent>

              <TabsContent value="sets" className="space-y-1.5 pt-1">
                {assets
                  .filter((a) => !a.type.startsWith("character"))
                  .map((a) => (
                    <div
                      key={a.id}
                      className="rounded border border-border bg-background/70 px-2 py-1 text-[11px]"
                    >
                      <div className="font-medium truncate">{a.label}</div>
                      {a.landmarkLeft && (
                        <div className="text-[10px] text-sky-300 truncate">
                          L: {a.landmarkLeft}
                        </div>
                      )}
                      {a.landmarkRight && (
                        <div className="text-[10px] text-amber-300 truncate">
                          R: {a.landmarkRight}
                        </div>
                      )}
                    </div>
                  ))}
              </TabsContent>

              <TabsContent value="vault" className="space-y-1.5 pt-1">
                {generatedVaultCount === 0 ? (
                  <div className="text-[11px] text-muted-foreground py-2 text-center">
                    No media downloaded to{" "}
                    <code>./storage/projects/{project?.id ?? "..."}</code> yet.
                  </div>
                ) : (
                  <>
                    {assets
                      .filter((a) => a.localFilePath)
                      .map((a) => (
                        <div
                          key={a.id}
                          className="text-[10px] font-mono truncate rounded bg-background/70 border border-border px-2 py-1 text-emerald-300"
                        >
                          [PNG] {a.localFilePath}
                        </div>
                      ))}
                    {clips
                      .filter((c) => c.localVideoPath)
                      .map((c) => (
                        <div
                          key={c.id}
                          className="text-[10px] font-mono truncate rounded bg-background/70 border border-border px-2 py-1 text-sky-300"
                        >
                          [MP4] {c.localVideoPath}
                        </div>
                      ))}
                    {audioTracks
                      .filter((t) => t.localFilePath)
                      .map((t) => (
                        <div
                          key={t.id}
                          className="text-[10px] font-mono truncate rounded bg-background/70 border border-border px-2 py-1 text-amber-300"
                        >
                          [AUD] {t.localFilePath}
                        </div>
                      ))}
                  </>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </div>

      {/* Chat Input Form */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-1.5 border-t border-border p-2.5 bg-card"
      >
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Direct Engine 1 (audit, rescue clip, OTS check)..."
          className="h-8 text-xs"
        />
        <Button
          type="submit"
          size="icon"
          className="h-8 w-8 shrink-0"
          disabled={sendingChat || !input.trim()}
        >
          <Send className="h-3.5 w-3.5" />
        </Button>
      </form>
    </aside>
  );
}
