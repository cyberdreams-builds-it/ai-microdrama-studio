import { eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { studioSettings } from "@/db/schema";
import type {
  OpenRouterVideoModelId,
  VideoProviderId,
  VideoResolution,
} from "@/lib/adapters/types";
import { getCachedOpenRouterVideoCapabilitiesSync } from "@/lib/openrouter-video-models";

export type QueueTier = "vip" | "standard" | "priority";

export interface SpendGuardCheck {
  estimatedCostUsd: number;
  currentSessionSpendUsd: number;
  pendingReservationsUsd: number;
  unresolvedLiabilityUsd: number;
  effectiveCommittedSpendUsd: number;
  maxSessionSpendUsd: number;
  allowed: boolean; // False blocks API dispatch until user raises cap or resolves liability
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
  if (
    params.model === "meta/muse-video-2" ||
    params.model === "alibaba/happywan" ||
    params.model === "alibaba/wan-3.0"
  ) {
    const caps = getCachedOpenRouterVideoCapabilitiesSync();
    const cap = caps[params.model];
    const resKey: VideoResolution =
      params.model === "meta/muse-video-2"
        ? "720p"
        : params.resolution === "480p" || params.resolution === "1080p"
          ? params.resolution
          : "720p";
    const ratePerSec = cap.ratesPerSecUsd[resKey] ?? cap.ratesPerSecUsd["720p"];
    const minDur = params.model === "meta/muse-video-2" ? 4 : 2;
    const maxDur = params.model === "alibaba/happywan" ? 45 : 30;
    const clampedSec = Math.min(
      maxDur,
      Math.max(minDur, Math.round(params.durationSec || 10))
    );
    return {
      costUsd: Number((clampedSec * ratePerSec).toFixed(4)),
    };
  }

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
      videoProvider: "openrouter",
      openrouterVideoModel: "meta/muse-video-2",
      defaultVideoResolution: "720p",
      preferredNonMuseResolution: "720p",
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
  const current = Number(settings.currentSessionSpendUsd.toFixed(6));
  const pendingRes = getPendingEstimatedReservationsUsd();
  const unresolvedLiab = getUnresolvedLiabilityUsd();
  const effectiveCommitted = Number(
    (current + pendingRes + unresolvedLiab).toFixed(6)
  );
  const cap = Number(settings.maxSessionSpendUsd.toFixed(6));
  const estimated = Number(Math.max(0, estimatedCostUsd).toFixed(6));
  const projected = Number((effectiveCommitted + estimated).toFixed(6));
  const remaining = Number(Math.max(0, cap - effectiveCommitted).toFixed(6));
  const allowed = projected <= cap + 1e-9;

  return {
    estimatedCostUsd: estimated,
    currentSessionSpendUsd: current,
    pendingReservationsUsd: pendingRes,
    unresolvedLiabilityUsd: unresolvedLiab,
    effectiveCommittedSpendUsd: effectiveCommitted,
    maxSessionSpendUsd: cap,
    projectedSpendUsd: projected,
    remainingBudgetUsd: remaining,
    allowed,
    warning: options?.warning,
    reason: allowed
      ? undefined
      : `Spend Guard blocked dispatch: this job estimates $${estimated.toFixed(4)}, bringing effective session total to $${projected.toFixed(4)} (actual $${current.toFixed(4)} + pending $${pendingRes.toFixed(4)} + unresolved liability $${unresolvedLiab.toFixed(4)}), which exceeds your $${cap.toFixed(2)} cap ($${remaining.toFixed(4)} remaining).`,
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

// ============================================================================
// Paid Text-Model Spend Reservation & Idempotent Actual-Cost Reconciliation
// ============================================================================

export type SpendReservationStatus =
  | "pending"
  | "reconciled"
  | "unresolved_liability"
  | "released_zero_billed";

export interface SpendReservation {
  reservationId: string;
  estimatedCostUsd: number;
  description: string;
  createdAt: number;
  updatedAt: number;
  status: SpendReservationStatus;
  reconciled: boolean;
  actualCostUsd: number | null;
  generationIds: string[];
  unresolvedReason?: string;
}

export interface SpendAccountingSnapshot {
  actualExpenditureUsd: number;
  pendingEstimatedReservationsUsd: number;
  unresolvedLiabilityUsd: number;
  effectiveCommittedUsd: number;
  maxSessionSpendUsd: number;
  remainingBudgetUsd: number;
  unresolvedReservations: SpendReservation[];
}

declare global {
  // eslint-disable-next-line no-var
  var __dramaStudioSpendReservations: Map<string, SpendReservation> | undefined;
}

function getReservationMap(): Map<string, SpendReservation> {
  if (!global.__dramaStudioSpendReservations) {
    global.__dramaStudioSpendReservations = new Map();
  }
  return global.__dramaStudioSpendReservations;
}

export function getPendingEstimatedReservationsUsd(): number {
  let total = 0;
  for (const r of getReservationMap().values()) {
    if (r.status === "pending") total += r.estimatedCostUsd;
  }
  return Number(total.toFixed(6));
}

export function getUnresolvedLiabilityUsd(): number {
  let total = 0;
  for (const r of getReservationMap().values()) {
    if (r.status === "unresolved_liability") total += r.estimatedCostUsd;
  }
  return Number(total.toFixed(6));
}

export function getActiveReservedSpendUsd(): number {
  return Number(
    (getPendingEstimatedReservationsUsd() + getUnresolvedLiabilityUsd()).toFixed(6)
  );
}

export function getSpendAccountingSnapshot(): SpendAccountingSnapshot {
  const settings = getStudioSettings();
  const actualExpenditureUsd = Number(settings.currentSessionSpendUsd.toFixed(6));
  const pendingEstimatedReservationsUsd = getPendingEstimatedReservationsUsd();
  const unresolvedLiabilityUsd = getUnresolvedLiabilityUsd();
  const effectiveCommittedUsd = Number(
    (
      actualExpenditureUsd +
      pendingEstimatedReservationsUsd +
      unresolvedLiabilityUsd
    ).toFixed(6)
  );
  const maxSessionSpendUsd = Number(settings.maxSessionSpendUsd.toFixed(6));
  const remainingBudgetUsd = Number(
    Math.max(0, maxSessionSpendUsd - effectiveCommittedUsd).toFixed(6)
  );
  const unresolvedReservations = Array.from(getReservationMap().values()).filter(
    (r) => r.status === "unresolved_liability"
  );

  return {
    actualExpenditureUsd,
    pendingEstimatedReservationsUsd,
    unresolvedLiabilityUsd,
    effectiveCommittedUsd,
    maxSessionSpendUsd,
    remainingBudgetUsd,
    unresolvedReservations,
  };
}

export function estimateTextCallCostUsd(params: {
  modelSlug: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  promptRatePerTokenUsd?: number | null;
  completionRatePerTokenUsd?: number | null;
}): number {
  const slug = (params.modelSlug || "").trim().toLowerCase();
  if (slug.endsWith(":free") || slug === "openrouter/free") {
    return 0;
  }
  // Conservative fallback per-token rates if live endpoint pricing wasn't available
  const promptRate =
    typeof params.promptRatePerTokenUsd === "number" &&
    Number.isFinite(params.promptRatePerTokenUsd) &&
    params.promptRatePerTokenUsd >= 0
      ? params.promptRatePerTokenUsd
      : 0.000003; // $3 / 1M input tokens fallback
  const completionRate =
    typeof params.completionRatePerTokenUsd === "number" &&
    Number.isFinite(params.completionRatePerTokenUsd) &&
    params.completionRatePerTokenUsd >= 0
      ? params.completionRatePerTokenUsd
      : 0.000015; // $15 / 1M output tokens fallback

  const cost =
    Math.max(0, params.estimatedInputTokens) * promptRate +
    Math.max(0, params.estimatedOutputTokens) * completionRate;
  return Number(cost.toFixed(6));
}

/**
 * Reserves estimated spend BEFORE dispatching a paid text-model request.
 * `enforceSpendGuard` automatically includes actual spend + pending reservations + unresolved liabilities,
 * preventing concurrent or post-unresolved calls from exceeding `maxSessionSpendUsd`.
 *
 * NOTE: A reservation is strictly an upper-bound estimate — NEVER treated as actual expenditure.
 */
export function reserveSessionSpend(params: {
  reservationId: string;
  estimatedCostUsd: number;
  description: string;
}): SpendReservation {
  const map = getReservationMap();
  const existing = map.get(params.reservationId);
  if (existing) return existing;

  const est = Number(Math.max(0, params.estimatedCostUsd).toFixed(6));
  if (est > 0) {
    enforceSpendGuard(est);
  }

  const now = Date.now();
  const reservation: SpendReservation = {
    reservationId: params.reservationId,
    estimatedCostUsd: est,
    description: params.description,
    createdAt: now,
    updatedAt: now,
    status: "pending",
    reconciled: false,
    actualCostUsd: null,
    generationIds: [],
  };
  map.set(params.reservationId, reservation);
  return reservation;
}

/**
 * Idempotently reconciles a spend reservation after request completion or failure.
 *
 * Strict accounting rules:
 * 1. If `actualCostUsd !== null` (settled actual cost from inline response or `/api/v1/generation?id=...`):
 *    Commits ONLY `actualCostUsd`, marks `status = "reconciled"`, and releases the reservation once.
 * 2. If `actualCostUsd === null` AND `confirmedZeroBilled === true` (e.g. free model or pre-billing HTTP 4xx):
 *    Commits `$0`, marks `status = "released_zero_billed"`, and releases the reservation.
 * 3. If `actualCostUsd === null` AND `confirmedZeroBilled !== true` (billable call occurred, but actual cost
 *    could not be settled): DOES NOT commit `$0` as actual expenditure and DOES NOT release the reservation.
 *    Transitions to `status = "unresolved_liability"` so it continues blocking spend beyond the cap until
 *    explicit reconciliation or authorized release.
 * 4. Reconciling an already-reconciled or already-released reservation is a strict no-op (never double-bills).
 */
export function reconcileSessionSpend(params: {
  reservationId: string;
  actualCostUsd: number | null;
  confirmedZeroBilled?: boolean;
  generationIds?: string[];
  unresolvedReason?: string;
}): {
  status: SpendReservationStatus;
  alreadyReconciled: boolean;
  committedActualCostUsd: number;
  releasedEstimatedCostUsd: number;
  preservedUnresolvedLiabilityUsd: number;
} {
  const map = getReservationMap();
  const existing = map.get(params.reservationId);
  const now = Date.now();

  if (
    existing &&
    (existing.status === "reconciled" ||
      existing.status === "released_zero_billed")
  ) {
    return {
      status: existing.status,
      alreadyReconciled: true,
      committedActualCostUsd: 0,
      releasedEstimatedCostUsd: 0,
      preservedUnresolvedLiabilityUsd: 0,
    };
  }

  const hasSettledActual =
    typeof params.actualCostUsd === "number" &&
    Number.isFinite(params.actualCostUsd) &&
    params.actualCostUsd >= 0;

  if (hasSettledActual) {
    const actual = Number(params.actualCostUsd!.toFixed(6));
    const releasedEst = existing?.estimatedCostUsd ?? 0;

    if (actual > 0) {
      commitSessionSpend(actual);
    }

    const updated: SpendReservation = existing
      ? {
          ...existing,
          status: "reconciled",
          reconciled: true,
          actualCostUsd: actual,
          generationIds:
            params.generationIds && params.generationIds.length > 0
              ? params.generationIds
              : existing.generationIds,
          unresolvedReason: undefined,
          updatedAt: now,
        }
      : {
          reservationId: params.reservationId,
          estimatedCostUsd: 0,
          description: "direct-reconciliation",
          createdAt: now,
          updatedAt: now,
          status: "reconciled",
          reconciled: true,
          actualCostUsd: actual,
          generationIds: params.generationIds ?? [],
        };
    map.set(params.reservationId, updated);

    return {
      status: "reconciled",
      alreadyReconciled: false,
      committedActualCostUsd: actual,
      releasedEstimatedCostUsd: releasedEst,
      preservedUnresolvedLiabilityUsd: 0,
    };
  }

  if (params.confirmedZeroBilled) {
    const releasedEst = existing?.estimatedCostUsd ?? 0;
    if (existing) {
      existing.status = "released_zero_billed";
      existing.reconciled = true;
      existing.actualCostUsd = 0;
      existing.updatedAt = now;
    }
    return {
      status: "released_zero_billed",
      alreadyReconciled: false,
      committedActualCostUsd: 0,
      releasedEstimatedCostUsd: releasedEst,
      preservedUnresolvedLiabilityUsd: 0,
    };
  }

  // Unresolved actual cost on a potentially billable paid request -> preserve as unresolved_liability!
  const preserved = existing?.estimatedCostUsd ?? 0;
  if (existing) {
    existing.status = "unresolved_liability";
    existing.reconciled = false;
    existing.actualCostUsd = null;
    if (params.generationIds && params.generationIds.length > 0) {
      existing.generationIds = Array.from(
        new Set([...existing.generationIds, ...params.generationIds])
      );
    }
    existing.unresolvedReason =
      params.unresolvedReason ||
      "Actual usage cost was not returned inline and generation settlement lookup was unavailable.";
    existing.updatedAt = now;
  }

  return {
    status: "unresolved_liability",
    alreadyReconciled: false,
    committedActualCostUsd: 0,
    releasedEstimatedCostUsd: 0,
    preservedUnresolvedLiabilityUsd: preserved,
  };
}

/**
 * Explicit authorized intervention to release an unresolved liability reservation
 * (e.g. after manual OpenRouter dashboard verification).
 */
export function authorizeReleaseUnresolvedReservation(params: {
  reservationId: string;
  authorizedReason: string;
  settledActualCostUsd?: number | null;
}): {
  released: boolean;
  committedActualCostUsd: number;
  status: SpendReservationStatus | "not_found";
} {
  const map = getReservationMap();
  const existing = map.get(params.reservationId);
  if (!existing) {
    return { released: false, committedActualCostUsd: 0, status: "not_found" };
  }
  if (
    existing.status === "reconciled" ||
    existing.status === "released_zero_billed"
  ) {
    return {
      released: false,
      committedActualCostUsd: 0,
      status: existing.status,
    };
  }

  if (
    typeof params.settledActualCostUsd === "number" &&
    Number.isFinite(params.settledActualCostUsd) &&
    params.settledActualCostUsd >= 0
  ) {
    const res = reconcileSessionSpend({
      reservationId: params.reservationId,
      actualCostUsd: params.settledActualCostUsd,
    });
    return {
      released: true,
      committedActualCostUsd: res.committedActualCostUsd,
      status: res.status,
    };
  }

  existing.status = "released_zero_billed";
  existing.reconciled = true;
  existing.actualCostUsd = 0;
  existing.unresolvedReason = `Authorized release: ${params.authorizedReason}`;
  existing.updatedAt = Date.now();
  return {
    released: true,
    committedActualCostUsd: 0,
    status: "released_zero_billed",
  };
}

/** Test-only helper to reset in-memory reservations cleanly between unit tests */
export function __resetSpendReservationsForTest() {
  getReservationMap().clear();
}

export function updateStudioSettings(patch: {
  maxSessionSpendUsd?: number;
  resetSessionSpend?: boolean;
  defaultQueueTier?: QueueTier;
  askBeforeGenerating?: boolean;
  videoProvider?: VideoProviderId;
  openrouterVideoModel?: OpenRouterVideoModelId;
  defaultVideoResolution?: VideoResolution;
}) {
  const current = getStudioSettings();
  const nextModel = (patch.openrouterVideoModel ??
    current.openrouterVideoModel ??
    "meta/muse-video-2") as OpenRouterVideoModelId;

  let nextPreferredNonMuse = (current.preferredNonMuseResolution ??
    "720p") as VideoResolution;
  if (
    patch.defaultVideoResolution &&
    nextModel !== "meta/muse-video-2"
  ) {
    nextPreferredNonMuse = patch.defaultVideoResolution;
  }

  let nextResolution: VideoResolution;
  if (nextModel === "meta/muse-video-2") {
    // Smart Model Guard: Muse Video 2 always locks to 720p while remembering previous non-Muse choice
    nextResolution = "720p";
  } else if (patch.defaultVideoResolution) {
    nextResolution = patch.defaultVideoResolution;
  } else if (
    patch.openrouterVideoModel &&
    current.openrouterVideoModel === "meta/muse-video-2"
  ) {
    // Restore user's remembered resolution when switching from Muse Video 2 to HappyWan / Wan 3.0
    nextResolution = nextPreferredNonMuse;
  } else {
    nextResolution = (current.defaultVideoResolution ??
      "720p") as VideoResolution;
  }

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
      videoProvider: patch.videoProvider ?? current.videoProvider ?? "openrouter",
      openrouterVideoModel: nextModel,
      defaultVideoResolution: nextResolution,
      preferredNonMuseResolution: nextPreferredNonMuse,
    })
    .where(eq(studioSettings.id, 1))
    .run();
  return getStudioSettings();
}
