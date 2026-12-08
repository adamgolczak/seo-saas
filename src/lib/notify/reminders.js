// Time-based customer e-mails (D113), part of the `notify` sweep.
//
// Review reminders, only on articles that need the customer's approval
// (church and other manual sites; auto-publish sites got the publish date in
// the "ready" e-mail): one after 2 days in review, and one on the planned
// publish date (from 08:00 site time). Each new version waiting for review
// (a revision, the [TK] repair) starts the 2 days again.
//
// "Nie możemy opublikować": an article whose first publish failed 3 times
// (30 min, 2 h, 6 h apart, so for about 8 hours) gets one e-mail. Retries
// continue by themselves; the admin already has the `publish_failed`
// incident. Shorter failures only show in "Dziennik pracy".
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { sendJob } from "../../jobs/producer.js";
import { localDate, zonedTime } from "../planning/schedule.js";
import { appLink, customerRecipients, polishDate, queueEmail, siteLabel } from "./send.js";

const HOUR = 60 * 60 * 1000;
export const REMIND_AFTER_MS = 48 * HOUR;
/** No "due today" reminder within 12 h of the article arriving. */
export const DUE_MIN_WAIT_MS = 12 * HOUR;
/** No 2-day reminder within 24 h after the "due today" one. */
export const AFTER_DUE_GAP_MS = 24 * HOUR;
export const DUE_REMINDER_TIME = "08:00";
export const STUCK_AFTER_ATTEMPTS = 3;

/** Events that put a new version in front of the customer. */
const REVIEW_EVENTS = [
  "article_ready",
  "revision_done",
  "article_tk_waiting",
  "article_tk_repaired",
];

/**
 * Which reminders may go out now for one article in review, in order of
 * preference: [{ kind, periodKey }]. Pure. `row`: { id, publish_at,
 * timezone, since, since_event_id, due_sent_at }.
 */
export function reminderCandidates(row, now = new Date()) {
  const tz = row.timezone || "Europe/Warsaw";
  const t = now.getTime();
  const since = new Date(row.since).getTime();
  const ymd = localDate(new Date(row.publish_at), tz);
  const out = [];
  const dueStart = zonedTime(ymd, DUE_REMINDER_TIME, tz).getTime();
  if (t >= dueStart && localDate(now, tz) === ymd && t - since >= DUE_MIN_WAIT_MS) {
    out.push({ kind: "review_due", periodKey: `review_due:${row.id}:${ymd}` });
  }
  const dueSent = row.due_sent_at ? new Date(row.due_sent_at).getTime() : null;
  if (t - since >= REMIND_AFTER_MS && !(dueSent && t - dueSent < AFTER_DUE_GAP_MS)) {
    out.push({
      kind: "review_reminder",
      periodKey: `review_reminder:${row.id}:${row.since_event_id}`,
    });
  }
  return out;
}

/** Queue due review reminders. Returns how many e-mails were queued. */
export async function sendReviewReminders({ db = getDb(), now = new Date(), send = sendJob } = {}) {
  const { rows } = await db.execute(sql`
    SELECT a.id, a.site_id, a.customer_id, a.publish_at,
           s.name, s.url, s.timezone,
           v.title,
           ev.id AS since_event_id, ev.at AS since,
           (SELECT max(l.created_at) FROM email_log l
             WHERE l.kind = 'review_due' AND l.period_key LIKE 'review_due:' || a.id || ':%') AS due_sent_at
    FROM articles a
    JOIN sites s ON s.id = a.site_id AND s.archived_at IS NULL
    JOIN article_versions v ON v.id = a.current_version_id
    JOIN LATERAL (
      SELECT e.id, e.at FROM site_events e
      WHERE e.article_id = a.id AND e.code IN (${sql.join(
        REVIEW_EVENTS.map((c) => sql`${c}`),
        sql`, `,
      )})
      ORDER BY e.at DESC LIMIT 1
    ) ev ON true
    WHERE a.status = 'in_review' AND a.requires_manual_approval
      AND NOT EXISTS (
        SELECT 1 FROM revision_requests r
        WHERE r.article_id = a.id AND r.status IN ('queued', 'running')
      )
      -- D145: the author approves these, not the customer (their link and
      -- reminders go to the author, notify/consent.js).
      AND NOT EXISTS (
        SELECT 1 FROM site_authors sa
        WHERE sa.site_id = a.site_id AND sa.wp_user_id = v.author_wp_user_id
          AND sa.consent_required
      )
  `);
  let queued = 0;
  for (const row of rows) {
    const candidates = reminderCandidates(row, now);
    if (!candidates.length) continue;
    queued += await db.transaction(async (tx) => {
      const users = await customerRecipients(tx, row.customer_id, row.site_id);
      for (const c of candidates) {
        let any = 0;
        for (const userId of users) {
          const ok = await queueEmail(
            tx,
            {
              customerId: row.customer_id,
              userId,
              kind: c.kind,
              periodKey: c.periodKey,
              params: {
                site: siteLabel(row),
                title: row.title,
                date: polishDate(row.publish_at, row.timezone),
                url: appLink(`/app/sites/${row.site_id}/articles/${row.id}`),
              },
            },
            send,
          );
          if (ok) any += 1;
        }
        // One reminder at a time; the next one waits for a later sweep.
        if (any) return any;
      }
      return 0;
    });
  }
  return queued;
}

/** Queue the one "Nie możemy opublikować" e-mail per stuck article. */
export async function sendPublishStuck({ db = getDb(), send = sendJob } = {}) {
  const { rows } = await db.execute(sql`
    SELECT a.id, a.site_id, a.customer_id, a.approved_version_id,
           s.name, s.url, v.title
    FROM articles a
    JOIN sites s ON s.id = a.site_id AND s.archived_at IS NULL
    JOIN article_versions v ON v.id = coalesce(a.approved_version_id, a.current_version_id)
    WHERE a.status = 'approved' AND a.publish_attempts >= ${STUCK_AFTER_ATTEMPTS}
  `);
  let queued = 0;
  for (const row of rows) {
    queued += await db.transaction(async (tx) => {
      let n = 0;
      for (const userId of await customerRecipients(tx, row.customer_id, row.site_id)) {
        const ok = await queueEmail(
          tx,
          {
            customerId: row.customer_id,
            userId,
            kind: "publish_stuck",
            periodKey: `publish_stuck:${row.id}:${row.approved_version_id}`,
            params: {
              site: siteLabel(row),
              title: row.title,
              url: appLink(`/app/sites/${row.site_id}/articles/${row.id}`),
            },
          },
          send,
        );
        if (ok) n += 1;
      }
      return n;
    });
  }
  return queued;
}
