// Customer e-mails from "Dziennik pracy" entries (D111). Every site event is
// written in the transaction of the change it describes; the `notify` sweep
// (every minute) marks new events as looked at and queues an e-mail for
// those that need one, all in one transaction. Events that tell the
// customer something they don't need to act on or wait for (topics planned,
// a delay we handle ourselves, their own edits) only stay in the log.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { sendJob } from "../../jobs/producer.js";
import { appLink, customerRecipients, polishDate, queueEmail, siteLabel } from "./send.js";

/** Events older than this when the sweep sees them (a long outage) send nothing. */
export const MAX_EVENT_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const articlePath = (e) =>
  e.article_id
    ? `/app/sites/${e.site_id}/articles/${e.article_id}`
    : `/app/sites/${e.site_id}/articles`;

/**
 * The e-mail one event maps to: { kind, path, params } or null. Pure.
 * `site`: { name, url, timezone }.
 */
export function emailForEvent(e, site) {
  const p = e.params ?? {};
  const base = { site: siteLabel(site), title: p.title ?? "" };
  switch (e.code) {
    case "brief_ready":
      return { kind: "brief_ready", path: `/app/sites/${e.site_id}/brief`, params: base };
    case "article_ready":
      if (p.manual || !p.dueAt)
        return { kind: "article_ready", path: articlePath(e), params: base };
      return {
        kind: "article_ready_auto",
        path: articlePath(e),
        params: { ...base, date: polishDate(p.dueAt, site.timezone) },
      };
    case "revision_done":
      return { kind: "revision_done", path: articlePath(e), params: base };
    case "revision_failed":
      return { kind: "revision_failed", path: articlePath(e), params: base };
    case "article_published":
      return { kind: "article_published", path: articlePath(e), params: base };
    case "article_tk_waiting":
      return { kind: "article_tk_waiting", path: articlePath(e), params: base };
    case "article_wp_status":
      // Only "WordPress didn't publish our post" (D100); a post the customer
      // took down or put back themselves needs no e-mail.
      return p.held ? { kind: "article_wp_held", path: articlePath(e), params: base } : null;
    case "article_swapped":
      // Only when the customer can fill the empty date (D130).
      return p.slot
        ? {
            kind: "slot_needs_topic",
            path: `/app/sites/${e.site_id}/calendar`,
            params: { ...base, date: polishDate(p.slot, site.timezone) },
          }
        : null;
    case "article_index_problem":
      return { kind: "article_index_problem", path: articlePath(e), params: base };
    case "site_offline":
      return {
        kind: "site_offline",
        path: `/app/sites/${e.site_id}/connections/wordpress`,
        params: base,
      };
    case "material_ready":
      return {
        kind: "material_ready",
        path: `/app/sites/${e.site_id}/calendar/material/${p.materialId}`,
        params: base,
      };
    case "site_online":
      return { kind: "site_online", path: `/app/sites/${e.site_id}`, params: base };
    // Review links (D108): at most one comment e-mail per link and hour
    // (someone writing several comments in a row), each approval at once.
    case "review_comment":
      return {
        kind: "review_comment",
        path: articlePath(e),
        params: { ...base, by: p.by ?? "", comment: p.comment ?? "" },
        periodKey: `review:${p.linkId}:${Math.floor(new Date(e.at).getTime() / 3_600_000)}`,
      };
    // D145: the author said no; the customer can act (revise, edit, change author).
    case "consent_refused":
      return {
        kind: "consent_refused",
        path: articlePath(e),
        params: { ...base, by: p.by ?? "", reason: p.reason ?? "" },
      };
    case "review_approved":
      return {
        kind: "review_approved",
        path: articlePath(e),
        params: { ...base, by: p.by ?? "" },
      };
    default:
      return null;
  }
}

/**
 * Was this run slow (a notice opened for it)? The `notify` sweep runs this
 * step before it opens new notices, so a run that ended before it became
 * slow never gets one.
 */
async function slowNoticeFor(tx, kind, refId) {
  if (!refId) return false;
  const { rows } = await tx.execute(
    sql`SELECT 1 FROM slow_notices WHERE kind = ${kind} AND ref_id = ${refId} LIMIT 1`,
  );
  return rows.length > 0;
}

/**
 * Look at up to `limit` new events, queue their e-mails. Returns how many
 * e-mails were queued.
 */
export async function notifyEvents({
  db = getDb(),
  now = new Date(),
  send = sendJob,
  limit = 200,
} = {}) {
  return db.transaction(async (tx) => {
    const { rows: events } = await tx.execute(sql`
      UPDATE site_events e SET notified_at = ${now}
      WHERE e.id IN (
        SELECT id FROM site_events
        WHERE notified_at IS NULL
        ORDER BY at
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING e.id, e.site_id, e.code, e.params, e.article_id, e.at
    `);
    const sites = new Map();
    const recipients = new Map();
    let queued = 0;
    for (const e of events) {
      if (now.getTime() - new Date(e.at).getTime() > MAX_EVENT_AGE_MS) continue;
      if (!sites.has(e.site_id)) {
        const { rows } = await tx.execute(sql`
          SELECT id, customer_id, name, url, timezone, archived_at FROM sites WHERE id = ${e.site_id}
        `);
        sites.set(e.site_id, rows[0] ?? null);
      }
      const site = sites.get(e.site_id);
      if (!site || site.archived_at) continue;
      const mail = emailForEvent(e, site);
      if (!mail) continue;
      if (
        e.code === "material_ready" &&
        (await slowNoticeFor(tx, "material", e.params?.materialId))
      ) {
        continue; // the slow notice sends "ready, sorry it took longer" instead
      }
      if (!recipients.has(e.site_id)) {
        recipients.set(e.site_id, await customerRecipients(tx, site.customer_id, e.site_id));
      }
      for (const userId of recipients.get(e.site_id)) {
        const ok = await queueEmail(
          tx,
          {
            customerId: site.customer_id,
            userId,
            kind: mail.kind,
            periodKey: mail.periodKey ?? `event:${e.id}`,
            params: { ...mail.params, url: appLink(mail.path) },
          },
          send,
        );
        if (ok) queued += 1;
      }
    }
    return queued;
  });
}
