import { NextRequest, NextResponse } from "next/server";
import {
  chatWithCoDirector,
  type CoDirectorChatMessage,
  type CoDirectorProjectContext,
} from "@/lib/adapters/openrouter";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as {
      model?: string;
      messages?: CoDirectorChatMessage[];
      context?: CoDirectorProjectContext;
    };

    if (!body.messages || body.messages.length === 0) {
      return NextResponse.json(
        { error: "Messages array is required" },
        { status: 400 }
      );
    }

    const result = await chatWithCoDirector({
      model: body.model || "google/gemini-2.0-flash-exp:free",
      messages: body.messages,
      context: body.context,
    });

    return NextResponse.json(result);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Co-Director chat failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
