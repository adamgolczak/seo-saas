// Plugin check-ins and sites that stop checking in.
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import { incidents, outboxCommands, siteEvents, sites } from "../../db/schema/index.js";

const url = z.url({ protocol: /^https?$/ }).max(2000);
const version = z.string().max(40);

/** What the plugin reports about its WordPress at connect and every pull. */
export const pluginEnvSchema = z.object({
  plugin_version: version,
  wp_version: version,
  php_version: version,
  seo_plugin: z.enum(["yoast", "rank_math", "none"]),
  home_url: url,
  site_url: url,
  ajax_url: url,
  cron_url: url,
  admin_url: url,
  locale: z.string().max(20).optional(),
  timezone: z.string().max(64).optional(),
  cron_disabled: z.boolean().optional(),
});

export function parsePluginEnv(env) {
  const r = pluginEnvSchema.safeParse(env);
  return r.success ? r.data : null;
}

/** Hours without a check-in before a connected site counts as stale. */
export const STALE_AFTER_HOURS = 6;
/** Minutes without a check-in before the app nudges the site. */
export const NUDGE_AFTER_MINUTES = 30;

/**
 * Record a check-in: versions, endpoints, last_checkin_at; a stale site is
 * connected again and its site_offline incident resolved. A new plugin
 * version gets a full sync, so data it adds (e.g. category descriptions
 * since 0.1.4, D142) arrives at once.
 */
export async function applyCheckin(tx, siteId, rawEnv) {
  const env = parsePluginEnv(rawEnv);
  const set = { lastCheckinAt: new Date() };
  if (env) {
    Object.assign(set, {
      pluginVersion: env.plugin_version,
      wpVersion: env.wp_version,
      phpVersion: env.php_version,
      seoPlugin: env.seo_plugin,
      wpEndpoints: {
        home: env.home_url,
        siteurl: env.site_url,
        ajax: env.ajax_url,
        cron: env.cron_url,
        admin: env.admin_url,
        locale: env.locale ?? null,
        timezone: env.timezone ?? null,
        cron_disabled: env.cron_disabled ?? false,
      },
    });
  }
  const [before] = await tx
    .select({ status: sites.connectionStatus, pluginVersion: sites.pluginVersion })
    .from(sites)
    .where(eq(sites.id, siteId));
  if (before?.status === "stale") set.connectionStatus = "connected";
  await tx.update(sites).set(set).where(eq(sites.id, siteId));
  if (env && before?.pluginVersion && before.pluginVersion !== env.plugin_version) {
    await requestSync(tx, siteId, "plugin_updated");
  }
  if (before?.status === "stale") {
    await resolveSiteOffline(tx, siteId);
    await tx.insert(siteEvents).values({ siteId, code: "site_online" });
  }
  return env;
}

/** Queue a full sync unless one is already waiting. */
export async function requestSync(tx, siteId, reason) {
  const [waiting] = await tx
    .select({ id: outboxCommands.id })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.siteId, siteId),
        eq(outboxCommands.kind, "sync_request"),
        eq(outboxCommands.status, "pending"),
      ),
    )
    .limit(1);
  if (waiting) return;
  await tx.insert(outboxCommands).values({ siteId, kind: "sync_request", payload: { reason } });
}

/**
 * Close the site's open `site_offline` incident: on a check-in after `stale`,
 * on reconnect, disconnect and archive (M2 review #5). Only one can be open
 * per site (`incidents_one_open`), so a stale one would hide the next outage.
 */
export async function resolveSiteOffline(tx, siteId) {
  await tx
    .update(incidents)
    .set({ status: "resolved", resolvedAt: new Date() })
    .where(
      and(
        eq(incidents.siteId, siteId),
        eq(incidents.kind, "site_offline"),
        eq(incidents.status, "open"),
      ),
    );
}

/**
 * A pull from another address than the connected one (staging copy,
 * migrated clone, moved domain): audit `site.url_mismatch`, at most once per
 * hour per site.
 */
export async function noteUrlMismatch(site, reportedKey, db = getDb()) {
  await db.execute(sql`
    INSERT INTO audit_log (actor_kind, customer_id, site_id, action, data)
    SELECT 'system', ${site.customerId}, ${site.id}, 'site.url_mismatch',
           jsonb_build_object('home_url_key', ${site.homeUrlKey}::text, 'reported', ${reportedKey}::text)
    WHERE NOT EXISTS (
      SELECT 1 FROM audit_log
      WHERE site_id = ${site.id} AND action = 'site.url_mismatch' AND at > now() - interval '1 hour'
    )
  `);
}

/**
 * Maintenance: connected sites silent for STALE_AFTER_HOURS become `stale`,
 * get an open `site_offline` incident (alerts come in M7) and a "Dziennik
 * pracy" entry (the check-in that ends it writes `site_online`). Returns count.
 */
export async function markStaleSites(db = getDb()) {
  const res = await db.execute(sql`
    WITH stale AS (
      UPDATE sites SET connection_status = 'stale', updated_at = now()
      WHERE connection_status = 'connected' AND archived_at IS NULL
        AND last_checkin_at < now() - make_interval(hours => ${STALE_AFTER_HOURS})
      RETURNING id, customer_id, last_checkin_at
    ), logged AS (
      INSERT INTO site_events (site_id, code, params)
      SELECT id, 'site_offline', jsonb_build_object('since', last_checkin_at) FROM stale
    )
    INSERT INTO incidents (customer_id, site_id, kind, details)
    SELECT customer_id, id, 'site_offline', jsonb_build_object('last_checkin_at', last_checkin_at)
    FROM stale
    ON CONFLICT DO NOTHING
    RETURNING id
  `);
  return res.rowCount ?? 0;
}

/** Sites to nudge: connected or stale, silent for a while, not nudged recently. */
export async function sitesToNudge(db = getDb()) {
  const res = await db.execute(sql`
    SELECT id FROM sites
    WHERE connection_status IN ('connected', 'stale') AND archived_at IS NULL
      AND wp_endpoints IS NOT NULL
      AND (last_checkin_at IS NULL OR last_checkin_at < now() - make_interval(mins => ${NUDGE_AFTER_MINUTES}))
      AND (last_wakeup_at IS NULL OR last_wakeup_at < now() - make_interval(mins => ${NUDGE_AFTER_MINUTES}))
    LIMIT 500
  `);
  return res.rows.map((r) => r.id);
}

/**
 * Maintenance: a full re-sync every 24 hours for connected sites, unless one
 * is already waiting. Returns the site IDs that got a sync_request.
 */
export async function enqueueDailySyncs(db = getDb()) {
  const res = await db.execute(sql`
    INSERT INTO outbox_commands (site_id, kind, payload)
    SELECT s.id, 'sync_request', '{"reason": "daily"}'::jsonb
    FROM sites s
    WHERE s.connection_status = 'connected' AND s.archived_at IS NULL
      AND (s.last_synced_at IS NULL OR s.last_synced_at < now() - interval '24 hours')
      AND NOT EXISTS (
        SELECT 1 FROM outbox_commands c
        WHERE c.site_id = s.id AND c.kind = 'sync_request' AND c.status IN ('pending', 'leased')
      )
    LIMIT 500
    RETURNING site_id
  `);
  return res.rows.map((r) => r.site_id);
}
