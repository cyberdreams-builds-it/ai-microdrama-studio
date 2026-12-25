"use client";

import * as React from "react";
import {
  AudioLines,
  Download,
  Film,
  Loader2,
  Music,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Volume2,
  Waves,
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
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import type { AudioTrackRow, ClipRow, EpisodeRow } from "@/db/schema";
import { estimateAudioCostUsd } from "@/lib/pricing";
import { formatDuration, formatUsd } from "@/lib/utils";

interface Stage4EditProps {
  episode: EpisodeRow | null;
  clips: ClipRow[];
  audioTracks: AudioTrackRow[];
  onCreateAudioTrack: (payload: {
    episodeId: string;
    trackType: "score" | "sfx" | "room_tone";
    title: string;
    prompt: string;
    durationSec: number;
    duckingDb: number;
  }) => Promise<void>;
  onUpdateAudioTrack: (
    id: string,
    patch: Partial<AudioTrackRow> & { action?: "generate" },
    confirmMeta?: {
      title: string;
      estimatedCostUsd: number;
      providerLabel: string;
    }
  ) => Promise<void>;
  onDeleteAudioTrack: (id: string) => Promise<void>;
  onExportRoughCut: (
    episodeId: string,
    duckingDb: number
  ) => Promise<string | null>;
}

export function Stage4Edit({
  episode,
  clips,
  audioTracks,
  onCreateAudioTrack,
  onUpdateAudioTrack,
  onDeleteAudioTrack,
  onExportRoughCut,
}: Stage4EditProps) {
  const [newTrackType, setNewTrackType] = React.useState<
    "score" | "sfx" | "room_tone"
  >("score");
  const [masterDuckingDb, setMasterDuckingDb] = React.useState(-20);
  const [exporting, setExporting] = React.useState(false);
  const [roughCutPath, setRoughCutPath] = React.useState<string | null>(null);
  const [exportError, setExportError] = React.useState<string | null>(null);

  if (!episode) {
    return (
      <div className="p-8 text-center text-sm text-muted-foreground">
        Select an Episode in the left sidebar to assemble the Rough Cut and
        Kie.ai Score/SFX mix.
      </div>
    );
  }

  const epClips = clips.filter((c) => c.episodeId === episode.id);
  const epAudio = audioTracks.filter((t) => t.episodeId === episode.id);
  const totalRuntimeSec = Math.max(
    1,
    epClips.reduce((acc, c) => acc + c.durationSec, 0)
  );
  const renderedClipCount = epClips.filter((c) =>
    Boolean(c.localVideoPath)
  ).length;

  const handleQuickAddAudio = async () => {
    const defaultPrompt =
      newTrackType === "score"
        ? `Multi-act instrumental microdrama score (${totalRuntimeSec}s), leaving midrange vocal pocket open, building tension to hard cliffhanger cutoff at ${formatDuration(totalRuntimeSec - 1)}.`
        : newTrackType === "room_tone"
          ? "Seamless diegetic scene room tone bed, subtle nocturnal air and distant environmental texture, zero voices."
          : "Crisp close-mic Foley impact / prop handling cue.";

    await onCreateAudioTrack({
      episodeId: episode.id,
      trackType: newTrackType,
      title:
        newTrackType === "score"
          ? `Ep ${episode.episodeNumber} Multi-Act Score`
          : newTrackType === "room_tone"
            ? "Continuous Scene Room Tone"
            : "Diegetic Foley SFX Cue",
      prompt: defaultPrompt,
      durationSec: newTrackType === "sfx" ? 5 : totalRuntimeSec,
      duckingDb: newTrackType === "sfx" ? -6 : masterDuckingDb,
    });
  };

  const handleExport = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const path = await onExportRoughCut(episode.id, masterDuckingDb);
      if (path) setRoughCutPath(path);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "Rough cut export failed"
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="p-5 space-y-5 max-w-6xl mx-auto">
      {/* Stage 4 Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card/80 p-3.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Badge variant="default">
              Stage 4 · Post Assembly &amp; Kie.ai Audio
            </Badge>
            <h1 className="text-sm font-semibold">
              Rough-Cut Timeline, 4-Frame CONT Crossfades &amp; Music/SFX Mix
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            Total Episode Runtime:{" "}
            <span className="font-mono text-foreground tabular-nums">
              {formatDuration(totalRuntimeSec)} ({totalRuntimeSec}s)
            </span>{" "}
            · {renderedClipCount}/{epClips.length} clips rendered in Local Vault
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-border bg-background/70 px-3 py-1.5">
            <Volume2 className="h-3.5 w-3.5 text-primary" />
            <span className="text-xs text-muted-foreground">
              Master Dialogue Ducking:
            </span>
            <div className="w-24">
              <Slider
                min={-30}
                max={0}
                step={1}
                value={[masterDuckingDb]}
                onValueChange={(vals) => setMasterDuckingDb(vals[0] ?? -20)}
              />
            </div>
            <span className="text-xs font-mono font-semibold tabular-nums w-12 text-right">
              {masterDuckingDb} dB
            </span>
          </div>

          <Button size="sm" onClick={handleExport} disabled={exporting}>
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Export Rough Cut (.mp4)
          </Button>
        </div>
      </div>

      {exportError && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 px-3.5 py-2 text-xs text-red-200">
          {exportError}
        </div>
      )}

      {/* Multi-Track Rough-Cut Timeline */}
      <Card>
        <CardHeader className="pb-2.5">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm flex items-center gap-2">
              <Scissors className="h-4 w-4 text-primary" />
              Episode {episode.episodeNumber} Assembly Timeline
            </CardTitle>
            <span className="text-[11px] font-mono text-muted-foreground tabular-nums">
              0:00 — {formatDuration(totalRuntimeSec)} [HARD CUT TO BLACK]
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {/* V1 Video Track */}
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              V1 · Picture Track (4-Frame Crossfades on CONT Joins)
            </div>
            <div className="flex w-full items-stretch gap-1 rounded-md border border-border bg-background/90 p-1.5 min-h-[58px]">
              {epClips.map((clip, idx) => {
                const widthPct = Math.max(
                  10,
                  (clip.durationSec / totalRuntimeSec) * 100
                );
                const isCont = clip.routerMode === "CONT";
                return (
                  <React.Fragment key={clip.id}>
                    {idx > 0 && isCont && (
                      <div
                        className="flex flex-col items-center justify-center px-1 text-[9px] font-mono text-violet-300 bg-violet-500/15 border border-violet-500/30 rounded"
                        title="4-Frame Crossfade on CONT Handoff"
                      >
                        4f
                        <span>XF</span>
                      </div>
                    )}
                    <div
                      style={{ width: `${widthPct}%` }}
                      className="flex flex-col justify-between rounded border border-border bg-secondary/70 p-2 min-w-[80px]"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold truncate">
                          Clip {clip.sceneCode}
                        </span>
                        <Badge
                          variant={
                            clip.localVideoPath ? "emerald" : "outline"
                          }
                          className="text-[9px] px-1 py-0"
                        >
                          {clip.routerMode}
                        </Badge>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground font-mono tabular-nums pt-1">
                        <span>{clip.durationSec}s</span>
                        <span>{clip.aspectRatio}</span>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
              <div className="flex items-center justify-center rounded border border-red-500/40 bg-black px-2 text-[9px] font-mono font-bold text-red-400 shrink-0">
                BLACK
              </div>
            </div>
          </div>

          {/* A1-A3 Audio Tracks */}
          <div className="space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              A1–A3 · Kie.ai Score, Room Tone &amp; Foley Beds (Dialogue Pocket
              -18 dB to -22 dB)
            </div>
            <div className="space-y-1 rounded-md border border-border bg-background/90 p-1.5">
              {epAudio.map((track) => {
                const widthPct = Math.min(
                  100,
                  Math.max(18, (track.durationSec / totalRuntimeSec) * 100)
                );
                return (
                  <div
                    key={track.id}
                    style={{ width: `${widthPct}%` }}
                    className="flex min-w-[230px] items-center justify-between gap-2 rounded border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-[11px]"
                  >
                    <span className="flex items-center gap-1.5 truncate font-medium text-amber-100">
                      <Music className="h-3 w-3 text-primary shrink-0" />
                      {track.title}
                    </span>
                    <span className="font-mono text-[10px] text-amber-300 tabular-nums shrink-0">
                      {track.durationSec}s · {track.duckingDb ?? -20} dB
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Rough-Cut Screening Monitor if exported */}
          {roughCutPath && (
            <div className="pt-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                  <Film className="h-3.5 w-3.5" />
                  Exported Rough Cut: <code className="font-mono">{roughCutPath}</code>
                </span>
                <a
                  href={`/api/media?path=${encodeURIComponent(roughCutPath)}`}
                  download
                  className="text-xs text-primary underline"
                >
                  Download MP4
                </a>
              </div>
              <video
                key={roughCutPath}
                src={`/api/media?path=${encodeURIComponent(roughCutPath)}&t=${Date.now()}`}
                controls
                className="max-h-72 w-full rounded-md border border-border bg-black"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {/* Kie.ai Music & SFX Generation Module */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <AudioLines className="h-4 w-4 text-primary" />
              Music &amp; SFX Studio (Powered by Kie.ai)
            </h2>
            <p className="text-xs text-muted-foreground">
              Multi-act episode scores ($0.06/song), diegetic Foley SFX ($0.02),
              and continuous room tone ($0.02).
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Select
              value={newTrackType}
              onValueChange={(v) =>
                setNewTrackType(v as "score" | "sfx" | "room_tone")
              }
            >
              <SelectTrigger className="h-8 w-[160px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score">Episode Score ($0.06)</SelectItem>
                <SelectItem value="room_tone">Room Tone ($0.02)</SelectItem>
                <SelectItem value="sfx">Diegetic SFX ($0.02)</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={handleQuickAddAudio}>
              <Plus className="h-3.5 w-3.5" />
              Add Audio Track
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
          {epAudio.map((track) => (
            <AudioTrackCard
              key={track.id}
              track={track}
              onUpdate={onUpdateAudioTrack}
              onDelete={onDeleteAudioTrack}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function AudioTrackCard({
  track,
  onUpdate,
  onDelete,
}: {
  track: AudioTrackRow;
  onUpdate: Stage4EditProps["onUpdateAudioTrack"];
  onDelete: (id: string) => Promise<void>;
}) {
  const [title, setTitle] = React.useState(track.title);
  const [prompt, setPrompt] = React.useState(track.prompt);
  const [duckingDb, setDuckingDb] = React.useState(track.duckingDb ?? -20);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    setTitle(track.title);
    setPrompt(track.prompt);
    setDuckingDb(track.duckingDb ?? -20);
  }, [track]);

  const costUsd = estimateAudioCostUsd(
    (track.trackType as "score" | "sfx" | "room_tone") || "score"
  );

  const handleGenerate = async () => {
    setBusy(true);
    try {
      await onUpdate(
        track.id,
        { title, prompt, duckingDb, action: "generate" },
        {
          title: `Generate Kie.ai Audio: ${title}`,
          estimatedCostUsd: costUsd,
          providerLabel: `Kie.ai · ${track.trackType.toUpperCase()} (${track.durationSec}s)`,
        }
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col">
      <CardHeader className="p-3.5 pb-2">
        <div className="flex items-center justify-between gap-2">
          <Badge
            variant={
              track.trackType === "score"
                ? "default"
                : track.trackType === "room_tone"
                  ? "sky"
                  : "amber"
            }
          >
            <Waves className="h-3 w-3" />
            {track.trackType}
          </Badge>

          <div className="flex items-center gap-1">
            <Badge
              variant={track.status === "ready" ? "emerald" : "outline"}
              className="text-[10px]"
            >
              {track.status}
            </Badge>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 text-muted-foreground hover:text-red-400"
              onClick={() => onDelete(track.id)}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => onUpdate(track.id, { title })}
          className="h-7 text-xs font-semibold mt-2"
        />
        <CardDescription className="font-mono text-[10px] tabular-nums">
          Kie.ai · {track.durationSec}s · Est. {formatUsd(costUsd)}
        </CardDescription>
      </CardHeader>

      <CardContent className="p-3.5 pt-1 space-y-3 flex-1 flex flex-col">
        <Textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={() => onUpdate(track.id, { prompt })}
          rows={4}
          className="text-xs leading-relaxed flex-1"
        />

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">Dialogue Ducking</span>
            <span className="font-mono font-semibold tabular-nums">
              {duckingDb} dB
            </span>
          </div>
          <Slider
            min={-32}
            max={0}
            step={1}
            value={[duckingDb]}
            onValueChange={(vals) => setDuckingDb(vals[0] ?? -20)}
            onValueCommit={(vals) =>
              onUpdate(track.id, { duckingDb: vals[0] ?? -20 })
            }
          />
        </div>

        {track.localFilePath && (
          <audio
            key={track.localFilePath}
            controls
            src={`/api/media?path=${encodeURIComponent(track.localFilePath)}`}
            className="h-8 w-full"
          />
        )}

        <Button
          size="sm"
          className="w-full"
          onClick={handleGenerate}
          disabled={busy}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          Generate via Kie.ai ({formatUsd(costUsd)})
        </Button>
      </CardContent>
    </Card>
  );
}
