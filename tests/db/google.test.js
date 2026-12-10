// "Połącz z Google" (D170 to D172, step 17b): the grant, the property
// search, verification through the plugin, the weekly sync, disconnecting,
// and the DataForSEO snapshot skipped for connected sites.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  apiCalls,
  customers,
  googleConnections,
  gscLists,
  gscWeeks,
  outboxCommands,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import {
  chooseProperty,
  disconnect,
  getConnection,
  retryVerification,
  runConnectStep,
  saveAuthorization,
} from "@/lib/google/connection.js";
import { queueDueGoogleWork, syncSite } from "@/lib/google/sync.js";
import { queueDueRankWork } from "@/lib/ranks/tracking.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import { decryptSecret } from "@/lib/plugin/secrets.js";
import { QUEUES } from "@/jobs/queues.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite } from "../helpers/plugin.js";
import { fakeSite, page } from "../helpers/fake-site.js";

beforeEach(resetDb);
afterAll(closeDb);

const TOKEN = "AbCdEfGhIjKlMnOp_1234567890";

/**
 * A fake Google: token refresh, sites.list (`properties`), verification
 * and Search Analytics answered from `analytics(body)`. `calls` lists
 * "METHOD url".
 */
function fakeGoogle({ properties = [], analytics = () => [], refresh = 200, verify = 200 } = {}) {
  const calls = [];
  const json = (body, status = 200) =>
    new Response(body == null || status === 204 ? null : JSON.stringify(body), { status });
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url === "https://oauth2.googleapis.com/token") {
      return refresh === 200
        ? json({ access_token: "ya29.test", expires_in: 3599, token_type: "Bearer" })
        : json({ error: "invalid_grant" }, 400);
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json(null);
    if (url === "https://www.googleapis.com/webmasters/v3/sites") {
      return json({ siteEntry: properties });
    }
    if (url === "https://www.googleapis.com/siteVerification/v1/token") {
      return json({
        method: "META",
        token: `<meta name="google-site-verification" content="${TOKEN}">`,
      });
    }
    if (url.startsWith("https://www.googleapis.com/siteVerification/v1/webResource")) {
      return verify === 200
        ? json({ id: "x", owners: ["a@b.pl"] })
        : json(
            {
              error: { code: 400, message: "The necessary verification token could not be found" },
            },
            400,
          );
    }
    if (method === "PUT" && url.startsWith("https://www.googleapis.com/webmasters/v3/sites/")) {
      return json(null, 204);
    }
    if (url.endsWith("/searchAnalytics/query")) {
      return json({ rows: analytics(JSON.parse(init.body)) });
    }
    return json({ error: { code: 404, message: "not found" } }, 404);
  };
  return { fetchImpl, calls };
}

const tokens = (over = {}) => ({
  refreshToken: "1//refresh-token",
  scope:
    "openid email https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/siteverification.verify_only",
  sub: "g-123",
  email: "wlasciciel@firma.pl",
  ...over,
});

async function authorized({ url = "https://firma.pl", pluginVersion = "0.1.8" } = {}) {
  const ctx = await connectedSite({ url });
  await getDb().update(sites).set({ pluginVersion }).where(eq(sites.id, ctx.site.id));
  const [site] = await getDb().select().from(sites).where(eq(sites.id, ctx.site.id));
  await saveAuthorization({ site, userId: ctx.user.id, tokens: tokens() });
  return { ...ctx, site };
}

/** Daily rows for every date in the request, 10 impressions and 1 click a day. */
function dailyFrom(firstDay, lastDay) {
  return (body) => {
    const dim = body.dimensions[0];
    if (dim === "date") {
      const rows = [];
      for (let d = new Date(`${body.startDate}T00:00:00Z`); ; d.setUTCDate(d.getUTCDate() + 1)) {
        const ymd = d.toISOString().slice(0, 10);
        if (ymd > body.endDate || ymd > lastDay) break;
        if (ymd >= firstDay) rows.push({ keys: [ymd], clicks: 1, impressions: 10, position: 12 });
      }
      return rows;
    }
    if (body.startRow > 0) return [];
    if (dim === "query") {
      return [
        { keys: ["pompa ciepła"], clicks: 3, impressions: 40, position: 8 },
        { keys: ["serwis pomp"], clicks: 1, impressions: 30, position: 14 },
      ];
    }
    return [{ keys: ["https://firma.pl/blog/a/"], clicks: 4, impressions: 70, position: 9 }];
  };
}

