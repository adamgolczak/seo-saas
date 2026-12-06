// DataForSEO client and response parsing: logged before the call, priced from
// the reported cost, permanent vs retryable errors, the planner's data shape.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { apiCalls } from "@/db/schema/index.js";
import { DataForSeoError, dfsLive } from "@/lib/dataforseo/client.js";
import { ideaRow, parseSerp, relatedToSeed, researchSeed } from "@/lib/dataforseo/research.js";
import { MarketError, marketFromBrief, serpCityCode } from "@/lib/dataforseo/market.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";

beforeEach(resetDb);
afterAll(closeDb);

function fakeFetch(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    const a = typeof answers === "function" ? answers(url) : answers.shift();
    return { status: a.http ?? 200, json: async () => a.body };
  };
  return { fetchImpl, calls };
}

const ok = (result, cost = 0.0241) => ({
  body: { status_code: 20000, cost, tasks: [{ id: "t1", status_code: 20000, cost, result }] },
});

describe("dfsLive", () => {
  it("logs the call with DataForSEO's reported cost", async () => {
    const { fetchImpl, calls } = fakeFetch([ok([{ items: [] }])]);
    await dfsLive(
      "dataforseo_labs/google/keyword_ideas/live",
      { keywords: ["x"] },
      { purpose: "keyword_data", costScope: "internal" },
      { fetchImpl },
    );
    expect(calls[0].url).toBe("https://dfs.test/v3/dataforseo_labs/google/keyword_ideas/live");
    expect(calls[0].body).toEqual([{ keywords: ["x"] }]);
    expect(calls[0].init.headers.authorization).toBe(
      `Basic ${Buffer.from("test-login:test-password").toString("base64")}`,
    );
    const [row] = await getDb().select().from(apiCalls);
    expect(row).toMatchObject({ provider: "dataforseo", outcome: "ok", providerRequestId: "t1" });
    expect(Number(row.costUsd)).toBeCloseTo(0.0241, 6);
  });

  it("no search results is an empty answer, not an error", async () => {
    const { fetchImpl } = fakeFetch([
      { body: { status_code: 20000, tasks: [{ status_code: 40102, cost: 0 }] } },
    ]);
    expect(
      await dfsLive("serp/google/organic/live/advanced", {}, { purpose: "serp" }, { fetchImpl }),
    ).toEqual([]);
  });

  it("marks balance and auth errors permanent, server errors retryable", async () => {
    for (const [code, permanent] of [
      [40210, true],
      [40104, true],
      [40501, true],
      [50000, false],
      [40202, false],
    ]) {
      const { fetchImpl } = fakeFetch([
        { body: { status_code: 20000, tasks: [{ status_code: code, status_message: "x" }] } },
      ]);
      const err = await dfsLive("p", {}, { purpose: "serp" }, { fetchImpl }).catch((e) => e);
      expect(err).toBeInstanceOf(DataForSeoError);
      expect([code, err.permanent]).toEqual([code, permanent]);
    }
    const rows = await getDb().select().from(apiCalls).where(eq(apiCalls.outcome, "error"));
    expect(rows).toHaveLength(5);
  });
});

