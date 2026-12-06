// M6 presets with the database: the UBG load, verse lookups, customer edits
// with a verse UBG doesn't have, the review screen's verses and seasonal
// topics in the calendar.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { bibleBooks, bibleTranslations, calendarItems, sites } from "@/db/schema/index.js";
import { ensureBible } from "@/lib/bible/load.js";
import { lookupRefs } from "@/lib/bible/verses.js";
import { getReview, saveCustomerVersion } from "@/lib/articles/review.js";
import { fillFromReserve } from "@/lib/planning/calendar.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 86_400_000;

describe("UBG in Postgres", () => {
  it("is loaded once with 66 books and every verse; a second load is a no-op", async () => {
    const [t] = await db()
      .select()
      .from(bibleTranslations)
      .where(eq(bibleTranslations.code, "UBG"));
    expect(t).toMatchObject({
      name: "Uwspółcześniona Biblia Gdańska",
      licence: "CC BY-ND 4.0",
      sourceSha256: "62dfc2c1f697d98f131c9832648777c4a63773dc0194b07eae951965a65d72ae",
    });
    expect(t.creditLine).toBe(
      "Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei (wrotanadziei.org), licencja CC BY-ND 4.0, źródło: eBible.org.",
    );
    expect(t.loadedAt).toBeInstanceOf(Date);
    const books = await db().select().from(bibleBooks);
    expect(books).toHaveLength(66);
    expect(books.every((b) => b.abbrevSource === "ubg")).toBe(true);
    const { rows } = await db().execute(sql`SELECT count(*)::int AS n FROM bible_verses`);
    expect(rows[0].n).toBe(31102);
    expect(await ensureBible(db())).toEqual({ loaded: false, verses: 0 });
  });

  it("looks up verses and ranges; refuses what UBG doesn't have", async () => {
    const { verses, missing } = await lookupRefs(db(), [
      "John.3.16",
      "Php.4.13",
      "Rom.8.38-9.2",
      "Ps.151.1",
      "Ps.119.1-20",
      "Jude.1.26",
      "Flp 4,13",
    ]);
    expect(verses.get("Php.4.13")).toEqual({
      text: "Wszystko mogę w Chrystusie, który mnie umacnia.",
      refPl: "Flp 4,13",
      count: 1,
    });
    expect(verses.get("Rom.8.38-9.2")).toMatchObject({ refPl: "Rz 8,38–9,2", count: 4 });
    expect(missing).toEqual(["Ps.151.1", "Ps.119.1-20", "Jude.1.26", "Flp 4,13"]);
  });
});

describe("verses in the customer's text (D22)", () => {
  it("a verse UBG doesn't have blocks like a broken placeholder; the review shows filled verses", async () => {
    const { site, article, version, user } = await reviewArticle();
    const { version: v2, broken } = await saveCustomerVersion({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      changes: { bodyMarkdown: `${version.bodyMarkdown}\n\nJak mówi {{verse:Ps.151.1}}.` },
      userId: user.id,
    });
    expect(v2.gateStatus).toBe("blocked");
    expect(broken).toEqual([
      "verse not found in the Bible text: {{verse:Ps.151.1}}; use a reference that exists",
    ]);

    const { version: v3 } = await saveCustomerVersion({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: v2.id,
      changes: { bodyMarkdown: `${version.bodyMarkdown}\n\nJak mówi {{verse:Php.4.13}}.` },
      userId: user.id,
    });
    expect(v3.gateStatus).toBe("passed");
    const data = await getReview(site.id, article.id);
    expect(data.verses.get("Php.4.13").refPl).toBe("Flp 4,13");
    expect(data.versesMissing).toEqual([]);
    expect(data.credit).toContain("Uwspółcześniona Biblia Gdańska");
  });
});

describe("seasonal topics in the calendar (D105)", () => {
  async function seasonal(site, name, publishBefore) {
    const [row] = await db()
      .insert(calendarItems)
      .values({
        siteId: site.id,
        customerId: site.customerId,
        origin: "planner",
        primaryKeyword: name,
        primaryQueryKey: queryKey(name),
        job: { id: name, primary_keyword: name, publish_before: publishBefore },
        status: "reserve",
      })
      .returning();
    return row;
  }
  const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);

  it("dates a feast topic within 3 weeks before it, and skips one whose feast is over", async () => {
    const { site } = await plannedSite();
    const [s] = await db()
      .update(sites)
      .set({ industryCode: "church", publishDays: [1, 2, 3, 4, 5, 6, 7] })
      .where(eq(sites.id, site.id))
      .returning();
    const now = new Date();
    const feast = ymd(now.getTime() + 25 * DAY);
    const soon = await seasonal(s, "znaczenie święta", feast);
    const past = await seasonal(s, "minione święto", ymd(now.getTime() - 2 * DAY));
    await db().transaction((tx) => fillFromReserve(tx, s, now));

    const [a] = await db().select().from(calendarItems).where(eq(calendarItems.id, soon.id));
    expect(a.status).toBe("scheduled");
    const feastAt = new Date(`${feast}T00:00:00Z`).getTime();
    expect(a.scheduledPublishAt.getTime()).toBeLessThan(feastAt);
    expect(a.scheduledPublishAt.getTime()).toBeGreaterThan(feastAt - 22 * DAY);
    // The latest free day before the feast, not the first free one.
    expect(ymd(a.scheduledPublishAt.getTime())).toBe(ymd(feastAt - DAY));

    const [b] = await db().select().from(calendarItems).where(eq(calendarItems.id, past.id));
    expect(b).toMatchObject({ status: "skipped", skipReason: "season_passed" });
  });
});
