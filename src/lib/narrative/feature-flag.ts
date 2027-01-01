export type Stage1EngineMode = "legacy" | "v2";

/**
 * Server-side feature flag controlling the Stage 1 engine.
 * Legacy Stage 1 remains the default until v2 passes full acceptance testing.
 */
export function getStage1EngineMode(): Stage1EngineMode {
  const raw = (process.env.STAGE1_ENGINE || "legacy").trim().toLowerCase();
  return raw === "v2" ? "v2" : "legacy";
}
