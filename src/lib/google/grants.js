// Revoking a Google token ends Google's whole grant for that account and
// our OAuth client, so every connection (Search Console or GA4, any site)
// on the same Google account would stop working (D171, D177). A
// disconnect revokes only when no other live connection uses the account.
import { and, eq, isNotNull, ne } from "drizzle-orm";
import { gaConnections, googleConnections } from "../../db/schema/index.js";

/**
 * Does another connection, in either table, still hold a token for this
 * Google account? `except` names the one being disconnected:
 * `{ table: "gsc" | "ga", id }`.
 */
export async function accountInUse(db, googleSub, except) {
  if (!googleSub) return false;
  for (const [name, table] of [
    ["gsc", googleConnections],
    ["ga", gaConnections],
  ]) {
    const conds = [
      eq(table.googleSub, googleSub),
      ne(table.status, "disconnected"),
      isNotNull(table.refreshCiphertext),
    ];
    if (except?.table === name) conds.push(ne(table.id, except.id));
    const [row] = await db
      .select({ id: table.id })
      .from(table)
      .where(and(...conds))
      .limit(1);
    if (row) return true;
  }
  return false;
}
