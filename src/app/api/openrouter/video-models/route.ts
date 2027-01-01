import { NextRequest, NextResponse } from "next/server";
import { getOpenRouterVideoCapabilities } from "@/lib/openrouter-video-models";

export async function GET(request: NextRequest) {
  try {
    const force = request.nextUrl.searchParams.get("refresh") === "1";
    const models = await getOpenRouterVideoCapabilities({ forceRefresh: force });
    return NextResponse.json({ ok: true, models });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch video models";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
