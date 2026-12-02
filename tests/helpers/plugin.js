// Helpers for plugin protocol tests: a customer with access, a connected
// site (through the real connect flow) and signed requests.
import { randomBytes } from "node:crypto";
import { authUsers } from "@/db/schema/index.js";
import { ensureCustomerForUser, setComplimentary } from "@/lib/customers.js";
import { createSite } from "@/lib/sites.js";
import { challengeFor, createConnectCode, exchangeConnectCode } from "@/lib/plugin/connect.js";
import { signedHeaders } from "@/lib/plugin/signing.js";
import { getDb } from "./db.js";

let n = 0;

export async function customerWithAccess({ access = true } = {}) {
  n += 1;
  const [u] = await getDb()
    .insert(authUsers)
    .values({
      id: `pu${n}-${Date.now()}`,
      name: `Plugin User ${n}`,
      email: `pu${n}-${Date.now()}@example.com`,
    })
    .returning();
  const customerId = await ensureCustomerForUser(u);
  if (access) {
    await setComplimentary({
      customerId,
      until: new Date(Date.now() + 30 * 86400_000),
      note: "test",
      adminUserId: u.id,
    });
  }
  return { user: u, customerId };
}

export function pluginEnv(homeUrl = "https://firma.pl/") {
  const base = homeUrl.replace(/\/$/, "");
  return {
    plugin_version: "0.1.0",
    wp_version: "7.1.5",
    php_version: "8.4.0",
    seo_plugin: "yoast",
    home_url: `${base}/`,
    site_url: `${base}/`,
    ajax_url: `${base}/wp-admin/admin-ajax.php`,
    cron_url: `${base}/wp-cron.php`,
    admin_url: `${base}/wp-admin/`,
  };
}

export const newVerifier = () => randomBytes(32).toString("base64url");
export const newInstallId = () => randomBytes(24).toString("base64url");

/** A site connected through the real flow. Returns { site, siteId, secret, keyVersion, customerId }. */
export async function connectedSite({ url = "https://firma.pl", customer } = {}) {
  const c = customer ?? (await customerWithAccess());
  const site = await createSite({ customerId: c.customerId, url, userId: c.user.id });
  const verifier = newVerifier();
  const code = await createConnectCode({
    customerId: c.customerId,
    siteId: site.id,
    userId: c.user.id,
    siteUrl: url,
    codeChallenge: challengeFor(verifier),
  });
  const r = await exchangeConnectCode({
    code,
    verifier,
    installId: newInstallId(),
    env: pluginEnv(url),
  });
  return { ...c, site, siteId: r.siteId, secret: r.secret, keyVersion: r.keyVersion };
}

/** A Request signed like the plugin does (direction p2a). */
export function pluginRequest(
  route,
  body,
  ctx,
  { now, nonce, signRoute, bodyOverride, headers = {} } = {},
) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const h = signedHeaders({
    secret: ctx.secret,
    direction: "p2a",
    route: signRoute ?? route,
    siteId: ctx.siteId,
    keyVersion: ctx.keyVersion,
    body: text,
    nonce,
    now,
  });
  return new Request(`http://localhost:3100/api/plugin/v1/${route}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...h, ...headers },
    body: bodyOverride ?? text,
  });
}
