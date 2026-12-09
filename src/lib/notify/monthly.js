// Monthly summary e-mail (M7, D146), part of the `notify` sweep. One e-mail
// per site to the people who see it, on the 1st of the month from 09:00 site
// time (or on the 2nd or 3rd if the worker was down), about the month that
// just ended: articles published, what waits for the customer, and the plan
// for the new month. Stored data only, no API call. A site with nothing to
// show (no publication, nothing to do, no plan) gets nothing, and a site
// added this month waits for the next one. With Search Console connected
// (17b) "W Google" shows its numbers (4 weeks against the 4 before);
// without it, the newest
// DataForSEO snapshot against the start (D168; taken from the 25th, so a
// week old at most). Search Console numbers come with 17b.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { sendJob } from "../../jobs/producer.js";
import { localDate, zonedTime } from "../planning/schedule.js";
import { appLink, customerRecipients, queueEmail, siteLabel } from "./send.js";
import { snapshotPair } from "../ranks/results.js";
import { monthlyGoogle } from "../google/results.js";

export const KIND = "monthly_summary";
export const SEND_FROM = "09:00";
/** Local days of the month on which a late summary may still go out. */
export const SEND_DAYS = 3;
/** Published and planned articles listed by name; the rest as "i N więcej". */
export const MAX_LISTED = 10;

const ym = (y, m) => `${y}-${String(m).padStart(2, "0")}`;
const shift = (y, m, by) => {
  const i = y * 12 + (m - 1) + by;
  return [Math.floor(i / 12), (i % 12) + 1];
};

/**
 * The month a summary sent at `now` covers in `timeZone`, or null outside
 * the sending window. Pure. { month: "2026-11", from, to, nextTo }: `from`
 * to `to` is the month that ended, `to` to `nextTo` the new one.
 */
export function summaryWindow(now, timeZone) {
  const today = localDate(now, timeZone);
  const [y, m, d] = today.split("-").map(Number);
  if (d > SEND_DAYS) return null;
  if (d === 1 && now < zonedTime(today, SEND_FROM, timeZone)) return null;
  const [py, pm] = shift(y, m, -1);
  const [ny, nm] = shift(y, m, 1);
  return {
    month: ym(py, pm),
    from: zonedTime(`${ym(py, pm)}-01`, "00:00", timeZone),
    to: zonedTime(`${ym(y, m)}-01`, "00:00", timeZone),
    nextTo: zonedTime(`${ym(ny, nm)}-01`, "00:00", timeZone),
  };
}

/** "listopad 2026" */
const monthName = (date, timeZone) =>
  new Intl.DateTimeFormat("pl-PL", { month: "long", year: "numeric", timeZone }).format(date);

/** "10 grudnia" */
const dayMonth = (date, timeZone) =>
  new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "long", timeZone }).format(
    new Date(date),
  );

/**
 * E-mail params for one site, or null when there is nothing to tell. Pure.
 * `data`: { published: [{ id, title, at, url }], plan: [{ title, at }],
 * review, indexProblems, offline }.
 */
export function summaryParams(site, w, data) {
  const tz = site.timezone || "Europe/Warsaw";
  const { published, plan, review, indexProblems, offline, google = null, gsc = null } = data;
  const todo = [
    offline ? { key: "offline" } : null,
    review ? { key: "review", count: review } : null,
    indexProblems ? { key: "index", count: indexProblems } : null,
  ].filter(Boolean);
  if (!published.length && !plan.length && !todo.length && !google && !gsc) return null;

  const listed = (rows, toItem) => ({
    items: rows.slice(0, MAX_LISTED).map(toItem),
    more: Math.max(0, rows.length - MAX_LISTED),
  });
  const next = monthName(w.to, tz).replace(/ \d+$/, "");
  const sections = [];
  if (published.length) {
    sections.push({
      key: "published",
      ...listed(published, (a) => ({
        title: a.title,
        date: dayMonth(a.at, tz),
        href: a.url || appLink(`/app/sites/${site.id}/articles/${a.id}`),
      })),
    });
  }
  if (gsc) {
    // Search Console (17b, D172): connected sites get these instead.
    const n = (v) => new Intl.NumberFormat("pl-PL", { useGrouping: "always" }).format(v);
    const or = (v) => (v == null ? "none" : n(v));
    sections.push({
      key: "gsc",
      items: [
        { key: "impressions", value: n(gsc.impressions.now), prev: or(gsc.impressions.prev) },
        { key: "clicks", value: n(gsc.clicks.now), prev: or(gsc.clicks.prev) },
        { key: "queries", count: gsc.queries.now, start: or(gsc.queries.before) },
      ],
      more: 0,
    });
  } else if (google) {
    const start = (field) =>
      google.baseline && google.baseline.id !== google.latest.id
        ? String(google.baseline[field] ?? 0)
        : "none";
    sections.push({
      key: "google",
      items: [
        { key: "shows", count: google.latest.totalCount ?? 0, start: start("totalCount") },
        { key: "top10", count: google.latest.top10 ?? 0, start: start("top10") },
      ],
      more: 0,
    });
  }
  if (todo.length) sections.push({ key: "todo", items: todo, more: 0 });
  if (plan.length) {
    sections.push({
      key: "plan",
      next,
      ...listed(plan, (p) => ({ title: p.title, date: dayMonth(p.at, tz) })),
    });
  }
  return {
    site: siteLabel(site),
    month: monthName(w.from, tz),
    next,
    published: published.length,
    sections,
    url: appLink(`/app/sites/${site.id}`),
  };
}

