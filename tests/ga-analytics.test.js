// Analityka read side (L.2): daily sums, weeks, periods, sparklines,
// landing-page attribution, the imported key event filter, link grouping,
// bot cities, article filters and Search Console rows per article; the
// whole-site scope (step 18, D181).
import { describe, expect, it } from "vitest";
import {
  actionCounts,
  actionKind,
  byDay,
  changePct,
  cityTable,
  clickedLinks,
  countedBySource,
  countedKeyEvents,
  dailyLine,
  keyEventsByPath,
  keyEventTable,
  landingTotals,
  oursTotals,
  pageTitles,
  pickPeriod,
  pickScope,
  sitePageItems,
  sourceLabel,
  sourceTable,
  sparkWeeks,
  weeklyBars,
  weeklyChannels,
  ymd,
} from "@/lib/google/ga-analytics.js";
import { filterArticles, sortArticles } from "@/lib/google/ga-articles.js";
import { articleSearch } from "@/lib/google/weeks.js";

const rows = (list) => list.map(([pagePath, day, views]) => ({ pagePath, day, views, users: 1 }));

describe("periods", () => {
  it("28 days, 3 months, and Od startu only after 90 days", () => {
    const through = "2026-12-08";
    expect(pickPeriod(undefined, { sinceDate: "2026-11-01", through })).toMatchObject({
      key: "28",
      cur: "last28",
      prev: "prev28",
      start: "2026-11-11",
      prevStart: "2026-10-14",
      prevEnd: "2026-11-10",
      allowAll: false,
    });
    expect(pickPeriod("all", { sinceDate: "2026-11-01", through }).key).toBe("28");
    expect(pickPeriod("90", { sinceDate: null, through })).toMatchObject({
      cur: "last90",
      start: "2026-09-10",
    });
    expect(pickPeriod("all", { sinceDate: "2026-09-01", through })).toMatchObject({
      key: "all",
      cur: "since",
      prev: null,
      start: "2026-09-01",
      allowAll: true,
    });
  });

  it("changes need something to compare with", () => {
    expect(changePct(150, 100)).toBe(50);
    expect(changePct(5, 0)).toBeNull();
    expect(changePct(5, null)).toBeNull();
  });

  it("dates from the driver as strings or Dates", () => {
    expect(ymd("2026-12-08")).toBe("2026-12-08");
    expect(ymd(new Date("2026-12-08T10:00:00Z"))).toBe("2026-12-08");
    expect(ymd("Tue Dec 08 2026")).toBeNull();
  });
});

describe("daily store sums", () => {
  const days = byDay(
    rows([
      ["/a", "2026-11-30", 3],
      ["/b", "2026-11-30", 2],
      ["/a", "2026-12-01", 4],
      ["/a", "2026-12-07", 10],
      ["/a", "2026-12-08", 1],
      ["/a", "2026-11-10", 7],
    ]),
  );

  it("adds articles up per day", () => {
    expect(days.get("2026-11-30").views).toBe(5);
    expect(days.get("2026-12-01").views).toBe(4);
  });

  it("the 28-day line pairs each day with the same day 28 days before", () => {
    const line = dailyLine(days, "2026-12-08");
    expect(line).toHaveLength(28);
    expect(line[0].day).toBe("2026-11-11");
    expect(line.at(-1)).toEqual({ day: "2026-12-08", views: 1, prev: 7, weekend: false });
    expect(line.find((d) => d.day === "2026-12-06").weekend).toBe(true);
  });

  it("weeks run Monday to Sunday; the running week is partial", () => {
    const weeks = weeklyBars(days, "2026-12-01", "2026-12-08");
    expect(weeks).toEqual([
      { weekStart: "2026-11-30", views: 9, days: 7, partial: false },
      { weekStart: "2026-12-07", views: 11, days: 2, partial: true },
    ]);
  });

  it("a channel week that starts before the data does is partial (F3)", () => {
    const weeks = weeklyChannels(days, "2026-12-01", "2026-12-13");
    expect(weeks.map((w) => [w.weekStart, w.partial])).toEqual([
      ["2026-11-30", true],
      ["2026-12-07", false],
    ]);
  });

  it("sparklines use complete weeks only", () => {
    const spark = sparkWeeks(days, "2026-12-08", 2);
    expect(spark).toEqual([0, 9]);
  });
});

