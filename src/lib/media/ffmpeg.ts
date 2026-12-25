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
 * Exports a Rough-Cut Episode Preview MP4 combining available local clip videos
 * and ducking the episode's active score track by `duckingDb` (e.g. -20 dB).
 */
export async function exportEpisodeRoughCut(params: {
  projectId: string;
  episodeId: string;
  clipPaths: string[];
  scoreAudioPath?: string | null;
  duckingDb?: number;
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
  const concatListPath = path.join(
    clipsDir,
    `${params.episodeId}_concat_list.txt`
  );
  const concatLines = validClips
    .map((p) => `file '${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
    .join("\n");
  fs.writeFileSync(concatListPath, concatLines, "utf-8");

  const stitchedPath = path.join(
    clipsDir,
    `${params.episodeId}_stitched_temp.mp4`
  );
  const finalOutputPath = path.join(
    clipsDir,
    `${params.episodeId}_rough_cut.mp4`
  );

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

  fs.rmSync(concatListPath, { force: true });
  return toRelativeVaultPath(finalOutputPath);
}
