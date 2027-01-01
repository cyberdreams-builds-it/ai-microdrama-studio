import crypto from "node:crypto";
import Ajv2020, { type ErrorObject } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { isRealApiKey } from "@/lib/adapters/types";
import {
  estimateTextCallCostUsd,
  reconcileSessionSpend,
  reserveSessionSpend,
} from "@/lib/spend-guard";

// ============================================================================
// Narrative Model Benchmark Pool & Explicit Reasoning Configuration
// ============================================================================

export type ReasoningEffort = "none" | "low" | "medium" | "high";

export const DEFAULT_NARRATIVE_MODEL = "z-ai/glm-5.3:free";

export interface NarrativeModelCandidate {
  slug: string;
  label: string;
  tier: "free" | "paid";
  family: "glm" | "anthropic" | "openai" | "other";
  defaultReasoningEffort: ReasoningEffort;
}

export const NARRATIVE_MODEL_BENCHMARK_POOL: readonly NarrativeModelCandidate[] =
  [
    {
      slug: "z-ai/glm-5.3:free",
      label: "Z.ai: GLM 5.3 · Free (Baseline)",
      tier: "free",
      family: "glm",
      defaultReasoningEffort: "medium",
    },
    {
      slug: "anthropic/claude-sonnet-5.6",
      label: "Anthropic: Claude Sonnet 5.6",
      tier: "paid",
      family: "anthropic",
      defaultReasoningEffort: "medium",
    },
    {
      slug: "openai/gpt-6-sol",
      label: "OpenAI: GPT-6 Sol",
      tier: "paid",
      family: "openai",
      defaultReasoningEffort: "medium",
    },
  ] as const;

export interface ModelEndpointCapability {
  providerName: string;
  tag?: string;
  supportsStructuredOutputs: boolean;
  supportsResponseFormat: boolean;
  supportsReasoning: boolean;
  promptPricePerTokenUsd: number | null;
  completionPricePerTokenUsd: number | null;
  contextLength: number | null;
}

export interface ModelCapabilitySummary {
  modelSlug: string;
  fetchedAt: number;
  source: "live_endpoints" | "fallback";
  endpoints: ModelEndpointCapability[];
  allEndpointsSupportStructuredOutputs: boolean;
  someEndpointsSupportStructuredOutputs: boolean;
  supportingProviders: string[];
  supportsReasoning: boolean;
  minPromptPricePerTokenUsd: number | null;
  minCompletionPricePerTokenUsd: number | null;
}

export interface OpenRouterUsageRecord {
  promptTokens: number;
  /** Includes `reasoningTokens` per OpenRouter Chat Completions / Responses API accounting */
  completionTokens: number;
  /** Subset of `completionTokens` (must satisfy `0 <= reasoningTokens <= completionTokens`) */
  reasoningTokens: number;
  cachedTokens: number;
  /** Equals `promptTokens + completionTokens` */
  totalTokens: number;
  /** Actual cost reported by OpenRouter (`usage.cost` or `/api/v1/generation`), or null if unreported — NEVER an estimate */
  actualCostUsd: number | null;
  actualCostReported: boolean;
  costSource: "inline" | "generation_lookup" | "unreported";
  usageValid: boolean;
  usageValidationErrors: string[];
}

export interface RequestAttemptRecord {
  attemptNumber: number;
  attemptId: string;
  generationId: string | null;
  kind: "initial" | "transient_retry" | "schema_repair";
  modelSlug: string;
  providerName: string | null;
  httpStatus: number | null;
  latencyMs: number;
  usage: OpenRouterUsageRecord | null;
  error: string | null;
  timestamp: string;
}

export type CostResolutionStatus =
  | "settled_inline"
  | "settled_via_generation_lookup"
  | "free_model"
  | "unresolved_liability";

export interface StructuredCallResult<T = Record<string, unknown>> {
  ok: true;
  data: T;
  rawText: string;
  modelSlug: string;
  resolvedModel: string;
  providerName: string | null;
  structuredOutputMode: "strict_json_schema" | "json_prompt_fallback";
  downgradedFromStrictSchema: boolean;
  downgradeReason: string | null;
  reasoningConfigSent: Record<string, unknown> | null;
  attempts: RequestAttemptRecord[];
  aggregateUsage: {
    promptTokens: number;
    completionTokens: number;
    reasoningTokens: number;
    cachedTokens: number;
    totalTokens: number;
    actualCostUsd: number | null;
    estimatedReservationUsd: number;
    unresolvedLiabilityUsd: number;
    costResolutionStatus: CostResolutionStatus;
    reservationId: string;
    billableAttemptCount: number;
    usageValid: boolean;
    usageValidationErrors: string[];
  };
}

export class StructuredOutputUnsupportedError extends Error {
  public readonly modelSlug: string;
  public readonly capability: ModelCapabilitySummary;

