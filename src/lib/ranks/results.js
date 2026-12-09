// Progress reporting, read side (D165, D168): what Wyniki, Przegląd and the
// monthly e-mail show from the DataForSEO snapshots (the start and the
// newest). Search Console numbers join in 17b. Stored data only.
import { and, asc, eq, isNotNull, min } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { customers, rankSnapshots, subscriptions } from "../../db/schema/index.js";

/**
 * When the customer's subscription started: the first paid subscription,
 * else the account's creation (complimentary and trial accounts).
 */
export async function subscriptionStart(customerId, db = getDb()) {
  const [sub] = await db
    .select({ at: min(subscriptions.startedAt) })
    .from(subscriptions)
    .where(and(eq(subscriptions.customerId, customerId), isNotNull(subscriptions.startedAt)));
  if (sub?.at) return new Date(sub.at);
  const [c] = await db
    .select({ at: customers.createdAt })
    .from(customers)
    .where(eq(customers.id, customerId));
  return c?.at ?? null;
}

/**
 * The start and the newest finished snapshot of a site:
 * `{ baseline, latest, running }` (`latest` is the baseline while there is
 * only one; both null before the first measurement).
 */
export async function snapshotPair(siteId, db = getDb()) {
  const rows = await db
    .select()
    .from(rankSnapshots)
    .where(eq(rankSnapshots.siteId, siteId))
    .orderBy(asc(rankSnapshots.createdAt));
  const done = rows.filter((r) => r.status === "done");
  return {
    baseline: done[0] ?? null,
    latest: done.at(-1) ?? null,
    running: rows.some((r) => r.status === "pending"),
  };
}

/**
 * "Was X, now Y" for one number: `{ now, start, delta }`, or null without
 * data. `delta` is null while the newest snapshot is the start itself.
 */
export function vsStart({ baseline, latest }, field) {
  if (!latest || latest[field] == null) return null;
  const same = !baseline || baseline.id === latest.id;
  const start = same ? null : (baseline[field] ?? null);
  return { now: latest[field], start, delta: start == null ? null : latest[field] - start };
}

/** Everything Wyniki shows for one site. */
export async function getResults(site, db = getDb()) {
  const [pair, start] = await Promise.all([
    snapshotPair(site.id, db),
    subscriptionStart(site.customerId, db),
  ]);
  return {
    ...pair,
    start,
    // Phrases the site already shows for (newest snapshot), best first.
    shows: (pair.latest?.items ?? []).slice(0, 20),
    empty: !pair.latest,
  };
}

/** The numbers on Przegląd (null until the first measurement). */
export async function overviewResults(site, db = getDb()) {
  const pair = await snapshotPair(site.id, db);
  return pair.latest ? pair : null;
}

/**
 * The line under a number: "+3 od startu (na starcie 12)", "tyle samo co
 * na starcie", or null while there is only the start. `t` = the Results
 * translator, `format` = next-intl's formatter.
 */
export function startText(v, t, format) {
  if (!v || v.delta == null) return null;
  if (v.delta === 0) return t("kpi.sameAsStart");
  return t("kpi.vsStart", {
    start: format.number(v.start, { useGrouping: "always" }),
    delta: format.number(v.delta, { signDisplay: "always", useGrouping: "always" }),
  });
}
