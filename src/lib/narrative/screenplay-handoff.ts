import type {
  Pass4Block,
  Pass4EpisodeScreenplay,
  Pass4ProvenanceClass,
  Pass4ScreenplayPackageData,
} from "@/lib/narrative/schemas";

/**
 * Authoritative Stage 1 -> Stage 3 Screenplay Handoff Contract.
 *
 * MANDATORY RULE:
 * Stage 3 Pass 1 must slice and block approved screenplay material into
 * production-sized clips without rewriting dialogue, inventing replacement
 * dialogue, or summarizing approved action.
 */
export interface ScreenplayDialogueFragment {
  blockKey: string;
  sceneOrder: number;
  speaker: string;
  text: string;
  /** Inclusive UTF-16 start offset into the authoritative Pass 4 dialogue block text */
  startChar: number;
  /** Exclusive UTF-16 end offset into the authoritative Pass 4 dialogue block text */
  endChar: number;
  provenanceClass: Pass4ProvenanceClass;
}

export interface ClipScreenplaySlice {
  clipCode: string;
  screenplayArtifactId: string;
  screenplaySceneId: string;
  screenplayBlockIds: string[];
  dialogueFragments: ScreenplayDialogueFragment[];
}

export interface DialogueReconstructionReport {
  ok: boolean;
  episodeOrder: number;
  totalDialogueBlocks: number;
  verifiedDialogueBlocks: number;
  errors: string[];
}

export function extractAuthoritativeDialogueBlocks(
  pkg: Pass4ScreenplayPackageData,
  episodeOrder: number
): Array<{ sceneOrder: number; block: Pass4Block }> {
  const ep = pkg.episodes.find((e) => e.episode_order === episodeOrder);
  if (!ep) return [];
  const out: Array<{ sceneOrder: number; block: Pass4Block }> = [];
  for (const sc of ep.scenes) {
    for (const blk of sc.blocks) {
      if (blk.block_type === "dialogue") {
        out.push({ sceneOrder: sc.scene_order, block: blk });
      }
    }
  }
  return out;
}

/**
 * Deterministically slices a single approved Pass 4 dialogue block into exact
 * contiguous UTF-16 fragments without modifying a single character.
 */
export function sliceDialogueBlockIntoFragments(
  sceneOrder: number,
  block: Pass4Block,
  splitOffsets: number[]
): ScreenplayDialogueFragment[] {
  if (block.block_type !== "dialogue") {
    throw new Error(`Block "${block.block_key}" is not a dialogue block`);
  }
  const speaker = block.speaker?.trim() || "UNKNOWN";
  const text = block.text;
  const cleanSplits = Array.from(
    new Set(splitOffsets.filter((o) => o > 0 && o < text.length))
  ).sort((a, b) => a - b);

  const boundaries = [0, ...cleanSplits, text.length];
  const fragments: ScreenplayDialogueFragment[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const startChar = boundaries[i];
    const endChar = boundaries[i + 1];
    fragments.push({
      blockKey: block.block_key,
      sceneOrder,
      speaker,
      text: text.slice(startChar, endChar),
      startChar,
      endChar,
      provenanceClass: block.provenance_class,
    });
  }

  return fragments;
}

/**
 * Proves that concatenating all Stage 3 clip dialogue fragments for an episode
 * reconstructs EVERY approved Pass 4 dialogue block character-for-character
 * with zero rewrites, zero omissions, and zero invented dialogue.
 */
