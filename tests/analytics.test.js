// Google Analytics 4 (D176 to D178, L.1): the pure parts.
import { describe, expect, it } from "vitest";
import { GA_SCOPE, authUrl, missingScopes, newState, readState } from "../src/lib/google/client.js";
import {
  batches,
  channelSplit,
  dailyReports,
  dailyRows,
  pathFilter,
  pathKey,
  periodPageStats,
  pickStream,
  rankProperties,
  reportRows,
  scanTagIds,
  siteTotals,
  storedRows,
  syncPlan,
  urlPathKey,
} from "../src/lib/google/analytics.js";
import { change, duration } from "../src/lib/google/ga-results.js";

const stream = (over) => ({
  property: "properties/1",
  propertyName: "Firma",
  accountName: "Firma",
  measurementId: "G-AAAA111111",
  defaultUri: "https://firma.pl",
  ...over,
});

describe("OAuth for GA4", () => {
  it("asks only analytics.readonly and the account, keeping earlier grants", () => {
    process.env.GOOGLE_CLIENT_ID ??= "cid";
    process.env.GOOGLE_CLIENT_SECRET ??= "secret";
    const url = new URL(authUrl({ state: "s", product: "ga" }));
    expect(url.searchParams.get("scope")).toBe(`openid email ${GA_SCOPE}`);
    expect(url.searchParams.get("include_granted_scopes")).toBe("true");
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
  });

  it("checks the GA scope separately from Search Console's", () => {
    expect(missingScopes(`openid email ${GA_SCOPE}`, "ga")).toEqual([]);
    expect(missingScopes("openid email", "ga")).toEqual([GA_SCOPE]);
    // Search Console's check is unchanged.
    expect(missingScopes(`openid email ${GA_SCOPE}`).length).toBe(2);
  });

  it("carries the product through the signed state", () => {
    const s = newState({ siteId: "site", userId: "u", product: "ga" });
    expect(readState(s.cookie, s.value, { userId: "u" })).toMatchObject({ product: "ga" });
    const old = newState({ siteId: "site", userId: "u" });
    expect(readState(old.cookie, old.value, { userId: "u" }).product).toBe("gsc");
  });
});

describe("finding the property (D178)", () => {
  it("reads G- IDs from the page once each", () => {
    const html = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-AAAA111111"></script>
      <script>gtag('config', 'G-AAAA111111'); gtag('config', 'G-BBBB222222');</script>
      <p>UA-123-1 and GTM-ABC123 don't count</p>`;
    expect(scanTagIds(html)).toEqual(["G-AAAA111111", "G-BBBB222222"]);
    expect(scanTagIds(null)).toEqual([]);
  });

  it("one stream on the domain (with or without www) wins", () => {
    const r = pickStream(
      [
        stream({ defaultUri: "https://www.firma.pl/" }),
        stream({ property: "properties/2", defaultUri: "https://inna.pl" }),
      ],
      "https://firma.pl",
    );
    expect(r.best).toMatchObject({ property: "properties/1" });
    expect(r.candidates).toHaveLength(1);
  });

  it("the ID on the page settles several streams on the domain", () => {
    const streams = [
      stream({ property: "properties/1", measurementId: "G-AAAA111111" }),
      stream({ property: "properties/2", measurementId: "G-BBBB222222" }),
    ];
    expect(pickStream(streams, "https://firma.pl", []).best).toBeNull();
    const r = pickStream(streams, "https://firma.pl", ["G-BBBB222222"]);
    expect(r.best).toMatchObject({ property: "properties/2" });
    // The tagged one is listed first for the choice.
    expect(r.candidates[0].property).toBe("properties/2");
  });

  it("a stream without an address counts when its ID is on the page", () => {
    const r = pickStream([stream({ defaultUri: "" })], "https://firma.pl", ["G-AAAA111111"]);
    expect(r.best).toMatchObject({ measurementId: "G-AAAA111111" });
    expect(pickStream([stream({ defaultUri: "" })], "https://firma.pl", []).candidates).toEqual([]);
  });

  it("looks first at properties named after the site", () => {
    const ranked = rankProperties(
      [
        { property: "properties/9", propertyName: "Sklep", accountName: "Agencja" },
        { property: "properties/8", propertyName: "firma.pl", accountName: "Agencja" },
        { property: "properties/7", propertyName: "Firma Kowalski", accountName: "Agencja" },
      ],
      "https://www.firma.pl",
    );
    expect(ranked.map((p) => p.property)).toEqual(["properties/8", "properties/7", "properties/9"]);
  });
});

