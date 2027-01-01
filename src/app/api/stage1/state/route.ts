import { NextRequest, NextResponse } from "next/server";
import { getSqliteClient } from "@/db";
import { getStage1EngineMode } from "@/lib/narrative/feature-flag";
import { getGateAState } from "@/lib/narrative/gate-a";
import { getGateBState } from "@/lib/narrative/gate-b";

export async function GET(request: NextRequest) {
  try {
    const projectId = request.nextUrl.searchParams.get("projectId")?.trim();
    const sourceDocumentId =
      request.nextUrl.searchParams.get("sourceDocumentId")?.trim() || undefined;

    if (!projectId) {
      return NextResponse.json(
        { error: "projectId query parameter is required" },
        { status: 400 }
      );
    }

    const sqlite = getSqliteClient();
    const state = getGateAState(sqlite, { projectId, sourceDocumentId });
    const gateBState = getGateBState(sqlite, { projectId, sourceDocumentId });

    return NextResponse.json({
      ok: true,
      engineMode: getStage1EngineMode(),
      ...state,
      gateBState,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to load Stage 1 v2 state";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
