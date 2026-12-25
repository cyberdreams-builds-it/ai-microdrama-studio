"use client";

import * as React from "react";
import {
  ArrowRight,
  Bot,
  Check,
  FileUp,
  Palette,
  Save,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { ProjectRow } from "@/db/schema";
import { IMAGE_MODELS, type ImageModelId } from "@/lib/adapters/types";
import type { StudioStage } from "@/types/studio";

interface Stage1ScriptProps {
  project: ProjectRow;
  onSaveProject: (patch: {
    sourceText?: string;
    auditMd?: string;
    visualLook?: string;
    defaultImageModel?: ImageModelId;
  }) => Promise<void>;
  onAskCoDirectorAudit: (manuscriptSnippet: string) => void;
  onAdvanceStage: (stage: StudioStage) => void;
}

export function Stage1Script({
  project,
  onSaveProject,
  onAskCoDirectorAudit,
  onAdvanceStage,
}: Stage1ScriptProps) {
  const [sourceText, setSourceText] = React.useState(project.sourceText || "");
  const [auditMd, setAuditMd] = React.useState(project.auditMd || "");
  const [saving, setSaving] = React.useState(false);
  const [savedFlag, setSavedFlag] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setSourceText(project.sourceText || "");
    setAuditMd(project.auditMd || "");
  }, [project.id, project.sourceText, project.auditMd]);

  const wordCount = React.useMemo(() => {
    const trimmed = sourceText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [sourceText]);

  const estEpisodes = Math.max(1, Math.ceil(wordCount / 220));

  const palette = React.useMemo(() => {
    if (!project.paletteJson) return null;
    try {
      return JSON.parse(project.paletteJson) as {
        dominant60?: string;
        secondary30?: string;
        accent10?: string;
      };
    } catch {
      return null;
    }
  }, [project.paletteJson]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSourceText(text);
    await onSaveProject({ sourceText: text });
  };

  const handleSaveAll = async () => {
    setSaving(true);
    try {
      await onSaveProject({ sourceText, auditMd });
      setSavedFlag(true);
      setTimeout(() => setSavedFlag(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-5 space-y-5 max-w-6xl mx-auto">
      {/* Engine 1 Step 1 Quick-Pick Project Setup Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/80 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Badge variant="default">Stage 1 · Engine 1 v3.0</Badge>
            <h1 className="text-sm font-semibold">
              Manuscript Intake, Adaptation Audit &amp; Serialized Episode Map
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            Upload or paste literary chapters, lock your visual look &amp;
            reference-sheet image model, and approve the Step 2/3 Adaptation
            Audit before casting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={project.visualLook}
            onValueChange={(val) => onSaveProject({ visualLook: val })}
          >
            <SelectTrigger className="w-[185px] h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cinematic_film">
                Cinematic Film Realism
              </SelectItem>
              <SelectItem value="raw_documentary">
                Raw / Documentary Realism
              </SelectItem>
            </SelectContent>
          </Select>

          <Select
            value={project.defaultImageModel}
            onValueChange={(val) =>
              onSaveProject({ defaultImageModel: val as ImageModelId })
            }
          >
            <SelectTrigger className="w-[155px] h-8 text-xs">
              <Sparkles className="h-3.5 w-3.5 text-primary shrink-0" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {IMAGE_MODELS.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Button
            variant="outline"
            size="sm"
            onClick={handleSaveAll}
            disabled={saving}
          >
            {savedFlag ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Saved
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" />
                Save Changes
              </>
            )}
          </Button>
        </div>
      </div>

      {/* 60/30/10 Series Material & Kelvin Light Palette */}
      {palette && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-md border border-border bg-card/50 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-sky-300">
              <Palette className="h-3 w-3" />
              60% Dominant World
            </div>
            <div className="text-xs text-foreground/90 mt-1">
              {palette.dominant60}
            </div>
          </div>
          <div className="rounded-md border border-border bg-card/50 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              <Palette className="h-3 w-3" />
              30% Secondary Practicals
            </div>
            <div className="text-xs text-foreground/90 mt-1">
              {palette.secondary30}
            </div>
          </div>
          <div className="rounded-md border border-border bg-card/50 px-3 py-2">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
              <Palette className="h-3 w-3" />
              10% Peak-Drama Accent
            </div>
            <div className="text-xs text-foreground/90 mt-1">
              {palette.accent10}
            </div>
          </div>
        </div>
      )}

      {/* Split Workspace: Source Manuscript (Left) + Literary Adaptation Audit & Episode Map (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">
                  Source Manuscript / Chapter Excerpt
                </CardTitle>
                <CardDescription>
                  <span className="tabular-nums font-mono">{wordCount}</span>{" "}
                  words · ~
                  <span className="tabular-nums font-mono">{estEpisodes}</span>{" "}
                  serialized 60s episodes
                </CardDescription>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md"
                  className="hidden"
                  onChange={handleFileUpload}
                />
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Upload .txt/.md
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-3">
            <Textarea
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Paste your chapter, multi-chapter excerpt, or scene prose here..."
              className="min-h-[380px] flex-1 font-sans text-xs leading-relaxed resize-y"
            />
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-muted-foreground">
                Honest dialogue budget: ~65–90 spoken words per 60s episode
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  onAskCoDirectorAudit(sourceText.slice(0, 2400))
                }
              >
                <Bot className="h-3.5 w-3.5 text-primary" />
                Run Step 2 Audit in Co-Director
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <CardTitle className="text-sm">
                  Approved Adaptation Audit &amp; Episode Map
                </CardTitle>
                <CardDescription>
                  Dramatic spine, 2–4 lead compression, prose-to-visual plan
                  &amp; cliffhanger map
                </CardDescription>
              </div>
              <Badge variant={auditMd.trim() ? "emerald" : "outline"}>
                {auditMd.trim() ? "Gate 2 Ready" : "Pending Audit"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-3">
            <Textarea
              value={auditMd}
              onChange={(e) => setAuditMd(e.target.value)}
              placeholder="Step 2 Literary Adaptation Audit & Step 3 Serialized Episode Map..."
              className="min-h-[380px] flex-1 font-mono text-xs leading-relaxed resize-y"
            />
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                size="sm"
                onClick={async () => {
                  await handleSaveAll();
                  onAdvanceStage(2);
                }}
              >
                Approve Audit → Cast &amp; Sets
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