describe("authorization", () => {
  it("stores the refresh token encrypted and queues the property search", async () => {
    const { site } = await authorized();
    const conn = await getConnection(site.id);
    expect(conn).toMatchObject({ status: "locating", googleEmail: "wlasciciel@firma.pl" });
    expect(decryptSecret(conn.refreshCiphertext, conn.refreshKeyId)).toBe("1//refresh-token");
  });
});

describe("locate", () => {
  it("connects to the site's own property and imports its data", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({
      properties: [
        { siteUrl: "https://firma.pl/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:firma.pl", permissionLevel: "siteFullUser" },
        { siteUrl: "https://inna.pl/", permissionLevel: "siteOwner" },
      ],
      analytics: dailyFrom("2026-10-01", "2026-12-06"),
    });
    const r = await runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl } });
    expect(r).toMatchObject({ outcome: "connected", property: "sc-domain:firma.pl" });
    const conn = await getConnection(site.id);
    expect(conn.status).toBe("connected");
    expect(conn.candidates.map((c) => c.siteUrl)).toEqual([
      "sc-domain:firma.pl",
      "https://firma.pl/",
    ]);
    const events = await getDb().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(events.map((e) => e.code)).toContain("google_connected");

    // No subscription: the start is the account's creation, 2026-12-08 in
    // Google's dates, so the 28 days before it end past the data (pending).
    const setStart = (at) =>
      getDb()
        .update(customers)
        .set({ createdAt: new Date(at) })
        .where(eq(customers.id, site.customerId));
    await setStart("2026-12-08T20:00:00Z");
    const sync = await syncSite(site.id, {
      opts: { fetchImpl: g.fetchImpl },
      now: new Date("2026-12-09T12:00:00Z"),
    });
    expect(sync).toMatchObject({ outcome: "synced", lists: true, dataThrough: "2026-12-06" });
    const weeks = await getDb().select().from(gscWeeks).where(eq(gscWeeks.siteId, site.id));
    // Data from Thursday 2026-10-01: the first full week is 2026-10-05,
    // the last complete one 2026-11-30 – 2026-12-06.
    const starts = weeks.map((w) => String(w.weekStart)).sort();
    expect(starts[0]).toBe("2026-10-05");
    expect(starts.at(-1)).toBe("2026-11-30");
    expect(weeks.find((w) => String(w.weekStart) === "2026-11-30")).toMatchObject({
      clicks: 7,
      impressions: 70,
      position: "12.00",
      queries: 2,
    });
    const [list] = await getDb().select().from(gscLists).where(eq(gscLists.siteId, site.id));
    expect(list).toMatchObject({ periodEnd: "2026-12-06", queryCount: 2, pageCount: 1 });
    expect(list.queries[0]).toMatchObject({ query: "pompa ciepła", prevPosition: 8 });
    // L.2: our articles' rows (none published here, so empty but written).
    expect(list.articlePages).toEqual({});
    // D174: 28 days to 2026-12-06 and the 28 before, from the daily totals.
    expect(list.totals).toEqual({
      current: { clicks: 28, impressions: 280, position: 12, queries: 2 },
      previous: { clicks: 28, impressions: 280, position: 12, queries: 2 },
      before: { startDate: "2026-12-08", queries: null, pending: true },
    });

    // Next day: nothing new from Google, so only the daily totals call.
    g.calls.length = 0;
    await syncSite(site.id, {
      opts: { fetchImpl: g.fetchImpl },
      now: new Date("2026-12-10T12:00:00Z"),
    });
    expect(g.calls.filter((c) => c.includes("searchAnalytics"))).toHaveLength(1);

    // The start moves back (e.g. a subscription row): the 28 days before it
    // (2026-10-23 – 2026-11-19) have data, so the lists are refreshed and
    // that period's phrases counted.
    await setStart("2026-11-20T20:00:00Z");
    g.calls.length = 0;
    const again = await syncSite(site.id, {
      opts: { fetchImpl: g.fetchImpl },
      now: new Date("2026-12-11T12:00:00Z"),
    });
    expect(again.lists).toBe(true);
    expect(g.calls.filter((c) => c.includes("searchAnalytics"))).toHaveLength(7);
    const [list2] = await getDb().select().from(gscLists).where(eq(gscLists.siteId, site.id));
    expect(list2.totals.before).toEqual({ startDate: "2026-11-20", queries: 2 });
    // Every call is in the cost ledger, at no cost.
    const logged = await getDb().select().from(apiCalls).where(eq(apiCalls.siteId, site.id));
    expect(logged.filter((c) => c.provider === "google").length).toBeGreaterThan(5);
    expect(logged.every((c) => c.provider !== "google" || Number(c.costUsd ?? 0) === 0)).toBe(true);
  });

  it("lets the customer pick another usable property", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({
      properties: [
        { siteUrl: "https://firma.pl/", permissionLevel: "siteOwner" },
        { siteUrl: "sc-domain:firma.pl", permissionLevel: "siteOwner" },
      ],
    });
    await runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl } });
    expect(await chooseProperty(site.id, "https://inna.pl/")).toBe(false);
    expect(await chooseProperty(site.id, "https://firma.pl/")).toBe(true);
    expect((await getConnection(site.id)).property).toBe("https://firma.pl/");
  });

  it("puts the connection in reconnect when Google refuses the refresh token", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({ refresh: 400 });
    await expect(
      runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl } }),
    ).rejects.toMatchObject({
      code: "reconnect",
    });
    expect((await getConnection(site.id)).status).toBe("reconnect");
  });
});

