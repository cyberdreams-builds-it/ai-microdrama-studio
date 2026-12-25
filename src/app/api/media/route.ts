import fs from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

export async function GET(request: NextRequest) {
  const relPath = request.nextUrl.searchParams.get("path");
  if (!relPath) {
    return NextResponse.json({ error: "Missing path parameter" }, { status: 400 });
  }

  const storageRoot = path.resolve(process.cwd(), "storage");
  const resolved = path.resolve(process.cwd(), relPath);

  if (!resolved.startsWith(storageRoot + path.sep)) {
    return NextResponse.json(
      { error: "Access restricted to Local Media Vault (./storage)" },
      { status: 403 }
    );
  }

  if (!fs.existsSync(resolved)) {
    return NextResponse.json({ error: "Media file not found" }, { status: 404 });
  }

  const ext = path.extname(resolved).toLowerCase();
  const contentType = MIME_BY_EXT[ext] || "application/octet-stream";
  const fileBuffer = fs.readFileSync(resolved);

  return new NextResponse(fileBuffer, {
    status: 200,
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(fileBuffer.byteLength),
      "Cache-Control": "no-store",
    },
  });
}