describe("Konwersje", () => {
  it("counts key events by the landing page and skips imported ones", () => {
    const site = [
      { dims: ["generate_lead", "/kontakt", "google"], values: [28] },
      { dims: ["purchase", "(not set)", "(unassigned imported)"], values: [115] },
    ];
    const landing = [
      { dims: ["/porady/piec", "generate_lead"], values: [6] },
      { dims: ["/porady/dach", "generate_lead"], values: [3] },
    ];
    const table = keyEventTable(site, landing);
    expect(table).toEqual([
      { name: "generate_lead", ours: 9, site: 28, counted: true },
      { name: "purchase", ours: 0, site: 115, counted: false },
    ]);
    const counted = new Set(table.filter((e) => e.counted).map((e) => e.name));
    expect(
      keyEventsByPath([...landing, { dims: ["/porady/piec", "purchase"], values: [2] }], counted),
    ).toEqual(
      new Map([
        ["/porady/piec", 6],
        ["/porady/dach", 3],
      ]),
    );
  });

  it("groups actions by the clicked link", () => {
    expect(actionKind("click", "tel:+48 600 100 200")).toBe("phone");
    expect(actionKind("click", "mailto:biuro@example.pl")).toBe("email");
    expect(actionKind("click", "https://www.google.com/maps/place/x")).toBe("maps");
    expect(actionKind("click", "https://maps.app.goo.gl/abc")).toBe("maps");
    expect(actionKind("click", "https://www.facebook.com/firma")).toBe("social");
    expect(actionKind("click", "https://docs.google.com/forms/d/x")).toBe("signup");
    expect(actionKind("click", "https://calendly.com/x")).toBe("signup");
    expect(actionKind("click", "https://wa.me/48600")).toBe("message");
    expect(actionKind("click", "https://czystepowietrze.gov.pl/")).toBe("outbound");
    expect(actionKind("file_download", "https://x.pl/cennik.pdf")).toBe("file");
    expect(actionKind("form_start", "")).toBe("form");
  });

  it("adds actions per article; outbound links are not actions", () => {
    const a = actionCounts([
      { dims: ["/a", "click", "tel:1"], values: [3] },
      { dims: ["/a", "click", "https://gov.pl"], values: [9] },
      { dims: ["/b", "form_start", ""], values: [2] },
    ]);
    expect(a.total).toBe(5);
    expect(a.byKind).toEqual({ phone: 3, form: 2 });
    expect(a.byPath.get("/a")).toEqual({ total: 3, byKind: { phone: 3 } });
    expect(clickedLinks([{ dims: ["/a", "click", "https://gov.pl"], values: [9] }])).toEqual([
      { url: "https://gov.pl", kind: "outbound", clicks: 9 },
    ]);
  });
});

describe("readers and sources", () => {
  it("leaves bot cities out and names Polish places in Polish", () => {
    const t = cityTable([
      { dims: ["Poznan", "Greater Poland Voivodeship", "PL"], values: [60, 6000] },
      { dims: ["Boardman", "Oregon", "US"], values: [40, 10] },
      { dims: ["Kashgar", "Xinjiang", "CN"], values: [5, 0] },
      { dims: ["(not set)", "(not set)", "PL"], values: [10, 300] },
      { dims: ["Warsaw", "Masovian Voivodeship", "PL"], values: [30, 2000] },
    ]);
    expect(t.total).toBe(100);
    expect(t.cities.map((c) => c.city)).toEqual(["Poznań", "Warszawa"]);
    expect(t.topRegion).toEqual({ region: "wielkopolskie", users: 60 });
  });

  it("sums sources over articles with the change and key events", () => {
    const now = [
      { dims: ["/a", "google", "Organic Search"], values: [10, 8, 800] },
      { dims: ["/b", "google", "Organic Search"], values: [5, 4, 400] },
      { dims: ["/a", "chatgpt.com", "AI Assistant"], values: [2, 2, 300] },
    ];
    const prev = [{ dims: ["/a", "google", "Organic Search"], values: [10, 8, 800] }];
    const landing = [{ dims: ["/a", "google", "Organic Search"], values: [9, 2] }];
    expect(sourceTable(now, prev, landing)).toEqual([
      {
        source: "google",
        channel: "search",
        views: 15,
        users: 12,
        seconds: 1200,
        prevViews: 10,
        keyEvents: 2,
      },
      {
        source: "chatgpt.com",
        channel: "ai",
        views: 2,
        users: 2,
        seconds: 300,
        prevViews: 0,
        keyEvents: 0,
      },
    ]);
  });

  it("reads the stored ours report", () => {
    expect(oursTotals([{ dims: [], values: [100, 80, 8000, 90, 3, 30] }])).toEqual({
      views: 100,
      users: 80,
      engagementSeconds: 8000,
      sessions: 90,
      keyEvents: 3,
      scrolledUsers: 30,
    });
  });
});