describe("verification through the plugin", () => {
  it("token → command → ack → tag on the page → verify → add", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({ properties: [] });
    const home = fakeSite({ "https://firma.pl": page({ canonical: null }) });
    const r = await runConnectStep(site.id, {
      opts: { fetchImpl: g.fetchImpl, request: home.request },
    });
    expect(r).toMatchObject({ outcome: "verifying", identifier: "https://firma.pl/" });
    let conn = await getConnection(site.id);
    expect(conn).toMatchObject({ status: "verifying", verifyStep: "sent", verifyToken: TOKEN });

    const cmd = (await leaseCommands(site.id, { hasAccess: true })).find(
      (c) => c.kind === "set_site_verification",
    );
    expect(cmd).toMatchObject({ kind: "set_site_verification", payload: { google: TOKEN } });
    await ackCommand(site.id, { command_id: cmd.id, ok: true, result: { google: true } });
    expect((await getConnection(site.id)).verifyStep).toBe("placed");

    // A page cache still serves the old <head>: try again later.
    await expect(
      runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl, request: home.request } }),
    ).rejects.toMatchObject({ code: "tag_not_visible_yet", permanent: false });

    const tagged = fakeSite({
      "https://firma.pl/": page({
        canonical: null,
        head: `<meta name="google-site-verification" content="${TOKEN}" />`,
      }),
    });
    const done = await runConnectStep(site.id, {
      opts: { fetchImpl: g.fetchImpl, request: tagged.request },
    });
    expect(done).toMatchObject({ outcome: "connected", property: "https://firma.pl/" });
    conn = await getConnection(site.id);
    expect(conn).toMatchObject({
      status: "connected",
      addedByApp: true,
      permissionLevel: "siteOwner",
    });
    expect(g.calls).toContain(
      "PUT https://www.googleapis.com/webmasters/v3/sites/https%3A%2F%2Ffirma.pl%2F",
    );
  });

  it("a plugin older than 0.1.8 fails with plugin_old, and Sprawdź ponownie retries", async () => {
    const { site } = await authorized({ pluginVersion: "0.1.7" });
    const g = fakeGoogle({ properties: [] });
    const home = fakeSite({ "https://firma.pl": page({ canonical: null }) });
    expect(
      await runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl, request: home.request } }),
    ).toMatchObject({ outcome: "manual" });
    expect(await getConnection(site.id)).toMatchObject({
      status: "failed",
      error: "plugin_old",
      verifyToken: TOKEN,
    });
    expect(
      await getDb()
        .select()
        .from(outboxCommands)
        .where(eq(outboxCommands.kind, "set_site_verification")),
    ).toHaveLength(0);
    expect(await retryVerification(site.id)).toBe(true);
    expect(await getConnection(site.id)).toMatchObject({
      status: "verifying",
      verifyStep: "placed",
    });
  });

  it("an old plugin answering unknown_kind fails the connection", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({ properties: [] });
    const home = fakeSite({ "https://firma.pl": page({ canonical: null }) });
    await runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl, request: home.request } });
    const cmd = (await leaseCommands(site.id, { hasAccess: true })).find(
      (c) => c.kind === "set_site_verification",
    );
    await ackCommand(site.id, {
      command_id: cmd.id,
      ok: false,
      error: { code: "unknown_kind", message: "set_site_verification", retryable: false },
    });
    expect(await getConnection(site.id)).toMatchObject({ status: "failed", error: "plugin_old" });
  });
});

