// Wake-up nudge (D15): the app never pushes data. It sends a signed,
// data-free ping to admin-ajax (the plugin schedules an immediate pull) and
// hits wp-cron.php so due WP-Cron events run even on quiet sites.
//
// The URLs come from the plugin, so they are customer-controlled: only
// admin-ajax.php and wp-cron.php on the host of the site's verified home URL
// are called, and private addresses are refused in production. The IP is
// checked inside the socket lookup, so DNS rebinding can't swap it after the
// check.
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { siteCredentials, sites } from "../../db/schema/index.js";
import { getConfig } from "../config.js";
import { withApiCall } from "../costs.js";
import { decryptSecret } from "./secrets.js";
import { signedHeaders } from "./signing.js";
import { parseSiteUrl } from "./url-key.js";
import { authHeaders, siteAuth } from "../site-auth.js";

const TIMEOUT_MS = 10_000;

// Addresses the wake-up job must never call. BlockList also matches
// IPv4-mapped IPv6 in any spelling (`::ffff:127.0.0.1`, `::ffff:7f00:1`)
// against the IPv4 rules (M2 review #3).
const BLOCKED = new net.BlockList();
for (const [net4, prefix] of [
  ["0.0.0.0", 8], // "this network"
  ["10.0.0.0", 8], // private
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8], // loopback
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12], // private
  ["192.0.0.0", 24], // IETF protocol assignments
  ["192.168.0.0", 16], // private
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 3], // multicast, reserved, broadcast
]) {
  BLOCKED.addSubnet(net4, prefix, "ipv4");
}
for (const [net6, prefix] of [
  ["::", 96], // unspecified, loopback, IPv4-compatible (`::7f00:1`)
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["ff00::", 8], // multicast
  ["64:ff9b::", 96], // NAT64 (embeds any IPv4 address)
  ["2002::", 16], // 6to4 (embeds any IPv4 address)
]) {
  BLOCKED.addSubnet(net6, prefix, "ipv6");
}

/** Private, loopback, link-local, CGNAT, multicast or reserved address? Non-IPs count as private. */
export function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (!family) return true;
  try {
    return BLOCKED.check(ip, family === 6 ? "ipv6" : "ipv4");
  } catch {
    return true;
  }
}

/** Host of a site URL without "www.", lower-case. */
const bareHost = (u) => u.hostname.toLowerCase().replace(/^www\./, "");

/** Is `target` on the same host as the site's verified home URL key? */
export function hostAllowed(homeUrlKey, target) {
  const u = parseSiteUrl(target);
  if (!u || !homeUrlKey) return false;
  const keyHost = homeUrlKey.split("/")[0];
  const host = bareHost(u) + (u.port ? `:${u.port}` : "");
  return host === keyHost;
}

/**
 * May the wake-up job call this endpoint? Same host as the verified home URL
 * and the WordPress file it should be (`admin-ajax.php` for the ping,
 * `wp-cron.php` for cron), nothing else on that host.
 */
export function endpointAllowed(homeUrlKey, target, file) {
  if (!hostAllowed(homeUrlKey, target)) return false;
  return parseSiteUrl(target).pathname.endsWith(`/${file}`);
}

/**
 * Minimal HTTP request with a validating DNS lookup. Resolves
 * { status, headers, body (string, first `maxBytes`, default 4 KB), bytes
 * (Buffer), truncated }. Redirects are not followed.
 */