describe("Artykuły list", () => {
  const list = [
    {
      id: 1,
      title: "Ile kosztuje pompa ciepła",
      keyword: "pompa",
      groupId: "g1",
      views: 40,
      change: -20,
      conversions: 0,
      position: 4.2,
    },
    {
      id: 2,
      title: "Serwis pieca",
      keyword: null,
      groupId: "g2",
      views: 90,
      change: 10,
      conversions: 2,
      position: null,
    },
    {
      id: 3,
      title: "Dotacja",
      keyword: "czyste powietrze",
      groupId: "g1",
      views: 10,
      change: null,
      conversions: 1,
      position: 11,
    },
  ];

  it("filters by words (Polish letters ignored), group and kind", () => {
    expect(filterArticles(list, { q: "pompa CIEPLA" }).map((a) => a.id)).toEqual([1]);
    expect(filterArticles(list, { q: "powietrze" }).map((a) => a.id)).toEqual([3]);
    expect(filterArticles(list, { group: "g1" }).map((a) => a.id)).toEqual([1, 3]);
    expect(filterArticles(list, { only: "losing" }).map((a) => a.id)).toEqual([1]);
    expect(filterArticles(list, { only: "conversions" }).map((a) => a.id)).toEqual([2, 3]);
  });

  it("sorts with empty values last; best position first", () => {
    expect(sortArticles(list, "views").map((a) => a.id)).toEqual([2, 1, 3]);
    expect(sortArticles(list, "change", "asc").map((a) => a.id)).toEqual([1, 2, 3]);
    expect(sortArticles(list, "position").map((a) => a.id)).toEqual([1, 3, 2]);
  });
});

describe("Search Console per article", () => {
  it("keeps our pages with phrases, variants added together", () => {
    const pathOf = (url) => (url?.includes("/pompa") ? "/pompa" : null);
    const out = articleSearch(
      {
        pages: [
          { keys: ["https://x.pl/pompa/"], clicks: 10, impressions: 100, position: 4 },
          { keys: ["https://x.pl/pompa"], clicks: 2, impressions: 100, position: 6 },
          { keys: ["https://x.pl/inne"], clicks: 50, impressions: 500, position: 2 },
        ],
        prevPages: [{ keys: ["https://x.pl/pompa/"], clicks: 3, impressions: 50, position: 8 }],
        queryPages: [
          {
            keys: ["pompa ciepła", "https://x.pl/pompa/"],
            clicks: 9,
            impressions: 80,
            position: 4,
          },
          { keys: ["pompa ciepła", "https://x.pl/pompa"], clicks: 1, impressions: 20, position: 9 },
          { keys: ["cena pompy", "https://x.pl/pompa/"], clicks: 2, impressions: 100, position: 5 },
          { keys: ["inne", "https://x.pl/inne"], clicks: 50, impressions: 500, position: 2 },
        ],
      },
      pathOf,
    );
    expect(Object.keys(out)).toEqual(["/pompa"]);
    expect(out["/pompa"]).toEqual({
      clicks: 12,
      impressions: 200,
      position: 5,
      prevPosition: 8,
      queries: [
        { query: "pompa ciepła", clicks: 10, impressions: 100, position: 5 },
        { query: "cena pompy", clicks: 2, impressions: 100, position: 5 },
      ],
    });
  });
});

