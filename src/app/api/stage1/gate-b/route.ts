import { NextRequest, NextResponse } from "next/server";
import { getSqliteClient } from "@/db";
import { resolveAdaptationIssue } from "@/lib/narrative/artifacts";
import {
  approveGateB,
  GateBBlockedError,
  getGateBState,
} from "@/lib/narrative/gate-b";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      action?: "resolve_qa_issue" | "approve";
      projectId?: string;
      sourceDocumentId?: string;
      issueId?: string;
      issueKey?: string;
      resolutionStatus?: "resolved" | "accepted_unresolved" | "dismissed";
      resolutionText?: string;
      acceptedAdditionBlockKeys?: string[];
      qaIssueResolutions?: Array<{
        issueId?: string;
        issueKey?: string;
        resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed";
        resolutionText?: string;
      }>;
      producerNotes?: string;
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

    const lookupIssueId = (
      issueId?: string,
      issueKey?: string
    ): string | null => {
      if (issueId) return issueId;
      if (!issueKey) return null;
      const row = sqlite
        .prepare(
          "SELECT id FROM adaptation_issues WHERE project_id = ? AND source_document_id = ? AND issue_key = ? LIMIT 1"
        )
        .get(projectId, docRow.id, issueKey) as { id: string } | undefined;
      return row?.id ?? null;
    };

    if (body.action === "resolve_qa_issue") {
      const targetId = lookupIssueId(body.issueId, body.issueKey);
      if (!targetId || !body.resolutionStatus) {
        return NextResponse.json(
          { error: "issueId (or issueKey) and resolutionStatus are required" },
          { status: 400 }
        );
      }

      resolveAdaptationIssue(sqlite, {
        issueId: targetId,
        resolutionStatus: body.resolutionStatus,
        resolutionText: body.resolutionText ?? null,
      });

      const gateBState = getGateBState(sqlite, {
        projectId,
        sourceDocumentId: docRow.id,
      });

      return NextResponse.json({ ok: true, gateBState });
    }

    if (body.action === "approve") {
      const mappedResolutions = (body.qaIssueResolutions ?? [])
        .map((r) => {
          const id = lookupIssueId(r.issueId, r.issueKey);
          if (!id) return null;
          return {
            issueId: id,
            resolutionStatus: r.resolutionStatus,
            resolutionText: r.resolutionText ?? null,
          };
        })
        .filter(
          (
            x
          ): x is {
            issueId: string;
            resolutionStatus: "resolved" | "accepted_unresolved" | "dismissed";
            resolutionText: string | null;
          } => x !== null
        );

      const result = approveGateB(sqlite, {
        projectId,
        sourceDocumentId: docRow.id,
        acceptedAdditionBlockKeys: body.acceptedAdditionBlockKeys ?? [],
        qaIssueResolutions:
          mappedResolutions.length > 0 ? mappedResolutions : undefined,
        producerNotes: body.producerNotes ?? null,
      });

      const gateBState = getGateBState(sqlite, {
        projectId,
        sourceDocumentId: docRow.id,
      });

      return NextResponse.json({
        ok: true,
        artifactId: result.gateBArtifact.id,
        decision: result.decision,
        gateBState,
      });
    }

    return NextResponse.json(
      { error: "action must be 'resolve_qa_issue' or 'approve'" },
      { status: 400 }
    );
  } catch (err) {
    if (err instanceof GateBBlockedError) {
      return NextResponse.json(
        {
          error: err.message,
          blocked: true,
          unresolvedBlockingIssues: err.unresolvedBlockingIssues,
          unacceptedAdditionBlockKeys: err.unacceptedAdditionBlockKeys,
        },
        { status: 409 }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gate B action failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
