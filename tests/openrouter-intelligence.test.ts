import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { chatWithCoDirector } from "@/lib/adapters/openrouter";
import {
  __clearEndpointCapabilityCacheForTest,
  AmbiguousInterruptedRequestError,
  buildModelReasoningConfig,
  callOpenRouterStructured,
  DEFAULT_NARRATIVE_MODEL,
  detectModelEndpointCapabilities,
  extractOpenRouterUsage,
  NARRATIVE_MODEL_BENCHMARK_POOL,
  SchemaValidationFailedError,
  StructuredOutputUnsupportedError,
  validateOpenRouterUsageRecord,
} from "@/lib/narrative/openrouter-intelligence";
import {
  __resetSpendReservationsForTest,
  authorizeReleaseUnresolvedReservation,
  checkSpendGuard,
  estimateTextCallCostUsd,
  getActiveReservedSpendUsd,
  getPendingEstimatedReservationsUsd,
  getSpendAccountingSnapshot,
  getUnresolvedLiabilityUsd,
  reconcileSessionSpend,
  reserveSessionSpend,
  SpendGuardError,
} from "@/lib/spend-guard";

const SIMPLE_SCHEMA: Record<string, unknown> = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  required: ["title", "count"],
  additionalProperties: false,
  properties: {
    title: { type: "string", minLength: 1 },
    count: { type: "integer", minimum: 1 },
  },
};

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...(headers ?? {}) },
  });
}

