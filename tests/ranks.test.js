// Progress reporting (D165, step 17a): the pure parts of rank tracking.
import { describe, expect, it } from "vitest";
import {
  dueSnapshot,
  pickPhrases,
  positionInSerp,
  sameDomain,
  siteDomain,
  snapshotFromLabs,
} from "../src/lib/ranks/tracking.js";
import { vsStart } from "../src/lib/ranks/results.js";

describe("siteDomain / sameDomain", () => {
  it("strips scheme, www and path", () => {
    expect(siteDomain("https://www.Example.pl/blog/")).toBe("example.pl");
    expect(siteDomain("lifehouse.com.pl")).toBe("lifehouse.com.pl");
    expect(siteDomain("")).toBe(null);
    expect(siteDomain("http://192.168.1.237:8080")).toBe(null);
    expect(siteDomain("http://localhost:8080")).toBe(null);
    expect(siteDomain("https://wp.example.test")).toBe(null);
  });
  it("matches the host with or without www, not other subdomains", () => {
    expect(sameDomain("www.example.pl", "example.pl")).toBe(true);
    expect(sameDomain("example.pl", "example.pl")).toBe(true);
    expect(sameDomain("blog.example.pl", "example.pl")).toBe(false);
    expect(sameDomain("notexample.pl", "example.pl")).toBe(false);
    expect(sameDomain(null, "example.pl")).toBe(false);
  });
});

describe("positionInSerp", () => {
  const result = {
    items: [
      { type: "people_also_ask", domain: "example.pl" },
      { type: "organic", rank_group: 1, domain: "other.pl", url: "https://other.pl/" },
      { type: "organic", rank_group: 7, domain: "www.example.pl", url: "https://www.example.pl/b" },
      { type: "organic", rank_group: 4, domain: "example.pl", url: "https://example.pl/a" },
    ],
  };
  it("takes the best organic position of the site", () => {
    expect(positionInSerp(result, "example.pl")).toEqual({
      position: 4,
      url: "https://example.pl/a",
    });
  });
  it("is null when the site isn't in the results", () => {
    expect(positionInSerp(result, "missing.pl")).toEqual({ position: null, url: null });
    expect(positionInSerp(null, "example.pl")).toEqual({ position: null, url: null });
  });
});

describe("snapshotFromLabs", () => {
  it("sums the position buckets and keeps one row per phrase, best first", () => {
    const snap = snapshotFromLabs([
      {
        total_count: 99,
        metrics: {
          organic: { count: 42, pos_1: 1, pos_2_3: 2, pos_4_10: 3, pos_11_20: 4, pos_21_30: 5 },
        },
        items: [
          {
            keyword_data: { keyword: "Pompa ciepła", keyword_info: { search_volume: 900 } },
            ranked_serp_element: { serp_item: { rank_group: 12, url: "https://x.pl/a" } },
          },
          {
            keyword_data: { keyword: "serwis pompy", keyword_info: { search_volume: 50 } },
            ranked_serp_element: { serp_item: { rank_group: 3, url: "https://x.pl/b" } },
          },
          {
            keyword_data: { keyword: "pompa  ciepła", keyword_info: {} },
            ranked_serp_element: { serp_item: { rank_group: 40 } },
          },
          { keyword_data: { keyword: "" }, ranked_serp_element: { serp_item: { rank_group: 1 } } },
        ],
      },
    ]);
    expect(snap).toMatchObject({ totalCount: 42, top3: 3, top10: 6, top30: 15 });
    expect(snap.items.map((i) => [i.keyword, i.position])).toEqual([
      ["serwis pompy", 3],
      ["Pompa ciepła", 12],
    ]);
  });
  it("handles an empty answer (a new site)", () => {
    expect(snapshotFromLabs([])).toMatchObject({ totalCount: 0, top10: 0, items: [] });
  });
});