describe("reports", () => {
  it("plans every period's reports; prev periods only what changes need; `since` only with a date", () => {
    const plan = syncPlan("2026-10-01", ["/a"]);
    const kinds = (period, scope = "ours") =>
      plan.filter((r) => r.period === period && r.scope === scope).map((r) => r.kind);
    expect(kinds("last28")).toHaveLength(17);
    expect(kinds("last28")).not.toContain("site_key_events");
    expect(kinds("since")).toEqual(kinds("last28"));
    expect(kinds("prev28")).toEqual(["site", "ours", "pages", "landing", "sources"]);
    expect(kinds("prev90")).toEqual(kinds("prev28"));
    // The whole site (step 18): no path filter, titles once (3 months).
    expect(kinds("last28", "site")).toHaveLength(17);
    expect(kinds("last90", "site")).toEqual([...kinds("last28", "site"), "titles"]);
    expect(kinds("prev28", "site")).toEqual([
      "ours",
      "landing_total",
      "pages",
      "landing",
      "sources",
      "site_key_events",
    ]);
    const sitePlan = plan.filter((r) => r.scope === "site");
    // No page-path filter anywhere (event names are still filtered).
    expect(
      sitePlan.some((r) =>
        /"fieldName":"(pagePath|landingPage)"/.test(
          JSON.stringify(r.request.dimensionFilter ?? {}),
        ),
      ),
    ).toBe(false);
    expect(sitePlan.find((r) => r.kind === "pages").maxRows).toBe(500);
    expect(sitePlan.find((r) => r.kind === "sources").pad).toBe(true);
    expect(plan.find((r) => r.period === "since").request.dateRanges[0]).toEqual({
      startDate: "2026-10-01",
      endDate: "yesterday",
    });
    expect(syncPlan(null, ["/a"]).some((r) => r.period === "since")).toBe(false);
    // No articles yet: only the whole site's numbers, but all of the site scope.
    const empty = syncPlan(null, []);
    expect(empty.filter((r) => r.scope === "ours").map((r) => r.kind)).toEqual([
      "site",
      "site",
      "site",
      "site",
    ]);
    expect(empty.filter((r) => r.scope === "site" && r.period === "last28")).toHaveLength(17);
    expect(batches(plan).every((b) => b.length <= 5)).toBe(true);
    expect(batches(plan).flat()).toHaveLength(plan.length);
  });

  it("filters our paths with and without the slash, encoded, case ignored", () => {
    expect(pathFilter("pagePath", ["/porady/żółw"])).toEqual({
      filter: {
        fieldName: "pagePath",
        inListFilter: {
          values: [
            "/porady/żółw",
            "/porady/żółw/",
            "/porady/%C5%BC%C3%B3%C5%82w",
            "/porady/%C5%BC%C3%B3%C5%82w/",
          ],
          caseSensitive: false,
        },
      },
    });
    const daily = dailyReports("2025-11-05", ["/a"]);
    expect(daily.map((r) => r.kind)).toEqual([
      "site_daily",
      "site_daily_channels",
      "daily",
      "daily_channels",
    ]);
    expect(daily[2].request.dateRanges[0]).toEqual({
      startDate: "2025-11-05",
      endDate: "yesterday",
    });
    expect(dailyReports("2025-11-05", []).map((r) => r.kind)).toEqual([
      "site_daily",
      "site_daily_channels",
    ]);
    expect(dailyReports("2025-11-05", ["/a"], { site: false }).map((r) => r.kind)).toEqual([
      "daily",
      "daily_channels",
    ]);
  });

  const row = (dimsList, ...values) => ({
    dimensionValues: dimsList.map((value) => ({ value })),
    metricValues: values.map((value) => ({ value: String(value) })),
  });

  it("per-page period stats: path variants added, landing sessions and channels joined", () => {
    const pages = {
      rows: [
        row(["/a/"], 10, 7, 700, 8, 1, 4),
        row(["/A"], 2, 1, 60, 2, 0, 1),
        row(["/other"], 99, 9, 9, 9, 9, 9),
      ],
    };
    const landing = { rows: [row(["/a"], 6, 4, 15, 2), row(["/other"], 50, 50, 50, 50)] };
    const channels = {
      rows: [
        row(["/a/", "Organic Search"], 8),
        row(["/a", "AI Assistant"], 1),
        row(["/a", "Referral"], 3),
      ],
    };
    const out = periodPageStats({ pages, landing, channels }, new Set(["/a"]));
    expect([...out.keys()]).toEqual(["/a"]);
    expect(out.get("/a")).toEqual({
      views: 12,
      users: 8,
      engagementSeconds: 760,
      sessions: 10,
      keyEvents: 1,
      scrolledUsers: 5,
      landingSessions: 6,
      landingEngaged: 4,
      landingViews: 15,
      landingKeyEvents: 2,
      channels: { "Organic Search": 8, "AI Assistant": 1, Referral: 3 },
    });
    expect(channelSplit(out.get("/a").channels)).toEqual({ search: 8, direct: 0, ai: 1, other: 3 });
    // prev periods have no channel report.
    expect(
      periodPageStats({ pages, landing: null, channels: null }, new Set(["/a"])).get("/a").channels,
    ).toBeNull();
  });

  it("daily rows: the whole site as '', our paths by key, channels per day", () => {
    const out = dailyRows(
      {
        site: { rows: [row(["20261208"], 100, 40, 4000, 60, 2)] },
        daily: {
          rows: [
            row(["20261208", "/a/"], 10, 7, 700, 8, 1),
            row(["20261208", "/a"], 2, 1, 60, 2, 0),
            row(["20261208", "/other"], 5, 5, 5, 5, 5),
          ],
        },
        channels: {
          rows: [
            row(["20261208", "/a", "Organic Search"], 9),
            row(["20261208", "/a/", "Direct"], 3),
          ],
        },
      },
      new Set(["/a"]),
    );
    expect(out).toEqual([
      {
        pagePath: "",
        day: "2026-12-08",
        views: 100,
        users: 40,
        engagementSeconds: 4000,
        sessions: 60,
        keyEvents: 2,
        channels: {},
      },
      {
        pagePath: "/a",
        day: "2026-12-08",
        views: 12,
        users: 8,
        engagementSeconds: 760,
        sessions: 10,
        keyEvents: 1,
        channels: { "Organic Search": 9, Direct: 3 },
      },
    ]);
  });

  it("stored reports keep our paths only, as keys; next pages normalize both paths", () => {
    const wanted = new Set(["/a"]);
    expect(
      storedRows(
        "next_pages",
        {
          rows: [
            row(["/a/", "/Kontakt/"], 3, 2, 1),
            row(["/a", "/kontakt"], 1, 1, 0),
            row(["/b", "/a"], 9, 9, 9),
          ],
        },
        wanted,
      ),
    ).toEqual([{ dims: ["/a", "/kontakt"], values: [4, 3, 1] }]);
    expect(storedRows("devices", { rows: [row(["mobile"], 5, 50, 6)] }, wanted)).toEqual([
      { dims: ["mobile"], values: [5, 50, 6] },
    ]);
    // Imported key events keep "(not set)" as their page.
    expect(
      storedRows(
        "site_key_events",
        {
          rows: [
            row(["purchase", "(not set)", "(unassigned imported)"], 115),
            row(["generate_lead", "/kontakt/", "google"], 28),
          ],
        },
        wanted,
      ),
    ).toEqual([
      { dims: ["purchase", "(not set)", "(unassigned imported)"], values: [115] },
      { dims: ["generate_lead", "/kontakt", "google"], values: [28] },
    ]);
  });

  it("site scope: every page kept as a key; padded kinds get an empty path first", () => {
    expect(storedRows("next_pages", { rows: [row(["/b/", "/Kontakt"], 3, 2, 1)] }, null)).toEqual([
      { dims: ["/b", "/kontakt"], values: [3, 2, 1] },
    ]);
    expect(
      storedRows(
        "sources",
        {
          rows: [
            row(["google", "Organic Search"], 10, 8, 800),
            row(["(direct)", "Direct"], 4, 3, 90),
          ],
        },
        null,
        { pad: true },
      ),
    ).toEqual([
      { dims: ["", "google", "Organic Search"], values: [10, 8, 800] },
      { dims: ["", "(direct)", "Direct"], values: [4, 3, 90] },
    ]);
    const stats = periodPageStats(
      {
        pages: {
          rows: [row(["/"], 50, 30, 900, 40, 1, 10), row(["/oferta/"], 20, 15, 300, 18, 0, 5)],
        },
        landing: null,
        channels: null,
      },
      null,
    );
    expect([...stats.keys()]).toEqual(["/", "/oferta"]);
    expect(stats.get("/").channels).toBeNull();
  });

  it("whole-site daily rows carry their channels", () => {
    const out = dailyRows(
      {
        site: { rows: [row(["20261201"], 100, 60, 3000, 70, 1)] },
        siteChannels: {
          rows: [row(["20261201", "Organic Search"], 70), row(["20261201", "Direct"], 30)],
        },
        daily: null,
        channels: null,
      },
      new Set(),
    );
    expect(out).toEqual([
      {
        pagePath: "",
        day: "2026-12-01",
        views: 100,
        users: 60,
        engagementSeconds: 3000,
        sessions: 70,
        keyEvents: 1,
        channels: { "Organic Search": 70, Direct: 30 },
      },
    ]);
  });

  it("matches page paths whatever the slash, case or encoding", () => {
    expect(pathKey("/czytelnia/Pompa-Ciepla/")).toBe("/czytelnia/pompa-ciepla");
    expect(pathKey("/")).toBe("/");
    expect(pathKey("/porady/%C5%BC%C3%B3%C5%82w/?utm=x")).toBe("/porady/żółw");
    expect(urlPathKey("https://firma.pl/czytelnia/x/")).toBe("/czytelnia/x");
    expect(urlPathKey("nie url")).toBeNull();
  });

  it("reads the whole site's numbers and survives an empty report", () => {
    expect(
      siteTotals({
        rows: [{ metricValues: ["100", "40", "4000", "60", "2.0"].map((value) => ({ value })) }],
      }),
    ).toEqual({ views: 100, users: 40, engagementSeconds: 4000, sessions: 60, keyEvents: 2 });
    expect(siteTotals({})).toEqual({
      views: 0,
      users: 0,
      engagementSeconds: 0,
      sessions: 0,
      keyEvents: 0,
    });
    expect(reportRows(undefined)).toEqual([]);
  });

  it("formats time and change for the panel", () => {
    expect(duration(45)).toBe("45 s");
    expect(duration(125)).toBe("2 min 05 s");
    expect(change(15, 10)).toBe(50);
    expect(change(5, 0)).toBeNull();
    expect(change(5, null)).toBeNull();
  });
});
