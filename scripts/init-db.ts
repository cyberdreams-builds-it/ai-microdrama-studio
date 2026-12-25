import { DB_FILE_PATH, getSqliteClient } from "../src/db/index";

function main() {
  const sqlite = getSqliteClient();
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
  console.log(`Seeded Projects: ${projectCount.count}`);
}

main();
