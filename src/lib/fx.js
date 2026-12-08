// USD → PLN for the panel (J.7, D151): DataForSEO gives CPC only in USD.
// The `fx-rate` job takes the NBP table A average rate once a working day
// and stores it in `fx_rates` (R27; the margin report can use it too).
// The panel reads the newest stored rate; without one it keeps showing USD.
//
// NBP Web API (docs checked 2026-12-08, https://api.nbp.pl/en.html):
//   GET https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json
//   → {"table":"A","code":"USD","rates":[{"no":"238/A/NBP/2026",
//      "effectiveDate":"2026-12-08","mid":4.0913}]}
// Without a date it returns the last published table (weekends and holidays
// give the previous working day). Free, no key; 404 means no data.
import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { fxRates } from "../db/schema/index.js";
import { withApiCall } from "./costs.js";

export const NBP_USD_URL = "https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json";

/** NBP answer → { rateDate, rate } or null when the shape is wrong. */
export function parseNbpRate(body) {
  const r = body?.rates?.[0];
  const rate = Number(r?.mid);
  if (body?.code !== "USD" || !/^\d{4}-\d{2}-\d{2}$/.test(r?.effectiveDate ?? "")) return null;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return { rateDate: r.effectiveDate, rate };
}

/** Fetch today's (or the last published) USD/PLN mid rate and store it. */
export async function refreshUsdPln({ jobId, fetchImpl = fetch, db = getDb() } = {}) {
  const got = await withApiCall(
    {
      provider: "other",
      operation: "nbp.exchangerates.rates.a.usd",
      purpose: "other",
      costScope: "internal",
      pgbossJobId: jobId,
    },
    async () => {
      const res = await fetchImpl(NBP_USD_URL, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const err = new Error(`NBP HTTP ${res.status}`);
        err.status = res.status;
        throw err;
      }
      const parsed = parseNbpRate(await res.json());
      if (!parsed) throw new Error("NBP: unexpected response shape");
      return { result: parsed, httpStatus: res.status };
    },
    db,
  );
  await db
    .insert(fxRates)
    .values({
      rateDate: got.rateDate,
      base: "USD",
      quote: "PLN",
      rate: String(got.rate),
      source: "nbp",
    })
    .onConflictDoUpdate({
      target: [fxRates.rateDate, fxRates.base, fxRates.quote],
      set: { rate: sql`excluded.rate`, source: sql`excluded.source` },
    });
  return got;
}

/** Newest stored USD/PLN rate as a number, or null. */
export async function latestUsdPln(db = getDb()) {
  const [row] = await db
    .select({ rate: fxRates.rate })
    .from(fxRates)
    .where(and(eq(fxRates.base, "USD"), eq(fxRates.quote, "PLN")))
    .orderBy(desc(fxRates.rateDate))
    .limit(1);
  const rate = Number(row?.rate);
  return Number.isFinite(rate) && rate > 0 ? rate : null;
}

/**
 * A USD amount in the currency the panel shows: PLN when a rate is known,
 * else the USD amount unchanged. null stays null.
 */
export function moneyFromUsd(usd, rate) {
  if (usd == null || usd === "") return null;
  const v = Number(usd);
  if (!Number.isFinite(v)) return null;
  return rate ? { amount: v * rate, currency: "PLN" } : { amount: v, currency: "USD" };
}
