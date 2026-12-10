// Google Analytics 4 (D176 to D178, L.1): the grant, the property search,
// the sync of our articles' numbers, every plan (D179) and the revoke guard
// shared with Search Console. Step 18 (D181): the whole-site scope.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  apiCalls,
  articles,
  customers,
  gaConnections,
  gaDaily,
  gaPageStats,
  gaReports,
  incidents,
  siteEvents,
} from "@/db/schema/index.js";
import {
  chooseGaProperty,
  disconnectGa,
  getGaConnection,
  queueDueGaWork,
  relocateGa,
  runGaConnectStep,
  saveGaAuthorization,
  syncGa,
} from "@/lib/google/ga.js";
import { articleGaStats } from "@/lib/google/ga-results.js";
import {
  getArticles,
  getConversions,
  getEngagement,
  getOverview,
  getReaders,
  getSources,
} from "@/lib/google/ga-analytics.js";
import { disconnect, runConnectStep, saveAuthorization } from "@/lib/google/connection.js";
import { QUEUES } from "@/jobs/queues.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";
import { fakeSite, page } from "../helpers/fake-site.js";

beforeEach(resetDb);
afterAll(closeDb);

const GA = "https://www.googleapis.com/auth/analytics.readonly";
const tokens = (over = {}) => ({
  refreshToken: "1//ga-refresh",
  scope: `openid email ${GA}`,
  sub: "g-ga",
  email: "analityka@firma.pl",
  ...over,
});

const metricValues = (...v) => v.map((value) => ({ value: String(value) }));

/**
 * A fake Google: token refresh and revoke, account summaries, web streams
 * per property (`streams`), and batchRunReports answered by `report(req)`.
 */
function fakeGoogle({
  summaries = [],
  streams = {},
  report = () => ({ rows: [] }),
  status = 200,
  error = { code: status, status: "PERMISSION_DENIED", message: "no" },
} = {}) {
  const calls = [];
  const json = (body, code = 200) => new Response(JSON.stringify(body ?? {}), { status: code });
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url === "https://oauth2.googleapis.com/token") {
      return json({ access_token: "ya29.ga", expires_in: 3599 });
    }
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json({});
    if (url.startsWith("https://analyticsadmin.googleapis.com/v1beta/accountSummaries")) {
      return json({ accountSummaries: summaries });
    }
    const m = /v1beta\/(properties\/\d+)\/dataStreams/.exec(url);
    if (m) return json({ dataStreams: streams[m[1]] ?? [] });
    if (url.endsWith(":batchRunReports")) {
      if (status !== 200) {
        return json({ error }, status);
      }
      const { requests } = JSON.parse(init.body);
      return json({ reports: requests.map(report) });
    }
    return json({ error: { code: 404, message: "not found" } }, 404);
  };
  return { fetchImpl, calls };
}

const webStream = (id, uri) => ({
  type: "WEB_DATA_STREAM",
  webStreamData: { measurementId: id, defaultUri: uri },
});

async function authorizedSite() {
  const ctx = await reviewArticle();
  await saveGaAuthorization({ site: ctx.site, userId: ctx.user.id, tokens: tokens() });
  return ctx;
}

const host = (site) => new URL(site.url).host;

