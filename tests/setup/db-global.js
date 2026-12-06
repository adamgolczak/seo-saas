// Vitest global setup: a fresh `<db>_test` database, migrated, for tests that
// touch Postgres. Needs the local Postgres running (`npm run db:up`).
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "../../src/db/schema/index.js";
import { ensureBible } from "../../src/lib/bible/load.js";

export default async function setup({ provide }) {
  const base = new URL(process.env.DATABASE_URL ?? "postgres://seo:seo@localhost:5432/seo");
  const testName = `${base.pathname.slice(1)}_test`;
  const testUrl = new URL(base);
  testUrl.pathname = `/${testName}`;

  const admin = new pg.Client({ connectionString: base.toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(`Postgres not reachable for DB tests (run \`npm run db:up\`): ${err.message}`);
  }
  await admin.query(`DROP DATABASE IF EXISTS "${testName}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${testName}"`);
  await admin.end();

  const pool = new pg.Pool({ connectionString: testUrl.toString(), max: 1 });
  await migrate(drizzle({ client: pool }), { migrationsFolder: "drizzle" });
  // The UBG text (M6): reference data like `plans`, loaded once, kept by resetDb.
  await ensureBible(drizzle({ client: pool, schema }));
  await pool.end();

  provide("testDatabaseUrl", testUrl.toString());
}
