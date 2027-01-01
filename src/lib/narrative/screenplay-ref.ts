/**
 * Safe, explicitly namespaced screenplay reference helpers for `episodes.continuity_ledger_json`.
 *
 * Guarantees:
 * 1. Storing a Gate B screenplay reference NEVER overwrites, corrupts, or drops
 *    the actual continuity ledger fields (`timeOfDay`, `characters`, or custom keys).
 * 2. Editing the Continuity Drawer (`timeOfDay`, `characters`) NEVER wipes out
 *    the namespaced `_screenplayRef` block.
 * 3. Backward-compatible with both `_screenplayRef` and legacy top-level
 *    `authoritativeScreenplayArtifactId`.
 */

export const SCREENPLAY_REF_NAMESPACE_KEY = "_screenplayRef" as const;

export interface NamespacedScreenplayRef {
  artifactId: string;
  gateBArtifactId?: string | null;
  episodeArchitectureVersion: string;
  episodeOrder: number;
  sceneCount: number;
  approvedAt: string;
}

function safeParseObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/**
 * Safely merges `_screenplayRef` into `continuity_ledger_json` while guaranteeing
 * valid continuity ledger structure (`timeOfDay`, `characters`) and preserving
 * all existing continuity data.
 */
export function mergeScreenplayRefIntoLedger(
  existingLedgerRaw: string | null | undefined,
  ref: NamespacedScreenplayRef
): string {
  const prev = safeParseObject(existingLedgerRaw);
  const timeOfDay =
    typeof prev.timeOfDay === "string" && prev.timeOfDay.trim()
      ? prev.timeOfDay
      : "Continuous";
  const characters = Array.isArray(prev.characters) ? prev.characters : [];

  // Remove any legacy flat keys so the ledger stays clean and namespaced
  const cleaned: Record<string, unknown> = { ...prev };
  delete cleaned.authoritativeScreenplayArtifactId;
  delete cleaned.episodeArchitectureVersion;
  delete cleaned.sceneCount;

  return JSON.stringify({
    ...cleaned,
    timeOfDay,
    characters,
    [SCREENPLAY_REF_NAMESPACE_KEY]: ref,
  });
}

/**
 * Safely saves an updated Continuity Ledger (`timeOfDay`, `characters`) while
 * preserving any existing `_screenplayRef` namespace from Gate B.
 */
export function mergeContinuityLedgerPreservingScreenplayRef(
  existingLedgerRaw: string | null | undefined,
  nextLedgerRaw: string
): string {
  const prev = safeParseObject(existingLedgerRaw);
  const next = safeParseObject(nextLedgerRaw);
  const existingRef = extractScreenplayRefFromLedger(existingLedgerRaw);

  const timeOfDay =
    typeof next.timeOfDay === "string" && next.timeOfDay.trim()
      ? next.timeOfDay
      : typeof prev.timeOfDay === "string" && prev.timeOfDay.trim()
        ? prev.timeOfDay
        : "Continuous";
  const characters = Array.isArray(next.characters)
    ? next.characters
    : Array.isArray(prev.characters)
      ? prev.characters
      : [];

  const merged: Record<string, unknown> = {
    ...next,
    timeOfDay,
    characters,
  };

  if (existingRef && !merged[SCREENPLAY_REF_NAMESPACE_KEY]) {
    merged[SCREENPLAY_REF_NAMESPACE_KEY] = existingRef;
  }

  return JSON.stringify(merged);
}

/**
 * Extracts the namespaced `_screenplayRef` from `continuity_ledger_json`,
 * with backward-compatible fallback to legacy top-level `authoritativeScreenplayArtifactId`.
 */
export function extractScreenplayRefFromLedger(
  raw: string | null | undefined
): NamespacedScreenplayRef | null {
  const obj = safeParseObject(raw);
  const ns = obj[SCREENPLAY_REF_NAMESPACE_KEY];
  if (ns && typeof ns === "object" && !Array.isArray(ns)) {
    const rec = ns as Record<string, unknown>;
    if (typeof rec.artifactId === "string" && rec.artifactId.trim()) {
      return {
        artifactId: rec.artifactId.trim(),
        gateBArtifactId:
          typeof rec.gateBArtifactId === "string" ? rec.gateBArtifactId : null,
        episodeArchitectureVersion:
          typeof rec.episodeArchitectureVersion === "string"
            ? rec.episodeArchitectureVersion
            : "unknown",
        episodeOrder:
          typeof rec.episodeOrder === "number" ? rec.episodeOrder : 1,
        sceneCount: typeof rec.sceneCount === "number" ? rec.sceneCount : 0,
        approvedAt:
          typeof rec.approvedAt === "string"
            ? rec.approvedAt
            : new Date().toISOString(),
      };
    }
  }

  // Backward compatibility: legacy flat key
  if (
    typeof obj.authoritativeScreenplayArtifactId === "string" &&
    obj.authoritativeScreenplayArtifactId.trim()
  ) {
    return {
      artifactId: obj.authoritativeScreenplayArtifactId.trim(),
      gateBArtifactId: null,
      episodeArchitectureVersion:
        typeof obj.episodeArchitectureVersion === "string"
          ? obj.episodeArchitectureVersion
          : "legacy",
      episodeOrder: 1,
      sceneCount: typeof obj.sceneCount === "number" ? obj.sceneCount : 0,
      approvedAt: new Date().toISOString(),
    };
  }

  return null;
}
