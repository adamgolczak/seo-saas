// Admin alerts (D115), part of the `notify` sweep. E-mail to every admin:
// - at once for each new incident (one can be open per site and kind, so an
//   outage doesn't flood), again every 24 h while it stays open;
//   `sweep_error` only once it repeated (SWEEP_ERROR_ALERT_AFTER);
// - at most once an hour, the jobs that failed after all retries since the
//   last such e-mail.
import { createTranslator } from "next-intl";
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { sendJob } from "../../jobs/producer.js";
import { SWEEP_ERROR_ALERT_AFTER, incidentError, jobError, listFailedJobs } from "../incidents.js";
import { adminRecipients, appLink, queueEmail, siteLabel } from "./send.js";
import messages from "../../../messages/pl.json" with { type: "json" };

const HOUR = 60 * 60 * 1000;
export const INCIDENT_REALERT_MS = 24 * HOUR;
export const FAILED_JOBS_EVERY_MS = HOUR;
/** First failed-jobs e-mail ever: look back this far. */
const FIRST_LOOKBACK_MS = 24 * HOUR;

const when = (d) =>
  new Intl.DateTimeFormat("pl-PL", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Warsaw",
  }).format(new Date(d));

/** Claim incidents due for an alert and e-mail the admins. Returns e-mails queued. */
export async function alertIncidents({ db = getDb(), now = new Date(), send = sendJob } = {}) {
  const t = createTranslator({ locale: "pl", messages, namespace: "Admin" });
  return db.transaction(async (tx) => {
    const admins = await adminRecipients(tx);
    if (!admins.length) return 0;
    const before = new Date(now.getTime() - INCIDENT_REALERT_MS);
    // RETURNING old.* needs Postgres 18 (as uuidv7() does).
    const { rows } = await tx.execute(sql`
      UPDATE incidents i SET last_alerted_at = ${now}
      WHERE i.status = 'open'
        AND (i.last_alerted_at IS NULL OR i.last_alerted_at < ${before})
        AND (i.kind <> 'sweep_error'
             OR coalesce((i.details->>'count')::int, 1) >= ${SWEEP_ERROR_ALERT_AFTER})
      RETURNING i.id, i.kind, i.opened_at, i.details, i.site_id, i.customer_id,
                old.last_alerted_at AS previous_alert
    `);
    if (!rows.length) return 0;
    const items = [];
    for (const r of rows) {
      let where = t("incidentGlobal");
      if (r.site_id) {
        const { rows: s } = await tx.execute(
          sql`SELECT name, url FROM sites WHERE id = ${r.site_id}`,
        );
        if (s[0]) where = siteLabel(s[0]);
      } else if (r.customer_id) {
        const { rows: c } = await tx.execute(
          sql`SELECT name FROM customers WHERE id = ${r.customer_id}`,
        );
        if (c[0]) where = c[0].name;
      }
      items.push({
        fresh: r.previous_alert ? "no" : "yes",
        since: when(r.opened_at),
        kind: t.has(`incidentKinds.${r.kind}`) ? t(`incidentKinds.${r.kind}`) : r.kind,
        where,
        error: incidentError(r.details) || "-",
      });
    }
    let queued = 0;
    for (const userId of admins) {
      const ok = await queueEmail(
        tx,
        {
          userId,
          kind: "admin_incidents",
          periodKey: `incidents:${now.toISOString()}`,
          params: { count: items.length, items, url: appLink("/admin#problemy") },
        },
        send,
      );
      if (ok) queued += 1;
    }
    return queued;
  });
}

/** At most hourly: failed jobs since the last such e-mail. Returns e-mails queued. */
export async function alertFailedJobs({
  db = getDb(),
  now = new Date(),
  send = sendJob,
  failedJobs = listFailedJobs,
} = {}) {
  return db.transaction(async (tx) => {
    // One sweep at a time decides (the notify queue is a singleton, but be safe).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('notify:failed_jobs'))`);
    const admins = await adminRecipients(tx);
    if (!admins.length) return 0;
    const { rows: last } = await tx.execute(sql`
      SELECT max(created_at) AS at FROM email_log WHERE kind = 'admin_failed_jobs'
    `);
    const lastAt = last[0]?.at ? new Date(last[0].at) : null;
    if (lastAt && now.getTime() - lastAt.getTime() < FAILED_JOBS_EVERY_MS) return 0;
    const since = lastAt ?? new Date(now.getTime() - FIRST_LOOKBACK_MS);
    // A failed send of an admin alert isn't reported by the next alert: it
    // would feed itself every hour (one undeliverable admin address is enough).
    // `/admin` still lists it.
    const jobs = (await failedJobs({ since, limit: 1000 }, tx)).filter(
      (j) => !(j.name === "email-send" && String(j.data?.kind ?? "").startsWith("admin_")),
    );
    if (!jobs.length) return 0;
    const byQueue = new Map();
    for (const j of jobs) {
      const q = byQueue.get(j.name) ?? {
        queue: j.name,
        count: 0,
        error: jobError(j.output) || "-",
      };
      q.count += 1;
      byQueue.set(j.name, q);
    }
    const items = [...byQueue.values()].sort((a, b) => b.count - a.count);
    let queued = 0;
    for (const userId of admins) {
      const ok = await queueEmail(
        tx,
        {
          userId,
          kind: "admin_failed_jobs",
          periodKey: `failed_jobs:${now.toISOString()}`,
          params: {
            count: jobs.length,
            since: when(since),
            items,
            url: appLink("/admin#problemy"),
          },
        },
        send,
      );
      if (ok) queued += 1;
    }
    return queued;
  });
}