  constructor(modelSlug: string, capability: ModelCapabilitySummary) {
    super(
      `Model "${modelSlug}" has no OpenRouter provider endpoint advertising structured_outputs JSON Schema support.`
    );
    this.name = "StructuredOutputUnsupportedError";
    this.modelSlug = modelSlug;
    this.capability = capability;
  }
}

export class SchemaValidationFailedError extends Error {
  public readonly rawResponse: string;
  public readonly validationErrors: string[];
  public readonly attempts: RequestAttemptRecord[];

  constructor(
    message: string,
    rawResponse: string,
    validationErrors: string[],
    attempts: RequestAttemptRecord[]
  ) {
    super(message);
    this.name = "SchemaValidationFailedError";
    this.rawResponse = rawResponse;
    this.validationErrors = validationErrors;
    this.attempts = attempts;
  }
}

export class AmbiguousInterruptedRequestError extends Error {
  public readonly attempts: RequestAttemptRecord[];
  public readonly ambiguousInterrupted = true;

  constructor(message: string, attempts: RequestAttemptRecord[]) {
    super(message);
    this.name = "AmbiguousInterruptedRequestError";
    this.attempts = attempts;
  }
}

// ============================================================================
// Provider-Endpoint Capability Detection (30-min Cache)
// ============================================================================

const ENDPOINT_CACHE_TTL_MS = 30 * 60 * 1000;

declare global {
  // eslint-disable-next-line no-var
  var __openRouterEndpointCapCache:
    | Map<string, { expiresAt: number; summary: ModelCapabilitySummary }>
    | undefined;
}

function getEndpointCache() {
  if (!global.__openRouterEndpointCapCache) {
    global.__openRouterEndpointCapCache = new Map();
  }
  return global.__openRouterEndpointCapCache;
}

export function __clearEndpointCapabilityCacheForTest() {
  getEndpointCache().clear();
}

function parseTokenPrice(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val) && val >= 0) return val;
  if (typeof val === "string" && val.trim()) {
    const parsed = Number.parseFloat(val);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

export async function detectModelEndpointCapabilities(
  modelSlug: string,
  options?: {
    forceRefresh?: boolean;
    fetchFn?: typeof fetch;
    apiKey?: string;
    baseUrl?: string;
  }
): Promise<ModelCapabilitySummary> {
  const cleanSlug = modelSlug.trim();
  const cache = getEndpointCache();
  const now = Date.now();
  const cached = cache.get(cleanSlug);
  if (!options?.forceRefresh && cached && cached.expiresAt > now) {
    return cached.summary;
  }

  const fallbackSummary: ModelCapabilitySummary = {
    modelSlug: cleanSlug,
    fetchedAt: now,
    source: "fallback",
    endpoints: [],
    allEndpointsSupportStructuredOutputs: false,
    someEndpointsSupportStructuredOutputs: false,
    supportingProviders: [],
    supportsReasoning:
      cleanSlug.includes("claude-sonnet") ||
      cleanSlug.includes("gpt-6") ||
      cleanSlug.includes("glm-5"),
    minPromptPricePerTokenUsd: null,
    minCompletionPricePerTokenUsd: null,
  };

  // Strip `:free` / `:nitro` variant suffix when querying OpenRouter's /models/:author/:slug/endpoints path
  const baseModelPath = cleanSlug.split(":")[0];
  const parts = baseModelPath.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return fallbackSummary;
  }

  const apiKey = options?.apiKey ?? process.env.OPENROUTER_API_KEY;
  const baseUrl =
    options?.baseUrl ??
    process.env.OPENROUTER_BASE_URL ??
    "https://openrouter.ai/api/v1";
  const fetchImpl = options?.fetchFn ?? fetch;

  const headers: Record<string, string> = {
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "X-Title": "AI Microdrama Studio",
  };
  if (isRealApiKey(apiKey)) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  try {
    const res = await fetchImpl(
      `${baseUrl}/models/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/endpoints`,
      { method: "GET", headers, cache: "no-store" }
    );
    if (!res.ok) {
      return fallbackSummary;
    }

    const json = (await res.json()) as {
      data?: { endpoints?: Record<string, unknown>[] };
    };
    const rawEndpoints = Array.isArray(json?.data?.endpoints)
      ? json.data!.endpoints!
      : [];

    if (rawEndpoints.length === 0) {
      return fallbackSummary;
    }

    const endpoints: ModelEndpointCapability[] = rawEndpoints.map((ep) => {
      const supported = Array.isArray(ep.supported_parameters)
        ? ep.supported_parameters.map((p) => String(p).toLowerCase())
        : [];
      const pricing = (ep.pricing as Record<string, unknown> | undefined) ?? {};
      const supportsStructuredOutputs =
        supported.includes("structured_outputs") &&
        supported.includes("response_format");
      return {
        providerName:
          typeof ep.provider_name === "string" && ep.provider_name
            ? ep.provider_name
            : typeof ep.name === "string" && ep.name
              ? ep.name
              : "unknown",
        tag: typeof ep.tag === "string" ? ep.tag : undefined,
        supportsStructuredOutputs,
        supportsResponseFormat: supported.includes("response_format"),
        supportsReasoning:
          supported.includes("reasoning") ||
          supported.includes("include_reasoning"),
        promptPricePerTokenUsd: parseTokenPrice(pricing.prompt),
        completionPricePerTokenUsd: parseTokenPrice(pricing.completion),
        contextLength:
          typeof ep.context_length === "number" ? ep.context_length : null,
      };
    });

    const supporting = endpoints.filter((e) => e.supportsStructuredOutputs);
    const promptPrices = endpoints
      .map((e) => e.promptPricePerTokenUsd)
      .filter((p): p is number => p !== null);
    const completionPrices = endpoints
      .map((e) => e.completionPricePerTokenUsd)
      .filter((p): p is number => p !== null);

    const summary: ModelCapabilitySummary = {
      modelSlug: cleanSlug,
      fetchedAt: now,
      source: "live_endpoints",
      endpoints,
      allEndpointsSupportStructuredOutputs:
        endpoints.length > 0 && supporting.length === endpoints.length,
      someEndpointsSupportStructuredOutputs: supporting.length > 0,
      supportingProviders: Array.from(
        new Set(supporting.map((e) => e.providerName))
      ),
      supportsReasoning: endpoints.some((e) => e.supportsReasoning),
      minPromptPricePerTokenUsd:
        promptPrices.length > 0 ? Math.min(...promptPrices) : null,
      minCompletionPricePerTokenUsd:
        completionPrices.length > 0 ? Math.min(...completionPrices) : null,
    };

    cache.set(cleanSlug, {
      expiresAt: now + ENDPOINT_CACHE_TTL_MS,
      summary,
    });
    return summary;
  } catch {
    return fallbackSummary;
  }
}

