"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ClipboardList,
  RotateCcw,
  Settings,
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
  IMAGE_MODELS,
  type ImageModelId,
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
  onUpdateProjectDefaults: (patch: {
    title?: string;
    defaultAspectRatio?: AspectRatio;
    defaultImageModel?: ImageModelId;
    defaultVideoModel?: VideoModelId;
    visualLook?: string;
  }) => Promise<void>;
  onUpdateSettings: (patch: {
    maxSessionSpendUsd?: number;
    resetSessionSpend?: boolean;
    defaultQueueTier?: QueueTier;
    askBeforeGenerating?: boolean;
  }) => Promise<void>;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  onOpenContinuity: () => void;
  hasEpisodes: boolean;
}

const STAGES: { id: StudioStage; label: string }[] = [
  { id: 1, label: "Script" },
  { id: 2, label: "Cast & Sets" },
  { id: 3, label: "Episodes" },
  { id: 4, label: "Edit" },
];

export function TopBar({
  snapshot,
  activeStage,
  onStageChange,
  onUpdateProjectDefaults,
  onUpdateSettings,
  settingsOpen,
  setSettingsOpen,
  onOpenContinuity,
  hasEpisodes,
}: TopBarProps) {
  const { activeProject, settings, apiKeysConfigured } = snapshot;

  const [titleDraft, setTitleDraft] = React.useState(
    activeProject?.title ?? "Untitled Script"
  );
  const [capInput, setCapInput] = React.useState(
    settings.maxSessionSpendUsd.toFixed(2)
  );

  React.useEffect(() => {
    setTitleDraft(activeProject?.title ?? "Untitled Script");
  }, [activeProject?.id, activeProject?.title]);

  React.useEffect(() => {
    setCapInput(settings.maxSessionSpendUsd.toFixed(2));
  }, [settings.maxSessionSpendUsd]);

  const commitTitle = async () => {
    const trimmed = titleDraft.trim() || "Untitled Script";
    setTitleDraft(trimmed);
    if (activeProject && trimmed !== activeProject.title) {
      await onUpdateProjectDefaults({ title: trimmed });
    }
  };

  const spendRatio =
    settings.maxSessionSpendUsd > 0
      ? Math.min(
          1,
          settings.currentSessionSpendUsd / settings.maxSessionSpendUsd
        )
      : 1;

  const isAtCap =
    settings.currentSessionSpendUsd >= settings.maxSessionSpendUsd;

  const handleSaveCap = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseFloat(capInput);
    if (!Number.isNaN(parsed) && parsed >= 0) {
      await onUpdateSettings({ maxSessionSpendUsd: parsed });
    }
  };

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[rgba(148,179,224,0.14)] bg-[#0b1120]/90 px-4 backdrop-blur-md">
      {/* Left: [← Home] + Editable Project Title */}
      <div className="flex flex-1 items-center gap-2 min-w-0">
        <Link
          href="/"
          title="Back to Launch Screen"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[rgba(148,179,224,0.16)] bg-[#050811]/70 px-2.5 text-xs font-medium text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.4)] hover:text-[#f1f5f9]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Home</span>
        </Link>

        <input
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => void commitTitle()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            }
          }}
          aria-label="Project title"
          className="h-8 min-w-0 w-full max-w-[14rem] truncate rounded-md border border-transparent bg-transparent px-2 text-sm font-semibold text-[#f1f5f9] transition-colors hover:border-[rgba(148,179,224,0.16)] hover:bg-[#050811]/50 focus:border-[rgba(147,197,253,0.45)] focus:bg-[#050811]/80 focus:outline-none"
        />
      </div>

      {/* Center: Clean 4-Stage Stepper */}
      <nav
        aria-label="Production stages"
        className="flex items-center gap-1 rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/80 p-1"
      >
        {STAGES.map((stage, idx) => {
          const isActive = activeStage === stage.id;
          return (
            <React.Fragment key={stage.id}>
              <button
                type="button"
                onClick={() => onStageChange(stage.id)}
                className={cn(
                  "flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1 text-xs font-medium transition-[transform,background-color,color] duration-150 [transition-timing-function:var(--ease-out)] active:scale-[0.98]",
                  isActive
                    ? "bg-[#e2e8f0] text-[#050811] font-semibold shadow-xs"
                    : "text-[#94a3b8] hover:text-[#f1f5f9]"
                )}
              >
                <span className="font-mono text-[11px] tabular-nums opacity-75">
                  {stage.id}
                </span>
                <span>{stage.label}</span>
              </button>
              {idx < STAGES.length - 1 && (
                <span className="px-0.5 text-[10px] text-[#94a3b8]/35 select-none">
                  →
                </span>
              )}
            </React.Fragment>
          );
        })}
      </nav>

      {/* Right: Continuity Slide-Over Trigger + Compact Spend Badge + Settings ⚙ */}
      <div className="flex items-center gap-2">
        {hasEpisodes && (
          <button
            type="button"
            onClick={onOpenContinuity}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[rgba(148,179,224,0.16)] bg-[#050811]/60 px-2.5 text-xs font-medium text-[#94a3b8] transition-colors hover:border-[rgba(147,197,253,0.4)] hover:text-[#f1f5f9]"
            title="Open Continuity Ledger Drawer"
          >
            <ClipboardList className="h-3.5 w-3.5 text-blue-400" />
            <span className="hidden lg:inline">Continuity</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className={cn(
            "inline-flex h-8 items-center gap-2 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors",
            isAtCap
              ? "border-rose-500/45 bg-rose-500/12 text-rose-200"
              : "border-[rgba(148,179,224,0.16)] bg-[#050811]/70 text-[#e2e8f0] hover:border-[rgba(147,197,253,0.4)]"
          )}
        >
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              isAtCap ? "bg-rose-400" : "bg-[#34d399]"
            )}
          />
          <span className="font-mono text-[11px]">
            Spend: {formatUsd(settings.currentSessionSpendUsd)} /{" "}
            {formatUsd(settings.maxSessionSpendUsd)}
          </span>
        </button>

        <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
          <DialogTrigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 border-[rgba(148,179,224,0.16)] bg-[#050811]/70 text-[#e2e8f0] hover:border-[rgba(147,197,253,0.45)]"
            >
              <Settings className="h-3.5 w-3.5 text-[#94a3b8]" />
              <span className="hidden sm:inline">Settings</span>
            </Button>
          </DialogTrigger>

          <DialogContent className="max-w-lg border-[rgba(148,179,224,0.2)] bg-[#0b1120] text-[#f1f5f9]">
            <DialogHeader>
              <DialogTitle>Studio Settings &amp; Spend Guard</DialogTitle>
              <DialogDescription className="text-[#94a3b8]">
                Project-wide aspect ratio, model adapters, queue routing, and
                hard session spend cap.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 pt-2">
              {/* Project Defaults Grid */}
              {activeProject && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Default Aspect Ratio
                    </label>
                    <Select
                      value={activeProject.defaultAspectRatio}
                      onValueChange={(val) =>
                        onUpdateProjectDefaults({
                          defaultAspectRatio: val as AspectRatio,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Tier 1 — Native</SelectLabel>
                          {ALL_ASPECT_RATIOS.filter((r) => r.tier === 1).map(
                            (r) => (
                              <SelectItem key={r.value} value={r.value}>
                                {r.label}
                              </SelectItem>
                            )
                          )}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel>Tier 2 — Tall Editorial</SelectLabel>
                          {ALL_ASPECT_RATIOS.filter((r) => r.tier === 2).map(
                            (r) => (
                              <SelectItem key={r.value} value={r.value}>
                                {r.label}
                              </SelectItem>
                            )
                          )}
                        </SelectGroup>
                        <SelectGroup>
                          <SelectLabel>Tier 3 — Wide Editorial</SelectLabel>
                          {ALL_ASPECT_RATIOS.filter((r) => r.tier === 3).map(
                            (r) => (
                              <SelectItem key={r.value} value={r.value}>
                                {r.label}
                              </SelectItem>
                            )
                          )}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Queue Routing Tier
                    </label>
                    <Select
                      value={settings.defaultQueueTier}
                      onValueChange={(val) =>
                        onUpdateSettings({
                          defaultQueueTier: val as QueueTier,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Tein Queue</SelectLabel>
                          <SelectItem value="vip">
                            VIP Slow-Queue (Lowest Cost)
                          </SelectItem>
                          <SelectItem value="standard">Standard</SelectItem>
                          <SelectItem value="priority">Priority</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Default Video Model
                    </label>
                    <Select
                      value={activeProject.defaultVideoModel}
                      onValueChange={(val) =>
                        onUpdateProjectDefaults({
                          defaultVideoModel: val as VideoModelId,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Video Adapters</SelectLabel>
                          {VIDEO_MODELS.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Default Image Model
                    </label>
                    <Select
                      value={activeProject.defaultImageModel}
                      onValueChange={(val) =>
                        onUpdateProjectDefaults({
                          defaultImageModel: val as ImageModelId,
                        })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Image Adapters</SelectLabel>
                          {IMAGE_MODELS.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.label}
                            </SelectItem>
                          ))}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5 sm:col-span-2">
                    <label className="text-xs font-medium text-[#cbd5e1]">
                      Visual Look
                    </label>
                    <Select
                      value={activeProject.visualLook}
                      onValueChange={(val) =>
                        onUpdateProjectDefaults({ visualLook: val })
                      }
                    >
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectLabel>Series Look</SelectLabel>
                          <SelectItem value="cinematic_film">
                            Cinematic Film Realism
                          </SelectItem>
                          <SelectItem value="raw_documentary">
                            Raw Camera / Documentary Realism
                          </SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {/* Hard Session Spend Guard */}
              <div className="rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#050811]/75 p-3.5 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#94a3b8]">Session Spend Meter</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatUsd(settings.currentSessionSpendUsd)} /{" "}
                    {formatUsd(settings.maxSessionSpendUsd)}
                  </span>
                </div>

                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#111a2e]">
                  <div
                    className={cn(
                      "h-full transition-all duration-200",
                      isAtCap ? "bg-rose-500" : "bg-[#34d399]"
                    )}
                    style={{ width: `${Math.round(spendRatio * 100)}%` }}
                  />
                </div>

                <form
                  onSubmit={handleSaveCap}
                  className="flex items-center justify-between gap-2 pt-1"
                >
                  <div className="flex items-center gap-2 flex-1">
                    <span className="text-xs text-[#94a3b8] whitespace-nowrap">
                      Cap (USD):
                    </span>
                    <Input
                      type="number"
                      step="0.10"
                      min="0"
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value)}
                      className="h-7 w-24 font-mono tabular-nums"
                    />
                    <Button type="submit" size="sm" className="h-7">
                      Update
                    </Button>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7"
                    onClick={() =>
                      onUpdateSettings({ resetSessionSpend: true })
                    }
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset
                  </Button>
                </form>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[rgba(148,179,224,0.14)] bg-[#050811]/50 px-3.5 py-2.5">
                <div>
                  <div className="text-xs font-medium">
                    Ask before generating
                  </div>
                  <div className="text-[11px] text-[#94a3b8]">
                    Confirm USD cost before dispatching paid Tein or Kie.ai jobs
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
    { key: "openrouter", label: "OpenRouter", live: status.openrouter },
    { key: "tein", label: "Tein Media", live: status.tein },
    { key: "kie", label: "Kie.ai Audio", live: status.kie },
    { key: "higgsfield", label: "Higgsfield", live: status.higgsfield },
  ];
  return (
    <div className="grid grid-cols-2 gap-2">
      {items.map((item) => (
        <div
          key={item.key}
          className="flex items-center justify-between rounded-lg border border-[rgba(148,179,224,0.12)] bg-[#050811]/60 px-2.5 py-1.5 text-[11px]"
        >
          <span className="text-[#cbd5e1]">{item.label}</span>
          <Badge variant={item.live ? "emerald" : "outline"}>
            {item.live ? "Live" : "Local Sim"}
          </Badge>
        </div>
      ))}
    </div>
  );
}
