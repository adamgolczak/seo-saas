// Incidents (SCHEMA.md §9) and failed jobs for the admin (M7 minimum, D115).
// One incident per (customer, site, kind) can be open at a time
// (`incidents_one_open`); opening another while one is open does nothing.
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { logger } from "./logger.js";

/** Caught errors in one sweep step before the admin is alerted (D101, D115). */
export const SWEEP_ERROR_ALERT_AFTER = 3;

/**
 * A sweep caught an error for one item (D101): count it on the open
 * `sweep_error` incident of that site (or of the whole app), opening one
 * if needed. The alert goes out once the count reaches
 * SWEEP_ERROR_ALERT_AFTER, so one blip doesn't wake anybody. Never throws:
 * it runs inside the sweeps' own error handling.
 */
export async function reportSweepError(
  step,
  { siteId = null, articleId = null, itemId = null, ref = null, err },
  db = getDb(),
) {
  const details = {
    step,
    ref: ref ?? articleId ?? itemId,
    error: String(err?.message ?? err).slice(0, 1000),
    count: 1,
  };
  try {
    await db.execute(sql`
      WITH s AS (
        SELECT id, customer_id FROM sites
        WHERE id = coalesce(
          ${siteId}::uuid,
          (SELECT site_id FROM articles WHERE id = ${articleId}::uuid),
          (SELECT site_id FROM calendar_items WHERE id = ${itemId}::uuid)
        )
      )
      INSERT INTO incidents (customer_id, site_id, kind, details)
      VALUES (
        (SELECT customer_id FROM s), (SELECT id FROM s), 'sweep_error', ${JSON.stringify(details)}::jsonb
      )
      ON CONFLICT (customer_id, site_id, kind) WHERE status = 'open'
      DO UPDATE SET details = excluded.details
        || jsonb_build_object('count', coalesce((incidents.details->>'count')::int, 1) + 1,
                              'first_error', coalesce(incidents.details->>'first_error', incidents.details->>'error'))
    `);
  } catch (e) {
    logger.error("sweep error report failed", { step, err: e.message });
  }
}

/**
 * A publish to this site went through: close its open `publish_failed`
 * incident once no other article there is still waiting for a publish retry.
 */
export async function resolvePublishFailed(tx, siteId, now = new Date()) {
  await tx.execute(sql`
    UPDATE incidents SET status = 'resolved', resolved_at = ${now}
    WHERE site_id = ${siteId} AND kind = 'publish_failed' AND status = 'open'
      AND NOT EXISTS (
        SELECT 1 FROM articles
        WHERE site_id = ${siteId} AND publish_attempts > 0 AND status IN ('approved', 'published')
      )
  `);
}

/** Admin "Zamknij": resolve one open incident, logged. Returns true if it was open. */
export async function resolveIncident({ id, adminUserId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute(sql`
      UPDATE incidents SET status = 'resolved', resolved_at = now()
      WHERE id = ${id} AND status = 'open'
      RETURNING id, customer_id, site_id, kind
    `);
    const row = rows[0];
    if (!row) return false;
    await tx.execute(sql`
      INSERT INTO audit_log (actor_kind, actor_user_id, customer_id, site_id, action, data)
      VALUES ('admin', ${adminUserId}, ${row.customer_id}, ${row.site_id}, 'incident.resolved',
              jsonb_build_object('incident_id', ${row.id}::uuid, 'kind', ${row.kind}::text))
    `);
    return true;
  });
}

/** Open incidents, newest first, with their site and customer. */
export async function listOpenIncidents(db = getDb()) {
  const { rows } = await db.execute(sql`
    SELECT i.id, i.kind, i.opened_at, i.last_alerted_at, i.details,
           s.name AS site_name, s.url AS site_url, c.name AS customer_name
    FROM incidents i
    LEFT JOIN sites s ON s.id = i.site_id
    LEFT JOIN customers c ON c.id = i.customer_id
    WHERE i.status = 'open'
    ORDER BY i.opened_at DESC
  `);
  return rows;
}

/** The error text of an incident for lists and alerts. */
export function incidentError(details) {
  const d = details ?? {};
  const parts = [d.step, d.error, d.wp_status, d.polarProductId].filter(Boolean);
  if (d.count > 1) parts.push(`×${d.count}`);
  return parts.join(" · ").slice(0, 300);
}

/** IDs in a job's data worth showing (site, article, run, ...). */
export function jobRefs(data) {
  if (!data || typeof data !== "object") return "";
  return Object.entries(data)
    .filter(([k, v]) => /id$/i.test(k) && typeof v === "string")
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
}

/**
 * Jobs that failed after all retries (pg-boss keeps them for its
 * `deleteAfterSeconds`, 7 days by default), newest first.
 */
export async function listFailedJobs({ limit = 50, since = null } = {}, db = getDb()) {
  const { rows } = await db.execute(sql`
    SELECT id, name, data, output, retry_count, retry_limit, created_on, completed_on
    FROM pgboss.job
    WHERE state = 'failed' ${since ? sql`AND completed_on > ${since}` : sql``}
    ORDER BY completed_on DESC NULLS LAST
    LIMIT ${limit}
  `);
  return rows;
}

/** The error message pg-boss stored for a failed job. */
export function jobError(output) {
  if (!output) return "";
  if (typeof output === "string") return output.slice(0, 300);
  return String(output.message ?? output.value ?? JSON.stringify(output)).slice(0, 300);
}
