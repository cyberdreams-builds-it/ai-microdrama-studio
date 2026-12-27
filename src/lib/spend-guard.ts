import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { studioSettings } from "@/db/schema";

export type QueueTier = "vip" | "standard" | "priority";

export interface SpendGuardCheck {
  estimatedCostUsd: number;
  currentSessionSpendUsd: number;
  maxSessionSpendUsd: number;
  allowed: boolean; // False blocks API dispatch until user raises cap
  projectedSpendUsd: number;
  remainingBudgetUsd: number;
  warning?: string;
  reason?: string;
}

export class SpendGuardError extends Error {
  public readonly check: SpendGuardCheck;
  public readonly statusCode = 402;

  constructor(message: string, check: SpendGuardCheck) {
    super(message);
    this.name = "SpendGuardError";
    this.check = check;
  }
}

/**
 * Per-second video cost estimator (USD) across providers & queue tiers.
 * Tein VIP slow-queue endpoints cut per-second render costs ~50-60% compared to standard/priority.
 */
const VIDEO_RATE_PER_SEC_USD: Record<
  string,
  { vip: number; standard: number; priority: number }
> = {
  seedance_2_5: { vip: 0.02, standard: 0.045, priority: 0.065 },
  kling_4_5: { vip: 0.03, standard: 0.06, priority: 0.085 },
  magi_2: { vip: 0.035, standard: 0.065, priority: 0.09 },
  happywan: { vip: 0.015, standard: 0.03, priority: 0.045 },
  muse_video_2: { vip: 0.025, standard: 0.05, priority: 0.07 },
  flow_manual: { vip: 0, standard: 0, priority: 0 },
};

const IMAGE_RATE_USD: Record<string, number> = {
  // Tein production IDs
  nano_banana_3: 0.04,
  seedream_5_5: 0.035,
  gpt_image_2_6: 0.06,
  muse_image_2: 0.04,
  // OpenRouter testing IDs (POST /api/v1/images)
  "meta/muse-image-2": 0.01,
  "bytedance-seed/seedream-5-5": 0.035,
  "google/gemini-nano-banana-2.1": 0.03,
  "google/gemini-nano-banana-3": 0.04,
  "openai/gpt-image-2.6-flare": 0.06,
};

const AUDIO_RATE_USD: Record<"score" | "sfx" | "room_tone" | "stem_vocal", number> = {
  score: 0.06, // Kie.ai $0.06/song per spec
  sfx: 0.02,
  room_tone: 0.02,
  stem_vocal: 0.03,
};

export function estimateVideoCostUsd(params: {
  model: string;
  queueTier: QueueTier;
  durationSec: number;
  resolution?: "480p" | "720p" | "1080p" | "4k";
  referenceVideoSec?: number;
}): { costUsd: number; warning?: string } {
  const rates = VIDEO_RATE_PER_SEC_USD[params.model] ?? {
    vip: 0.025,
    standard: 0.05,
    priority: 0.075,
  };
  const basePerSec = rates[params.queueTier] ?? rates.vip;
  const resMultiplier =
    params.resolution === "4k"
      ? 1.8
      : params.resolution === "1080p"
        ? 1.25
        : params.resolution === "480p"
          ? 0.65
          : 1.0;

  const billableSec =
    Math.max(1, params.durationSec) + Math.max(0, params.referenceVideoSec ?? 0);
  const costUsd = Number((billableSec * basePerSec * resMultiplier).toFixed(4));

  const warning =
    params.referenceVideoSec && params.referenceVideoSec > 0
      ? `Reference-video billing active: charging ${params.referenceVideoSec}s input + ${params.durationSec}s output (${billableSec}s total).`
      : undefined;

  return { costUsd, warning };
}

export function estimateImageCostUsd(model: string): number {
  return IMAGE_RATE_USD[model] ?? 0.04;
}

