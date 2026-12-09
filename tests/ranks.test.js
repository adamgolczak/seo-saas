// Progress reporting (D165, step 17a): the pure parts of rank tracking.
import { describe, expect, it } from "vitest";
import {
  dueWork,
  pickPhrases,
  positionInSerp,
  sameDomain,
  siteDomain,
  snapshotFromLabs,
} from "../src/lib/ranks/tracking.js";
import { checkCounts, positionChange } from "../src/lib/ranks/results.js";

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

describe("dueWork", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  const ago = (days) => new Date(now.getTime() - days * 86_400_000);
  it("starts with a baseline: snapshot at once, check once there are phrases", () => {
    expect(dueWork({ latestSnapshot: null, latestCheck: null, hasPhrases: false }, now)).toEqual({
      snapshot: true,
      check: false,
    });
    expect(dueWork({ latestSnapshot: null, latestCheck: null, hasPhrases: true }, now).check).toBe(
      true,
    );
  });
  it("checks weekly and snapshots every 30 days", () => {
    const state = (snapDays, checkDays) => ({
      latestSnapshot: { status: "done", createdAt: ago(snapDays) },
      latestCheck: { status: "done", createdAt: ago(checkDays) },
      hasPhrases: true,
    });
    expect(dueWork(state(10, 3), now)).toEqual({ snapshot: false, check: false });
    expect(dueWork(state(10, 7), now)).toEqual({ snapshot: false, check: true });
    expect(dueWork(state(30, 1), now)).toEqual({ snapshot: true, check: false });
  });
  it("never doubles a running one; retries a failed one the next day", () => {
    expect(
      dueWork(
        {
          latestSnapshot: { status: "pending", createdAt: ago(40) },
          latestCheck: { status: "queued", createdAt: ago(9) },
          hasPhrases: true,
        },
        now,
      ),
    ).toEqual({ snapshot: false, check: false });
    expect(
      dueWork(
        {
          latestSnapshot: { status: "failed", createdAt: ago(0.5) },
          latestCheck: { status: "failed", createdAt: ago(1) },
          hasPhrases: true,
        },
        now,
      ),
    ).toEqual({ snapshot: false, check: true });
  });
});

describe("positionChange / checkCounts", () => {
  it("reads lower numbers as better", () => {
    expect(positionChange(12, 5)).toEqual({ kind: "up", places: 7 });
    expect(positionChange(5, 8)).toEqual({ kind: "down", places: 3 });
    expect(positionChange(5, 5)).toEqual({ kind: "same", places: 0 });
    expect(positionChange(null, 20).kind).toBe("new");
    expect(positionChange(20, null).kind).toBe("lost");
    expect(positionChange(null, null).kind).toBe("none");
    expect(positionChange(9, 3, { measuredBefore: false }).kind).toBe("none");
  });
  it("counts the top 3, 10 and 30", () => {
    expect(checkCounts([1, 3, 9, 25, null, null])).toEqual({
      total: 6,
      top3: 2,
      top10: 3,
      top30: 4,
    });
  });
});
