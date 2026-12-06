// Test database helpers. The database is created and migrated once per run
// (tests/setup/db-global.js); each test file resets the tables it needs.
import { sql } from "drizzle-orm";
import { closeDb, getDb } from "@/db/index.js";

export { getDb, closeDb };

/** Empty every app table (keeps the seeded `plans` rows and the Bible text, loaded once). */
export async function resetDb() {
  const db = getDb();
  const { rows } = await db.execute(sql`
    SELECT string_agg(format('%I', tablename), ', ') AS names
    FROM pg_tables
    WHERE schemaname = 'public' AND tablename NOT IN ('plans', '__drizzle_migrations', 'bible_translations', 'bible_books', 'bible_verses')
  `);
  await db.execute(sql.raw(`TRUNCATE ${rows[0].names} RESTART IDENTITY CASCADE`));
}

/** Fails if `promise` does not reject with a Postgres error matching `pattern`. */
export async function expectDbError(promise, pattern) {
  let err;
  try {
    await promise;
  } catch (e) {
    err = e;
  }
  if (!err) throw new Error(`expected a database error matching ${pattern}`);
  const text = `${err.message} ${err.cause?.message ?? ""} ${err.cause?.constraint ?? ""}`;
  if (!pattern.test(text)) throw new Error(`database error "${text}" does not match ${pattern}`);
}
