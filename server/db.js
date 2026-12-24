import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
const cache = globalThis;
// Vite keeps the database open across server reloads. Recheck new migrations once per load.
let migrated;

export async function sql(text, params = []) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    return (await cache.dbPool.query(text, params)).rows;
  }
  return (await (await localDatabase()).query(text, params)).rows;
}

export async function transaction(work) {
  if (databaseUrl !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    const client = await cache.dbPool.connect();
    try {
      await client.query("begin");
      const result = await work(async (text, params = []) => (await client.query(text, params)).rows);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  const db = await localDatabase();
  return db.transaction(tx => work(async (text, params = []) => (await tx.query(text, params)).rows));
}

async function localDatabase() {
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error) => {
    cache.dbLocal = undefined;
    throw error;
  });
  const db = await cache.dbLocal;
  migrated ??= migrateLocal(db);
  await migrated;
  return db;
}

async function startLocal() {
  const { PGlite } = await import("@electric-sql/pglite");
  return PGlite.create(process.env.NODE_ENV === "production" ? undefined : process.env.PGLITE_DIR || ".pglite");
}

async function migrateLocal(db) {
  await db.exec("create table if not exists schema_migrations (name text primary key)");
  const done = new Set((await db.query("select name from schema_migrations")).rows.map((r) => r.name));
  const files = (await readdir("migrations").catch(() => [])).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files.filter((f) => !done.has(f))) {
    const migration = await readFile(`migrations/${file}`, "utf8");
    await db.transaction(async (tx) => {
      await tx.exec(migration);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
  }
}