describe("finding the property", () => {
  it("the tag on the home page settles two streams on the domain", async () => {
    const { site } = await authorizedSite();
    expect((await getGaConnection(site.id)).status).toBe("locating");
    const g = fakeGoogle({
      summaries: [
        {
          displayName: "Firma",
          propertySummaries: [
            { property: "properties/1", displayName: "Stara" },
            { property: "properties/2", displayName: "Nowa" },
          ],
        },
      ],
      streams: {
        "properties/1": [webStream("G-OLD1111111", site.url)],
        "properties/2": [webStream("G-NEW2222222", `https://www.${host(site)}/`)],
      },
    });
    const home = fakeSite({
      [site.url]: page({
        canonical: null,
        head: `<script async src="https://www.googletagmanager.com/gtag/js?id=G-NEW2222222"></script>`,
      }),
    });
    const r = await runGaConnectStep(site.id, {
      opts: { fetchImpl: g.fetchImpl, request: home.request },
    });
    expect(r).toMatchObject({ outcome: "connected", property: "properties/2" });
    const conn = await getGaConnection(site.id);
    expect(conn).toMatchObject({
      status: "connected",
      propertyName: "Nowa",
      accountName: "Firma",
      measurementId: "G-NEW2222222",
      pageTagIds: ["G-NEW2222222"],
    });
    expect(conn.candidates).toHaveLength(2);
    const events = await getDb().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(events.map((e) => e.code)).toContain("ga_connected");
    // Every Google call is logged as analytics, cost 0.
    const logged = await getDb().select().from(apiCalls).where(eq(apiCalls.siteId, site.id));
    const ga = logged.filter((c) => c.provider === "google");
    expect(ga.length).toBeGreaterThan(0);
    expect(ga.every((c) => c.purpose === "analytics")).toBe(true);
  });

  it("several without a tag: the customer picks", async () => {
    const { site } = await authorizedSite();
    const g = fakeGoogle({
      summaries: [
        {
          displayName: "A",
          propertySummaries: [
            { property: "properties/1", displayName: "Jedna" },
            { property: "properties/2", displayName: "Druga" },
          ],
        },
      ],
      streams: {
        "properties/1": [webStream("G-AAAA111111", site.url)],
        "properties/2": [webStream("G-BBBB222222", site.url)],
      },
    });
    const home = fakeSite({ [site.url]: page({ canonical: null }) });
    const r = await runGaConnectStep(site.id, {
      opts: { fetchImpl: g.fetchImpl, request: home.request },
    });
    expect(r).toMatchObject({ outcome: "choose", candidates: 2 });
    expect(await chooseGaProperty(site.id, "properties/9|G-X")).toBe(false);
    expect(await chooseGaProperty(site.id, "properties/2|G-BBBB222222")).toBe(true);
    expect(await getGaConnection(site.id)).toMatchObject({
      status: "connected",
      property: "properties/2",
      measurementId: "G-BBBB222222",
    });
  });

  it("no GA at all, or none for this site", async () => {
    const { site } = await authorizedSite();
    const home = fakeSite({ [site.url]: page({ canonical: null }) });
    const empty = fakeGoogle();
    expect(
      await runGaConnectStep(site.id, {
        opts: { fetchImpl: empty.fetchImpl, request: home.request },
      }),
    ).toMatchObject({ outcome: "failed", error: "no_ga" });

    expect(await relocateGa(site.id)).toBe(true);
    const other = fakeGoogle({
      summaries: [{ displayName: "X", propertySummaries: [{ property: "properties/5" }] }],
      streams: { "properties/5": [webStream("G-CCCC333333", "https://inna-strona.pl")] },
    });
    expect(
      await runGaConnectStep(site.id, {
        opts: { fetchImpl: other.fetchImpl, request: home.request },
      }),
    ).toMatchObject({ outcome: "failed", error: "no_property" });
  });
});

/** A connected site with one published article at /porady/przeglad-pieca/. */
async function connectedWithArticle() {
  const ctx = await authorizedSite();
  const db = getDb();
  await db
    .update(gaConnections)
    .set({
      status: "connected",
      property: "properties/7",
      propertyName: "Firma",
      measurementId: "G-ZZZZ999999",
    })
    .where(eq(gaConnections.siteId, ctx.site.id));
  await db
    .update(articles)
    .set({
      status: "published",
      publishedVersionId: ctx.version.id,
      wpPermalink: `${ctx.site.url}/porady/przeglad-pieca/`,
      publishAt: new Date("2026-11-02T08:00:00Z"),
    })
    .where(eq(articles.id, ctx.article.id));
  const [article] = await db.select().from(articles).where(eq(articles.id, ctx.article.id));
  return { ...ctx, article };
}

const ARTICLE_PATH = "/porady/przeglad-pieca/";
const PERIOD_VIEWS = { "28daysAgo": 40, "56daysAgo": 20, "90daysAgo": 90, "180daysAgo": 60 };

/**
 * Reports by their dimensions: per period the article path gets `views`
 * (since: 100), the site 10× more (totals without a path filter); daily
 * reports answer for two days; any
 * other report one row with the article's path in its page dimensions.
 */
