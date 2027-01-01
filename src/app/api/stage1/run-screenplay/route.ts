import { NextRequest, NextResponse } from "next/server";
import { getSqliteClient } from "@/db";
import { getGateBState } from "@/lib/narrative/gate-b";
import {
  DEFAULT_NARRATIVE_MODEL,
  type ReasoningEffort,
} from "@/lib/narrative/openrouter-intelligence";
import { runPass4Screenplay } from "@/lib/narrative/passes/pass4-screenplay";
import { runPass5ProductionQA } from "@/lib/narrative/passes/pass5-production-qa";

function extractActualCostUsd(
  usageSummary: Record<string, unknown> | null
): number {
  if (!usageSummary) return 0;
  const val = usageSummary.actualCostUsd ?? usageSummary.totalActualCostUsd;
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      projectId?: string;
      sourceDocumentId?: string;
      modelSlug?: string;
      passModels?: {
        pass4?: string;
        pass5?: string;
      };
      reasoningEffort?: ReasoningEffort;
      forceNewVersion?: boolean;
      allowAmbiguousRetry?: boolean;
    };

    const projectId = body.projectId?.trim();
    if (!projectId) {
      return NextResponse.json(
        { error: "projectId is required" },
        { status: 400 }
      );
    }

    const sqlite = getSqliteClient();

    const docRow = body.sourceDocumentId
      ? (sqlite
          .prepare(
            "SELECT id FROM source_documents WHERE id = ? AND project_id = ?"
          )
          .get(body.sourceDocumentId, projectId) as { id: string } | undefined)
      : (sqlite
          .prepare(
            "SELECT id FROM source_documents WHERE project_id = ? ORDER BY source_version DESC LIMIT 1"
          )
          .get(projectId) as { id: string } | undefined);

    if (!docRow) {
      return NextResponse.json(
        { error: "Source document not found for project" },
        { status: 404 }
      );
    }

    const baseModel = body.modelSlug?.trim() || DEFAULT_NARRATIVE_MODEL;
    const pass4Model = body.passModels?.pass4?.trim() || baseModel;
    const pass5Model = body.passModels?.pass5?.trim() || baseModel;

    const pass4 = await runPass4Screenplay(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
      modelSlug: pass4Model,
      reasoningEffort: body.reasoningEffort,
      forceNewVersion: body.forceNewVersion,
      allowAmbiguousRetry: body.allowAmbiguousRetry,
    });

    const pass5 = await runPass5ProductionQA(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
      modelSlug: pass5Model,
      reasoningEffort: body.reasoningEffort,
      forceNewVersion: body.forceNewVersion,
      allowAmbiguousRetry: body.allowAmbiguousRetry,
    });

    const gateBState = getGateBState(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
    });

    return NextResponse.json({
      ok: true,
      pass4: {
        artifactId: pass4.artifact.id,
        reused: pass4.reused,
        modelSlug: pass4Model,
        totalActualCostUsd: extractActualCostUsd(pass4.usageSummary),
        totalScenes: pass4.totalScenes,
        totalBlocks: pass4.totalBlocks,
        proposedAdditionCount: pass4.proposedAdditionCount,
      },
      pass5: {
        artifactId: pass5.artifact.id,
        reused: pass5.reused,
        modelSlug: pass5Model,
        totalActualCostUsd: extractActualCostUsd(pass5.usageSummary),
        qaIssuesPersisted: pass5.qaIssuesPersisted,
        deterministicChecks: pass5.deterministicChecks,
      },
      gateBState,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Stage 1 Pass 4–5 screenplay pipeline failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
