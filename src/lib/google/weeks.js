// Search Console data shaping (D172). Pure, tested in tests/google.test.js.
// Dates are Google's ("YYYY-MM-DD", Pacific time); weeks run Monday–Sunday.

export const GOOGLE_TZ = "America/Los_Angeles";
// Search Console keeps 16 months of data.
export const HISTORY_MONTHS = 16;
// Rows kept in each 28-day list (phrases, pages).
export const LIST_ROWS = 500;
export const PAGE_ROWS = 25_000;

const toUtc = (ymd) => {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (t) => new Date(t).toISOString().slice(0, 10);

export const addDays = (ymd, n) => fromUtc(toUtc(ymd) + n * 86_400_000);

/** Monday of the week holding `ymd`. */
export function mondayOf(ymd) {
  const dow = new Date(toUtc(ymd)).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -((dow + 6) % 7));
}

/** First Monday on or after the oldest day Search Console still has. */
export function historyStart(today) {
  const t = new Date(toUtc(today));
  t.setUTCMonth(t.getUTCMonth() - HISTORY_MONTHS);
  const oldest = addDays(fromUtc(t.getTime()), 1);
  const monday = mondayOf(oldest);
  return monday < oldest ? addDays(monday, 7) : monday;
}

/** Mondays of every complete week from `from` (a Monday) whose Sunday is ≤ `lastDate`. */
export function completeWeeks(from, lastDate) {
  const out = [];
  if (!from || !lastDate) return out;
  for (let w = mondayOf(from); addDays(w, 6) <= lastDate; w = addDays(w, 7)) {
    if (w >= from) out.push(w);
  }
  return out;
}

const round2 = (v) => Math.round(v * 100) / 100;

/**
 * Daily totals (rows of a `date` query: { keys: [date], clicks,
 * impressions, position }) → `{ weekStart, clicks, impressions, position }`
 * for each of `weeks`. Days without a row count as zero (Google leaves out
 * days without data). Position is weighted by impressions.
 */
export function weeklyTotals(rows, weeks) {
  const want = new Set(weeks);
  const acc = new Map(weeks.map((w) => [w, { clicks: 0, impressions: 0, posSum: 0 }]));
  for (const r of rows ?? []) {
    const day = r.keys?.[0];
    if (!day) continue;
    const w = mondayOf(day);
    if (!want.has(w)) continue;
    const a = acc.get(w);
    const imp = Number(r.impressions) || 0;
    a.clicks += Number(r.clicks) || 0;
    a.impressions += imp;
    a.posSum += (Number(r.position) || 0) * imp;
  }
  return weeks.map((w) => {
    const a = acc.get(w);
    return {
      weekStart: w,
      clicks: Math.round(a.clicks),
      impressions: Math.round(a.impressions),
      position: a.impressions > 0 ? round2(a.posSum / a.impressions) : null,
    };
  });
}

/**
 * Totals of a period (D174) from a `date` query's rows:
 * `{ clicks, impressions, position }`, position weighted by impressions.
 * Days without a row count as zero.
 */
export function periodTotals(rows, { startDate, endDate }) {
  let clicks = 0;
  let impressions = 0;
  let posSum = 0;
  for (const r of rows ?? []) {
    const day = r.keys?.[0];
    if (!day || day < startDate || day > endDate) continue;
    const imp = Number(r.impressions) || 0;
    clicks += Number(r.clicks) || 0;
    impressions += imp;
    posSum += (Number(r.position) || 0) * imp;
  }
  return {
    clicks: Math.round(clicks),
    impressions: Math.round(impressions),
    position: impressions > 0 ? round2(posSum / impressions) : null,
  };
}

/** The 28 days before the subscription started (`startDate` "YYYY-MM-DD"). */
export function beforePeriod(startDate) {
  return { startDate: addDays(startDate, -28), endDate: addDays(startDate, -1) };
}

/** The oldest and newest day in a `date` query's rows (null when empty). */
export function dateSpan(rows) {
  let first = null;
  let last = null;
  for (const r of rows ?? []) {
    const d = r.keys?.[0];
    if (!d) continue;
    if (!first || d < first) first = d;
    if (!last || d > last) last = d;
  }
  return { first, last };
}