// ============================================================================
// Model-Specific Reasoning Configuration (Never Assumed Identical)
// ============================================================================

export function buildModelReasoningConfig(params: {
  modelSlug: string;
  effort?: ReasoningEffort;
  reasoningMaxTokens?: number;
  endpointSupportsReasoning?: boolean;
}): Record<string, unknown> | null {
  const slug = params.modelSlug.trim().toLowerCase();
  const effort = params.effort ?? "none";

  if (effort === "none") {
    return null;
  }

  // Anthropic Claude Sonnet 5.6 (and Claude reasoning family): supports effort or explicit max_tokens budget
  if (slug.startsWith("anthropic/claude")) {
    if (
      typeof params.reasoningMaxTokens === "number" &&
      params.reasoningMaxTokens >= 1024
    ) {
      return { max_tokens: Math.round(params.reasoningMaxTokens) };
    }
    return { effort };
  }

  // OpenAI GPT-6 Sol (and OpenAI reasoning family): effort-based reasoning only (never max_tokens)
  if (slug.startsWith("openai/gpt-6") || slug.startsWith("openai/o")) {
    return { effort };
  }

  // Z.ai GLM 5.3 Free: boolean enabled flag (does not accept Anthropic max_tokens or OpenAI effort tiers)
  if (slug.startsWith("z-ai/glm")) {
    return { enabled: true };
  }

  // Other models: attach only if provider endpoint explicitly advertises reasoning support
  if (params.endpointSupportsReasoning) {
    return { effort };
  }

  return null;
}

// ============================================================================
// Usage & Cost Extraction + Reasoning-Token Accounting Validation
// ============================================================================

/**
 * Validates OpenRouter token accounting invariants (Chat Completions & Responses API):
 * - All token counts must be finite non-negative integers.
 * - `reasoningTokens` is a subset of `completionTokens` (`reasoningTokens <= completionTokens`).
 * - `totalTokens === promptTokens + completionTokens`.
 */
export function validateOpenRouterUsageRecord(usage: {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  cachedTokens: number;
  totalTokens: number;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const fields: [string, number][] = [
    ["promptTokens", usage.promptTokens],
    ["completionTokens", usage.completionTokens],
    ["reasoningTokens", usage.reasoningTokens],
    ["cachedTokens", usage.cachedTokens],
    ["totalTokens", usage.totalTokens],
  ];

  for (const [name, val] of fields) {
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0) {
      errors.push(`${name} must be a non-negative integer (got ${String(val)})`);
    }
  }

  if (usage.reasoningTokens > usage.completionTokens) {
    errors.push(
      `reasoningTokens (${usage.reasoningTokens}) exceeds completionTokens (${usage.completionTokens}); reasoning tokens must be included within completionTokens`
    );
  }

  if (usage.cachedTokens > usage.promptTokens && usage.promptTokens > 0) {
    errors.push(
      `cachedTokens (${usage.cachedTokens}) exceeds promptTokens (${usage.promptTokens})`
    );
  }

  const expectedTotal = usage.promptTokens + usage.completionTokens;
  if (usage.totalTokens !== expectedTotal) {
    errors.push(
      `totalTokens (${usage.totalTokens}) does not equal promptTokens + completionTokens (${expectedTotal})`
    );
  }

  return { valid: errors.length === 0, errors };
}

