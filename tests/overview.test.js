import { describe, expect, it } from "vitest";
import {
  logPos,
  logScale,
  median,
  nearestPoint,
  placeLabels,
  scatterModel,
} from "@/lib/keyword-chart.js";
import {
  chartRows,
  coveredVolume,
  filterBank,
  nextPublication,
  ourKeysOf,
  parseBankQuery,
  sortBank,
  topicKeys,
} from "@/lib/overview.js";
import { queryKey } from "@/lib/gates.js";

const item = (over = {}) => ({
  id: "i1",
  status: "scheduled",
  primaryKeyword: "serwis pieca",
  primaryQueryKey: queryKey("serwis pieca"),
  customerTitle: null,
  job: { primary_keyword: "serwis pieca", secondary_keywords: ["przegląd pieca"] },
  scheduledPublishAt: new Date("2030-01-10T09:00:00Z"),
  articleStatus: null,
  articlePublishAt: null,
  ...over,
});
const kw = (keyword, searchVolume, over = {}) => ({
  id: keyword,
  keyword,
  queryKey: queryKey(keyword),
  searchVolume,
  keywordDifficulty: 20,
  role: "primary",
  skipReason: null,
  coveredByUrl: null,
  ...over,
});

describe("keyword chart scale", () => {
  it("snaps the log domain to powers of ten with clean ticks", () => {
    expect(logScale([30, 900])).toEqual({
      lo: 10,
      hi: 1000,
      ticks: [10, 20, 50, 100, 200, 500, 1000],
    });
    expect(logScale([5, 40000]).ticks).toEqual([1, 10, 100, 1000, 10000, 100000]);
    expect(logScale([0, 50]).lo).toBe(10);
    expect(logScale([]).ticks.at(0)).toBe(10);
  });
  it("places values on 0..1 and clamps zero to the floor", () => {
    expect(logPos(100, 10, 1000)).toBeCloseTo(0.5);
    expect(logPos(0, 10, 1000)).toBe(0);
  });
  it("median of volumes", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBeNull();
  });
});

describe("scatterModel", () => {
  it("plots rows with both numbers and labels at most 4 of our biggest topics", () => {
    const rows = [
      ...[1, 2, 3, 4, 5].map((n) => ({
        id: `o${n}`,
        keyword: `nasza ${n}`,
        searchVolume: n * 100,
        keywordDifficulty: 10,
        ours: true,
      })),
      { id: "g", keyword: "inna", searchVolume: 9000, keywordDifficulty: 80, ours: false },
      { id: "x", keyword: "brak", searchVolume: null, keywordDifficulty: 10, ours: false },
    ];
    const m = scatterModel(rows);
    expect(m.points).toHaveLength(6);
    expect(m.missing).toBe(1);
    expect(m.points.filter((p) => p.label).map((p) => p.id)).toEqual(["o2", "o3", "o4", "o5"]);
    expect(m.threshold).toBe(350);
  });
});

describe("placeLabels", () => {
  const box = { left: 0, right: 300, top: 0, bottom: 200 };
  it("puts labels right of the dot, flips left at the edge and drops overlaps", () => {
    const out = placeLabels(
      [
        { id: "a", x: 20, y: 50, text: "pierwsza" },
        { id: "b", x: 22, y: 54, text: "zachodzi" },
        { id: "c", x: 290, y: 120, text: "przy krawędzi" },
      ],
      box,
    );
    expect(out.map((l) => [l.id, l.anchor])).toEqual([
      ["a", "start"],
      ["c", "end"],
    ]);
  });
  it("finds the nearest point within the radius", () => {
    const pts = [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
    ];
    expect(nearestPoint(pts, 35, 12)).toBe(1);
    expect(nearestPoint(pts, 200, 200)).toBe(-1);
  });
});