describe("OpenRouter Intelligence Infrastructure", () => {
  beforeEach(() => {
    __clearEndpointCapabilityCacheForTest();
    __resetSpendReservationsForTest();
  });

  afterEach(() => {
    __resetSpendReservationsForTest();
  });

  it("keeps z-ai/glm-5.3:free as default and configures Claude Sonnet 5.6 & GPT-6 Sol in benchmark pool", () => {
    expect(DEFAULT_NARRATIVE_MODEL).toBe("z-ai/glm-5.3:free");
    const slugs = NARRATIVE_MODEL_BENCHMARK_POOL.map((m) => m.slug);
    expect(slugs).toEqual([
      "z-ai/glm-5.3:free",
      "anthropic/claude-sonnet-5.6",
      "openai/gpt-6-sol",
    ]);
  });

  it("builds model-specific reasoning parameters without assuming identical shapes across models", () => {
    expect(
      buildModelReasoningConfig({
        modelSlug: "anthropic/claude-sonnet-5.6",
        effort: "high",
      })
    ).toEqual({ effort: "high" });

    expect(
      buildModelReasoningConfig({
        modelSlug: "anthropic/claude-sonnet-5.6",
        effort: "medium",
        reasoningMaxTokens: 4096,
      })
    ).toEqual({ max_tokens: 4096 });

    // OpenAI GPT-6 Sol uses effort only (never max_tokens)
    expect(
      buildModelReasoningConfig({
        modelSlug: "openai/gpt-6-sol",
        effort: "high",
        reasoningMaxTokens: 4096,
      })
    ).toEqual({ effort: "high" });

    // GLM 5.3 Free uses boolean enabled flag
    expect(
      buildModelReasoningConfig({
        modelSlug: "z-ai/glm-5.3:free",
        effort: "medium",
      })
    ).toEqual({ enabled: true });

    expect(
      buildModelReasoningConfig({
        modelSlug: "openai/gpt-6-sol",
        effort: "none",
      })
    ).toBeNull();
  });

  it("detects provider-endpoint JSON Schema support and sets require_parameters=true when only a subset of endpoints support it", async () => {
    const capturedPayloads: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "ProviderA",
                supported_parameters: ["temperature", "response_format"],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
              {
                provider_name: "ProviderB",
                supported_parameters: [
                  "temperature",
                  "response_format",
                  "structured_outputs",
                  "reasoning",
                ],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          },
        });
      }
      capturedPayloads.push(JSON.parse(String(init?.body || "{}")));
      return jsonResponse({
        model: "anthropic/claude-sonnet-5.6",
        provider: "ProviderB",
        choices: [{ message: { content: '{"title":"Ep 1","count":5}' } }],
        usage: {
          prompt_tokens: 1200,
          completion_tokens: 400,
          total_tokens: 1600,
          completion_tokens_details: { reasoning_tokens: 180 },
          cost: 0.0096,
        },
      });
    };

    const cap = await detectModelEndpointCapabilities(
      "anthropic/claude-sonnet-5.6",
      { fetchFn: mockFetch, apiKey: "sk-or-test-key" }
    );
    expect(cap.allEndpointsSupportStructuredOutputs).toBe(false);
    expect(cap.someEndpointsSupportStructuredOutputs).toBe(true);
    expect(cap.supportingProviders).toEqual(["ProviderB"]);

    const res = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "anthropic/claude-sonnet-5.6",
      systemPrompt: "Return JSON.",
      userPrompt: "Test.",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      reasoningEffort: "medium",
      skipSpendGuard: true,
      fetchFn: mockFetch,
      apiKey: "sk-or-test-key",
    });

    expect(res.data).toEqual({ title: "Ep 1", count: 5 });
    expect(res.structuredOutputMode).toBe("strict_json_schema");
    expect(res.downgradedFromStrictSchema).toBe(false);
    expect(capturedPayloads[0].provider).toEqual({ require_parameters: true });
    expect(capturedPayloads[0].reasoning).toEqual({ effort: "medium" });
    expect(res.aggregateUsage.reasoningTokens).toBe(180);
    expect(res.aggregateUsage.actualCostUsd).toBe(0.0096);
  });

  it("refuses to silently downgrade strict JSON Schema when no endpoint supports it, unless allowJsonPromptFallback is explicitly true", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "BasicProvider",
                supported_parameters: ["temperature"],
                pricing: { prompt: "0", completion: "0" },
              },
            ],
          },
        });
      }
      return jsonResponse({
        model: "z-ai/glm-5.3:free",
        choices: [{ message: { content: '```json\n{"title":"Fallback","count":2}\n```' } }],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cost: 0 },
      });
    };

    await expect(
      callOpenRouterStructured({
        modelSlug: "z-ai/glm-5.3:free",
        systemPrompt: "Sys",
        userPrompt: "User",
        schemaName: "test_schema",
        jsonSchema: SIMPLE_SCHEMA,
        allowJsonPromptFallback: false,
        skipSpendGuard: true,
        fetchFn: mockFetch,
        apiKey: "sk-or-test-key",
      })
    ).rejects.toBeInstanceOf(StructuredOutputUnsupportedError);

    const fallbackRes = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "z-ai/glm-5.3:free",
      systemPrompt: "Sys",
      userPrompt: "User",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      allowJsonPromptFallback: true,
      skipSpendGuard: true,
      fetchFn: mockFetch,
      apiKey: "sk-or-test-key",
    });

    expect(fallbackRes.structuredOutputMode).toBe("json_prompt_fallback");
    expect(fallbackRes.downgradedFromStrictSchema).toBe(true);
    expect(fallbackRes.downgradeReason).toBeTruthy();
    expect(fallbackRes.data).toEqual({ title: "Fallback", count: 2 });
  });

  it("retries transient 429/503 with exponential backoff+jitter and does NOT retry permanent 400", async () => {
    const sleeps: number[] = [];
    let callIdx = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "OpenAI",
                supported_parameters: ["structured_outputs", "response_format", "reasoning"],
                pricing: { prompt: "0.000002", completion: "0.000008" },
              },
            ],
          },
        });
      }
      callIdx++;
      if (callIdx === 1) return jsonResponse({ error: "rate limited" }, 429);
      if (callIdx === 2) return jsonResponse({ error: "upstream 503" }, 503);
      return jsonResponse({
        model: "openai/gpt-6-sol",
        choices: [{ message: { content: '{"title":"Recovered","count":3}' } }],
        usage: { prompt_tokens: 500, completion_tokens: 100, total_tokens: 600, cost: 0.0018 },
      });
    };

    const res = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "openai/gpt-6-sol",
      systemPrompt: "Sys",
      userPrompt: "User",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      maxTransientRetries: 2,
      baseBackoffMs: 100,
      maxBackoffMs: 1000,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      jitterFn: () => 0.5,
      skipSpendGuard: true,
      fetchFn: mockFetch,
      apiKey: "sk-or-test-key",
    });

    expect(res.data.title).toBe("Recovered");
    expect(res.attempts).toHaveLength(3);
    expect(res.attempts[0].httpStatus).toBe(429);
    expect(res.attempts[1].httpStatus).toBe(503);
    expect(res.attempts[2].httpStatus).toBe(200);
    expect(sleeps).toHaveLength(2);
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]);

    // Permanent 400 must fail immediately on attempt 1
    let badCalls = 0;
    const mock400: typeof fetch = async (input) => {
      if (String(input).includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "OpenAI",
                supported_parameters: ["structured_outputs", "response_format"],
              },
            ],
          },
        });
      }
      badCalls++;
      return jsonResponse({ error: "invalid param" }, 400);
    };

    await expect(
      callOpenRouterStructured({
        modelSlug: "openai/gpt-6-sol",
        systemPrompt: "Sys",
        userPrompt: "User",
        schemaName: "test_schema",
        jsonSchema: SIMPLE_SCHEMA,
        maxTransientRetries: 3,
        sleepFn: async () => {},
        skipSpendGuard: true,
        fetchFn: mock400,
        apiKey: "sk-or-test-key",
      })
    ).rejects.toThrow("HTTP 400");
    expect(badCalls).toBe(1);
  });

  it("runs bounded schema-repair retry, records every billable attempt, and fails cleanly if still invalid", async () => {
    let callIdx = 0;
    const mockFetch: typeof fetch = async (input) => {
      if (String(input).includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "Anthropic",
                supported_parameters: ["structured_outputs", "response_format"],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          },
        });
      }
      callIdx++;
      if (callIdx === 1) {
        // Invalid against SIMPLE_SCHEMA (count is 0, violates minimum: 1)
        return jsonResponse({
          model: "anthropic/claude-sonnet-5.6",
          choices: [{ message: { content: '{"title":"Broken","count":0}' } }],
          usage: { prompt_tokens: 400, completion_tokens: 50, total_tokens: 450, cost: 0.002 },
        });
      }
      return jsonResponse({
        model: "anthropic/claude-sonnet-5.6",
        choices: [{ message: { content: '{"title":"Repaired","count":4}' } }],
        usage: { prompt_tokens: 550, completion_tokens: 60, total_tokens: 610, cost: 0.0025 },
      });
    };

    const res = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "anthropic/claude-sonnet-5.6",
      systemPrompt: "Sys",
      userPrompt: "User",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      maxRepairRetries: 1,
      skipSpendGuard: true,
      fetchFn: mockFetch,
      apiKey: "sk-or-test-key",
    });

    expect(res.data).toEqual({ title: "Repaired", count: 4 });
    expect(res.attempts).toHaveLength(2);
    expect(res.attempts[0].kind).toBe("initial");
    expect(res.attempts[1].kind).toBe("schema_repair");
    expect(res.aggregateUsage.billableAttemptCount).toBe(2);
    expect(res.aggregateUsage.actualCostUsd).toBe(0.0045);

    // Exhausted repair throws SchemaValidationFailedError preserving attempts
    const alwaysInvalid: typeof fetch = async (input) => {
      if (String(input).includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "Anthropic",
                supported_parameters: ["structured_outputs", "response_format"],
              },
            ],
          },
        });
      }
      return jsonResponse({
        model: "anthropic/claude-sonnet-5.6",
        choices: [{ message: { content: '{"title":"","count":-5}' } }],
        usage: { prompt_tokens: 200, completion_tokens: 20, total_tokens: 220, cost: 0.001 },
      });
    };

    await expect(
      callOpenRouterStructured({
        modelSlug: "anthropic/claude-sonnet-5.6",
        systemPrompt: "Sys",
        userPrompt: "User",
        schemaName: "test_schema",
        jsonSchema: SIMPLE_SCHEMA,
        maxRepairRetries: 1,
        skipSpendGuard: true,
        fetchFn: alwaysInvalid,
        apiKey: "sk-or-test-key",
      })
    ).rejects.toBeInstanceOf(SchemaValidationFailedError);
  });

  it("stops without blind resubmission on an ambiguous interrupted paid request", async () => {
    let calls = 0;
    const mockAbort: typeof fetch = async (input) => {
      if (String(input).includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "Anthropic",
                supported_parameters: ["structured_outputs", "response_format"],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          },
        });
      }
      calls++;
      const err = new Error("The operation was aborted");
      err.name = "AbortError";
      throw err;
    };

    await expect(
      callOpenRouterStructured({
        modelSlug: "anthropic/claude-sonnet-5.6",
        systemPrompt: "Sys",
        userPrompt: "User",
        schemaName: "test_schema",
        jsonSchema: SIMPLE_SCHEMA,
        maxTransientRetries: 3,
        skipSpendGuard: true,
        fetchFn: mockAbort,
        apiKey: "sk-or-test-key",
      })
    ).rejects.toBeInstanceOf(AmbiguousInterruptedRequestError);
    expect(calls).toBe(1);
  });

  it("settles missing inline usage.cost via GET /api/v1/generation?id=... lookup", async () => {
    let generationLookupCalled = false;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "Anthropic",
                supported_parameters: ["structured_outputs", "response_format", "reasoning"],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          },
        });
      }
      if (url.includes("/generation?id=gen_settle_123")) {
        generationLookupCalled = true;
        return jsonResponse({
          data: {
            id: "gen_settle_123",
            total_cost: 0.0142,
            tokens_prompt: 1000,
            tokens_completion: 400,
            provider_name: "Anthropic",
          },
        });
      }
      // Inline response intentionally omits `usage.cost`
      return jsonResponse({
        id: "gen_settle_123",
        model: "anthropic/claude-sonnet-5.6",
        choices: [{ message: { content: '{"title":"Settled","count":2}' } }],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 400,
          total_tokens: 1400,
          completion_tokens_details: { reasoning_tokens: 150 },
        },
      });
    };

    const res = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "anthropic/claude-sonnet-5.6",
      systemPrompt: "Sys",
      userPrompt: "User",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      skipSpendGuard: true,
      fetchFn: mockFetch,
      apiKey: "sk-or-test-key",
    });

    expect(generationLookupCalled).toBe(true);
    expect(res.aggregateUsage.costResolutionStatus).toBe(
      "settled_via_generation_lookup"
    );
    expect(res.aggregateUsage.actualCostUsd).toBe(0.0142);
    expect(res.aggregateUsage.unresolvedLiabilityUsd).toBe(0);
    expect(res.attempts[0].generationId).toBe("gen_settle_123");
    expect(res.attempts[0].usage?.costSource).toBe("generation_lookup");
  });

  it("preserves unresolved reservation as an active liability blocking spend beyond cap when cost & generation lookup are unavailable", async () => {
    const baseline = getSpendAccountingSnapshot();
    const budget = baseline.remainingBudgetUsd;
    expect(budget).toBeGreaterThan(0.2);

    const mockFetchUnsettled: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/endpoints")) {
        return jsonResponse({
          data: {
            endpoints: [
              {
                provider_name: "Anthropic",
                supported_parameters: ["structured_outputs", "response_format"],
                pricing: { prompt: "0.000003", completion: "0.000015" },
              },
            ],
          },
        });
      }
      if (url.includes("/generation?id=")) {
        // Generation settlement endpoint temporarily unavailable
        return jsonResponse({ error: "not yet settled" }, 404);
      }
      return jsonResponse({
        id: "gen_unsettled_999",
        model: "anthropic/claude-sonnet-5.6",
        choices: [{ message: { content: '{"title":"Unsettled","count":1}' } }],
        usage: {
          prompt_tokens: 800,
          completion_tokens: 200,
          total_tokens: 1000,
        },
      });
    };

    const res = await callOpenRouterStructured<{ title: string; count: number }>({
      modelSlug: "anthropic/claude-sonnet-5.6",
      systemPrompt: "Sys",
      userPrompt: "User",
      schemaName: "test_schema",
      jsonSchema: SIMPLE_SCHEMA,
      reservationId: "res_unsettled_test",
      estimatedOutputTokens: 10000, // ~$0.15 reservation
      fetchFn: mockFetchUnsettled,
      apiKey: "sk-or-test-key",
    });

    // Must NOT commit $0 as actual expenditure; must preserve unresolved liability!
    expect(res.aggregateUsage.costResolutionStatus).toBe("unresolved_liability");
    expect(res.aggregateUsage.actualCostUsd).toBeNull();
    expect(res.aggregateUsage.unresolvedLiabilityUsd).toBeGreaterThan(0);

    const afterUnsettled = getSpendAccountingSnapshot();
    expect(afterUnsettled.actualExpenditureUsd).toBe(baseline.actualExpenditureUsd);
    expect(afterUnsettled.pendingEstimatedReservationsUsd).toBe(0);
    expect(afterUnsettled.unresolvedLiabilityUsd).toBe(
      res.aggregateUsage.unresolvedLiabilityUsd
    );
    expect(afterUnsettled.remainingBudgetUsd).toBeLessThan(
      baseline.remainingBudgetUsd
    );

    // Unresolved liability MUST block a subsequent spend that exceeds cap!
    const wouldExceed = Number(
      (afterUnsettled.remainingBudgetUsd + 0.05).toFixed(4)
    );
    const guardCheck = checkSpendGuard(wouldExceed);
    expect(guardCheck.allowed).toBe(false);
    expect(guardCheck.unresolvedLiabilityUsd).toBe(
      afterUnsettled.unresolvedLiabilityUsd
    );
    expect(() =>
      reserveSessionSpend({
        reservationId: "res_should_block",
        estimatedCostUsd: wouldExceed,
        description: "Blocked by unresolved liability",
      })
    ).toThrow(SpendGuardError);

    // Explicitly releasing via authorized intervention clears the liability idempotently
    const released = authorizeReleaseUnresolvedReservation({
      reservationId: "res_unsettled_test",
      authorizedReason: "Verified $0 test fixture",
    });
    expect(released.released).toBe(true);
    expect(getUnresolvedLiabilityUsd()).toBe(0);
    expect(getActiveReservedSpendUsd()).toBe(0);
  });

  it("validates reasoning_tokens <= completion_tokens and total_tokens = prompt_tokens + completion_tokens for Chat Completions and Responses API", () => {
    // Valid Chat Completions usage (reasoning_tokens included within completion_tokens)
    const validChat = extractOpenRouterUsage({
      prompt_tokens: 400,
      completion_tokens: 180,
      total_tokens: 580,
      completion_tokens_details: { reasoning_tokens: 120 },
      cost: 0.0039,
    });
    expect(validChat.usageValid).toBe(true);
    expect(validChat.usageValidationErrors).toHaveLength(0);
    expect(validChat.reasoningTokens).toBe(120);
    expect(validChat.totalTokens).toBe(580);

    // Valid Responses API usage (`input_tokens`, `output_tokens`, `output_tokens_details.reasoning_tokens`)
    const validResponses = extractOpenRouterUsage({
      input_tokens: 600,
      output_tokens: 250,
      total_tokens: 850,
      output_tokens_details: { reasoning_tokens: 150 },
      cost: 0.0055,
    });
    expect(validResponses.usageValid).toBe(true);
    expect(validResponses.promptTokens).toBe(600);
    expect(validResponses.completionTokens).toBe(250);
    expect(validResponses.reasoningTokens).toBe(150);
    expect(validResponses.totalTokens).toBe(850);

    // Invalid: reasoning_tokens exceeds completion_tokens
    const invalidReasoning = extractOpenRouterUsage({
      prompt_tokens: 400,
      completion_tokens: 50,
      total_tokens: 450,
      completion_tokens_details: { reasoning_tokens: 120 },
    });
    expect(invalidReasoning.usageValid).toBe(false);
    expect(invalidReasoning.usageValidationErrors.join(" ")).toContain(
      "reasoningTokens (120) exceeds completionTokens (50)"
    );

    // Invalid: total_tokens != prompt_tokens + completion_tokens
    const invalidTotal = validateOpenRouterUsageRecord({
      promptTokens: 400,
      completionTokens: 100,
      reasoningTokens: 40,
      cachedTokens: 0,
      totalTokens: 540,
    });
    expect(invalidTotal.valid).toBe(false);
    expect(invalidTotal.errors.join(" ")).toContain(
      "totalTokens (540) does not equal promptTokens + completionTokens (500)"
    );

    // Invalid: negative token count
    const invalidNegative = validateOpenRouterUsageRecord({
      promptTokens: -10,
      completionTokens: 20,
      reasoningTokens: 0,
      cachedTokens: 0,
      totalTokens: 10,
    });
    expect(invalidNegative.valid).toBe(false);
  });

  it("distinguishes pending reservations, confirmed zero-billed releases, and idempotent reconciliation", () => {
    const freeEst = estimateTextCallCostUsd({
      modelSlug: "z-ai/glm-5.3:free",
      estimatedInputTokens: 5000,
      estimatedOutputTokens: 2000,
    });
    expect(freeEst).toBe(0);

    reserveSessionSpend({
      reservationId: "res_zero_confirmed",
      estimatedCostUsd: 0.15,
      description: "Pre-billing 400 error test",
    });
    expect(getPendingEstimatedReservationsUsd()).toBe(0.15);

    const releasedZero = reconcileSessionSpend({
      reservationId: "res_zero_confirmed",
      actualCostUsd: null,
      confirmedZeroBilled: true,
    });
    expect(releasedZero.status).toBe("released_zero_billed");
    expect(releasedZero.committedActualCostUsd).toBe(0);
    expect(releasedZero.releasedEstimatedCostUsd).toBe(0.15);
    expect(getPendingEstimatedReservationsUsd()).toBe(0);

    // Second reconciliation is a strict idempotent no-op
    const second = reconcileSessionSpend({
      reservationId: "res_zero_confirmed",
      actualCostUsd: 0.99,
    });
    expect(second.alreadyReconciled).toBe(true);
    expect(second.committedActualCostUsd).toBe(0);
  });

  it("preserves legacy chatWithCoDirector() API cleanly", async () => {
    const prevKey = process.env.OPENROUTER_API_KEY;
    process.env.OPENROUTER_API_KEY = "";
    try {
      const reply = await chatWithCoDirector({
        model: "z-ai/glm-5.3:free",
        messages: [{ role: "user", content: "audit this manuscript" }],
        context: {
          projectTitle: "Legacy Compat Check",
          activeStage: 1,
          aspectRatio: "9:16",
          videoModel: "meta/muse-video-2",
          imageModel: "meta/muse-image-2",
          queueTier: "standard",
        },
      });
      expect(reply.liveApiUsed).toBe(false);
      expect(reply.model).toBe("z-ai/glm-5.3:free");
      expect(reply.reply).toContain("Legacy Compat Check");
    } finally {
      if (prevKey !== undefined) {
        process.env.OPENROUTER_API_KEY = prevKey;
      } else {
        delete process.env.OPENROUTER_API_KEY;
      }
    }
  });
});
