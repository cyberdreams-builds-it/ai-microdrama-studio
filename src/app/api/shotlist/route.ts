import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db";
import { assets, clips, episodes, projects } from "@/db/schema";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function GET(request: NextRequest) {
  const episodeId = request.nextUrl.searchParams.get("episodeId");
  if (!episodeId) {
    return NextResponse.json(
      { error: "Missing episodeId query parameter" },
      { status: 400 }
    );
  }

  const ep = db
    .select()
    .from(episodes)
    .where(eq(episodes.id, episodeId))
    .get();

  if (!ep) {
    return NextResponse.json({ error: "Episode not found" }, { status: 404 });
  }

  const project = db
    .select()
    .from(projects)
    .where(eq(projects.id, ep.projectId))
    .get();

  const projectAssets = db
    .select()
    .from(assets)
    .where(eq(assets.projectId, ep.projectId))
    .all();

  const epClips = db
    .select()
    .from(clips)
    .where(eq(clips.episodeId, ep.id))
    .all();

  const assetMap = new Map(projectAssets.map((a) => [a.id, a.label]));

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>${escapeHtml(project?.title ?? "Microdrama")} — Ep ${ep.episodeNumber} Shotlist Board</title>
<style>
  body { background:#090a0f; color:#ebedf5; font-family:system-ui,-apple-system,sans-serif; margin:0; padding:32px; }
  h1 { font-size:22px; margin:0 0 6px; color:#f5a623; }
  .meta { font-size:13px; color:#8b92a8; margin-bottom:24px; }
  .clip { background:#11141d; border:1px solid #222738; border-radius:10px; padding:18px; margin-bottom:16px; }
  .row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; margin-bottom:10px; }
  .badge { font-size:11px; font-weight:700; padding:3px 8px; border-radius:5px; background:#1e2436; color:#f5a623; }
  .side { font-size:12px; color:#93c5fd; margin-bottom:8px; }
  pre { background:#0b0d14; border:1px solid #1c2130; border-radius:8px; padding:12px; white-space:pre-wrap; font-size:12px; line-height:1.5; color:#d8dce8; }
</style>
</head>
<body>
  <h1>${escapeHtml(project?.title ?? "Project")} — Episode ${ep.episodeNumber}: ${escapeHtml(ep.title)}</h1>
  <div class="meta">Engine 1 v3.0 Shotlist Production Board · Aspect Ratio: ${escapeHtml(project?.defaultAspectRatio ?? "9:16")} · Clips: ${epClips.length}</div>
  ${epClips
    .map((c) => {
      let refNames: string[] = [];
      try {
        const ids = JSON.parse(c.attachmentAssetIdsJson || "[]") as string[];
        refNames = ids.map((id) => assetMap.get(id) || id);
      } catch {
        refNames = [];
      }
      return `<div class="clip">
        <div class="row">
          <strong>Clip ${escapeHtml(c.sceneCode)}</strong>
          <span class="badge">${escapeHtml(c.routerMode)}</span>
          <span class="badge">${escapeHtml(c.provider.toUpperCase())} · ${escapeHtml(c.videoModel)} (${escapeHtml(c.queueTier.toUpperCase())})</span>
          <span class="badge">${escapeHtml(c.aspectRatio)} · ${c.durationSec}s</span>
          <span class="badge">Status: ${escapeHtml(c.status ?? "draft")}</span>
        </div>
        <div class="side"><strong>World-Side Lock:</strong> ${escapeHtml(c.worldSideLock || "Unassigned")}</div>
        <div class="side"><strong>Attachments:</strong> ${escapeHtml(refNames.join(" | ") || "None")}</div>
        <pre>${escapeHtml(c.compiledPrompt)}</pre>
      </div>`;
    })
    .join("\n")}
</body>
</html>`;

  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Disposition": `attachment; filename="ep${ep.episodeNumber}-shotlist.html"`,
    },
  });
}