export function verifyDialogueReconstruction(
  pkg: Pass4ScreenplayPackageData,
  episodeOrder: number,
  clipSlices: ClipScreenplaySlice[]
): DialogueReconstructionReport {
  const authoritative = extractAuthoritativeDialogueBlocks(pkg, episodeOrder);
  const authByKey = new Map<string, { sceneOrder: number; block: Pass4Block }>();
  for (const item of authoritative) {
    authByKey.set(item.block.block_key, item);
  }

  const fragmentsByBlockKey = new Map<string, ScreenplayDialogueFragment[]>();
  const errors: string[] = [];

  for (const clip of clipSlices) {
    for (const frag of clip.dialogueFragments) {
      if (!authByKey.has(frag.blockKey)) {
        errors.push(
          `Clip ${clip.clipCode}: invented or unknown dialogue block_key "${frag.blockKey}"`
        );
        continue;
      }
      const list = fragmentsByBlockKey.get(frag.blockKey) ?? [];
      list.push(frag);
      fragmentsByBlockKey.set(frag.blockKey, list);
    }
  }

  let verifiedCount = 0;

  for (const { block } of authoritative) {
    const frags = fragmentsByBlockKey.get(block.block_key);
    if (!frags || frags.length === 0) {
      errors.push(
        `Missing approved dialogue block "${block.block_key}" (${block.speaker ?? "?"})`
      );
      continue;
    }

    const sorted = [...frags].sort((a, b) => a.startChar - b.startChar);

    // Verify speaker fidelity and contiguous UTF-16 offset coverage
    let expectedStart = 0;
    let offsetValid = true;
    for (const f of sorted) {
      if (f.speaker.trim() !== (block.speaker ?? "").trim()) {
        errors.push(
          `Dialogue block "${block.block_key}": speaker mismatch (expected "${block.speaker}", got "${f.speaker}")`
        );
        offsetValid = false;
      }
      if (f.startChar !== expectedStart || f.endChar < f.startChar) {
        errors.push(
          `Dialogue block "${block.block_key}": non-contiguous fragment offsets (expected start=${expectedStart}, got ${f.startChar}..${f.endChar})`
        );
        offsetValid = false;
        break;
      }
      expectedStart = f.endChar;
    }

    if (offsetValid && expectedStart !== block.text.length) {
      errors.push(
        `Dialogue block "${block.block_key}": incomplete coverage (ended at ${expectedStart}, expected ${block.text.length})`
      );
      offsetValid = false;
    }

    const reconstructed = sorted.map((f) => f.text).join("");
    if (reconstructed !== block.text) {
      errors.push(
        `Dialogue block "${block.block_key}": verbatim mismatch (expected ${JSON.stringify(block.text)}, reconstructed ${JSON.stringify(reconstructed)})`
      );
      continue;
    }

    if (offsetValid) {
      verifiedCount += 1;
    }
  }

  return {
    ok: errors.length === 0 && verifiedCount === authoritative.length,
    episodeOrder,
    totalDialogueBlocks: authoritative.length,
    verifiedDialogueBlocks: verifiedCount,
    errors,
  };
}

/**
 * Renders an approved Pass 4 episode screenplay to structured Markdown for
 * `episodes.script_md` while preserving every block_key and verbatim dialogue.
 */
export function renderEpisodeScreenplayMarkdown(
  ep: Pass4EpisodeScreenplay
): string {
  const lines: string[] = [
    `# Episode ${ep.episode_order}: ${ep.title}`,
    ep.estimated_runtime_seconds
      ? `_Estimated Runtime: ~${Math.round(ep.estimated_runtime_seconds)}s_`
      : "",
    "",
  ].filter((l) => l !== "" || true);

  for (const sc of ep.scenes) {
    lines.push(`## Scene ${sc.scene_order} — ${sc.scene_heading}`);
    lines.push("");
    for (const blk of sc.blocks) {
      const tag = `[${blk.block_key} · ${blk.provenance_class}]`;
      if (blk.block_type === "dialogue") {
        lines.push(`**${(blk.speaker ?? "UNKNOWN").toUpperCase()}** ${tag}`);
        lines.push(`> ${blk.text}`);
        lines.push("");
      } else if (blk.block_type === "transition") {
        lines.push(`*${blk.text.toUpperCase()}* ${tag}`);
        lines.push("");
      } else if (blk.block_type === "direction") {
        lines.push(`*(${blk.text})* ${tag}`);
        lines.push("");
      } else {
        lines.push(`${blk.text} ${tag}`);
        lines.push("");
      }
    }
  }

  return lines.join("\n").trim();
}
