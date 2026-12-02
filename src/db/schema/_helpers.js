// Small column helpers shared by the schema files (see SCHEMA.md "Conventions").
import { sql } from "drizzle-orm";
import { check, numeric, timestamp, uuid } from "drizzle-orm/pg-core";

/** `uuid PRIMARY KEY DEFAULT uuidv7()` (Postgres 18 built-in, time-ordered). */
export const id = () =>
  uuid("id")
    .primaryKey()
    .default(sql`uuidv7()`);

/** `timestamptz` column. */
export const tstz = (name) => timestamp(name, { withTimezone: true, mode: "date" });

export const createdAt = () => tstz("created_at").notNull().defaultNow();
export const updatedAt = () =>
  tstz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

/** API cost in USD: numeric(20,10). */
export const usd = (name) => numeric(name, { precision: 20, scale: 10 });

/** Values of a text status column as a SQL list literal. */
export function sqlList(values) {
  return sql.raw(values.map((v) => `'${String(v).replace(/'/g, "''")}'`).join(", "));
}

/** CHECK (column IN (...)) for text status columns (no Postgres enums). */
export function inCheck(name, column, values) {
  return check(name, sql`${column} IN (${sqlList(values)})`);
}

/** Same, but NULL is allowed. */
export function inCheckNullable(name, column, values) {
  return check(name, sql`${column} IS NULL OR ${column} IN (${sqlList(values)})`);
}
