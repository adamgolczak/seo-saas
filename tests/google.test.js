// Search Console (D170 to D172, step 17b): the pure parts.
import { describe, expect, it } from "vitest";
import {
  REQUESTED_SCOPES,
  SCOPES,
  authUrl,
  idTokenClaims,
  metaContent,
  missingScopes,
  newState,
  readState,
} from "../src/lib/google/client.js";
import {
  hasVerificationTag,
  pickProperty,
  propertyScore,
  verifyIdentifier,
} from "../src/lib/google/match.js";
import { kpis, monthlyNumbers, nearFirstPage, urlKey } from "../src/lib/google/results.js";
import {
  addDays,
  completeWeeks,
  dateSpan,
  historyStart,
  listPeriods,
  mergeList,
  mondayOf,
  topPages,
  weeklyTotals,
} from "../src/lib/google/weeks.js";

describe("OAuth state cookie", () => {
  const siteId = "0190a0a0-0000-7000-8000-000000000001";
  it("round-trips for the same user and nonce", () => {
    const s = newState({ siteId, userId: "u1", back: "/app/x" });
    expect(readState(s.cookie, s.value, { userId: "u1" })).toEqual({ siteId, back: "/app/x" });
  });
  it("refuses another user, another nonce, a changed cookie and an old one", () => {
    const s = newState({ siteId, userId: "u1" });
    expect(readState(s.cookie, s.value, { userId: "u2" })).toBe(null);
    expect(readState(s.cookie, "other", { userId: "u1" })).toBe(null);
    const [body, sig] = s.cookie.split(".");
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url")), s: "evil" }),
    ).toString("base64url");
    expect(readState(`${forged}.${sig}`, s.value, { userId: "u1" })).toBe(null);
    const old = newState({ siteId, userId: "u1", now: Date.now() - 16 * 60_000 });
    expect(readState(old.cookie, old.value, { userId: "u1" })).toBe(null);
    expect(readState(undefined, s.value, { userId: "u1" })).toBe(null);
  });
});

describe("OAuth helpers", () => {
  it("asks for offline access with consent and every scope", () => {
    const u = new URL(authUrl({ state: "abc", loginHint: "a@b.pl" }));
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("scope").split(" ")).toEqual(REQUESTED_SCOPES);
    expect(u.searchParams.get("redirect_uri")).toBe("http://localhost:3100/api/google/callback");
    expect(u.searchParams.get("login_hint")).toBe("a@b.pl");
  });
  it("lists scopes the customer unticked", () => {
    expect(missingScopes(`openid ${SCOPES.webmasters} ${SCOPES.verify}`)).toEqual([]);
    expect(missingScopes(`openid ${SCOPES.verify}`)).toEqual([SCOPES.webmasters]);
    expect(missingScopes("")).toEqual([SCOPES.webmasters, SCOPES.verify]);
  });
  it("reads e-mail and sub from the id_token", () => {
    const payload = Buffer.from(JSON.stringify({ sub: "123", email: "a@b.pl" })).toString(
      "base64url",
    );
    expect(idTokenClaims(`x.${payload}.y`)).toMatchObject({ sub: "123", email: "a@b.pl" });
    expect(idTokenClaims("garbage")).toEqual({});
  });
  it("takes the content value from a META token, tag or bare", () => {
    const v = "-dhsoFQadgDKJR7BsB6bc1j5yfqjUpg_b-1pFjr7o3x";
    expect(metaContent(`<meta name="google-site-verification" content="${v}" />`)).toBe(v);
    expect(metaContent(v)).toBe(v);
    expect(metaContent('<meta content="a b">')).toBe(null);
  });
});

