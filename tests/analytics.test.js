// Google Analytics 4 (D176 to D178, L.1): the pure parts.
import { describe, expect, it } from "vitest";
import { GA_SCOPE, authUrl, missingScopes, newState, readState } from "../src/lib/google/client.js";
import {
  channelSplit,
  pageStats,
  pathKey,
  pickStream,
  rankProperties,
  reportRows,
  scanTagIds,
  siteTotals,
  syncRequests,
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
  it("builds at most 5 reports per batch, `since` only with a date", () => {
    const withSince = syncRequests("2026-10-01");
    expect(withSince.pages).toHaveLength(5);
    expect(withSince.site).toHaveLength(3);
    expect(withSince.pages[2].request.dateRanges[0]).toEqual({
      startDate: "2026-10-01",
      endDate: "yesterday",
    });
    expect(withSince.pages[0].request.orderBys).toEqual([
      { metric: { metricName: "screenPageViews" }, desc: true },
    ]);
    const without = syncRequests(null);
    expect(without.pages.map((r) => `${r.kind}:${r.period}`)).toEqual([
      "pages:last28",
      "pages:prev28",
      "channels:last28",
    ]);
    expect(without.site).toHaveLength(2);
  });

  it("matches page paths whatever the slash, case or encoding", () => {
    expect(pathKey("/czytelnia/Pompa-Ciepla/")).toBe("/czytelnia/pompa-ciepla");
    expect(pathKey("/")).toBe("/");
    expect(pathKey("/porady/%C5%BC%C3%B3%C5%82w/?utm=x")).toBe("/porady/żółw");
    expect(urlPathKey("https://firma.pl/czytelnia/x/")).toBe("/czytelnia/x");
    expect(urlPathKey("nie url")).toBeNull();
  });

  it("adds up path variants and splits views by channel", () => {
    const pages = {
      rows: [
        {
          dimensionValues: [{ value: "/a/" }],
          metricValues: ["10", "7", "700", "8", "1"].map((value) => ({ value })),
        },
        {
          dimensionValues: [{ value: "/a" }],
          metricValues: ["2", "1", "60", "2", "0"].map((value) => ({ value })),
        },
        {
          dimensionValues: [{ value: "/other" }],
          metricValues: ["99", "9", "9", "9", "9"].map((value) => ({ value })),
        },
      ],
    };
    const channels = {
      rows: [
        {
          dimensionValues: [{ value: "/a/" }, { value: "Organic Search" }],
          metricValues: [{ value: "8" }],
        },
        {
          dimensionValues: [{ value: "/a" }, { value: "AI Assistant" }],
          metricValues: [{ value: "1" }],
        },
        {
          dimensionValues: [{ value: "/a" }, { value: "Referral" }],
          metricValues: [{ value: "3" }],
        },
      ],
    };
    const out = pageStats(pages, channels, new Set(["/a"]));
    expect([...out.keys()]).toEqual(["/a"]);
    expect(out.get("/a")).toMatchObject({
      views: 12,
      users: 8,
      engagementSeconds: 760,
      sessions: 10,
      keyEvents: 1,
      channels: { "Organic Search": 8, "AI Assistant": 1, Referral: 3 },
    });
    expect(channelSplit(out.get("/a").channels)).toEqual({ search: 8, direct: 0, ai: 1, other: 3 });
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