const DONE = sql`('published', 'failed', 'rejected_duplicate', 'unpublished')`;

/** What the summary for one site and month is made of (see summaryParams). */
export async function summaryData(db, site, w) {
  const published = await db.execute(sql`
    SELECT a.id, coalesce(v.title, a.job->>'suggested_title', '') AS title,
           first.at, last.url
    FROM articles a
    JOIN LATERAL (
      SELECT min(e.at) AS at FROM site_events e
      WHERE e.article_id = a.id AND e.code = 'article_published'
    ) first ON first.at IS NOT NULL
    LEFT JOIN LATERAL (
      SELECT e.params->>'url' AS url FROM site_events e
      WHERE e.article_id = a.id AND e.code = 'article_published'
      ORDER BY e.at DESC LIMIT 1
    ) last ON true
    LEFT JOIN article_versions v ON v.id = coalesce(a.published_version_id, a.current_version_id)
    WHERE a.site_id = ${site.id} AND a.status = 'published' AND a.origin = 'app'
      AND first.at >= ${w.from} AND first.at < ${w.to}
    ORDER BY first.at
  `);
  const plan = await db.execute(sql`
    SELECT coalesce(v.title, ci.customer_title, ci.job->>'suggested_title', ci.primary_keyword) AS title,
           coalesce(a.publish_at, ci.scheduled_publish_at) AS at
    FROM calendar_items ci
    LEFT JOIN articles a ON a.calendar_item_id = ci.id
    LEFT JOIN article_versions v ON v.id = a.current_version_id
    WHERE ci.site_id = ${site.id} AND ci.status IN ('scheduled', 'handed_off')
      AND (a.id IS NULL OR a.status NOT IN ${DONE})
      AND coalesce(a.publish_at, ci.scheduled_publish_at) >= ${w.to}
      AND coalesce(a.publish_at, ci.scheduled_publish_at) < ${w.nextTo}
    ORDER BY 2, 1
  `);
  // Waiting for the customer: approval on manual sites, and auto-publish
  // articles with no approval window left ([TK] gaps to fill).
  const counts = await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE status = 'in_review'
        AND (requires_manual_approval OR approval_due_at IS NULL))::int AS review,
      count(*) FILTER (WHERE status = 'published' AND index_reported_ok = false)::int AS index_problems
    FROM articles WHERE site_id = ${site.id}
  `);
  const [pair, gsc] = await Promise.all([
    snapshotPair(site.id, db),
    monthlyGoogle(site.id, site.customer_id, db),
  ]);
  return {
    google: pair.latest ? { baseline: pair.baseline, latest: pair.latest } : null,
    gsc,
    published: published.rows,
    plan: plan.rows,
    review: counts.rows[0].review,
    indexProblems: counts.rows[0].index_problems,
    offline: ["stale", "disconnected"].includes(site.connection_status),
  };
}

/** Queue due monthly summaries. Returns how many e-mails were queued. */
export async function sendMonthlySummaries({
  db = getDb(),
  now = new Date(),
  send = sendJob,
} = {}) {
  // Days 1 to 3 in any timezone fall between the 28th and the 4th in UTC.
  const utcDay = now.getUTCDate();
  if (utcDay > SEND_DAYS + 1 && utcDay < 28) return 0;

  const { rows: siteRows } = await db.execute(sql`
    SELECT s.id, s.customer_id, s.name, s.url, s.timezone, s.connection_status, s.created_at
    FROM sites s
    JOIN customer_access ca ON ca.customer_id = s.customer_id AND ca.has_access
    WHERE s.archived_at IS NULL
    ORDER BY s.created_at
  `);
  let queued = 0;
  for (const site of siteRows) {
    const w = summaryWindow(now, site.timezone || "Europe/Warsaw");
    if (!w || new Date(site.created_at) >= w.to) continue;
    const periodKey = `${KIND}:${site.id}:${w.month}`;
    const { rows: sent } = await db.execute(sql`
      SELECT 1 FROM email_log
      WHERE customer_id = ${site.customer_id} AND kind = ${KIND} AND period_key = ${periodKey}
      LIMIT 1
    `);
    if (sent.length) continue;
    const params = summaryParams(site, w, await summaryData(db, site, w));
    if (!params) continue;
    queued += await db.transaction(async (tx) => {
      let n = 0;
      for (const userId of await customerRecipients(tx, site.customer_id, site.id)) {
        const ok = await queueEmail(
          tx,
          { customerId: site.customer_id, userId, kind: KIND, periodKey, params },
          send,
        );
        if (ok) n += 1;
      }
      return n;
    });
  }
  return queued;
}