describe("pickPhrases", () => {
  const topic = (keyword, published, at) => ({ keyword, queryKey: keyword, published, at });
  it("orders money pages, then published (oldest first), then upcoming; caps the list", () => {
    const money = Array.from({ length: 12 }, (_, i) => ({
      keyword: `m${i}`,
      queryKey: `m${i}`,
      searchVolume: i,
    }));
    const topics = [
      topic("up2", false, "2026-12-20"),
      topic("pub2", true, "2026-11-20"),
      topic("up1", false, "2026-12-10"),
      topic("pub1", true, "2026-11-01"),
      topic("m11", true, "2026-10-01"), // already a money phrase: once only
    ];
    const out = pickPhrases({ money, topics, volumes: new Map([["pub1", 70]]) }, 14);
    expect(out.map((p) => p.keyword)).toEqual([
      "m11",
      "m10",
      "m9",
      "m8",
      "m7",
      "m6",
      "m5",
      "m4",
      "m3",
      "m2",
      "pub1",
      "pub2",
      "up1",
      "up2",
    ]);
    expect(out[0].source).toBe("money_page");
    expect(out[10]).toMatchObject({ source: "topic", searchVolume: 70 });
    expect(pickPhrases({ money, topics }, 3)).toHaveLength(3);
  });
});

describe("dueSnapshot", () => {
  const tz = "Europe/Warsaw";
  const at = (iso) => new Date(iso);
  const done = (iso) => ({ status: "done", createdAt: at(iso) });
  it("takes the baseline at once, whatever the day", () => {
    expect(dueSnapshot({ latest: null, latestDone: null }, at("2026-12-09T12:00:00Z"), tz)).toBe(
      true,
    );
  });
  it("then once a month, from the 25th (site time)", () => {
    const base = done("2026-12-09T12:00:00Z");
    const check = (now) => dueSnapshot({ latest: base, latestDone: base }, at(now), tz);
    expect(check("2026-12-24T12:00:00Z")).toBe(false);
    // 25 December 00:30 in Warsaw is still the 24th in UTC.
    expect(check("2026-12-24T23:30:00Z")).toBe(true);
    const fresh = done("2026-12-25T08:00:00Z");
    expect(dueSnapshot({ latest: fresh, latestDone: fresh }, at("2026-12-28T12:00:00Z"), tz)).toBe(
      false,
    );
    expect(dueSnapshot({ latest: fresh, latestDone: fresh }, at("2027-01-20T12:00:00Z"), tz)).toBe(
      false,
    );
    expect(dueSnapshot({ latest: fresh, latestDone: fresh }, at("2027-01-25T12:00:00Z"), tz)).toBe(
      true,
    );
  });
  it("never doubles a running one; retries a failed one after a day", () => {
    const now = at("2026-12-27T12:00:00Z");
    const base = done("2026-11-02T12:00:00Z");
    expect(
      dueSnapshot({ latest: { status: "pending", createdAt: now }, latestDone: base }, now, tz),
    ).toBe(false);
    const failed = (iso) => ({ status: "failed", createdAt: at(iso) });
    expect(dueSnapshot({ latest: failed("2026-12-27T06:00:00Z"), latestDone: base }, now, tz)).toBe(
      false,
    );
    expect(dueSnapshot({ latest: failed("2026-12-26T06:00:00Z"), latestDone: base }, now, tz)).toBe(
      true,
    );
  });
});

describe("vsStart", () => {
  const baseline = { id: "a", totalCount: 2, top10: 1 };
  it("compares the newest snapshot with the start", () => {
    expect(
      vsStart({ baseline, latest: { id: "b", totalCount: 9, top10: 1 } }, "totalCount"),
    ).toEqual({ now: 9, start: 2, delta: 7 });
    expect(vsStart({ baseline, latest: { id: "b", totalCount: 9, top10: 1 } }, "top10").delta).toBe(
      0,
    );
  });
  it("has no change while the start is the only measurement", () => {
    expect(vsStart({ baseline, latest: baseline }, "totalCount")).toEqual({
      now: 2,
      start: null,
      delta: null,
    });
    expect(vsStart({ baseline: null, latest: null }, "totalCount")).toBeNull();
  });
});
