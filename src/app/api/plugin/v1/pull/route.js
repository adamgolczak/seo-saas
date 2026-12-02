// The plugin's check-in and command pull (WP-Cron every 5 minutes, or right
// after a wake-up ping). Also carries reports of posts edited in WordPress.
import { getDb } from "@/db/index.js";
import { applyCheckin, noteUrlMismatch } from "@/lib/plugin/checkin.js";
import { leaseCommands, storeChangeReports } from "@/lib/plugin/outbox.js";
import { signedRoute } from "@/lib/plugin/route.js";
import { homeUrlKey } from "@/lib/plugin/url-key.js";
import { getAccess } from "@/lib/customers.js";

const POLL_SECONDS = 300;

export const POST = signedRoute("pull", async (ctx, body) => {
  // A staging copy or migrated clone carries the same secret (M2 review #2).
  // Only the WordPress at the connected address may check in and take
  // commands: no check-in, no lease, no endpoint change for any other.
  const key = homeUrlKey(body.env?.home_url);
  if (!key) return { status: 400, json: { error: "bad_env" } };
  if (key !== ctx.site.homeUrlKey) {
    await noteUrlMismatch(ctx.site, key);
    return { status: 409, json: { error: "site_moved" } };
  }

  const db = getDb();
  await db.transaction((tx) => applyCheckin(tx, ctx.siteId, body.env));
  const changes = await storeChangeReports(ctx.siteId, body.changes);
  const access = await getAccess(ctx.site.customerId);
  const commands = await leaseCommands(ctx.siteId, { hasAccess: Boolean(access?.hasAccess) });
  return {
    json: {
      commands,
      changes_stored: changes,
      next_poll_seconds: POLL_SECONDS,
      server_time: Math.floor(Date.now() / 1000),
      keep_mode: !access?.hasAccess,
    },
  };
});
