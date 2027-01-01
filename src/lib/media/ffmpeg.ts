import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpeg from "fluent-ffmpeg";

const execFileAsync = promisify(execFile);

export type VaultCategory = "assets" | "clips" | "audio";

export function getProjectVaultDir(
  projectId: string,
  category: VaultCategory
): string {
  const dir = path.join(process.cwd(), "storage", "projects", projectId, category);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function toRelativeVaultPath(absPath: string): string {
  const rel = path.relative(process.cwd(), absPath).replace(/\\/g, "/");
  return rel.startsWith(".") ? rel : `./${rel}`;
}

export function resolveVaultPath(storedPath: string): string {
  if (path.isAbsolute(storedPath)) return storedPath;
  return path.resolve(process.cwd(), storedPath);
}

/**
 * Automatically downloads completed media from expiring provider URLs
 * immediately into `./storage/projects/{projectId}/{category}/{filename}`.
 */
export async function downloadMediaToVault(params: {
  url: string;
  projectId: string;
  category: VaultCategory;
  filename: string;
}): Promise<string> {
  const dir = getProjectVaultDir(params.projectId, params.category);
  const destAbs = path.join(dir, params.filename);

  const response = await fetch(params.url);
  if (!response.ok) {
    throw new Error(
      `Failed to download provider media (${response.status}) from ${params.url}`
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  fs.writeFileSync(destAbs, Buffer.from(arrayBuffer));
  return toRelativeVaultPath(destAbs);
}

/**
 * Extracts a tack-sharp last frame from a completed video clip for `CONT` handoffs.
 */
export async function extractLastFrame(params: {
  videoPath: string;
  projectId: string;
  clipId: string;
}): Promise<string> {
  const inputAbs = resolveVaultPath(params.videoPath);
  const clipsDir = getProjectVaultDir(params.projectId, "clips");
  const outputAbs = path.join(clipsDir, `${params.clipId}_last_frame.png`);

  await new Promise<void>((resolve, reject) => {
    ffmpeg(inputAbs)
      .inputOptions(["-sseof -0.15"])
      .outputOptions(["-frames:v 1", "-update 1", "-q:v 2"])
      .output(outputAbs)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });

  return toRelativeVaultPath(outputAbs);
}

/**
 * Extracts the final frame as a JPEG into `public/assets/frames/{frameName}_last.jpg`
 * and returns the public URL `/assets/frames/{frameName}_last.jpg`.
 */
export async function extractLastFrameToPublicFrames(params: {
  videoPath: string;
  frameName: string;
}): Promise<string> {
  const normalizedVideo = params.videoPath.startsWith("/assets/")
    ? path.join("public", params.videoPath.slice(1))
    : params.videoPath;
  const inputAbs = resolveVaultPath(normalizedVideo);
  const framesDir = path.join(process.cwd(), "public", "assets", "frames");
  fs.mkdirSync(framesDir, { recursive: true });
  const safeName = params.frameName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `${safeName}_last.jpg`;
  const outputAbs = path.join(framesDir, filename);

  await new Promise<void>((resolve, reject) => {
    ffmpeg(inputAbs)
      .inputOptions(["-sseof -0.15"])
      .outputOptions(["-frames:v 1", "-update 1", "-q:v 2"])
      .output(outputAbs)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });

  return `/assets/frames/${filename}`;
}

/**
 * Safe-zone center-cropping for Tier 2 (`4:5`, `2:3`) and Tier 3 (`5:4`, `3:2`)
 * editorial aspect ratios when rendered from a Tier 1 fallback container (`3:4`, `4:3`, `16:9`).
 */
export async function centerCropEditorialVideo(params: {
  inputVideoPath: string;
  projectId: string;
  clipId: string;
  targetRatio: "4:5" | "2:3" | "5:4" | "3:2";
}): Promise<string> {
  const inputAbs = resolveVaultPath(params.inputVideoPath);
  const clipsDir = getProjectVaultDir(params.projectId, "clips");
  const ratioSlug = params.targetRatio.replace(":", "x");
  const outputAbs = path.join(
    clipsDir,
    `${params.clipId}_cropped_${ratioSlug}.mp4`
  );

  const [num, den] = params.targetRatio.split(":").map(Number);
  // Ensure even dimensions for H.264 yuv420p compatibility
  const cropFilter = `crop='trunc(min(iw,ih*${num}/${den})/2)*2':'trunc(min(ih,iw*${den}/${num})/2)*2'`;

  await new Promise<void>((resolve, reject) => {
    ffmpeg(inputAbs)
      .videoFilters(cropFilter)
      .outputOptions([
        "-c:v libx264",
        "-preset veryfast",
        "-crf 18",
        "-pix_fmt yuv420p",
        "-c:a copy",
        "-movflags +faststart",
      ])
      .output(outputAbs)
      .on("end", () => resolve())
      .on("error", (err) => reject(err))
      .run();
  });

  return toRelativeVaultPath(outputAbs);
}

/**
 * Generates a real playable local preview MP4 clip via FFmpeg lavfi when running
 * in local dry-run mode (before live TEIN_API_KEY / KIE_API_KEY are populated),
 * so CONT frame extraction, Tier 2/3 center-cropping, and Stage 4 rough-cut assembly
 * work end-to-end on real media files.
 */
export async function generateLocalSlateVideo(params: {
  projectId: string;
  clipId: string;
  durationSec: number;
  width: number;
  height: number;
  tintHex?: string;
}): Promise<string> {
  const clipsDir = getProjectVaultDir(params.projectId, "clips");
  const outputAbs = path.join(clipsDir, `${params.clipId}.mp4`);
  const evenW = Math.max(320, Math.floor(params.width / 2) * 2);
  const evenH = Math.max(320, Math.floor(params.height / 2) * 2);
  const dur = Math.min(12, Math.max(2, params.durationSec));
  const color = params.tintHex || "0x141b29";

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=${evenW}x${evenH}:d=${dur}:r=24`,
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=220:duration=${dur}`,
    "-vf",
    "geq=lum='lum(X,Y)+18*sin(X/28)+14*cos((Y+N*4)/24)':cb=128:cr=128",
    "-af",
    "volume=0.04",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-shortest",
    "-movflags",
    "+faststart",
    outputAbs,
  ]);

  return toRelativeVaultPath(outputAbs);
}

/**
 * Generates a real PNG reference plate in the Local Media Vault via FFmpeg lavfi.
 */
export async function generateLocalReferencePng(params: {
  projectId: string;
  assetId: string;
  width: number;
  height: number;
  tintHex?: string;
}): Promise<string> {
  const assetsDir = getProjectVaultDir(params.projectId, "assets");
  const outputAbs = path.join(assetsDir, `${params.assetId}.png`);
  const evenW = Math.max(512, Math.floor(params.width / 2) * 2);
  const evenH = Math.max(512, Math.floor(params.height / 2) * 2);
  const color = params.tintHex || "0x1d2432";

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    `color=c=${color}:s=${evenW}x${evenH}:d=1`,
    "-vf",
    "geq=lum='lum(X,Y)+24*exp(-((X-W*0.28)*(X-W*0.28)+(Y-H*0.42)*(Y-H*0.42))/(W*H*0.08))+16*exp(-((X-W*0.72)*(X-W*0.72)+(Y-H*0.45)*(Y-H*0.45))/(W*H*0.09))':cb='128-6*(X/W-0.5)':cr='128+10*(X/W-0.5)'",
    "-frames:v",
    "1",
    outputAbs,
  ]);

  return toRelativeVaultPath(outputAbs);
}