describe("disconnect", () => {
  it("removes the data at once and revokes the token in the job", async () => {
    const { site } = await authorized();
    const g = fakeGoogle({
      properties: [{ siteUrl: "sc-domain:firma.pl", permissionLevel: "siteOwner" }],
      analytics: dailyFrom("2026-11-01", "2026-12-06"),
    });
    await runConnectStep(site.id, { opts: { fetchImpl: g.fetchImpl } });
    await syncSite(site.id, {
      opts: { fetchImpl: g.fetchImpl },
      now: new Date("2026-12-09T12:00:00Z"),
    });
    expect(await disconnect(site.id)).toBe(true);
    expect(await getDb().select().from(gscWeeks)).toHaveLength(0);
    expect(await getDb().select().from(gscLists)).toHaveLength(0);
    const r = await runConnectStep(site.id, { action: "revoke", opts: { fetchImpl: g.fetchImpl } });
    expect(r.outcome).toBe("revoked");
    expect(g.calls.some((c) => c.startsWith("POST https://oauth2.googleapis.com/revoke"))).toBe(
      true,
    );
    const conn = await getConnection(site.id);
    expect(conn).toMatchObject({ status: "disconnected", refreshCiphertext: null });
  });

  it("doesn't revoke while another site uses the same Google account", async () => {
    const a = await authorized({ url: "https://firma.pl" });
    // Another site connected with the same Google account (here an agency's
    // second customer; the plan limit keeps one site per Starter account).
    const b = await connectedSite({ url: "https://druga.pl" });
    const [siteB] = await getDb().select().from(sites).where(eq(sites.id, b.site.id));
    await saveAuthorization({ site: siteB, userId: b.user.id, tokens: tokens() });
    await disconnect(a.site.id);
    const g = fakeGoogle();
    const r = await runConnectStep(a.site.id, {
      action: "revoke",
      opts: { fetchImpl: g.fetchImpl },
    });
    expect(r.outcome).toBe("wiped");
    expect(g.calls).toEqual([]);
  });
});

describe("sweeps", () => {
  it("skips the DataForSEO snapshot for sites with Search Console connected", async () => {
    const { site } = await authorized();
    const sent = [];
    const send = async (queue, siteId) => sent.push([queue, siteId]);
    await queueDueRankWork({ enabled: true, send });
    expect(sent).toEqual([[QUEUES.RANK_SNAPSHOT, site.id]]);

    await getDb()
      .update(googleConnections)
      .set({ status: "connected", property: "sc-domain:firma.pl" })
      .where(eq(googleConnections.siteId, site.id));
    sent.length = 0;
    await queueDueRankWork({ enabled: true, send });
    expect(sent).toEqual([]);
    // … and the daily Search Console sync is due instead.
    await queueDueGoogleWork({ send });
    expect(sent).toEqual([[QUEUES.GSC_SYNC, site.id]]);
  });
});