describe("property matching", () => {
  const site = "https://www.firma.pl";
  const e = (siteUrl, permissionLevel = "siteOwner") => ({ siteUrl, permissionLevel });
  it("prefers the Domain property", () => {
    const r = pickProperty(
      [e("https://www.firma.pl/"), e("sc-domain:firma.pl", "siteFullUser"), e("http://firma.pl/")],
      site,
    );
    expect(r.best.siteUrl).toBe("sc-domain:firma.pl");
    expect(r.candidates.map((c) => c.siteUrl)).toEqual([
      "sc-domain:firma.pl",
      "https://www.firma.pl/",
      "http://firma.pl/",
    ]);
  });
  it("prefers https and the site's own host among URL prefixes", () => {
    expect(
      pickProperty([e("http://www.firma.pl/"), e("https://firma.pl/")], site).best.siteUrl,
    ).toBe("https://firma.pl/");
    expect(
      pickProperty([e("https://firma.pl/"), e("https://www.firma.pl/")], site).best.siteUrl,
    ).toBe("https://www.firma.pl/");
  });
  it("leaves out unverified, subfolder, other-domain and parent-domain properties", () => {
    expect(propertyScore(e("https://firma.pl/", "siteUnverifiedUser"), site)).toBe(0);
    expect(propertyScore(e("https://firma.pl/blog/"), site)).toBe(0);
    expect(propertyScore(e("https://innafirma.pl/"), site)).toBe(0);
    expect(propertyScore(e("sc-domain:pl"), site)).toBe(0);
    expect(propertyScore(e("sc-domain:firma.pl"), "https://sklep.firma.pl")).toBe(0);
    expect(pickProperty([], site)).toEqual({ best: null, candidates: [] });
  });
  it("verifies the final home address's root", () => {
    expect(verifyIdentifier("https://www.Firma.pl/strona-glowna/")).toBe("https://www.firma.pl/");
    expect(verifyIdentifier("not a url ::")).toBe(null);
  });
  it("finds our tag in the page head", () => {
    const html = `<head><meta name="description" content="x"><meta content="TOKEN123456" name='google-site-verification' /></head>`;
    expect(hasVerificationTag(html, "TOKEN123456")).toBe(true);
    expect(hasVerificationTag(html, "OTHER123456")).toBe(false);
    expect(hasVerificationTag("", "TOKEN123456")).toBe(false);
  });
});

describe("weeks", () => {
  it("finds Mondays and the oldest full week Google still has", () => {
    expect(mondayOf("2026-12-09")).toBe("2026-12-07");
    expect(mondayOf("2026-12-07")).toBe("2026-12-07");
    expect(mondayOf("2026-12-13")).toBe("2026-12-07");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    // 16 months before 2026-12-09 is 2025-08-09; the next Monday is 2025-08-11.
    expect(historyStart("2026-12-09")).toBe("2025-08-11");
  });
  it("lists only complete weeks", () => {
    expect(completeWeeks("2026-11-16", "2026-12-06")).toEqual([
      "2026-11-16",
      "2026-11-23",
      "2026-11-30",
    ]);
    expect(completeWeeks("2026-11-16", "2026-12-05")).toEqual(["2026-11-16", "2026-11-23"]);
  });
  it("sums days into weeks, weighting the position by impressions", () => {
    const rows = [
      { keys: ["2026-11-30"], clicks: 2, impressions: 100, position: 10 },
      { keys: ["2026-12-06"], clicks: 1, impressions: 300, position: 20 },
      { keys: ["2026-12-07"], clicks: 9, impressions: 9, position: 1 }, // next week
    ];
    expect(weeklyTotals(rows, ["2026-11-30", "2026-11-23"])).toEqual([
      { weekStart: "2026-11-30", clicks: 3, impressions: 400, position: 17.5 },
      { weekStart: "2026-11-23", clicks: 0, impressions: 0, position: null },
    ]);
    expect(dateSpan(rows)).toEqual({ first: "2026-11-30", last: "2026-12-07" });
    expect(dateSpan([])).toEqual({ first: null, last: null });
  });
  it("builds the 28-day lists with last period's values", () => {
    const now = [
      { keys: ["b"], clicks: 1, impressions: 50, position: 12.345 },
      { keys: ["a"], clicks: 5, impressions: 10, position: 3 },
    ];
    const prev = [{ keys: ["a"], clicks: 2, impressions: 8, position: 6 }];
    const pageOf = topPages([
      { keys: ["a", "/x"], clicks: 1, impressions: 90 },
      { keys: ["a", "/a"], clicks: 4, impressions: 5 },
    ]);
    expect(mergeList("query", now, prev, undefined, pageOf)).toEqual([
      { query: "a", clicks: 5, impressions: 10, position: 3, prevPosition: 6, page: "/a" },
      { query: "b", clicks: 1, impressions: 50, position: 12.35, prevPosition: null, page: null },
    ]);
    expect(mergeList("page", now, prev, 1)).toEqual([
      { page: "a", clicks: 5, impressions: 10, position: 3, prevClicks: 2, prevImpressions: 8 },
    ]);
    expect(listPeriods("2026-12-06")).toEqual({
      current: { startDate: "2026-11-09", endDate: "2026-12-06" },
      previous: { startDate: "2026-10-12", endDate: "2026-11-08" },
    });
  });
});

