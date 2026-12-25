"use client";

import * as React from "react";
import {
  Clapperboard,
  Film,
  FolderPlus,
  Layers,
  RotateCcw,
  Scissors,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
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
import {
  ALL_ASPECT_RATIOS,
  type AspectRatio,
  type QueueTier,
  VIDEO_MODELS,
  type VideoModelId,
} from "@/lib/adapters/types";
import { cn, formatUsd } from "@/lib/utils";
import type {
  ApiKeysStatus,
  StudioSnapshot,
  StudioStage,
} from "@/types/studio";

interface TopBarProps {
  snapshot: StudioSnapshot;
  activeStage: StudioStage;
  onStageChange: (stage: StudioStage) => void;
  onSwitchProject: (projectId: string) => void;
  onCreateProject: (title: string) => Promise<void>;
  onUpdateProjectDefaults: (patch: {
    title?: string;
    defaultAspectRatio?: AspectRatio;
    defaultVideoModel?: VideoModelId;
  }) => Promise<void>;
  onUpdateSettings: (patch: {
    maxSessionSpendUsd?: number;
    resetSessionSpend?: boolean;
    defaultQueueTier?: QueueTier;
    askBeforeGenerating?: boolean;
  }) => Promise<void>;
  spendDialogOpen: boolean;
  setSpendDialogOpen: (open: boolean) => void;
}

const STAGES: {
  id: StudioStage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 1, label: "Script", icon: ScrollText },
  { id: 2, label: "Cast & Sets", icon: Users },
  { id: 3, label: "Episodes", icon: Film },
  { id: 4, label: "Edit", icon: Scissors },
];