function reports(req) {
  const start = req.dateRanges[0].startDate;
  const views = PERIOD_VIEWS[start] ?? 100;
  const dims = (req.dimensions ?? []).map((d) => d.name).join(",");
  const row = (dimensionValues, ...values) => ({
    dimensionValues: dimensionValues.map((value) => ({ value })),
    metricValues: metricValues(...values),
  });
  switch (dims) {
    case "": {
      // Our articles' totals (a page-path filter) or the whole site's.
      const ours = /"fieldName":"pagePath"/.test(JSON.stringify(req.dimensionFilter ?? {}));
      return { rows: [row([], ours ? views : views * 10, 300, 9000, 400, 3, 12)] };
    }
    case "date":
      return {
        rows: [row(["20261207"], 50, 20, 900, 30, 1), row(["20261208"], 60, 25, 1000, 35, 0)],
      };
    case "date,pagePath":
      return {
        rows: [
          row(["20261207", ARTICLE_PATH], 4, 3, 300, 3, 0),
          row(["20261208", ARTICLE_PATH], 6, 5, 400, 5, 1),
          row(["20261208", "/kontakt"], 9, 9, 9, 9, 9),
        ],
      };
    case "date,pagePath,sessionDefaultChannelGroup":
      return { rows: [row(["20261208", ARTICLE_PATH, "Organic Search"], 6)] };
    case "date,sessionDefaultChannelGroup":
      return {
        rows: [row(["20261208", "Organic Search"], 40), row(["20261208", "Direct"], 20)],
      };
    case "pagePath":
      return {
        rows: [
          row([ARTICLE_PATH], views, 30, 3000, 35, 1, 10),
          row(["/kontakt"], 500, 400, 100, 450, 9, 0),
        ],
      };
    case "landingPage":
      return { rows: [row([ARTICLE_PATH], 20, 15, 30, 2)] };
    case "pagePath,sessionDefaultChannelGroup":
      return {
        rows: [
          row([ARTICLE_PATH, "Organic Search"], views - 10),
          row([ARTICLE_PATH, "Direct"], 10),
        ],
      };
    default: {
      const names = dims.split(",");
      const values = req.metrics.map(() => 1);
      return {
        rows: [
          row(
            names.map((n) => (["pagePath", "landingPage"].includes(n) ? ARTICLE_PATH : "x")),
            ...values,
          ),
        ],
      };
    }
  }
}

