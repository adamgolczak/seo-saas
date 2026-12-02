// Shared Drizzle client (node-postgres pool). One pool per process: the
// Next.js server and the worker each get their own.
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { getConfig } from "../lib/config.js";
import * as schema from "./schema/index.js";

let cached;

function create() {
  const pool = new pg.Pool({ connectionString: getConfig().databaseUrl, max: 10 });
  return { pool, db: drizzle({ client: pool, schema }) };
}

/** The Drizzle database. Created on first use, so builds don't need a database. */
export function getDb() {
  // Survive Next.js dev hot reloads without leaking pools.
  cached ??= globalThis.__seoDb ??= create();
  return cached.db;
}

export function getPool() {
  getDb();
  return cached.pool;
}

export async function closeDb() {
  if (!cached) return;
  await cached.pool.end();
  cached = undefined;
  globalThis.__seoDb = undefined;
}

export { schema };