export function extractOpenRouterUsage(
  rawUsage: Record<string, unknown> | null | undefined,
  costSource: "inline" | "generation_lookup" = "inline"
): OpenRouterUsageRecord {
  if (!rawUsage || typeof rawUsage !== "object") {
    return {
      promptTokens: 0,
      completionTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      totalTokens: 0,
      actualCostUsd: null,
      actualCostReported: false,
      costSource: "unreported",
      usageValid: true,
      usageValidationErrors: [],
    };
  }

  // Support both Chat Completions (`prompt_tokens`/`completion_tokens`)
  // and Responses API (`input_tokens`/`output_tokens`)
  const promptTokens =
    rawUsage.prompt_tokens !== undefined
      ? Number(rawUsage.prompt_tokens)
      : rawUsage.input_tokens !== undefined
        ? Number(rawUsage.input_tokens)
        : 0;
  const completionTokens =
    rawUsage.completion_tokens !== undefined
      ? Number(rawUsage.completion_tokens)
      : rawUsage.output_tokens !== undefined
        ? Number(rawUsage.output_tokens)
        : 0;
  const totalTokens =
    rawUsage.total_tokens !== undefined
      ? Number(rawUsage.total_tokens)
      : promptTokens + completionTokens;

  const compDetails =
    (rawUsage.completion_tokens_details as Record<string, unknown> | undefined) ??
    (rawUsage.output_tokens_details as Record<string, unknown> | undefined);
  const promptDetails =
    (rawUsage.prompt_tokens_details as Record<string, unknown> | undefined) ??
    (rawUsage.input_tokens_details as Record<string, unknown> | undefined);

  const reasoningTokens =
    compDetails?.reasoning_tokens !== undefined
      ? Number(compDetails.reasoning_tokens)
      : rawUsage.reasoning_tokens !== undefined
        ? Number(rawUsage.reasoning_tokens)
        : 0;
  const cachedTokens =
    promptDetails?.cached_tokens !== undefined
      ? Number(promptDetails.cached_tokens)
      : 0;

  const validation = validateOpenRouterUsageRecord({
    promptTokens,
    completionTokens,
    reasoningTokens,
    cachedTokens,
    totalTokens,
  });

  const rawCost = rawUsage.cost ?? rawUsage.total_cost;
  const parsedCost =
    typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0
      ? Number(rawCost.toFixed(6))
      : typeof rawCost === "string" && rawCost.trim() !== ""
        ? Number.parseFloat(rawCost)
        : Number.NaN;
  const actualCostReported = Number.isFinite(parsedCost) && parsedCost >= 0;

  return {
    promptTokens,
    completionTokens,
    reasoningTokens,
    cachedTokens,
    totalTokens,
    actualCostUsd: actualCostReported ? Number(parsedCost.toFixed(6)) : null,
    actualCostReported,
    costSource: actualCostReported ? costSource : "unreported",
    usageValid: validation.valid,
    usageValidationErrors: validation.errors,
  };
}

/**
 * Queries `GET /api/v1/generation?id=...` to settle actual cost and token usage
 * when OpenRouter omits `usage.cost` on the inline completion response.
 */