export function guardedRequest(
  url,
  { method = "GET", headers = {}, body, allowPrivate, maxBytes = 4096, timeoutMs = TIMEOUT_MS },
) {
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  // Node skips `lookup` for IP literals, so check those here.
  const literal = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(literal) && !allowPrivate && isPrivateAddress(literal)) {
    return Promise.reject(new Error(`refused private address ${literal}`));
  }
  // Node may ask for every address (`all: true`, Happy Eyeballs) or one;
  // either way each resolved address is checked before connecting.
  const lookup = (hostname, options, cb) => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return cb(err);
      const list = Array.isArray(address) ? address : [{ address, family }];
      const bad = !allowPrivate && list.find((a) => isPrivateAddress(a.address));
      if (bad) {
        return cb(
          Object.assign(new Error(`refused private address ${bad.address}`), { code: "EPRIVATE" }),
        );
      }
      if (Array.isArray(address)) return cb(null, address);
      cb(null, address, family);
    });
  };
  return new Promise((resolve, reject) => {
    const req = lib.request(
      u,
      {
        method,
        headers: { "user-agent": "seo-articles-app/1", ...headers },
        lookup,
        agent: false, // a fresh socket each time: a reused one would skip the lookup check
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let size = 0;
        let truncated = false;
        const done = () => {
          const bytes = Buffer.concat(chunks).subarray(0, maxBytes);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: bytes.toString("utf8"),
            bytes,
            truncated,
          });
        };
        res.on("data", (c) => {
          if (size >= maxBytes) {
            truncated = true;
            res.destroy(); // enough read: stop downloading the rest
            return;
          }
          chunks.push(c);
          size += c.length;
        });
        res.on("end", done);
        res.on("close", () => truncated && done());
      },
    );
    req.on("timeout", () =>
      req.destroy(Object.assign(new Error("timeout"), { name: "TimeoutError" })),
    );
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * Nudge one site. Logs each HTTP call in api_calls (WordPress calls cost 0).
 * Returns { ping, cron } with each outcome ("ok", "http_<status>", "error", "skipped").
 */
export async function wakeSite(siteId, { pgbossJobId, db = getDb() } = {}) {
  const [row] = await db
    .select({ site: sites, cred: siteCredentials })
    .from(sites)
    .innerJoin(
      siteCredentials,
      and(eq(siteCredentials.siteId, sites.id), isNull(siteCredentials.revokedAt)),
    )
    .where(and(eq(sites.id, siteId), isNull(sites.archivedAt)));
  if (!row || !row.site.wpEndpoints) return { ping: "skipped", cron: "skipped" };
  const { site, cred } = row;
  const allowPrivate = getConfig().allowPrivateSiteUrls;
  await db.update(sites).set({ lastWakeupAt: new Date() }).where(eq(sites.id, siteId));
  const meta = {
    provider: "wordpress",
    purpose: "other",
    customerId: site.customerId,
    siteId,
    pgbossJobId,
  };
  const out = { ping: "skipped", cron: "skipped" };
  const auth = siteAuth(site); // D139: the site's .htaccess login, if any

  const ajax = site.wpEndpoints.ajax;
  if (endpointAllowed(site.homeUrlKey, ajax, "admin-ajax.php")) {
    const body = "{}";
    const headers = signedHeaders({
      secret: decryptSecret(cred.secretCiphertext, cred.encKeyId),
      direction: "a2p",
      route: "ping",
      siteId,
      keyVersion: cred.secretVersion,
      body,
    });
    const url = new URL(ajax);
    url.searchParams.set("action", "seoa_ping");
    out.ping = await call(meta, "wakeup.ping", () =>
      guardedRequest(url.toString(), {
        method: "POST",
        headers: { ...headers, ...authHeaders(auth, url), "content-type": "application/json" },
        body,
        allowPrivate,
      }),
    );
  }
  const cron = site.wpEndpoints.cron;
  if (endpointAllowed(site.homeUrlKey, cron, "wp-cron.php") && !site.wpEndpoints.cron_disabled) {
    // Plain GET without `doing_wp_cron`: wp-cron.php then takes its own lock
    // and runs due events (a mismatched doing_wp_cron value runs nothing).
    out.cron = await call(meta, "wakeup.cron", () =>
      guardedRequest(cron, { allowPrivate, headers: authHeaders(auth, cron) }),
    );
  }
  return out;
}

async function call(meta, operation, fn) {
  try {
    const res = await withApiCall({ ...meta, operation }, async () => {
      const r = await fn();
      return { result: r, httpStatus: r.status };
    });
    return res.status >= 200 && res.status < 300 ? "ok" : `http_${res.status}`;
  } catch {
    return "error";
  }
}
