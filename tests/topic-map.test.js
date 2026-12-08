import { describe, expect, it } from "vitest";
import { buildTopicMap, clusterMoneyPage, topicState } from "@/lib/planning/topic-map.js";
import { moneyPageRows } from "@/lib/planning/runs.js";

describe("topicState", () => {
  it("prefers the article's stage, else the calendar's", () => {
    expect(topicState("scheduled", null)).toBe("planned");
    expect(topicState("reserve", null)).toBe("reserve");
    expect(topicState("scheduled", null, "pending")).toBe("pending");
    expect(topicState("reserve", null, "pending")).toBe("pending");
    expect(topicState("handed_off", "writing", "approved")).toBe("writing");
    expect(topicState("handed_off", "writing")).toBe("writing");
    expect(topicState("handed_off", "in_review")).toBe("review");
    expect(topicState("handed_off", "publishing")).toBe("approved");
    expect(topicState("handed_off", "published")).toBe("published");
    expect(topicState("handed_off", "failed")).toBe("writing");
  });
});

describe("clusterMoneyPage", () => {
  const titles = new Map([["https://a.pl/serwis-piecow", "Serwis pieców"]]);
  it("uses the page the planner named for one of the cluster's phrases", () => {
    expect(
      clusterMoneyPage({
        words: ["x"],
        keyKeys: new Set(["k1"]),
        phrases: [{ queryKey: "k1", moneyPage: "https://a.pl/cennik" }],
        moneyPages: [],
        titles,
      }),
    ).toEqual({ url: "https://a.pl/cennik", title: null });
  });
  it("else matches money pages by word stems, and never guesses", () => {
    const args = {
      keyKeys: new Set(),
      phrases: [],
      moneyPages: ["https://a.pl/serwis-piecow/"],
      titles,
    };
    expect(clusterMoneyPage({ ...args, words: ["serwis pieca gazowego"] })).toEqual({
      url: "https://a.pl/serwis-piecow/",
      title: "Serwis pieców",
    });
    expect(clusterMoneyPage({ ...args, words: ["kredyt hipoteczny"] })).toBeNull();
  });
});

describe("buildTopicMap", () => {
  it("groups phrases and topics, counts demand and gaps, biggest cluster first", () => {
    const map = buildTopicMap({
      clusters: [
        { id: "c1", name: "mały", pillarKeyword: "a", pillarQueryKey: "a" },
        { id: "c2", name: "duży", pillarKeyword: "b", pillarQueryKey: "b" },
      ],
      keywords: [
        { id: 1, clusterId: "c1", keyword: "a", queryKey: "a", searchVolume: 10, role: "primary" },
        { id: 2, clusterId: "c2", keyword: "b", queryKey: "b", searchVolume: 500, role: "primary" },
        {
          id: 3,
          clusterId: "c2",
          keyword: "b2",
          queryKey: "b2",
          searchVolume: 50,
          role: "primary",
        },
        {
          id: 4,
          clusterId: "c2",
          keyword: "b3",
          queryKey: "b3",
          searchVolume: 900,
          role: "skip",
          skipReason: "zakupowa",
        },
        { id: 5, clusterId: null, keyword: "z", queryKey: "z", searchVolume: 5, role: "support" },
      ],
      items: [
        {
          id: "i1",
          clusterId: "c2",
          status: "scheduled",
          primaryQueryKey: "b",
          primaryKeyword: "b",
          job: { suggested_title: "B" },
        },
        {
          id: "i2",
          clusterId: "c2",
          status: "handed_off",
          primaryQueryKey: "x",
          primaryKeyword: "x",
          customerTitle: "Mój",
          articleStatus: "published",
        },
      ],
    });
    expect(map.map((c) => c.name)).toEqual(["duży", "mały", null]);
    expect(map[0]).toMatchObject({ totalVolume: 550, pillarVolume: 500, gaps: 1 });
    expect(map[0].topics.map((t) => [t.title, t.state])).toEqual([
      ["Mój", "published"],
      ["B", "planned"],
    ]);
    expect(map[0].keywords.find((k) => k.keyword === "b3").gap).toBe(false);
    expect(map[1].gaps).toBe(1);
    expect(map[2].moneyPage).toBeNull();
  });
});

describe("moneyPageRows", () => {
  it("keeps pages on the site's host, volume from the fetched data, one per query", () => {
    const rows = moneyPageRows(
      {
        money_page_opportunities: [
          {
            keyword: "Serwis Cena",
            search_volume: 999,
            money_page: "https://www.firma.pl/oferta",
            note: " n ",
          },
          { keyword: "serwis cena", search_volume: 1, money_page: "https://firma.pl/inna" },
          { keyword: "obca", search_volume: 5, money_page: "https://obca.pl/" },
          { keyword: "zła", money_page: "javascript:alert(1)" },
        ],
      },
      {
        site: { url: "https://firma.pl" },
        byFold: new Map([["serwis cena", { search_volume: 40 }]]),
      },
    );
    expect(rows).toEqual([
      {
        keyword: "Serwis Cena",
        queryKey: expect.any(String),
        searchVolume: 40,
        moneyPage: "https://www.firma.pl/oferta",
        note: "n",
      },
    ]);
  });
});
