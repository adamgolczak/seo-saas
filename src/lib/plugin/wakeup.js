// Wake-up nudge (D15): the app never pushes data. It sends a signed,
// data-free ping to admin-ajax (the plugin schedules an immediate pull) and
// hits wp-cron.php so due WP-Cron events run even on quiet sites.
//
// The URLs come from the plugin, so they are customer-controlled: only hosts
// matching the site's verified home URL are called, and private addresses
// are refused in production. The IP is checked inside the socket lookup, so
// DNS rebinding can't swap it after the check.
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

const TIMEOUT_MS = 10_000;

/** Private, loopback, link-local, CGNAT, multicast or reserved address? */
export function isPrivateAddress(ip) {
  const v4 = ip.startsWith("::ffff:") ? ip.slice(7) : ip;
  if (net.isIPv4(v4)) {
    const [a, b] = v4.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const x = ip.toLowerCase();
  return (
    x === "::" ||
    x === "::1" ||
    x.startsWith("fc") ||
    x.startsWith("fd") ||
    x.startsWith("fe8") ||
    x.startsWith("fe9") ||
    x.startsWith("fea") ||
    x.startsWith("feb") ||
    x.startsWith("ff")
  );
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
 * Minimal HTTP request with a validating DNS lookup. Resolves
 * { status, body (string, first 4 KB) }.
 */
export function guardedRequest(url, { method = "GET", headers = {}, body, allowPrivate }) {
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
        timeout: TIMEOUT_MS,
      },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (c) => {
          if (data.length < 4096) data += c;
        });
        res.on("end", () => resolve({ status: res.statusCode, body: data.slice(0, 4096) }));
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

  const ajax = site.wpEndpoints.ajax;
  if (hostAllowed(site.homeUrlKey, ajax)) {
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
        headers: { ...headers, "content-type": "application/json" },
        body,
        allowPrivate,
      }),
    );
  }
  const cron = site.wpEndpoints.cron;
  if (hostAllowed(site.homeUrlKey, cron) && !site.wpEndpoints.cron_disabled) {
    // Plain GET without `doing_wp_cron`: wp-cron.php then takes its own lock
    // and runs due events (a mismatched doing_wp_cron value runs nothing).
    out.cron = await call(meta, "wakeup.cron", () => guardedRequest(cron, { allowPrivate }));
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