/**
 * Generates a real playable WAV/MP3 audio cue in `./storage/projects/{projectId}/audio/`
 * for local testing when KIE_API_KEY is not yet configured.
 */
export async function generateLocalAudioCue(params: {
  projectId: string;
  trackId: string;
  trackType: "score" | "sfx" | "room_tone";
  durationSec: number;
}): Promise<string> {
  const audioDir = getProjectVaultDir(params.projectId, "audio");
  const outputAbs = path.join(audioDir, `${params.trackId}.wav`);
  const dur = Math.min(20, Math.max(2, params.durationSec));

  const lavfiSource =
    params.trackType === "score"
      ? `sine=frequency=146.83:duration=${dur}`
      : params.trackType === "sfx"
        ? `sine=frequency=880:duration=${Math.min(2, dur)}`
        : `anoisesrc=color=pink:amplitude=0.05:duration=${dur}`;

  await execFileAsync("ffmpeg", [
    "-y",
    "-f",
    "lavfi",
    "-i",
    lavfiSource,
    "-af",
    "afade=t=in:st=0:d=0.3,afade=t=out:st=" + Math.max(0.3, dur - 0.5) + ":d=0.5,volume=0.18",
    outputAbs,
  ]);

  return toRelativeVaultPath(outputAbs);
}

