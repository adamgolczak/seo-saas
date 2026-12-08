// "Trwa to dłużej niż zwykle, damy znać" (D112), part of the `notify` sweep.
// The pages show that line once a run made no progress for 5 minutes
// (SLOW_AFTER_MS). Here the same rule opens a `slow_notices` row; when the
// run ends, the notice closes and the customer gets one e-mail saying how
// it ended. Runs nobody was waiting for (the daily top-up, admin runs) open
// no notice. A full brief run that ends well closes silently: the
// "profil gotowy" e-mail (brief_ready event) goes out anyway.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { sendJob } from "../../jobs/producer.js";
import { SLOW_AFTER_MS } from "../progress.js";
import { appLink, customerRecipients, queueEmail, siteLabel } from "./send.js";

const BRIEF_ACTIVE = ["queued", "crawling", "running"];
const PLAN_ACTIVE = ["queued", "fetching_data", "planning"];
/** Planning: seeds and plan runs follow each other; wait this long after the last one. */
export const PLAN_CHAIN_GRACE_MS = 2 * 60 * 1000;

const list = (values) =>
  sql.join(
    values.map((v) => sql`${v}`),
    sql`, `,
  );

/** Open notices for runs that just became slow. Returns how many. */
export async function openSlowNotices({ db = getDb(), now = new Date() } = {}) {
  const cutoff = new Date(now.getTime() - SLOW_AFTER_MS);
  const res = await db.execute(sql`
    INSERT INTO slow_notices (site_id, kind, ref_id, noticed_at)
    SELECT site_id, 'brief', id, ${now}::timestamptz FROM brief_runs
      WHERE status IN (${list(BRIEF_ACTIVE)}) AND updated_at < ${cutoff}
    UNION ALL
    SELECT DISTINCT site_id, 'plan', site_id, ${now}::timestamptz FROM plan_runs
      WHERE mode IN ('seeds', 'plan') AND status IN (${list(PLAN_ACTIVE)})
        AND updated_at < ${cutoff} AND coalesce(reason, '') NOT IN ('daily', 'admin')
    UNION ALL
    SELECT site_id, 'manual', id, ${now}::timestamptz FROM plan_runs
      WHERE mode = 'manual' AND status IN (${list(PLAN_ACTIVE)}) AND updated_at < ${cutoff}
    UNION ALL
    SELECT site_id, 'material', id, ${now}::timestamptz FROM customer_materials
      WHERE status = 'suggesting' AND updated_at < ${cutoff}
    ON CONFLICT DO NOTHING
  `);
  return res.rowCount ?? 0;
}

/**
 * How a notice's run ended: { outcome, kind?, path, title? }, or null while
 * it is still running. outcome `silent` closes without an e-mail.
 */
export async function slowOutcome(tx, n, now = new Date()) {
  const site = `/app/sites/${n.site_id}`;
  if (n.kind === "brief") {
    const { rows } = await tx.execute(
      sql`SELECT status, request FROM brief_runs WHERE id = ${n.ref_id}`,
    );
    const run = rows[0];
    if (!run) return { outcome: "silent" };
    if (BRIEF_ACTIVE.includes(run.status)) return null;
    if (run.status === "done") {
      return run.request === "full"
        ? { outcome: "silent" }
        : { outcome: "ok", kind: "slow_brief_ok", path: `${site}/brief` };
    }
    return { outcome: "failed", kind: "slow_brief_failed", path: `${site}/brief` };
  }
  if (n.kind === "plan") {
    const { rows } = await tx.execute(sql`
      SELECT
        count(*) FILTER (WHERE status IN (${list(PLAN_ACTIVE)})) AS active,
        max(finished_at) AS last_finished,
        count(*) FILTER (WHERE mode = 'plan' AND status = 'ok' AND finished_at >= ${n.noticed_at}) AS ok
      FROM plan_runs
      WHERE site_id = ${n.site_id} AND mode IN ('seeds', 'plan')
    `);
    const r = rows[0];
    if (Number(r.active) > 0) return null;
    if (
      r.last_finished &&
      now.getTime() - new Date(r.last_finished).getTime() < PLAN_CHAIN_GRACE_MS
    ) {
      return null;
    }
    return Number(r.ok) > 0
      ? { outcome: "ok", kind: "slow_plan_ok", path: `${site}/calendar` }
      : { outcome: "none", kind: "slow_plan_none", path: `${site}/activity` };
  }
  if (n.kind === "manual") {
    const { rows } = await tx.execute(sql`
      SELECT r.status, r.calendar_item_id, c.customer_title, c.job, c.primary_keyword
      FROM plan_runs r LEFT JOIN calendar_items c ON c.id = r.calendar_item_id
      WHERE r.id = ${n.ref_id}
    `);
    const run = rows[0];
    if (!run) return { outcome: "silent" };
    if (PLAN_ACTIVE.includes(run.status)) return null;
    const title = run.customer_title ?? run.job?.suggested_title ?? run.primary_keyword ?? "";
    const path = run.calendar_item_id
      ? `${site}/calendar/${run.calendar_item_id}`
      : `${site}/calendar`;
    return run.status === "ok"
      ? { outcome: "ok", kind: "slow_manual_ok", path, title }
      : { outcome: "failed", kind: "slow_manual_failed", path, title };
  }
  if (n.kind === "material") {
    const { rows } = await tx.execute(
      sql`SELECT status FROM customer_materials WHERE id = ${n.ref_id}`,
    );
    const m = rows[0];
    if (!m) return { outcome: "silent" };
    if (m.status === "suggesting") return null;
    const path = `${site}/calendar/material/${n.ref_id}`;
    if (m.status === "ready") return { outcome: "ok", kind: "slow_material_ok", path };
    if (m.status === "failed") return { outcome: "failed", kind: "slow_material_failed", path };
    return { outcome: "silent" };
  }
  return { outcome: "silent" };
}

/** Close notices whose run ended and queue their e-mails. Returns how many e-mails. */
export async function closeSlowNotices({ db = getDb(), now = new Date(), send = sendJob } = {}) {
  const { rows: open } = await db.execute(sql`
    SELECT n.id, n.site_id, n.kind, n.ref_id, n.noticed_at,
           s.customer_id, s.name, s.url, s.archived_at
    FROM slow_notices n JOIN sites s ON s.id = n.site_id
    WHERE n.closed_at IS NULL
    ORDER BY n.noticed_at
  `);
  let queued = 0;
  for (const n of open) {
    queued += await db.transaction(async (tx) => {
      const end = await slowOutcome(tx, n, now);
      if (!end) return 0;
      const closed = await tx.execute(sql`
        UPDATE slow_notices SET closed_at = ${now}, outcome = ${end.outcome}
        WHERE id = ${n.id} AND closed_at IS NULL
      `);
      if (!closed.rowCount || !end.kind || n.archived_at) return 0;
      let count = 0;
      for (const userId of await customerRecipients(tx, n.customer_id, n.site_id)) {
        const ok = await queueEmail(
          tx,
          {
            customerId: n.customer_id,
            userId,
            kind: end.kind,
            periodKey: `slow:${n.id}`,
            params: { site: siteLabel(n), title: end.title ?? "", url: appLink(end.path) },
          },
          send,
        );
        if (ok) count += 1;
      }
      return count;
    });
  }
  return queued;
}