describe("sync", () => {
  it("stores our article's numbers for three periods and the site's totals", async () => {
    const { site, article } = await connectedWithArticle();
    const g = fakeGoogle({ report: reports });
    const r = await syncGa(site.id, {
      now: new Date("2026-12-09T10:00:00Z"),
      opts: { fetchImpl: g.fetchImpl },
    });
    // Ours: one path × 5 periods; the whole site: two pages × 5 periods.
    expect(r).toMatchObject({ outcome: "synced", pages: 15, articles: 1 });
    // 61 + 64 period reports (ours, site) in batches of 5, then one batch of 4 daily ones.
    expect(g.calls.filter((c) => c.endsWith(":batchRunReports"))).toHaveLength(26);
    const all = await getDb().select().from(gaPageStats).where(eq(gaPageStats.siteId, site.id));
    const rows = all.filter((x) => x.scope === "ours");
    expect(
      all
        .filter((x) => x.scope === "site" && x.period === "last28")
        .map((x) => `${x.pagePath}:${x.views}`)
        .sort(),
    ).toEqual(["/kontakt:500", "/porady/przeglad-pieca:40"]);
    expect(rows.map((x) => `${x.pagePath}:${x.period}:${x.views}`).sort()).toEqual([
      "/porady/przeglad-pieca:last28:40",
      "/porady/przeglad-pieca:last90:90",
      "/porady/przeglad-pieca:prev28:20",
      "/porady/przeglad-pieca:prev90:60",
      "/porady/przeglad-pieca:since:100",
    ]);
    expect(rows.find((x) => x.period === "last28")).toMatchObject({
      scrolledUsers: 10,
      landingSessions: 20,
      landingKeyEvents: 2,
    });
    const conn = await getGaConnection(site.id);
    // A day before the first publication; data through yesterday.
    expect(String(conn.sinceDate)).toBe("2026-11-01");
    expect(String(conn.dataThrough)).toBe("2026-12-08");
    expect(conn.totals.last28).toMatchObject({ views: 400, keyEvents: 3 });

    const stats = await articleGaStats(site, article);
    expect(stats).toMatchObject({
      state: "ready",
      keyEventsUsed: true,
      last28: {
        views: 40,
        users: 30,
        perUser: 100,
        split: { search: 30, direct: 10, ai: 0, other: 0 },
      },
      prev28: { views: 20 },
      since: { views: 100 },
    });
  });

  it("daily store: 13 months first, then the last days again; a new path gets its history", async () => {
    const { site } = await connectedWithArticle();
    const g = fakeGoogle({ report: reports });
    const daily = () =>
      getDb()
        .select()
        .from(gaDaily)
        .where(eq(gaDaily.siteId, site.id))
        .then((rows) => rows.map((r) => `${r.pagePath}|${r.day}|${r.views}`).sort());
    const dailyStarts = () => g.calls.filter((c) => c.endsWith(":batchRunReports")).slice(-1)[0];
    await syncGa(site.id, {
      now: new Date("2026-12-09T10:00:00Z"),
      opts: { fetchImpl: g.fetchImpl },
    });
    expect(await daily()).toEqual([
      "/porady/przeglad-pieca|2026-12-07|4",
      "/porady/przeglad-pieca|2026-12-08|6",
      "|2026-12-07|50",
      "|2026-12-08|60",
    ]);
    const siteDay = async () =>
      (await getDb().select().from(gaDaily).where(eq(gaDaily.siteId, site.id))).find(
        (r) => r.pagePath === "" && String(r.day) === "2026-12-08",
      );
    expect((await siteDay()).channels).toEqual({ "Organic Search": 40, Direct: 20 });
    let conn = await getGaConnection(site.id);
    expect(String(conn.dailyThrough)).toBe("2026-12-08");
    expect(conn.dailyPaths).toEqual(["", "/porady/przeglad-pieca"]);
    const kinds = await getDb()
      .select({ kind: gaReports.kind, period: gaReports.period, scope: gaReports.scope })
      .from(gaReports)
      .where(eq(gaReports.siteId, site.id));
    const of = (scope, period) =>
      kinds
        .filter((k) => k.scope === scope && k.period === period)
        .map((k) => k.kind)
        .sort();
    expect(of("ours", "last28")).toHaveLength(13);
    expect(of("site", "last28")).toHaveLength(15);
    expect(of("site", "last90")).toContain("titles");
    expect(of("ours", "prev28")).toEqual(["ours", "sources"]);
    expect(of("site", "prev28")).toEqual(["landing_total", "ours", "site_key_events", "sources"]);

    // Next day: an older row stays, the last three days are fetched again.
    await getDb().insert(gaDaily).values({
      siteId: site.id,
      pagePath: "/porady/przeglad-pieca",
      day: "2026-11-20",
      views: 7,
      users: 7,
      engagementSeconds: 70,
      sessions: 7,
      keyEvents: 0,
    });
    const requests = [];
    const spy = {
      fetchImpl: (url, init) => {
        if (url.endsWith(":batchRunReports")) requests.push(...JSON.parse(init.body).requests);
        return g.fetchImpl(url, init);
      },
    };
    await syncGa(site.id, { now: new Date("2026-12-10T10:00:00Z"), opts: spy });
    const dailyReq = requests.filter((r) => r.dimensions?.[0]?.name === "date");
    expect(dailyReq.map((r) => r.dateRanges[0].startDate)).toEqual([
      "2026-12-05",
      "2026-12-05",
      "2026-12-05",
      "2026-12-05",
    ]);
    expect(await daily()).toContain("/porady/przeglad-pieca|2026-11-20|7");

    // A second published article: its whole history, without the site row.
    await getDb()
      .update(gaConnections)
      .set({ dailyPaths: [""] })
      .where(eq(gaConnections.siteId, site.id));
    requests.length = 0;
    const shape = (list) =>
      list
        .filter((r) => r.dimensions?.[0]?.name === "date")
        .map((r) => `${r.dimensions.map((d) => d.name).join("×")}@${r.dateRanges[0].startDate}`);
    await syncGa(site.id, { now: new Date("2026-12-11T10:00:00Z"), opts: spy });
    expect(shape(requests)).toEqual([
      "date@2026-12-06",
      "date×sessionDefaultChannelGroup@2026-12-06",
      "date×pagePath@2025-11-06",
      "date×pagePath×sessionDefaultChannelGroup@2025-11-06",
    ]);
    expect(await daily()).not.toContain("/porady/przeglad-pieca|2026-11-20|7");
    conn = await getGaConnection(site.id);
    expect(conn.dailyPaths).toEqual(["", "/porady/przeglad-pieca"]);

    // A store from before step 18 (no "" in dailyPaths): the whole site's
    // 13 months come again once, with their channels.
    await getDb()
      .update(gaConnections)
      .set({ dailyPaths: ["/porady/przeglad-pieca"] })
      .where(eq(gaConnections.siteId, site.id));
    await getDb().update(gaDaily).set({ channels: null }).where(eq(gaDaily.pagePath, ""));
    requests.length = 0;
    await syncGa(site.id, { now: new Date("2026-12-12T10:00:00Z"), opts: spy });
    expect(shape(requests)).toEqual([
      "date@2026-12-07",
      "date×sessionDefaultChannelGroup@2026-12-07",
      "date×pagePath@2026-12-07",
      "date×pagePath×sessionDefaultChannelGroup@2026-12-07",
      "date@2025-11-07",
      "date×sessionDefaultChannelGroup@2025-11-07",
    ]);
    expect((await siteDay()).channels).toEqual({ "Organic Search": 40, Direct: 20 });
    expect((await getGaConnection(site.id)).dailyPaths).toEqual(["", "/porady/przeglad-pieca"]);

    // Disconnect: every number goes.
    await disconnectGa(site.id);
    expect(await daily()).toEqual([]);
    const left = await getDb().select().from(gaReports).where(eq(gaReports.siteId, site.id));
    expect(left).toEqual([]);
  });

  it("lost access to the property: the connection says so", async () => {
    const { site } = await connectedWithArticle();
    const g = fakeGoogle({ status: 403 });
    expect(await syncGa(site.id, { opts: { fetchImpl: g.fetchImpl } })).toMatchObject({
      outcome: "no_access",
    });
    expect(await getGaConnection(site.id)).toMatchObject({ status: "failed", error: "no_access" });
  });

  it("a Data API not enabled in our Cloud project: connection kept, admin told, retried", async () => {
    const { site } = await connectedWithArticle();
    const g = fakeGoogle({
      status: 403,
      error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message:
          "Google Analytics Data API has not been used in project 894295473288 before or it is disabled.",
        details: [
          { "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "SERVICE_DISABLED" },
        ],
      },
    });
    const err = await syncGa(site.id, { opts: { fetchImpl: g.fetchImpl } }).catch((e) => e);
    expect(err).toMatchObject({ code: "service_disabled", ours: true, permanent: false });
    expect(await getGaConnection(site.id)).toMatchObject({ status: "connected", error: null });
    const [incident] = await getDb().select().from(incidents).where(eq(incidents.siteId, site.id));
    expect(incident).toMatchObject({ kind: "sweep_error", status: "open" });
    expect(incident.details.step).toBe("ga-sync");
  });

  it("Starter has GA4 too (D179)", async () => {
    const { site, article, customerId } = await connectedWithArticle();
    await getDb()
      .update(customers)
      .set({ planOverrideCode: "starter" })
      .where(eq(customers.id, customerId));
    const g = fakeGoogle({ report: reports });
    expect(await syncGa(site.id, { opts: { fetchImpl: g.fetchImpl } })).toMatchObject({
      outcome: "synced",
    });
    expect((await articleGaStats(site, article)).state).toBe("ready");
  });

  it("the sweep queues connected sites once a day and stuck searches", async () => {
    const { site } = await connectedWithArticle();
    const sent = [];
    const send = async (queue, siteId) => sent.push([queue, siteId]);
    expect(await queueDueGaWork({ send })).toBe(1);
    expect(sent).toEqual([[QUEUES.GA_SYNC, site.id]]);
    await getDb()
      .update(gaConnections)
      .set({ syncedAt: new Date() })
      .where(eq(gaConnections.siteId, site.id));
    expect(await queueDueGaWork({ send })).toBe(0);
  });
});

