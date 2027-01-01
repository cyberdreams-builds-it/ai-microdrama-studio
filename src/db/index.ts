import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";
import { SCHEMA_DDL, seedInitialData } from "./seed";

const DATA_DIR = path.join(process.cwd(), "data");
export const DB_FILE_PATH = path.join(DATA_DIR, "studio.db");

const SCHEMA_MIGRATION_VERSION = 8;

declare global {
  // eslint-disable-next-line no-var
  var __dramaStudioSqlite: Database.Database | undefined;
  // eslint-disable-next-line no-var
  var __dramaStudioDb: BetterSQLite3Database<typeof schema> | undefined;
  // eslint-disable-next-line no-var
  var __dramaStudioSchemaVersion: number | undefined;
}

export function getSqliteClient(): Database.Database {
  if (!global.__dramaStudioSqlite) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const sqlite = new Database(DB_FILE_PATH);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.exec(SCHEMA_DDL);
    seedInitialData(sqlite);
    global.__dramaStudioSqlite = sqlite;
    global.__dramaStudioSchemaVersion = SCHEMA_MIGRATION_VERSION;
  } else if (global.__dramaStudioSchemaVersion !== SCHEMA_MIGRATION_VERSION) {
    global.__dramaStudioSqlite.exec(SCHEMA_DDL);
    seedInitialData(global.__dramaStudioSqlite);
    global.__dramaStudioSchemaVersion = SCHEMA_MIGRATION_VERSION;
  }
  return global.__dramaStudioSqlite;
}

export function getDb(): BetterSQLite3Database<typeof schema> {
  const needsMigration =
    global.__dramaStudioSchemaVersion !== SCHEMA_MIGRATION_VERSION;
  const sqlite = getSqliteClient();
  if (!global.__dramaStudioDb || needsMigration) {
    global.__dramaStudioDb = drizzle(sqlite, { schema });
  }
  return global.__dramaStudioDb;
}

export const db = new Proxy({} as BetterSQLite3Database<typeof schema>, {
  get(_target, prop) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