/**
 * The 28-day list: current rows by clicks, then impressions, at most
 * `limit`, each with last period's values for the same key.
 * kind "query": { query, clicks, impressions, position, prevPosition, page }
 *   (`page`: the page that brought the most clicks, then impressions, for
 *   the phrase, from `pageOf`, a Map of `topPages()`)
 * kind "page":  { page, clicks, impressions, position, prevClicks, prevImpressions }
 */
export function mergeList(kind, current, previous, limit = LIST_ROWS, pageOf = null) {
  const prev = new Map((previous ?? []).map((r) => [r.keys?.[0], r]));
  return [...(current ?? [])]
    .filter((r) => r.keys?.[0])
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .slice(0, limit)
    .map((r) => {
      const key = r.keys[0];
      const p = prev.get(key);
      const base = {
        [kind]: key,
        clicks: Math.round(r.clicks),
        impressions: Math.round(r.impressions),
        position: round2(r.position),
      };
      if (kind === "query") {
        return {
          ...base,
          prevPosition: p ? round2(p.position) : null,
          page: pageOf?.get(key) ?? null,
        };
      }
      return {
        ...base,
        prevClicks: p ? Math.round(p.clicks) : null,
        prevImpressions: p ? Math.round(p.impressions) : null,
      };
    });
}

/** Rows of a [query, page] query → Map<query, its best page>. */
export function topPages(rows) {
  const best = new Map();
  for (const r of rows ?? []) {
    const [query, page] = r.keys ?? [];
    if (!query || !page) continue;
    const b = best.get(query);
    if (!b || r.clicks > b.clicks || (r.clicks === b.clicks && r.impressions > b.impressions)) {
      best.set(query, { page, clicks: r.clicks, impressions: r.impressions });
    }
  }
  return new Map([...best].map(([q, b]) => [q, b.page]));
}

/** The current 28-day period ending on `lastDate`, and the one before. */
export function listPeriods(lastDate) {
  const start = addDays(lastDate, -27);
  return {
    current: { startDate: start, endDate: lastDate },
    previous: { startDate: addDays(start, -28), endDate: addDays(start, -1) },
  };
}

// Phrases kept per article on the Analityka article page (L.2).
export const ARTICLE_QUERIES = 10;

/**
 * Search Console numbers of our articles for the 28-day list (L.2):
 * `{ [pathKey]: { clicks, impressions, position, prevPosition, queries:
 * [{ query, clicks, impressions, position }] } }`. `pathOf(url)` gives a
 * page's path key (null: not one of ours); address variants of one page
 * are added together, positions weighted by impressions.
 */
export function articleSearch({ pages, prevPages, queryPages }, pathOf) {
  const out = {};
  const add = (acc, r) => {
    const imp = Number(r.impressions) || 0;
    acc.clicks += Number(r.clicks) || 0;
    acc.impressions += imp;
    acc.posSum += (Number(r.position) || 0) * imp;
  };
  const blank = () => ({ clicks: 0, impressions: 0, posSum: 0 });
  const pos = (a) => (a && a.impressions > 0 ? round2(a.posSum / a.impressions) : null);
  const now = new Map();
  const prev = new Map();
  for (const [rows, into] of [
    [pages, now],
    [prevPages, prev],
  ]) {
    for (const r of rows ?? []) {
      const key = pathOf(r.keys?.[0]);
      if (!key) continue;
      if (!into.has(key)) into.set(key, blank());
      add(into.get(key), r);
    }
  }
  const phrases = new Map();
  for (const r of queryPages ?? []) {
    const [query, page] = r.keys ?? [];
    const key = query && pathOf(page);
    if (!key) continue;
    if (!phrases.has(key)) phrases.set(key, new Map());
    const byQuery = phrases.get(key);
    if (!byQuery.has(query)) byQuery.set(query, blank());
    add(byQuery.get(query), r);
  }
  for (const key of new Set([...now.keys(), ...phrases.keys()])) {
    const a = now.get(key) ?? blank();
    out[key] = {
      clicks: Math.round(a.clicks),
      impressions: Math.round(a.impressions),
      position: pos(a),
      prevPosition: pos(prev.get(key)),
      queries: [...(phrases.get(key) ?? new Map())]
        .map(([query, q]) => ({
          query,
          clicks: Math.round(q.clicks),
          impressions: Math.round(q.impressions),
          position: pos(q),
        }))
        .sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions)
        .slice(0, ARTICLE_QUERIES),
    };
  }
  return out;
}
