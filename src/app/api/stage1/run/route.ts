import { NextRequest, NextResponse } from "next/server";
import { getSqliteClient } from "@/db";
import { getGateAState } from "@/lib/narrative/gate-a";
import {
  DEFAULT_NARRATIVE_MODEL,
  type ReasoningEffort,
} from "@/lib/narrative/openrouter-intelligence";
import { runPass1Extraction } from "@/lib/narrative/passes/pass1-extract";
import { runPass2MapAudit } from "@/lib/narrative/passes/pass2-map-audit";
import {
  type Pass3Constraints,
  runPass3EpisodeArchitect,
} from "@/lib/narrative/passes/pass3-architect";

function extractActualCostUsd(usageSummary: Record<string, unknown> | null): number {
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
        pass1?: string;
        pass2?: string;
        pass3?: string;
      };
      reasoningEffort?: ReasoningEffort;
      constraints?: Pass3Constraints;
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
        {
          error:
            "No versioned source document found for this project. Call POST /api/stage1/ingest first.",
        },
        { status: 400 }
      );
    }

    const baseModel = body.modelSlug?.trim() || DEFAULT_NARRATIVE_MODEL;
    const pass1Model = body.passModels?.pass1?.trim() || baseModel;
    const pass2Model = body.passModels?.pass2?.trim() || baseModel;
    const pass3Model = body.passModels?.pass3?.trim() || baseModel;

    const pass1 = await runPass1Extraction(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
      modelSlug: pass1Model,
      reasoningEffort: body.reasoningEffort,
      forceNewVersion: body.forceNewVersion,
      allowAmbiguousRetry: body.allowAmbiguousRetry,
    });

    const pass2 = await runPass2MapAudit(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
      pass1ArtifactId: pass1.artifact.id,
      modelSlug: pass2Model,
      reasoningEffort: body.reasoningEffort,
      forceNewVersion: body.forceNewVersion,
      allowAmbiguousRetry: body.allowAmbiguousRetry,
    });

    const pass3 = await runPass3EpisodeArchitect(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
      modelSlug: pass3Model,
      reasoningEffort: body.reasoningEffort,
      constraints: body.constraints,
      forceNewVersion: body.forceNewVersion,
      allowAmbiguousRetry: body.allowAmbiguousRetry,
    });

    const gateAState = getGateAState(sqlite, {
      projectId,
      sourceDocumentId: docRow.id,
    });

    return NextResponse.json({
      ok: true,
      pass1: {
        artifactId: pass1.artifact.id,
        reused: pass1.reused,
        modelSlug: pass1Model,
        totalActualCostUsd: extractActualCostUsd(pass1.usageSummary),
        dialogueProvenanceResolved: pass1.dialogueProvenanceResolved,
        dialogueProvenanceTotal: pass1.dialogueProvenanceTotal,
      },
      pass2: {
        artifactId: pass2.artifact.id,
        reused: pass2.reused,
        modelSlug: pass2Model,
        totalActualCostUsd: extractActualCostUsd(pass2.usageSummary),
        issuesPersisted: pass2.issuesPersisted,
        blockingIssueCount: gateAState.blockingIssues.length,
      },
      pass3: {
        artifactId: pass3.artifact.id,
        reused: pass3.reused,
        modelSlug: pass3Model,
        totalActualCostUsd: extractActualCostUsd(pass3.usageSummary),
        episodeCount: pass3.data.episodes.length,
      },
      gateAState,
    });
  } catch (err) {
    const message =
      err instanceof Error
        ? err.message
        : "Stage 1 Narrative Intelligence pipeline failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