describe("disconnecting and the shared Google grant (D177)", () => {
  it("GA4 on the same account as Search Console: neither disconnect revokes the other's grant", async () => {
    const { site, user } = await connectedWithArticle();
    const fresh = { ...site };
    await saveAuthorization({
      site: fresh,
      userId: user.id,
      tokens: tokens({ scope: "openid email" }),
    });

    await disconnectGa(site.id);
    expect(await getDb().select().from(gaPageStats).where(eq(gaPageStats.siteId, site.id))).toEqual(
      [],
    );
    const g = fakeGoogle();
    expect(
      await runGaConnectStep(site.id, { action: "revoke", opts: { fetchImpl: g.fetchImpl } }),
    ).toMatchObject({ outcome: "wiped" });
    expect(g.calls.some((c) => c.includes("/revoke"))).toBe(false);

    // Now Search Console is the last one on the account: it revokes.
    await disconnect(site.id);
    const g2 = fakeGoogle();
    expect(
      await runConnectStep(site.id, { action: "revoke", opts: { fetchImpl: g2.fetchImpl } }),
    ).toMatchObject({ outcome: "revoked" });
    expect(g2.calls.some((c) => c.includes("/revoke"))).toBe(true);
  });

  it("Search Console disconnect keeps the grant while GA4 uses the account", async () => {
    const { site, user } = await connectedWithArticle();
    await saveAuthorization({ site, userId: user.id, tokens: tokens({ scope: "openid email" }) });
    await disconnect(site.id);
    const g = fakeGoogle();
    expect(
      await runConnectStep(site.id, { action: "revoke", opts: { fetchImpl: g.fetchImpl } }),
    ).toMatchObject({ outcome: "wiped" });
    expect(g.calls.some((c) => c.includes("/revoke"))).toBe(false);
  });

  it("GA4 on its own account revokes on disconnect", async () => {
    const { site } = await connectedWithArticle();
    await disconnectGa(site.id);
    const g = fakeGoogle();
    expect(
      await runGaConnectStep(site.id, { action: "revoke", opts: { fetchImpl: g.fetchImpl } }),
    ).toMatchObject({ outcome: "revoked" });
    expect((await getGaConnection(site.id)).refreshCiphertext).toBeNull();
  });
});