export function TopBar({
  snapshot,
  activeStage,
  onStageChange,
  onSwitchProject,
  onCreateProject,
  onUpdateProjectDefaults,
  onUpdateSettings,
  spendDialogOpen,
  setSpendDialogOpen,
}: TopBarProps) {
  const { activeProject, settings, apiKeysConfigured } = snapshot;
  const [newProjOpen, setNewProjOpen] = React.useState(false);
  const [newProjTitle, setNewProjTitle] = React.useState("");
  const [capInput, setCapInput] = React.useState(
    settings.maxSessionSpendUsd.toFixed(2)
  );

  React.useEffect(() => {
    setCapInput(settings.maxSessionSpendUsd.toFixed(2));
  }, [settings.maxSessionSpendUsd]);

  const spendRatio =
    settings.maxSessionSpendUsd > 0
      ? Math.min(
          1,
          settings.currentSessionSpendUsd / settings.maxSessionSpendUsd
        )
      : 1;

  const isNearCap = spendRatio >= 0.8;
  const isAtCap =
    settings.currentSessionSpendUsd >= settings.maxSessionSpendUsd;

  const handleSaveCap = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(capInput);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      await onUpdateSettings({ maxSessionSpendUsd: parsed });
      setSpendDialogOpen(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjTitle.trim()) return;
    await onCreateProject(newProjTitle.trim());
    setNewProjTitle("");
    setNewProjOpen(false);
  };

  return (
    <header className="flex min-h-14 flex-wrap shrink-0 items-center justify-between gap-2.5 border-b border-border bg-card/95 px-3.5 py-1.5 backdrop-blur-sm">
      {/* Left: Studio Identity & Project Selector */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/15 border border-primary/30 text-primary">
          <Clapperboard className="h-4 w-4" />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground leading-none">
            AI Microdrama Studio
          </span>
          <div className="flex items-center gap-1.5 mt-0.5">
            {snapshot.projects.length > 0 && activeProject ? (
              <Select
                value={activeProject.id}
                onValueChange={onSwitchProject}
              >
                <SelectTrigger className="h-6 border-none bg-transparent px-1 py-0 text-sm font-semibold shadow-none hover:bg-accent/60 w-auto max-w-[190px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>Local Projects</SelectLabel>
                    {snapshot.projects.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.title}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            ) : (
              <span className="text-sm font-semibold">No Project</span>
            )}

            <Dialog open={newProjOpen} onOpenChange={setNewProjOpen}>
              <DialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-6 w-6 text-muted-foreground hover:text-foreground"
                  title="New Microdrama Project"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-md">
                <DialogHeader>
                  <DialogTitle>New Microdrama Project</DialogTitle>
                  <DialogDescription>
                    Creates an Engine 1 v3.0 Literary-to-Microdrama workspace in
                    local SQLite (`./data/studio.db`).
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleCreateProject} className="space-y-3 pt-1">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium">Series Title</label>
                    <Input
                      placeholder="e.g., The Geneva Clause"
                      value={newProjTitle}
                      onChange={(e) => setNewProjTitle(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setNewProjOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button type="submit">Create Project</Button>
                  </div>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      </div>

      {/* Center: 4-Stage Directing Stepper */}
      <nav
        aria-label="Production stages"
        className="flex items-center rounded-lg border border-border bg-background/80 p-1 gap-1"
      >
        {STAGES.map((stage, idx) => {
          const Icon = stage.icon;
          const isActive = activeStage === stage.id;
          return (
            <React.Fragment key={stage.id}>
              <button
                type="button"
                onClick={() => onStageChange(stage.id)}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-[transform,background-color,color,box-shadow] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.97]",
                  isActive
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                )}
              >
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold tabular-nums",
                    isActive
                      ? "bg-black/25 text-primary-foreground"
                      : "bg-secondary text-muted-foreground"
                  )}
                >
                  {stage.id}
                </span>
                <Icon className="h-3.5 w-3.5 hidden xl:inline-block" />
                <span>{stage.label}</span>
              </button>
              {idx < STAGES.length - 1 && (
                <span className="text-[10px] text-muted-foreground/40 select-none px-0.5">
                  →
                </span>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Right: 11-Aspect-Ratio Selector, Video Model + Queue Tier, Live Spend Cap */}
      <div className="flex items-center gap-2">
        {/* Aspect Ratio Selector (All 11 Editorial & Cinema Ratios) */}
        {activeProject && (
          <Select
            value={activeProject.defaultAspectRatio}
            onValueChange={(val) =>
              onUpdateProjectDefaults({
                defaultAspectRatio: val as AspectRatio,
              })
            }
          >
            <SelectTrigger
              className="w-[122px] h-8 text-xs tabular-nums"
              title="11-Aspect-Ratio Adapter Matrix"
            >
              <Layers className="h-3.5 w-3.5 text-primary shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Tier 1 — Native Everywhere</SelectLabel>
                {ALL_ASPECT_RATIOS.filter((r) => r.tier === 1).map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Tier 2 — Tall Editorial (I2V / Crop)</SelectLabel>
                {ALL_ASPECT_RATIOS.filter((r) => r.tier === 2).map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectGroup>
              <SelectGroup>
                <SelectLabel>Tier 3 — Wide Editorial (I2V / Crop)</SelectLabel>
                {ALL_ASPECT_RATIOS.filter((r) => r.tier === 3).map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}

        {/* Video Model Selector */}
        {activeProject && (
          <Select
            value={activeProject.defaultVideoModel}
            onValueChange={(val) =>
              onUpdateProjectDefaults({
                defaultVideoModel: val as VideoModelId,
              })
            }
          >
            <SelectTrigger className="w-[148px] h-8 text-xs">
              <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Active Video Adapter</SelectLabel>
                {VIDEO_MODELS.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        )}

        {/* Queue Tier Selector (VIP Slow-Queue vs Standard vs Priority) */}
        <Select
          value={settings.defaultQueueTier}
          onValueChange={(val) =>
            onUpdateSettings({ defaultQueueTier: val as QueueTier })
          }
        >
          <SelectTrigger
            className="w-[96px] h-8 text-xs"
            title="Tein Queue Routing Tier"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectLabel>Queue Routing</SelectLabel>
              <SelectItem value="vip">VIP (Low $)</SelectItem>
              <SelectItem value="standard">Standard</SelectItem>
              <SelectItem value="priority">Priority</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>

        {/* Live Spend Guard Pill & Settings Modal */}
        <Dialog open={spendDialogOpen} onOpenChange={setSpendDialogOpen}>
          <DialogTrigger asChild>
            <button
              type="button"
              className={cn(
                "flex h-8 items-center gap-2 whitespace-nowrap rounded-md border px-2.5 text-xs font-medium tabular-nums transition-[transform,background-color,border-color] duration-150 active:scale-[0.97]",
                isAtCap
                  ? "border-red-500/50 bg-red-500/15 text-red-200 hover:bg-red-500/25"
                  : isNearCap
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25"
                    : "border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
              )}
            >
              {isAtCap ? (
                <ShieldAlert className="h-3.5 w-3.5 text-red-400 shrink-0" />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              )}
              <span>
                Spend: {formatUsd(settings.currentSessionSpendUsd)} /{" "}
                {formatUsd(settings.maxSessionSpendUsd)} Cap
              </span>
            </button>
          </DialogTrigger>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-primary" />
                Hard Session Spend Guard & Gateways
              </DialogTitle>
              <DialogDescription>
                Blocks any paid Tein, Kie.ai, or Higgsfield request before
                dispatch if `current_session_spend_usd + estimated_cost_usd`
                exceeds your cap.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-1">
              <div className="rounded-md border border-border bg-background/70 p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground">
                    Current Session Spend
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-sm">
                    {formatUsd(settings.currentSessionSpendUsd)} /{" "}
                    {formatUsd(settings.maxSessionSpendUsd)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className={cn(
                      "h-full transition-all duration-200",
                      isAtCap
                        ? "bg-red-500"
                        : isNearCap
                          ? "bg-amber-500"
                          : "bg-emerald-500"
                    )}
                    style={{ width: `${Math.round(spendRatio * 100)}%` }}
                  />
                </div>
                <div className="flex justify-end pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      onUpdateSettings({ resetSessionSpend: true })
                    }
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Session Spend ($0.00)
                  </Button>
                </div>
              </div>

              <form onSubmit={handleSaveCap} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium">
                    Max Session Spend Cap (USD)
                  </label>
                  <div className="flex gap-2">
                    <Input
                      type="number"
                      step="0.10"
                      min="0"
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value)}
                      className="font-mono tabular-nums"
                    />
                    <Button type="submit">Save Cap</Button>
                  </div>
                </div>
              </form>

              <div className="flex items-center justify-between rounded-md border border-border bg-secondary/40 px-3 py-2">
                <div>
                  <div className="text-xs font-medium">
                    Ask before generating
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Confirm exact USD cost & aspect routing before paid dispatch
                  </div>
                </div>
                <Switch
                  checked={Boolean(settings.askBeforeGenerating)}
                  onCheckedChange={(checked) =>
                    onUpdateSettings({ askBeforeGenerating: checked })
                  }
                />
              </div>

              <GatewayStatusGrid status={apiKeysConfigured} />
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </header>
  );
}

function GatewayStatusGrid({ status }: { status: ApiKeysStatus }) {
  const items = [
    { key: "openrouter", label: "OpenRouter (LLM)", live: status.openrouter },
    { key: "tein", label: "Tein (Image/Video)", live: status.tein },
    { key: "kie", label: "Kie.ai (Music/SFX)", live: status.kie },
    { key: "higgsfield", label: "Higgsfield (Promo)", live: status.higgsfield },
  ];
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        API Gateway Keys (.env.local)
      </div>
      <div className="grid grid-cols-2 gap-2">
        {items.map((item) => (
          <div
            key={item.key}
            className="flex items-center justify-between rounded border border-border bg-background/60 px-2.5 py-1.5 text-[11px]"
          >
            <span className="truncate">{item.label}</span>
            <Badge variant={item.live ? "emerald" : "secondary"}>
              {item.live ? "Live" : "Local Sim"}
            </Badge>
          </div>
        ))}
      </div>
    </div>
  );
}
