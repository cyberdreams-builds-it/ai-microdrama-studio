import { DB_FILE_PATH, getSqliteClient } from "../src/db/index";

function main() {
  const sqlite = getSqliteClient();
  const shouldResetDummy = process.argv.includes("--purge-dummy");

  if (shouldResetDummy) {
    sqlite.exec(`
      DELETE FROM jobs;
      DELETE FROM audio_tracks WHERE episode_id IN (SELECT id FROM episodes WHERE project_id = 'proj_bound_by_vows');
      DELETE FROM clips WHERE episode_id IN (SELECT id FROM episodes WHERE project_id = 'proj_bound_by_vows');
      DELETE FROM episodes WHERE project_id = 'proj_bound_by_vows';
      DELETE FROM assets WHERE project_id = 'proj_bound_by_vows';
      DELETE FROM projects WHERE id = 'proj_bound_by_vows';
      UPDATE studio_settings SET current_session_spend_usd = 0.00 WHERE id = 1;
    `);
  }

  const tables = sqlite
    .prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
    )
    .all() as { name: string }[];

  const settings = sqlite
    .prepare(`SELECT * FROM studio_settings WHERE id = 1`)
    .get();

  const projectCount = sqlite
    .prepare(`SELECT COUNT(*) as count FROM projects`)
    .get() as { count: number };

  console.log("=== AI Microdrama Studio — SQLite Database Initialized ===");
  console.log(`Path: ${DB_FILE_PATH}`);
  console.log(`Tables (${tables.length}): ${tables.map((t) => t.name).join(", ")}`);
  console.log("Studio Settings:", settings);
  console.log(`Projects in DB: ${projectCount.count}`);
}

main();