describe("Analityka scope (D181)", () => {
  const sync = (siteId) =>
    syncGa(siteId, {
      now: new Date("2026-12-09T10:00:00Z"),
      opts: { fetchImpl: fakeGoogle({ report: reports }).fetchImpl },
    });

  it("before our first article: the whole site on the five subpages; Artykuły waits", async () => {
    const { site } = await authorizedSite();
    await getDb()
      .update(gaConnections)
      .set({ status: "connected", property: "properties/7", measurementId: "G-ZZZZ999999" })
      .where(eq(gaConnections.siteId, site.id));
    expect(await sync(site.id)).toMatchObject({ outcome: "synced", articles: 0 });

    const o = await getOverview(site, "28", "ours");
    expect(o).toMatchObject({ state: "ready", scope: "site", canSwitch: false, empty: false });
    expect(o.kpis.views).toBe(400);
    expect(o.top.map((p) => `${p.key}:${p.views}:${p.isPage}`)).toEqual([
      "/kontakt:500:true",
      "/porady/przeglad-pieca:40:true",
    ]);
    expect(o.share).toBeNull();
    expect(o.chart.days.at(-1)).toMatchObject({ day: "2026-12-08", views: 60 });
    for (const get of [getSources, getReaders, getEngagement, getConversions]) {
      expect(await get(site, "28", null)).toMatchObject({ scope: "site", empty: false });
    }
    expect(await getArticles(site, "28")).toMatchObject({ scope: "ours", empty: true });
  });

  it("after it: the whole site by default, our articles when asked", async () => {
    const { site } = await connectedWithArticle();
    await sync(site.id);
    const siteView = await getOverview(site, "28", null);
    expect(siteView).toMatchObject({ scope: "site", canSwitch: true });
    expect(siteView.kpis.views).toBe(400);
    expect(siteView.share).toMatchObject({ ours: 40, site: 400 });
    // Our article in the site list opens its Analityka page.
    expect(siteView.top.find((p) => p.key === "/porady/przeglad-pieca").isPage).toBeUndefined();

    const ours = await getOverview(site, "28", "ours");
    expect(ours).toMatchObject({ scope: "ours", canSwitch: true });
    expect(ours.kpis.views).toBe(40);
    expect(ours.top.map((a) => a.key)).toEqual(["/porady/przeglad-pieca"]);

    // Konwersje on the whole site count every visit (landing_total), not
    // only the ones that started on an article (20 here).
    expect((await getConversions(site, "28", "site")).sessions).toBe(400);
    expect((await getConversions(site, "28", "ours")).sessions).toBe(20);
  });
});
