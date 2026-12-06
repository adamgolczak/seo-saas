// ⌘K search (step 6d): ILIKE on the site's own rows, top 8 per group.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { calendarItems, keywords } from "@/db/schema/index.js";
import { queryKey } from "@/lib/gates.js";
import { searchSite } from "@/lib/search.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

const DAY = 24 * 60 * 60 * 1000;

beforeEach(resetDb);
afterAll(closeDb);

function topic(site, keyword, over = {}) {
  return {
    siteId: site.id,
    customerId: site.customerId,
    origin: "planner",
    primaryKeyword: keyword,
    primaryQueryKey: queryKey(keyword),
    status: "reserve",
    ...over,
  };
}

const phrase = (site, keyword, over = {}) => ({
  siteId: site.id,
  keyword,
  queryKey: queryKey(keyword),
  ...over,
});

describe("searchSite", () => {
  it("finds articles, open topics and bank phrases of one site only", async () => {
    const db = getDb();
    const { site, article } = await reviewArticle();
    const other = await plannedSite();
    const now = Date.now();
    await db.insert(calendarItems).values([
      topic(site, "wymiana pieca gazowego", {
        customerTitle: "Ile kosztuje wymiana pieca?",
        status: "scheduled",
        writeStartAt: new Date(now + 5 * DAY),
        scheduledPublishAt: new Date(now + 6 * DAY),
      }),
      topic(site, "piec kondensacyjny czy tradycyjny"),
      topic(site, "awaria pieca", { status: "skipped", skipReason: "skipped" }),
      topic(other.site, "przegląd pieca w poznaniu"),
    ]);
    await db
      .insert(keywords)
      .values([
        phrase(site, "przegląd pieca gazowego", { searchVolume: 590 }),
        phrase(site, "cena przeglądu pieca", { searchVolume: 900 }),
        phrase(site, "hydraulik poznań", { searchVolume: 50, skipReason: "poza ofertą" }),
        phrase(other.site, "przegląd pieca olejowego", { searchVolume: 10 }),
      ]);

    // No diacritics, any case, words in any order.
    const r = await searchSite(site.id, "PIECA przeglad");
    expect(r.articles.map((a) => a.id)).toEqual([article.id]);
    expect(r.articles[0]).toMatchObject({
      title: "Przegląd pieca: kiedy i jak go zrobić?",
      tab: "review",
    });
    expect(r.topics).toEqual([]);
    expect(r.keywords.map((k) => k.keyword)).toEqual([
      "cena przeglądu pieca",
      "przegląd pieca gazowego",
    ]);
    // Starting with the query beats volume.
    const first = await searchSite(site.id, "przeglad pieca");
    expect(first.keywords.map((k) => k.keyword)).toEqual([
      "przegląd pieca gazowego",
      "cena przeglądu pieca",
    ]);

    // Topics by their title or phrase; skipped ones and other sites' never.
    const p = await searchSite(site.id, "pieca");
    expect(p.topics.map((t) => t.title)).toEqual(["Ile kosztuje wymiana pieca?"]);
    const k = await searchSite(site.id, "kondensacyjny");
    expect(k.topics).toMatchObject([{ title: "piec kondensacyjny czy tradycyjny", reserve: true }]);

    const s = await searchSite(site.id, "hydraulik");
    expect(s.keywords).toMatchObject([{ keyword: "hydraulik poznań", volume: 50, skipped: true }]);
    expect((await searchSite(site.id, "olejowego")).keywords).toEqual([]);
  });

  it("treats LIKE wildcards as text and keeps each group to 8", async () => {
    const db = getDb();
    const { site } = await plannedSite();
    await db
      .insert(keywords)
      .values(Array.from({ length: 12 }, (_, i) => phrase(site, `piec ${i}`, { searchVolume: i })));
    expect((await searchSite(site.id, "%")).keywords).toEqual([]);
    expect((await searchSite(site.id, "_")).keywords).toEqual([]);
    const r = await searchSite(site.id, "piec");
    expect(r.keywords).toHaveLength(8);
    expect(r.keywords[0].keyword).toBe("piec 11");
    expect(await searchSite(site.id, "   ")).toEqual({ articles: [], topics: [], keywords: [] });
  });
});