describe("whole-site scope (D181)", () => {
  it("the whole site before the first article; after it the choice, else the whole site", () => {
    expect(pickScope("ours", 0)).toBe("site");
    expect(pickScope(null, 0)).toBe("site");
    expect(pickScope("ours", 3)).toBe("ours");
    expect(pickScope("site", 3)).toBe("site");
    expect(pickScope(null, 3)).toBe("site");
    expect(pickScope("nonsense", 3)).toBe("site");
  });

  it("page titles: the most viewed one, without the site's name most titles end with", () => {
    const titles = pageTitles([
      { dims: ["/", "Lifehouse – Kościół w Poznaniu"], values: [90] },
      { dims: ["/oferta", "Oferta – Lifehouse"], values: [40] },
      { dims: ["/oferta", "Oferta | stara"], values: [3] },
      { dims: ["/kontakt", "Kontakt – Lifehouse"], values: [20] },
      { dims: ["/o-nas", "O nas – Lifehouse"], values: [10] },
      { dims: ["/x", "(not set)"], values: [5] },
    ]);
    expect(titles.get("/oferta")).toBe("Oferta");
    expect(titles.get("/kontakt")).toBe("Kontakt");
    expect(titles.get("/")).toBe("Lifehouse – Kościół w Poznaniu");
    expect(titles.has("/x")).toBe(false);
    // One title with a dash is not "the site's name".
    expect(pageTitles([{ dims: ["/a", "Pompa – jak działa"], values: [1] }]).get("/a")).toBe(
      "Pompa – jak działa",
    );
  });

  it("site pages: our article when the path is one, else a page with its address", () => {
    const article = { id: "a1", key: "/porady/pompa", title: "Pompa", publishDay: "2026-11-01" };
    const items = sitePageItems(
      { url: "https://firma.pl" },
      [article],
      ["/porady/pompa", "/oferta", "/oferta", "/bez-tytulu"],
      new Map([["/oferta", "Oferta"]]),
    );
    expect([...items.keys()]).toEqual(["/porady/pompa", "/oferta", "/bez-tytulu"]);
    expect(items.get("/porady/pompa")).toBe(article);
    expect(items.get("/oferta")).toEqual({
      id: "/oferta",
      key: "/oferta",
      title: "Oferta",
      url: "https://firma.pl/oferta",
      isPage: true,
      publishDay: null,
    });
    expect(items.get("/bez-tytulu").title).toBe("/bez-tytulu");
  });

  it("site key events leave imported ones out; landing totals read in order", () => {
    expect(
      countedKeyEvents([
        { dims: ["generate_lead", "/kontakt", "google"], values: [7] },
        { dims: ["generate_lead", "/", "(direct)"], values: [2] },
        { dims: ["purchase", "(not set)", "(unassigned imported)"], values: [40] },
      ]),
    ).toBe(9);
    expect(countedKeyEvents(undefined)).toBe(0);
    expect(landingTotals([{ dims: [], values: [100, 70, 180, 4] }])).toEqual({
      landingSessions: 100,
      landingEngaged: 70,
      landingViews: 180,
      landingKeyEvents: 4,
    });
    expect(landingTotals(null).landingSessions).toBe(0);
  });

  it("imported key events (landing page (not set)) stay uncounted; sources count only real ones", () => {
    const site = [
      { dims: ["purchase", "(not set)", "(unassigned imported)"], values: [32] },
      { dims: ["purchase", "(not set)", "(not set)"], values: [83] },
      { dims: ["generate_lead", "/kontakt", "google"], values: [13] },
      { dims: ["generate_lead", "/", "(direct)"], values: [12] },
    ];
    const landing = [
      { dims: ["/(not set)", "purchase"], values: [115] },
      { dims: ["/", "generate_lead"], values: [25] },
    ];
    expect(keyEventTable(site, landing)).toEqual([
      { name: "generate_lead", ours: 25, site: 25, counted: true },
      { name: "purchase", ours: 0, site: 115, counted: false },
    ]);
    expect([...countedBySource(site)]).toEqual([
      ["google", 13],
      ["(direct)", 12],
    ]);
    const items = sitePageItems({ url: "https://firma.pl" }, [], ["/(not set)", "/"], null);
    expect([...items.keys()]).toEqual(["/"]);
  });
});

describe("sourceLabel (F13)", () => {
  it("names known sources and trims hosts", () => {
    expect(sourceLabel("google")).toBe("Google");
    expect(sourceLabel("duckduckgo")).toBe("DuckDuckGo");
    expect(sourceLabel("l.instagram.com")).toBe("Instagram");
    expect(sourceLabel("m.facebook.com")).toBe("Facebook");
    expect(sourceLabel("chatgpt.com")).toBe("ChatGPT");
    expect(sourceLabel("www.forum.example.pl")).toBe("forum.example.pl");
    expect(sourceLabel("(direct)")).toBe("(direct)");
  });
});