describe("results", () => {
  const week = (weekStart, impressions, clicks, queries, position) => ({
    weekStart,
    impressions,
    clicks,
    queries,
    position,
  });
  const weeks = [
    week("2026-08-24", 100, 2, 10, 30),
    week("2026-08-31", 300, 4, 20, 20),
    week("2026-09-07", 500, 8, 40, 15), // the start (2026-09-08) falls in this week
    week("2026-09-14", 800, 10, 60, 12),
  ];
  it("compares the last week with the one before and the average week before the start", () => {
    expect(kpis(weeks, "2026-09-08")).toEqual([
      { metric: "impressions", now: 800, prev: 500, before: 200 },
      { metric: "queries", now: 60, prev: 40, before: 15 },
      { metric: "clicks", now: 10, prev: 8, before: 3 },
      // (100 × 30 + 300 × 20) / 400 = 22.5
      { metric: "position", now: 12, prev: 15, before: 22.5 },
    ]);
    expect(kpis([], null)[0]).toEqual({
      metric: "impressions",
      now: null,
      prev: null,
      before: null,
    });
  });
  it("shows no 'before the start' while the last week is still before the start", () => {
    // Connected a few days after starting: every complete week is pre-start.
    expect(kpis(weeks, "2026-09-25").map((k) => k.before)).toEqual([null, null, null, null]);
    expect(monthlyNumbers(weeks, "2026-09-25").queries.before).toBe(null);
    // Once a week ending on or after the start is in, the comparison appears.
    expect(kpis(weeks, "2026-09-20")[0].before).toBe(Math.round((100 + 300 + 500) / 3));
  });
  it("sums 4 weeks for the e-mail, against the 4 before once there are 8", () => {
    expect(monthlyNumbers(weeks, "2026-09-08")).toEqual({
      impressions: { now: 1700, prev: null },
      clicks: { now: 24, prev: null },
      queries: { now: 60, before: 15 },
    });
    expect(monthlyNumbers([], null)).toBe(null);
  });
  it("lists phrases at positions 11–20, the most seen first", () => {
    const q = (query, position, impressions) => ({ query, position, impressions });
    expect(
      nearFirstPage([q("a", 9, 900), q("b", 11.2, 50), q("c", 19.9, 400), q("d", 21, 999)]).map(
        (r) => r.query,
      ),
    ).toEqual(["c", "b"]);
  });
  it("compares addresses without www, case or the trailing slash", () => {
    expect(urlKey("https://www.Firma.pl/blog/a/")).toBe("firma.pl/blog/a");
    expect(urlKey("http://firma.pl/blog/a")).toBe("firma.pl/blog/a");
    expect(urlKey("nope")).toBe(null);
  });
});