describe("parsing", () => {
  it("maps a Labs item to the planner's keyword_data row, nulls kept", () => {
    expect(
      ideaRow({
        keyword: "przegląd pieca",
        keyword_info: { search_volume: 590, cpc: 1.2, competition: 0.3, competition_level: "LOW" },
        keyword_properties: { keyword_difficulty: 18 },
        search_intent_info: { main_intent: "informational", foreign_intent: ["commercial"] },
      }),
    ).toEqual({
      keyword: "przegląd pieca",
      search_volume: 590,
      ai_search_volume: null,
      keyword_difficulty: 18,
      cpc: 1.2,
      competition: "LOW",
      dfs_intent: "informational",
    });
    expect(ideaRow({ keyword: "x", keyword_info: { search_volume: null } })).toMatchObject({
      search_volume: null,
      keyword_difficulty: null,
      cpc: null,
    });
  });

  it("takes PAA questions and the organic top 10 from a SERP", () => {
    const out = parseSerp([
      {
        items: [
          {
            type: "people_also_ask",
            items: [
              { type: "people_also_ask_element", title: "Jak często?" },
              { title: "jak często?" },
            ],
          },
          { type: "organic", rank_group: 1, url: "https://a.pl/", domain: "a.pl", title: "A" },
          { type: "paid", url: "https://ad.pl" },
          { type: "organic", rank_group: 2, url: "https://b.pl/", domain: "b.pl", title: "B" },
        ],
      },
    ]);
    expect(out.paa).toEqual(["Jak często?"]);
    expect(out.top.map((t) => t.position)).toEqual([1, 2]);
  });

  const market = { locationCode: 2616, languageCode: "pl", serpLocationCode: 1011615 };
  const serpReply = () =>
    ok([{ items: [{ type: "people_also_ask", items: [{ title: "Q?" }] }] }], 0.002);
  const kw = (keyword, volume = 10) => ({ keyword, keyword_info: { search_volume: volume } });

  it("researchSeed: phrase matches (Poland, Polish, paid rows only) and one city SERP", async () => {
    const many = Array.from({ length: 12 }, (_, i) => kw(`piec gazowy ${i}`));
    const { fetchImpl, calls } = fakeFetch((url) =>
      url.includes("keyword_suggestions")
        ? ok([{ seed_keyword_data: kw("piec gazowy", 500), items: [...many, kw("PIEC GAZOWY 1")] }])
        : serpReply(),
    );
    const data = await researchSeed({
      seed: "piec gazowy",
      market,
      meta: { purpose: "x", costScope: "internal" },
      opts: { fetchImpl },
    });
    expect(calls).toHaveLength(2); // enough phrase matches: no keyword_ideas call
    expect(calls[0].url).toContain("dataforseo_labs/google/keyword_suggestions/live");
    expect(calls[0].body[0]).toEqual({
      keyword: "piec gazowy",
      location_code: 2616,
      language_code: "pl",
      limit: 100,
      include_seed_keyword: true,
      filters: [["keyword_info.search_volume", ">", 0]],
    });
    expect(calls[1].body[0]).toMatchObject({
      keyword: "piec gazowy",
      location_code: 1011615,
      depth: 10,
    });
    expect(data.keyword_data).toHaveLength(13); // the seed itself + 12, duplicates folded
    expect(data.keyword_data[0]).toMatchObject({ keyword: "piec gazowy", search_volume: 500 });
    expect(data.paa_questions).toEqual(["Q?"]);
    const rows = await getDb().select().from(apiCalls);
    expect(rows.map((r) => r.purpose).sort()).toEqual(["keyword_data", "serp"]);
  });

  it("researchSeed: too few phrase matches → keyword ideas, only rows on the seed's topic", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes("keyword_suggestions"))
        return ok([{ items: [kw("pierwsza wizyta w kościele")] }]);
      if (url.includes("keyword_ideas"))
        return ok([
          {
            items: [
              kw("okulista poznań", 900),
              kw("kościół poznań", 300),
              kw("pierwsza wizyta w kościele"),
              kw("wizyta duszpasterska"),
            ],
          },
        ]);
      return serpReply();
    });
    const data = await researchSeed({
      seed: "pierwsza wizyta w kościele Poznań",
      market,
      placeWords: ["Poznań"],
      meta: { purpose: "x", costScope: "internal" },
      opts: { fetchImpl },
    });
    expect(calls.map((c) => c.url.split("/v3/")[1])).toEqual([
      "dataforseo_labs/google/keyword_suggestions/live",
      "dataforseo_labs/google/keyword_ideas/live",
      "serp/google/organic/live/advanced",
    ]);
    expect(calls[1].body[0].keywords).toEqual(["pierwsza wizyta w kościele Poznań"]);
    expect(data.keyword_data.map((k) => k.keyword)).toEqual([
      "pierwsza wizyta w kościele",
      "kościół poznań",
      "wizyta duszpasterska",
    ]);
  });

  it("relatedToSeed: a shared city alone doesn't make a row relevant", () => {
    const rows = ["okulista poznań", "jak się modlić", "modlitwa za rodzinę"].map((keyword) => ({
      keyword,
    }));
    expect(relatedToSeed("jak się modlić Poznań", rows, ["Poznań"]).map((r) => r.keyword)).toEqual([
      "jak się modlić",
      "modlitwa za rodzinę",
    ]);
    expect(relatedToSeed("Poznań", rows, ["Poznań"])).toEqual([]);
  });
});

describe("market", () => {
  const f = (value) => ({ value });
  it("maps a Polish local brief to Poland + the city's SERP location", () => {
    expect(serpCityCode("Poznań")).toBe(1011615);
    expect(serpCityCode("Warszawa i okolice")).toBe(1011419);
    expect(serpCityCode("Nibylandia")).toBeNull();
    const m = marketFromBrief({
      search: { country: f("PL"), language: f("pl"), location: f("Kraków") },
      location: { scope: f("local") },
    });
    expect(m).toEqual({
      country: "PL",
      language: "pl",
      locationCode: 2616,
      languageCode: "pl",
      serpLocationCode: 1011367,
    });
    const national = marketFromBrief({
      search: { country: f("PL"), language: f("pl"), location: f("Kraków") },
      location: { scope: f("national") },
    });
    expect(national.serpLocationCode).toBe(2616);
  });
  it("refuses markets we have no data setup for", () => {
    expect(() => marketFromBrief({ search: { country: f("US"), language: f("en") } })).toThrow(
      MarketError,
    );
    expect(() => marketFromBrief({ search: { country: f("PL"), language: f("en") } })).toThrow(
      /unsupported_language/,
    );
  });
});