describe("overview numbers", () => {
  it("topic keys are the primary and the writer's secondary phrases", () => {
    expect([...topicKeys(item())]).toEqual([queryKey("serwis pieca"), queryKey("przegląd pieca")]);
  });

  it("covered volume sums live topics' phrases once, skipping dead topics and skipped phrases", () => {
    const items = [
      item(),
      item({ id: "i2", job: { secondary_keywords: ["serwis pieca"] } }),
      item({
        id: "i3",
        primaryKeyword: "awaria pieca",
        primaryQueryKey: queryKey("awaria pieca"),
        job: {},
        articleStatus: "failed",
      }),
      item({
        id: "i4",
        status: "reserve",
        primaryKeyword: "cennik",
        primaryQueryKey: queryKey("cennik"),
        job: {},
      }),
    ];
    const bank = [
      kw("serwis pieca", 500),
      kw("przegląd pieca", 200, { role: "secondary" }),
      kw("awaria pieca", 1000),
      kw("cennik", 300),
    ];
    expect(coveredVolume(items, bank).volume).toBe(700);
    expect(ourKeysOf(items).has(queryKey("awaria pieca"))).toBe(false);
    const skipped = bank.map((k) => (k.keyword === "przegląd pieca" ? { ...k, role: "skip" } : k));
    expect(coveredVolume(items, skipped).volume).toBe(500);
  });

  it("leaves very general phrases out of the demand figure (J.4, F13)", () => {
    const items = [
      item({ id: "i1", primaryKeyword: "wierze w boga", job: {} }),
      item({ id: "i2" }),
    ];
    items[0].primaryQueryKey = queryKey("wierze w boga");
    const bank = [kw("wierze w boga", 49500), kw("serwis pieca", 500)];
    expect(coveredVolume(items, bank).volume).toBe(500);
  });

  it("chart rows leave out skipped and covered phrases and mark ours", () => {
    const rows = chartRows(
      [
        kw("serwis pieca", 500),
        kw("x", 10, { skipReason: "inna intencja" }),
        kw("y", 10, { coveredByUrl: "https://a.pl" }),
      ],
      new Set([queryKey("serwis pieca")]),
    );
    expect(rows).toEqual([expect.objectContaining({ keyword: "serwis pieca", ours: true })]);
  });

  it("next publication is the earliest future date of a live, unpublished topic", () => {
    const now = new Date("2030-01-01T00:00:00Z");
    const items = [
      item({ id: "late", scheduledPublishAt: new Date("2030-02-01T09:00:00Z") }),
      item({
        id: "art",
        status: "handed_off",
        customerTitle: "Mój tytuł",
        articleStatus: "approved",
        articlePublishAt: new Date("2030-01-05T09:00:00Z"),
      }),
      item({
        id: "out",
        status: "handed_off",
        articleStatus: "published",
        articlePublishAt: new Date("2030-01-02T09:00:00Z"),
      }),
      item({ id: "past", scheduledPublishAt: new Date("2029-12-01T09:00:00Z") }),
    ];
    expect(nextPublication(items, now)).toMatchObject({ itemId: "art", title: "Mój tytuł" });
    expect(nextPublication([], now)).toBeNull();
  });

  it("next publication skips topics that still wait for approval (J.1)", () => {
    const now = new Date("2030-01-01T00:00:00Z");
    const items = [
      item({
        id: "pending",
        topicApproval: "pending",
        scheduledPublishAt: new Date("2030-01-03T09:00:00Z"),
      }),
      item({
        id: "ok",
        topicApproval: "approved",
        scheduledPublishAt: new Date("2030-01-08T09:00:00Z"),
      }),
    ];
    expect(nextPublication(items, now)).toMatchObject({ itemId: "ok" });
    expect(nextPublication(items.slice(0, 1), now)).toBeNull();
  });
});

describe("keyword bank filters and sorting", () => {
  const rows = [
    kw("a", 100, { intent: "informational", cpc: "1.20", keywordDifficulty: 50 }),
    kw("b", null, { intent: "commercial", role: "secondary", cpc: null, keywordDifficulty: 10 }),
    kw("c", 900, {
      intent: "informational",
      skipReason: "poza ofertą",
      cpc: "0.40",
      keywordDifficulty: null,
    }),
  ];
  it("parses only known values", () => {
    expect(parseBankQuery({ role: "skip", intent: "x", plan: "yes", sort: "cpc" })).toEqual({
      q: null,
      role: "skip",
      intent: null,
      plan: "yes",
      sort: "cpc",
      dir: "desc",
    });
    expect(parseBankQuery({ sort: "nope", dir: "asc" })).toMatchObject({ sort: null, dir: null });
    expect(parseBankQuery({ q: "  piec   gazowy " }).q).toBe("piec gazowy");
    expect(parseBankQuery({ q: "   " }).q).toBeNull();
  });
  it("filters by phrase: every word, any order, without diacritics", () => {
    const bank = [kw("przegląd pieca gazowego", 590), kw("awaria pieca", 140)];
    const f = (q) => filterBank(bank, { q }, new Set()).map((r) => r.keyword);
    expect(f("gazowego przeglad")).toEqual(["przegląd pieca gazowego"]);
    expect(f("PIECA")).toEqual(["przegląd pieca gazowego", "awaria pieca"]);
    expect(f("kocioł")).toEqual([]);
  });
  it("filters by role (skipped count as skip), intent and plan", () => {
    const ours = new Set([queryKey("a")]);
    const f = (q) =>
      filterBank(rows, { role: null, intent: null, plan: null, ...q }, ours).map((r) => r.keyword);
    expect(f({ role: "skip" })).toEqual(["c"]);
    expect(f({ role: "primary" })).toEqual(["a"]);
    expect(f({ intent: "informational" })).toEqual(["a", "c"]);
    expect(f({ plan: "yes" })).toEqual(["a"]);
    expect(f({ plan: "no" })).toEqual(["b", "c"]);
  });
  it("sorts one column with empty values last", () => {
    const s = (sort, dir) => sortBank(rows, { sort, dir }).map((r) => r.keyword);
    expect(s("volume", "desc")).toEqual(["c", "a", "b"]);
    expect(s("volume", "asc")).toEqual(["a", "c", "b"]);
    expect(s("kd", "asc")).toEqual(["b", "a", "c"]);
    expect(s("cpc", "desc")).toEqual(["a", "c", "b"]);
    expect(s(null, null)).toEqual(["a", "b", "c"]);
  });
  it("sorts difficulty 0 with the empty ones (no estimate)", () => {
    const list = [
      { keyword: "x", keywordDifficulty: 0 },
      { keyword: "y", keywordDifficulty: 12 },
      { keyword: "z", keywordDifficulty: null },
    ];
    const s = (dir) => sortBank(list, { sort: "kd", dir }).map((r) => r.keyword);
    expect(s("asc")).toEqual(["y", "x", "z"]);
    expect(s("desc")).toEqual(["y", "x", "z"]);
  });
});