/**
 * Probes exact video stream duration (and fps) via ffprobe so rough-cut
 * crossfade offsets align to exact frame boundaries without AAC padding drift.
 */
async function probeClipTiming(absPath: string): Promise<{
  videoDurationSec: number;
  fps: number;
}> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration:stream=codec_type,r_frame_rate,nb_frames,duration",
    "-of",
    "json",
    absPath,
  ]);
  const parsed = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      r_frame_rate?: string;
      nb_frames?: string;
      duration?: string;
    }>;
  };
  const vStream = (parsed.streams ?? []).find((s) => s.codec_type === "video");
  let fps = 30;
  if (vStream?.r_frame_rate && vStream.r_frame_rate.includes("/")) {
    const [num, den] = vStream.r_frame_rate.split("/").map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      fps = num / den;
    }
  }
  const nbFrames = Number(vStream?.nb_frames ?? 0);
  const streamDur = Number(vStream?.duration ?? 0);
  const formatDur = Number(parsed.format?.duration ?? 0);
  const videoDurationSec =
    nbFrames > 0 && fps > 0
      ? nbFrames / fps
      : streamDur > 0
        ? streamDur
        : formatDur;

  return { videoDurationSec, fps };
}

/**
 * Exports a Rough-Cut Episode Preview MP4 combining available local clip videos
 * using the Stage 4 timeline pipeline:
 * - Optional 4-frame CONT crossfades (`xfade` + `acrossfade`) at specified boundaries
 * - Optional 1080p upscaling (`lanczos`, `setsar=1`, `yuv420p`)
 * - Exact video/audio frame-locked trimming to eliminate AAC padding overhang
 * - Preserves embedded diegetic audio & dialogue (no score/music unless explicitly supplied)
 */