export function estimateAudioCostUsd(
  trackType: "score" | "sfx" | "room_tone" | "stem_vocal"
): number {
  return AUDIO_RATE_USD[trackType] ?? 0.04;
}

export function getStudioSettings() {
  const existing = db
    .select()
    .from(studioSettings)
    .where(eq(studioSettings.id, 1))
    .get();

  if (existing) return existing;

  db.insert(studioSettings)
    .values({
      id: 1,
      maxSessionSpendUsd: 5.0,
      currentSessionSpendUsd: 0.0,
      defaultQueueTier: "vip",
      askBeforeGenerating: 1,
    })
    .run();

  return db
    .select()
    .from(studioSettings)
    .where(eq(studioSettings.id, 1))
    .get()!;
}

/**
 * Mandatory Spend Guard Middleware check:
 * Before any paid Tein, Kie.ai, or Higgsfield request is dispatched, verifies:
 *   current_session_spend_usd + estimated_cost_usd <= max_session_spend_usd
 */
export function checkSpendGuard(
  estimatedCostUsd: number,
  options?: { warning?: string }
): SpendGuardCheck {
  const settings = getStudioSettings();
  const current = Number(settings.currentSessionSpendUsd.toFixed(4));
  const cap = Number(settings.maxSessionSpendUsd.toFixed(4));
  const estimated = Number(Math.max(0, estimatedCostUsd).toFixed(4));
  const projected = Number((current + estimated).toFixed(4));
  const remaining = Number(Math.max(0, cap - current).toFixed(4));
  const allowed = projected <= cap + 1e-9;

  return {
    estimatedCostUsd: estimated,
    currentSessionSpendUsd: current,
    maxSessionSpendUsd: cap,
    projectedSpendUsd: projected,
    remainingBudgetUsd: remaining,
    allowed,
    warning: options?.warning,
    reason: allowed
      ? undefined
      : `Spend Guard blocked dispatch: this job costs $${estimated.toFixed(2)}, bringing session spend to $${projected.toFixed(2)} which exceeds your $${cap.toFixed(2)} cap ($${remaining.toFixed(2)} remaining). Raise the Session Spend Cap or reset session spend in Top Bar Settings to proceed.`,
  };
}

export function enforceSpendGuard(
  estimatedCostUsd: number,
  options?: { warning?: string }
): SpendGuardCheck {
  const check = checkSpendGuard(estimatedCostUsd, options);
  if (!check.allowed) {
    throw new SpendGuardError(
      check.reason ?? "Session spend cap exceeded.",
      check
    );
  }
  return check;
}

export function commitSessionSpend(costUsd: number) {
  if (costUsd <= 0) return getStudioSettings();
  db.update(studioSettings)
    .set({
      currentSessionSpendUsd: sql`ROUND(${studioSettings.currentSessionSpendUsd} + ${costUsd}, 4)`,
    })
    .where(eq(studioSettings.id, 1))
    .run();
  return getStudioSettings();
}

export function updateStudioSettings(patch: {
  maxSessionSpendUsd?: number;
  resetSessionSpend?: boolean;
  defaultQueueTier?: QueueTier;
  askBeforeGenerating?: boolean;
}) {
  const current = getStudioSettings();
  db.update(studioSettings)
    .set({
      maxSessionSpendUsd:
        patch.maxSessionSpendUsd !== undefined
          ? Math.max(0, patch.maxSessionSpendUsd)
          : current.maxSessionSpendUsd,
      currentSessionSpendUsd: patch.resetSessionSpend
        ? 0
        : current.currentSessionSpendUsd,
      defaultQueueTier: patch.defaultQueueTier ?? current.defaultQueueTier,
      askBeforeGenerating:
        patch.askBeforeGenerating !== undefined
          ? patch.askBeforeGenerating
            ? 1
            : 0
          : current.askBeforeGenerating,
    })
    .where(eq(studioSettings.id, 1))
    .run();
  return getStudioSettings();
}
