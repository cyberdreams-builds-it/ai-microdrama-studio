import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

const ROOT = process.cwd();
const DB_SOURCE = path.join(ROOT, "data", "studio.db");
const STORAGE_SOURCE = path.join(ROOT, "storage");
const PUBLIC_ASSETS_SOURCE = path.join(ROOT, "public", "assets");

const stamp = new Date()
  .toISOString()
  .replace(/[:.]/g, "-")
  .replace("T", "_")
  .slice(0, 19);
const backupDir = path.join(ROOT, "backups", `studio-backup-${stamp}`);
fs.mkdirSync(backupDir, { recursive: true });

async function run() {
  if (!fs.existsSync(DB_SOURCE)) {
    throw new Error(`Source SQLite database not found at ${DB_SOURCE}`);
  }

  const dbDest = path.join(backupDir, "studio.db");
  const srcDb = new Database(DB_SOURCE, { readonly: true });
  try {
    // SQLite online backup API — safe even while Next.js dev server has WAL open
    await srcDb.backup(dbDest);
  } finally {
    srcDb.close();
  }

  // Verify backup integrity & row counts
  const verifyDb = new Database(dbDest, { readonly: true });
  const integrity = verifyDb.pragma("integrity_check", { simple: true });
  const tables = verifyDb
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all();
  const counts = {};
  for (const t of tables) {
    counts[t.name] = verifyDb
      .prepare(`SELECT COUNT(*) AS c FROM "${t.name}"`)
      .get().c;
  }
  verifyDb.close();

  if (integrity !== "ok") {
    throw new Error(`Backup integrity check failed: ${String(integrity)}`);
  }

  let storageCopied = false;
  if (fs.existsSync(STORAGE_SOURCE)) {
    fs.cpSync(STORAGE_SOURCE, path.join(backupDir, "storage"), {
      recursive: true,
    });
    storageCopied = true;
  }

  let publicAssetsCopied = false;
  if (fs.existsSync(PUBLIC_ASSETS_SOURCE)) {
    fs.cpSync(PUBLIC_ASSETS_SOURCE, path.join(backupDir, "public_assets"), {
      recursive: true,
    });
    publicAssetsCopied = true;
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    backupDir,
    dbIntegrity: integrity,
    tableCounts: counts,
    storageCopied,
    publicAssetsCopied,
  };
  fs.writeFileSync(
    path.join(backupDir, "manifest.json"),
    JSON.stringify(manifest, null, 2),
    "utf-8"
  );

  console.log(JSON.stringify(manifest, null, 2));
}

run().catch((err) => {
  console.error("Backup failed:", err);
  process.exit(1);
});