export async function lookupOpenRouterGenerationCost(params: {
  generationId: string;
  apiKey: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
}): Promise<{
  settled: boolean;
  actualCostUsd: number | null;
  promptTokens?: number;
  completionTokens?: number;
  providerName?: string | null;
}> {
  const baseUrl =
    params.baseUrl ??
    process.env.OPENROUTER_BASE_URL ??
    "https://openrouter.ai/api/v1";
  const fetchImpl = params.fetchFn ?? fetch;

  try {
    const res = await fetchImpl(
      `${baseUrl}/generation?id=${encodeURIComponent(params.generationId)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          "HTTP-Referer":
            process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
          "X-Title": "AI Microdrama Studio",
        },
        cache: "no-store",
      }
    );
    if (!res.ok) {
      return { settled: false, actualCostUsd: null };
    }
    const payload = (await res.json()) as {
      data?: Record<string, unknown>;
    };
    const info = payload?.data ?? (payload as unknown as Record<string, unknown>);
    const rawCost = info?.total_cost ?? info?.cost ?? info?.usage;
    const parsed =
      typeof rawCost === "number" && Number.isFinite(rawCost) && rawCost >= 0
        ? Number(rawCost.toFixed(6))
        : typeof rawCost === "string" && rawCost.trim() !== ""
          ? Number.parseFloat(rawCost)
          : Number.NaN;
    if (!Number.isFinite(parsed) || parsed < 0) {
      return { settled: false, actualCostUsd: null };
    }

    return {
      settled: true,
      actualCostUsd: Number(parsed.toFixed(6)),
      promptTokens:
        typeof info?.tokens_prompt === "number" ? info.tokens_prompt : undefined,
      completionTokens:
        typeof info?.tokens_completion === "number"
          ? info.tokens_completion
          : undefined,
      providerName:
        typeof info?.provider_name === "string" ? info.provider_name : null,
    };
  } catch {
    return { settled: false, actualCostUsd: null };
  }
}

// ============================================================================
// Structured Call Execution with Retries, Ajv2020 Validation & Spend Guard
// ============================================================================

const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

function computeBackoffMs(
  attemptIdx: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitterFn: () => number
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, attemptIdx));
  const jitter = Math.round(jitterFn() * Math.min(400, exp * 0.35));
  return Math.min(maxDelayMs, exp + jitter);
}

function parseJsonStrictOrFenced(rawText: string): {
  ok: boolean;
  parsed?: unknown;
  error?: string;
} {
  const trimmed = rawText.trim();
  const candidates: string[] = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(trimmed.slice(firstBrace, lastBrace + 1).trim());
  }

  let lastErr = "Empty response";
  for (const c of candidates) {
    try {
      return { ok: true, parsed: JSON.parse(c) };
    } catch (e) {
      lastErr = e instanceof Error ? e.message : "JSON parse error";
    }
  }
  return { ok: false, error: lastErr };
}

function formatAjvErrors(errors: ErrorObject[] | null | undefined): string[] {
  if (!errors || errors.length === 0) return [];
  return errors.map(
    (e) => `${e.instancePath || "/"} ${e.message || "schema violation"}`.trim()
  );
}

export async function callOpenRouterStructured<
  T = Record<string, unknown>,
>(params: {
  modelSlug?: string;
  systemPrompt: string;
  userPrompt: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  /** If false (default), throws StructuredOutputUnsupportedError instead of silently downgrading */
  allowJsonPromptFallback?: boolean;
  reasoningEffort?: ReasoningEffort;
  reasoningMaxTokens?: number;
  temperature?: number;
  maxTokens?: number;
  maxTransientRetries?: number;
  maxRepairRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Optional semantic invariant check run after Ajv2020 passes */
  validateInvariants?: (data: T) => string[];
  /** Spend guard & testing hooks */
  reservationId?: string;
  estimatedOutputTokens?: number;
  skipSpendGuard?: boolean;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  jitterFn?: () => number;
  apiKey?: string;
  baseUrl?: string;
}): Promise<StructuredCallResult<T>> {
  const modelSlug = (params.modelSlug || DEFAULT_NARRATIVE_MODEL).trim();
  const apiKey = params.apiKey ?? process.env.OPENROUTER_API_KEY;
  const baseUrl =
    params.baseUrl ??
    process.env.OPENROUTER_BASE_URL ??
    "https://openrouter.ai/api/v1";
  const fetchImpl = params.fetchFn ?? fetch;
  const sleepImpl =
    params.sleepFn ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const jitterImpl = params.jitterFn ?? Math.random;

  if (!isRealApiKey(apiKey)) {
    throw new Error(
      "OPENROUTER_API_KEY is not configured for structured intelligence calls."
    );
  }

  // 1. Provider-endpoint capability detection
  const capability = await detectModelEndpointCapabilities(modelSlug, {
    fetchFn: fetchImpl,
    apiKey,
    baseUrl,
  });

  let structuredOutputMode: "strict_json_schema" | "json_prompt_fallback" =
    "strict_json_schema";
  let downgradedFromStrictSchema = false;
  let downgradeReason: string | null = null;
  let requireParameters = false;

  if (capability.someEndpointsSupportStructuredOutputs) {
    structuredOutputMode = "strict_json_schema";
    // Route strictly to endpoints supporting structured_outputs when not all endpoints support it
    requireParameters = !capability.allEndpointsSupportStructuredOutputs;
  } else if (params.allowJsonPromptFallback) {
    structuredOutputMode = "json_prompt_fallback";
    downgradedFromStrictSchema = true;
    downgradeReason =
      capability.source === "live_endpoints"
        ? `No provider endpoint for ${modelSlug} advertised structured_outputs; explicitly fell back to JSON prompt + local Ajv2020 validation.`
        : `Endpoint capability lookup unavailable for ${modelSlug}; explicitly fell back to JSON prompt + local Ajv2020 validation.`;
  } else {
    throw new StructuredOutputUnsupportedError(modelSlug, capability);
  }

  // 2. Model-specific reasoning config
  const reasoningConfig = buildModelReasoningConfig({
    modelSlug,
    effort: params.reasoningEffort,
    reasoningMaxTokens: params.reasoningMaxTokens,
    endpointSupportsReasoning: capability.supportsReasoning,
  });

  // 3. Spend Guard reservation for paid text models BEFORE any dispatch
  const estimatedInputTokens = Math.ceil(
    (params.systemPrompt.length + params.userPrompt.length) / 3.5
  );
  const estimatedOutputTokens = params.estimatedOutputTokens ?? 2500;
  const estimatedReservationUsd = estimateTextCallCostUsd({
    modelSlug,
    estimatedInputTokens,
    estimatedOutputTokens,
    promptRatePerTokenUsd: capability.minPromptPricePerTokenUsd,
    completionRatePerTokenUsd: capability.minCompletionPricePerTokenUsd,
  });

  const reservationId =
    params.reservationId || `or_text_${crypto.randomUUID().slice(0, 12)}`;
  if (!params.skipSpendGuard) {
    reserveSessionSpend({
      reservationId,
      estimatedCostUsd: estimatedReservationUsd,
      description: `${modelSlug} · ${params.schemaName}`,
    });
  }

  // Compile Ajv2020 validator once
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validateSchema = ajv.compile(params.jsonSchema);

  const maxTransientRetries = Math.min(4, Math.max(0, params.maxTransientRetries ?? 2));
  const maxRepairRetries = Math.min(2, Math.max(0, params.maxRepairRetries ?? 1));
  const baseBackoffMs = params.baseBackoffMs ?? 600;
  const maxBackoffMs = params.maxBackoffMs ?? 8000;

  const attempts: RequestAttemptRecord[] = [];
  let attemptCounter = 0;

  const isFreeModel =
    modelSlug.toLowerCase().endsWith(":free") ||
    modelSlug.toLowerCase() === "openrouter/free";

  /**
   * Attempts `GET /api/v1/generation?id=...` settlement for any billable paid attempt
   * whose inline response omitted `usage.cost`.
   */
  const settleMissingAttemptCosts = async () => {
    if (isFreeModel) return;
    for (const a of attempts) {
      if (
        a.generationId &&
        a.usage &&
        !a.usage.actualCostReported &&
        (a.usage.totalTokens > 0 || a.httpStatus === 200)
      ) {
        const lookup = await lookupOpenRouterGenerationCost({
          generationId: a.generationId,
          apiKey: apiKey!,
          baseUrl,
          fetchFn: fetchImpl,
        });
        if (lookup.settled && lookup.actualCostUsd !== null) {
          a.usage.actualCostUsd = lookup.actualCostUsd;
          a.usage.actualCostReported = true;
          a.usage.costSource = "generation_lookup";
          if (lookup.providerName && !a.providerName) {
            a.providerName = lookup.providerName;
          }
        }
      }
    }
  };

  const aggregateAttemptsCost = (preservedUnresolvedUsd = 0) => {
    let totalActual = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let reasoningTokens = 0;
    let cachedTokens = 0;
    let totalTokens = 0;
    let billableAttemptCount = 0;
    let anySettledViaLookup = false;
    let anyUnresolvedPaidAttempt = false;
    const usageValidationErrors: string[] = [];

    for (const a of attempts) {
      if (a.usage) {
        promptTokens += a.usage.promptTokens;
        completionTokens += a.usage.completionTokens;
        reasoningTokens += a.usage.reasoningTokens;
        cachedTokens += a.usage.cachedTokens;
        totalTokens += a.usage.totalTokens;
        if (!a.usage.usageValid) {
          usageValidationErrors.push(
            ...a.usage.usageValidationErrors.map(
              (e) => `Attempt #${a.attemptNumber}: ${e}`
            )
          );
        }
        const isBillableAttempt =
          a.usage.totalTokens > 0 || a.usage.actualCostReported;
        if (isBillableAttempt) {
          billableAttemptCount++;
        }
        if (a.usage.actualCostReported && a.usage.actualCostUsd !== null) {
          totalActual += a.usage.actualCostUsd;
          if (a.usage.costSource === "generation_lookup") {
            anySettledViaLookup = true;
          }
        } else if (!isFreeModel && isBillableAttempt) {
          anyUnresolvedPaidAttempt = true;
        }
      }
    }

    const aggValidation = validateOpenRouterUsageRecord({
      promptTokens,
      completionTokens,
      reasoningTokens,
      cachedTokens,
      totalTokens,
    });
    if (!aggValidation.valid) {
      usageValidationErrors.push(...aggValidation.errors);
    }

    let costResolutionStatus: CostResolutionStatus;
    if (isFreeModel) {
      costResolutionStatus = "free_model";
    } else if (anyUnresolvedPaidAttempt) {
      costResolutionStatus = "unresolved_liability";
    } else if (anySettledViaLookup) {
      costResolutionStatus = "settled_via_generation_lookup";
    } else {
      costResolutionStatus = "settled_inline";
    }

    return {
      promptTokens,
      completionTokens,
      reasoningTokens,
      cachedTokens,
      totalTokens,
      actualCostUsd: isFreeModel
        ? 0
        : anyUnresolvedPaidAttempt
          ? null
          : Number(totalActual.toFixed(6)),
      estimatedReservationUsd,
      unresolvedLiabilityUsd: anyUnresolvedPaidAttempt
        ? preservedUnresolvedUsd || estimatedReservationUsd
        : 0,
      costResolutionStatus,
      reservationId,
      billableAttemptCount,
      usageValid: usageValidationErrors.length === 0,
      usageValidationErrors,
    };
  };

  let reconciledAlready = false;
  const reconcileFinal = async (options?: {
    ambiguousInterrupted?: boolean;
  }): Promise<number> => {
    if (reconciledAlready) return 0;
    reconciledAlready = true;

    await settleMissingAttemptCosts();
    if (params.skipSpendGuard) return 0;

    const agg = aggregateAttemptsCost();
    const generationIds = attempts
      .map((a) => a.generationId)
      .filter((id): id is string => Boolean(id));

    if (isFreeModel) {
      reconcileSessionSpend({
        reservationId,
        actualCostUsd: 0,
        confirmedZeroBilled: true,
        generationIds,
      });
      return 0;
    }

    // If zero billable attempts occurred and request was NOT ambiguously interrupted -> confirmed $0 billed
    if (agg.billableAttemptCount === 0 && !options?.ambiguousInterrupted) {
      reconcileSessionSpend({
        reservationId,
        actualCostUsd: null,
        confirmedZeroBilled: true,
        generationIds,
      });
      return 0;
    }

    // If all billable paid attempts settled actual cost -> reconcile actual cost
    if (
      agg.actualCostUsd !== null &&
      !options?.ambiguousInterrupted &&
      agg.costResolutionStatus !== "unresolved_liability"
    ) {
      reconcileSessionSpend({
        reservationId,
        actualCostUsd: agg.actualCostUsd,
        generationIds,
      });
      return 0;
    }

    // Otherwise preserve reservation as an unresolved_liability (NEVER commit $0 as actual expenditure!)
    const unresolved = reconcileSessionSpend({
      reservationId,
      actualCostUsd: null,
      confirmedZeroBilled: false,
      generationIds,
      unresolvedReason: options?.ambiguousInterrupted
        ? `Interrupted paid request to ${modelSlug}; server-side settlement uncertain.`
        : `OpenRouter omitted usage.cost and generation lookup (${generationIds.join(", ") || "no generation id"}) did not settle actual cost.`,
    });
    return unresolved.preservedUnresolvedLiabilityUsd;
  };

  const executeSingleRequest = async (
    messages: { role: "system" | "user" | "assistant"; content: string }[],
    baseKind: "initial" | "schema_repair"
  ): Promise<{
    rawText: string;
    resolvedModel: string;
    providerName: string | null;
  }> => {
    for (let retry = 0; retry <= maxTransientRetries; retry++) {
      const attemptNum = ++attemptCounter;
      const attemptId = `att_${crypto.randomUUID().slice(0, 8)}`;
      const kind: RequestAttemptRecord["kind"] =
        retry === 0 ? baseKind : "transient_retry";
      const started = Date.now();

      const payload: Record<string, unknown> = {
        model: modelSlug,
        messages,
        temperature: params.temperature ?? 0.15,
      };
      if (params.maxTokens) {
        payload.max_tokens = params.maxTokens;
      }
      if (structuredOutputMode === "strict_json_schema") {
        payload.response_format = {
          type: "json_schema",
          json_schema: {
            name: params.schemaName,
            strict: true,
            schema: params.jsonSchema,
          },
        };
      }
      if (requireParameters) {
        payload.provider = { require_parameters: true };
      }
      if (reasoningConfig) {
        payload.reasoning = reasoningConfig;
      }

      let response: Response;
      try {
        response = await fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "HTTP-Referer":
              process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
            "X-Title": "AI Microdrama Studio",
          },
          body: JSON.stringify(payload),
        });
      } catch (netErr) {
        const msg =
          netErr instanceof Error ? netErr.message : "Network request failed";
        const isAbort =
          netErr instanceof Error &&
          (netErr.name === "AbortError" || /abort|timeout|econnreset/i.test(msg));

        attempts.push({
          attemptNumber: attemptNum,
          attemptId,
          generationId: null,
          kind,
          modelSlug,
          providerName: null,
          httpStatus: null,
          latencyMs: Date.now() - started,
          usage: null,
          error: msg,
          timestamp: new Date().toISOString(),
        });

        // For paid models, an aborted/dropped connection after send is ambiguous (may have billed server-side):
        // do NOT blindly resubmit billable work!
        if (isAbort && estimatedReservationUsd > 0) {
          throw new AmbiguousInterruptedRequestError(
            `Interrupted/ambiguous request to paid model ${modelSlug}: ${msg}. Stopping without blind resubmission to prevent duplicate billing.`,
            attempts
          );
        }

        if (retry < maxTransientRetries) {
          await sleepImpl(
            computeBackoffMs(retry, baseBackoffMs, maxBackoffMs, jitterImpl)
          );
          continue;
        }
        throw netErr;
      }

      const latencyMs = Date.now() - started;
      const providerHeader = response.headers?.get("x-openrouter-provider") ?? null;

      if (!response.ok) {
        const errBody = await response.text().catch(() => "");
        attempts.push({
          attemptNumber: attemptNum,
          attemptId,
          generationId: null,
          kind,
          modelSlug,
          providerName: providerHeader,
          httpStatus: response.status,
          latencyMs,
          usage: null,
          error: `HTTP ${response.status}: ${errBody.slice(0, 300)}`,
          timestamp: new Date().toISOString(),
        });

        // Transient 429/5xx -> bounded exponential backoff with jitter
        if (
          TRANSIENT_HTTP_STATUSES.has(response.status) &&
          retry < maxTransientRetries
        ) {
          const retryAfterRaw = response.headers?.get("retry-after");
          const retryAfterMs =
            retryAfterRaw && Number.isFinite(Number(retryAfterRaw))
              ? Math.min(maxBackoffMs, Math.max(200, Number(retryAfterRaw) * 1000))
              : computeBackoffMs(retry, baseBackoffMs, maxBackoffMs, jitterImpl);
          await sleepImpl(retryAfterMs);
          continue;
        }

        // Permanent 4xx (including 400/401/403/404) -> NEVER blindly retry
        throw new Error(
          `OpenRouter request failed (HTTP ${response.status}): ${errBody.slice(0, 300)}`
        );
      }

      const data = (await response.json()) as {
        id?: string;
        model?: string;
        provider?: string;
        choices?: { message?: { content?: string } }[];
        usage?: Record<string, unknown>;
      };

      const usage = extractOpenRouterUsage(data.usage, "inline");
      const rawText = data.choices?.[0]?.message?.content?.trim() || "";
      const providerName =
        (typeof data.provider === "string" && data.provider) ||
        providerHeader ||
        null;
      const generationId =
        typeof data.id === "string" && data.id.trim() ? data.id.trim() : null;

      attempts.push({
        attemptNumber: attemptNum,
        attemptId,
        generationId,
        kind,
        modelSlug,
        providerName,
        httpStatus: response.status,
        latencyMs,
        usage,
        error: null,
        timestamp: new Date().toISOString(),
      });

      return {
        rawText,
        resolvedModel: data.model || modelSlug,
        providerName,
      };
    }

    throw new Error(`OpenRouter request exhausted retries for ${modelSlug}`);
  };

  try {
    const baseMessages: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: params.systemPrompt },
      { role: "user", content: params.userPrompt },
    ];

    let current = await executeSingleRequest(baseMessages, "initial");

    for (let repairRound = 0; repairRound <= maxRepairRetries; repairRound++) {
      const parsedRes = parseJsonStrictOrFenced(current.rawText);
      let errors: string[] = [];

      if (!parsedRes.ok) {
        errors = [`Invalid JSON syntax: ${parsedRes.error}`];
      } else {
        const schemaValid = validateSchema(parsedRes.parsed);
        if (!schemaValid) {
          errors = formatAjvErrors(validateSchema.errors);
        } else if (params.validateInvariants) {
          errors = params.validateInvariants(parsedRes.parsed as T);
        }
      }

      if (errors.length === 0) {
        const preservedUnresolved = await reconcileFinal();
        return {
          ok: true,
          data: parsedRes.parsed as T,
          rawText: current.rawText,
          modelSlug,
          resolvedModel: current.resolvedModel,
          providerName: current.providerName,
          structuredOutputMode,
          downgradedFromStrictSchema,
          downgradeReason,
          reasoningConfigSent: reasoningConfig,
          attempts,
          aggregateUsage: aggregateAttemptsCost(preservedUnresolved),
        };
      }

      if (repairRound >= maxRepairRetries) {
        await reconcileFinal();
        throw new SchemaValidationFailedError(
          `Structured output failed schema/invariant validation after ${repairRound} repair attempt(s): ${errors.slice(0, 3).join("; ")}`,
          current.rawText,
          errors,
          attempts
        );
      }

      // Bounded repair attempt supplying the invalid response + exact validation errors
      const repairMessages: {
        role: "system" | "user" | "assistant";
        content: string;
      }[] = [
        ...baseMessages,
        { role: "assistant", content: current.rawText.slice(0, 12000) },
        {
          role: "user",
          content: `Your previous JSON response failed strict validation with these exact errors:\n${errors
            .slice(0, 12)
            .map((e, i) => `${i + 1}. ${e}`)
            .join("\n")}\n\nReturn ONLY a corrected, complete, valid JSON object conforming strictly to the required schema.`,
        },
      ];
      current = await executeSingleRequest(repairMessages, "schema_repair");
    }

    throw new Error("Unexpected end of structured call loop");
  } catch (err) {
    await reconcileFinal({
      ambiguousInterrupted: err instanceof AmbiguousInterruptedRequestError,
    });
    throw err;
  }
}