export async function exportEpisodeRoughCut(params: {
  projectId: string;
  episodeId: string;
  clipPaths: string[];
  scoreAudioPath?: string | null;
  duckingDb?: number;
  /** Per-boundary CONT crossfade flags (length = clipPaths.length - 1). */
  crossfadeBoundaries?: boolean[];
  /** Crossfade length in frames (default: 4 frames when crossfadeBoundaries has any true entry). */
  crossfadeFrames?: number;
  /** Optional target output dimensions (e.g. 1920x1080 upscaled preview). */
  outputWidth?: number;
  outputHeight?: number;
  /** Optional target output FPS (defaults to first clip's native FPS). */
  outputFps?: number;
  /** Optional custom filename inside storage/projects/{projectId}/clips/ (non-destructive). */
  outputFilename?: string;
}): Promise<string> {
  const validClips = params.clipPaths
    .map((p) => resolveVaultPath(p))
    .filter((abs) => fs.existsSync(abs));

  if (validClips.length === 0) {
    throw new Error(
      "Generate at least one video clip in Stage 3 before exporting a rough cut."
    );
  }

  const clipsDir = getProjectVaultDir(params.projectId, "clips");
  const safeFilename = params.outputFilename
    ? path.basename(params.outputFilename)
    : `${params.episodeId}_rough_cut.mp4`;
  const stitchedPath = path.join(
    clipsDir,
    `${params.episodeId}_stitched_temp_${Date.now()}.mp4`
  );
  const finalOutputPath = path.join(clipsDir, safeFilename);

  const hasCustomFilterPipeline =
    Boolean(params.outputWidth && params.outputHeight) ||
    Boolean(params.crossfadeBoundaries?.some(Boolean));

  if (!hasCustomFilterPipeline) {
    const concatListPath = path.join(
      clipsDir,
      `${params.episodeId}_concat_list.txt`
    );
    const concatLines = validClips
      .map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
      .join("\n");
    fs.writeFileSync(concatListPath, concatLines, "utf-8");

    await execFileAsync("ffmpeg", [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      concatListPath,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      stitchedPath,
    ]);
    fs.rmSync(concatListPath, { force: true });
  } else {
    const timings = await Promise.all(validClips.map((p) => probeClipTiming(p)));
    const targetFps = params.outputFps ?? Math.round(timings[0]?.fps || 30);
    const xfFrames = params.crossfadeFrames ?? 4;
    const xfSec = Number((xfFrames / targetFps).toFixed(6));
    const scaleChain =
      params.outputWidth && params.outputHeight
        ? `,scale=${params.outputWidth}:${params.outputHeight}:flags=lanczos,setsar=1`
        : ",setsar=1";

    const inputArgs: string[] = [];
    for (const absPath of validClips) {
      inputArgs.push("-i", absPath);
    }

    const filterParts: string[] = [];
    // Normalize every clip to exact frame-locked video & audio durations, uniform fps, pixel format, and 44.1kHz stereo audio
    for (let i = 0; i < validClips.length; i++) {
      const dur = Number(timings[i].videoDurationSec.toFixed(6));
      filterParts.push(
        `[${i}:v]trim=start=0:duration=${dur},setpts=PTS-STARTPTS,fps=${targetFps}${scaleChain},format=yuv420p,settb=1/${targetFps}[v${i}]`
      );
      filterParts.push(
        `[${i}:a]atrim=start=0:duration=${dur},asetpts=PTS-STARTPTS,aresample=44100:async=1,aformat=sample_rates=44100:channel_layouts=stereo[a${i}]`
      );
    }

    let currentV = "v0";
    let currentA = "a0";
    let cumulativeDur = timings[0].videoDurationSec;

    for (let i = 1; i < validClips.length; i++) {
      const isContCrossfade = Boolean(params.crossfadeBoundaries?.[i - 1]);
      const nextV = `v${i}`;
      const nextA = `a${i}`;
      const outV = i === validClips.length - 1 ? "vout" : `vx${i}`;
      const outA = i === validClips.length - 1 ? "aout" : `ax${i}`;

      if (isContCrossfade && xfSec > 0) {
        const offset = Number(Math.max(0, cumulativeDur - xfSec).toFixed(6));
        filterParts.push(
          `[${currentV}][${nextV}]xfade=transition=fade:duration=${xfSec}:offset=${offset}[${outV}]`
        );
        filterParts.push(
          `[${currentA}][${nextA}]acrossfade=d=${xfSec}:c1=tri:c2=tri[${outA}]`
        );
        cumulativeDur = cumulativeDur + timings[i].videoDurationSec - xfSec;
      } else {
        // Hard cut on video; tiny 15ms micro-fade on audio boundary to prevent digital click/pop
        const microFade = 0.015;
        const tailStart = Number(Math.max(0, cumulativeDur - microFade).toFixed(6));
        filterParts.push(
          `[${currentV}][${nextV}]concat=n=2:v=1:a=0,settb=1/${targetFps},setpts=PTS-STARTPTS[${outV}]`
        );
        filterParts.push(
          `[${currentA}]afade=t=out:st=${tailStart}:d=${microFade}[${currentA}f];` +
            `[${nextA}]afade=t=in:st=0:d=${microFade}[${nextA}f];` +
            `[${currentA}f][${nextA}f]concat=n=2:v=0:a=1[${outA}]`
        );
        cumulativeDur = cumulativeDur + timings[i].videoDurationSec;
      }

      currentV = outV;
      currentA = outA;
    }

    if (validClips.length === 1) {
      filterParts.push(`[v0]copy[vout]`);
      filterParts.push(`[a0]acopy[aout]`);
    }

    await execFileAsync("ffmpeg", [
      "-y",
      ...inputArgs,
      "-filter_complex",
      filterParts.join(";"),
      "-map",
      "[vout]",
      "-map",
      "[aout]",
      "-c:v",
      "libx264",
      "-preset",
      "medium",
      "-crf",
      "18",
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(targetFps),
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-ar",
      "44100",
      "-ac",
      "2",
      "-movflags",
      "+faststart",
      stitchedPath,
    ]);
  }

  const scoreAbs = params.scoreAudioPath
    ? resolveVaultPath(params.scoreAudioPath)
    : null;

  if (scoreAbs && fs.existsSync(scoreAbs)) {
    const dbGain = params.duckingDb ?? -20;
    await execFileAsync("ffmpeg", [
      "-y",
      "-i",
      stitchedPath,
      "-i",
      scoreAbs,
      "-filter_complex",
      `[1:a]volume=${dbGain}dB[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
      "-map",
      "0:v",
      "-map",
      "[aout]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      finalOutputPath,
    ]);
    fs.rmSync(stitchedPath, { force: true });
  } else {
    fs.renameSync(stitchedPath, finalOutputPath);
  }

  return toRelativeVaultPath(finalOutputPath);
}
