"use client";

import * as React from "react";
import {
  AudioLines,
  Download,
  Film,
  FolderArchive,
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
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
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
  const [crossfadeEnabled, setCrossfadeEnabled] = React.useState(true);
  const [masterDuckingDb, setMasterDuckingDb] = React.useState(-20);
  const [exporting, setExporting] = React.useState(false);
  const [roughCutPath, setRoughCutPath] = React.useState<string | null>(null);
  const [exportError, setExportError] = React.useState<string | null>(null);

  if (!episode) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24 text-center text-xs text-[#94a3b8]">
        Generate or select an Episode first to assemble the rough-cut timeline
        and Kie.ai score.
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

  const handleAddAudio = async () => {
    const defaultPrompt =
      newTrackType === "score"
        ? `Multi-act instrumental microdrama score (${totalRuntimeSec}s), leaving clean vocal midrange pocket, hard cliffhanger cutoff at ${formatDuration(Math.max(1, totalRuntimeSec - 1))}.`
        : newTrackType === "room_tone"
          ? "Seamless diegetic scene room tone bed, quiet atmospheric air, zero voices."
          : "Crisp close-mic diegetic Foley cue.";

    await onCreateAudioTrack({
      episodeId: episode.id,
      trackType: newTrackType,
      title:
        newTrackType === "score"
          ? `Ep ${episode.episodeNumber} Score`
          : newTrackType === "room_tone"
            ? "Scene Room Tone"
            : "Diegetic Foley Cue",
      prompt: defaultPrompt,
      durationSec: newTrackType === "sfx" ? 5 : Math.max(30, totalRuntimeSec),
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
        err instanceof Error ? err.message : "Rough-cut export failed"
      );
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-6 py-8 space-y-7">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-[#f1f5f9]">
            Rough Cut &amp; Audio Mix
          </h1>
          <p className="mt-0.5 text-xs text-[#94a3b8]">
            Ep {episode.episodeNumber} ·{" "}
            <span className="font-mono tabular-nums text-[#e2e8f0]">
              {formatDuration(totalRuntimeSec)}
            </span>{" "}
            · {renderedClipCount}/{epClips.length} clips rendered
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* 4-Frame Crossfade Toggle */}
          <div className="flex items-center gap-2 rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#0b1120] px-3 py-1.5 text-xs">
            <Switch
              checked={crossfadeEnabled}
              onCheckedChange={setCrossfadeEnabled}
            />
            <span className="text-[#cbd5e1]">4-frame CONT crossfade</span>
          </div>

          {/* Dialogue Ducking Control */}
          <div className="flex items-center gap-2.5 rounded-xl border border-[rgba(148,179,224,0.16)] bg-[#0b1120] px-3 py-1.5">
            <Volume2 className="h-3.5 w-3.5 text-blue-400" />
            <span className="text-xs text-[#94a3b8]">Ducking</span>
            <div className="w-20">
              <Slider
                min={-30}
                max={0}
                step={1}
                value={[masterDuckingDb]}
                onValueChange={(vals) => setMasterDuckingDb(vals[0] ?? -20)}
              />
            </div>
            <span className="w-11 text-right font-mono text-xs font-medium tabular-nums text-[#f1f5f9]">
              {masterDuckingDb} dB
            </span>
          </div>

          <Button
            variant="outline"
            size="sm"
            asChild
            className="border-[rgba(148,179,224,0.22)] bg-[#0b1120] text-[#e2e8f0] hover:border-[rgba(147,197,253,0.45)]"
          >
            <a
              href={`/api/export-package?episodeId=${encodeURIComponent(episode.id)}`}
              download
            >
              <FolderArchive className="h-3.5 w-3.5 text-blue-300" />
              Export Editing Package
            </a>
          </Button>

          <Button
            size="sm"
            onClick={handleExport}
            disabled={exporting}
            className="bg-[#e2e8f0] text-[#050811] hover:bg-white"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Export 1080p Episode
          </Button>
        </div>
      </div>

      {exportError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-200">
          {exportError}
        </div>
      )}

      {/* Clean Timeline Card */}
      <div className="rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-2 text-xs font-semibold text-[#f1f5f9]">
            <Scissors className="h-3.5 w-3.5 text-blue-400" />
            Timeline
          </span>
          <span className="font-mono text-[11px] text-[#94a3b8] tabular-nums">
            0:00 — {formatDuration(totalRuntimeSec)} · Hard Cut to Black
          </span>
        </div>

        {/* V1 Picture Track */}
        <div className="flex w-full items-stretch gap-1.5 overflow-x-auto rounded-xl border border-[rgba(148,179,224,0.12)] bg-[#050811]/85 p-2 min-h-[62px]">
          {epClips.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-xs text-[#94a3b8]">
              No clips added to timeline yet
            </div>
          ) : (
            epClips.map((clip, idx) => {
              const widthPct = Math.max(
                12,
                (clip.durationSec / totalRuntimeSec) * 100
              );
              const showXf =
                crossfadeEnabled && idx > 0 && clip.routerMode === "CONT";

              return (
                <React.Fragment key={clip.id}>
                  {showXf && (
                    <div
                      className="flex flex-col items-center justify-center rounded-md border border-indigo-400/30 bg-indigo-500/15 px-1.5 font-mono text-[9px] text-indigo-200"
                      title="4-Frame Crossfade"
                    >
                      4f
                    </div>
                  )}
                  <div
                    style={{ width: `${widthPct}%` }}
                    className="flex min-w-[92px] flex-col justify-between rounded-lg border border-[rgba(148,179,224,0.14)] bg-[#0f172a] p-2.5"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate text-xs font-medium text-[#f1f5f9]">
                        Clip {clip.sceneCode}
                      </span>
                      <Badge
                        variant={clip.localVideoPath ? "emerald" : "outline"}
                        className="px-1.5 py-0 text-[9px]"
                      >
                        {clip.routerMode}
                      </Badge>
                    </div>
                    <div className="flex items-center justify-between pt-1 font-mono text-[10px] text-[#94a3b8] tabular-nums">
                      <span>{clip.durationSec}s</span>
                      <span>{clip.aspectRatio}</span>
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Audio Beds */}
        {epAudio.length > 0 && (
          <div className="space-y-1.5 rounded-xl border border-[rgba(148,179,224,0.12)] bg-[#050811]/85 p-2">
            {epAudio.map((track) => {
              const widthPct = Math.min(
                100,
                Math.max(24, (track.durationSec / totalRuntimeSec) * 100)
              );
              return (
                <div
                  key={track.id}
                  style={{ width: `${widthPct}%` }}
                  className="flex min-w-[220px] items-center justify-between gap-2 rounded-lg border border-blue-400/25 bg-blue-500/10 px-3 py-1.5 text-xs"
                >
                  <span className="flex items-center gap-1.5 truncate text-blue-100">
                    <Music className="h-3.5 w-3.5 text-blue-400 shrink-0" />
                    {track.title}
                  </span>
                  <span className="font-mono text-[10px] text-blue-200 tabular-nums shrink-0">
                    {track.durationSec}s · {track.duckingDb ?? -20} dB
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {roughCutPath && (
          <div className="space-y-2 pt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="flex items-center gap-1.5 font-medium text-[#34d399]">
                <Film className="h-3.5 w-3.5" />
                Exported: <code className="font-mono">{roughCutPath}</code>
              </span>
              <a
                href={`/api/media?path=${encodeURIComponent(roughCutPath)}`}
                download
                className="text-blue-300 hover:underline"
              >
                Download MP4
              </a>
            </div>
            <video
              key={roughCutPath}
              src={`/api/media?path=${encodeURIComponent(roughCutPath)}`}
              controls
              className="max-h-72 w-full rounded-xl border border-[rgba(148,179,224,0.16)] bg-black"
            />
          </div>
        )}
      </div>

      {/* Music & SFX (Kie.ai) Panel */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-[#f1f5f9]">
              <AudioLines className="h-4 w-4 text-blue-400" />
              Music &amp; SFX (Kie.ai)
            </h2>
            <p className="text-xs text-[#94a3b8]">
              Generate multi-act scores ($0.06), room tone ($0.02), and Foley
              SFX ($0.02) ducked under dialogue.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Select
              value={newTrackType}
              onValueChange={(v) =>
                setNewTrackType(v as "score" | "sfx" | "room_tone")
              }
            >
              <SelectTrigger className="h-8 w-[162px] text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Kie.ai Audio Cue</SelectLabel>
                  <SelectItem value="score">Episode Score ($0.06)</SelectItem>
                  <SelectItem value="room_tone">Room Tone ($0.02)</SelectItem>
                  <SelectItem value="sfx">Foley / SFX ($0.02)</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <Button variant="outline" size="sm" onClick={handleAddAudio}>
              <Plus className="h-3.5 w-3.5" />
              Add Track
            </Button>
          </div>
        </div>

        {epAudio.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[rgba(148,179,224,0.18)] bg-[#0b1120]/50 px-6 py-12 text-center text-xs text-[#94a3b8]">
            No audio cues yet. Click Add Track to create a Kie.ai episode score
            or room tone bed.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {epAudio.map((track) => (
              <AudioTrackCard
                key={track.id}
                track={track}
                onUpdate={onUpdateAudioTrack}
                onDelete={onDeleteAudioTrack}
              />
            ))}
          </div>
        )}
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
    <div className="flex flex-col rounded-2xl border border-[rgba(148,179,224,0.14)] bg-[#0b1120] p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Badge
          variant={
            track.trackType === "score"
              ? "sapphire"
              : track.trackType === "room_tone"
                ? "sky"
                : "secondary"
          }
        >
          <Waves className="h-3 w-3" />
          {track.trackType}
        </Badge>

        <div className="flex items-center gap-1.5">
          <Badge variant={track.status === "ready" ? "emerald" : "outline"}>
            {track.status}
          </Badge>
          <button
            type="button"
            onClick={() => void onDelete(track.id)}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-rose-500/15 hover:text-rose-300"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => void onUpdate(track.id, { title })}
        className="h-7 text-xs font-semibold"
      />

      <Textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onBlur={() => void onUpdate(track.id, { prompt })}
        rows={3}
        className="flex-1 text-xs leading-relaxed"
      />

      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-[#94a3b8]">Dialogue Ducking</span>
          <span className="font-mono font-medium tabular-nums text-[#f1f5f9]">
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
            void onUpdate(track.id, { duckingDb: vals[0] ?? -20 })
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
        onClick={handleGenerate}
        disabled={busy}
        className="w-full bg-[#e2e8f0] text-[#050811] hover:bg-white"
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Sparkles className="h-3.5 w-3.5" />
        )}
        Generate ({formatUsd(costUsd)})
      </Button>
    </div>
  );
}
