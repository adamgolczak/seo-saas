// "Artykuł z Twoich materiałów" (D78, D79) against the database: material →
// topic suggestions (planner material mode + DataForSEO per phrase, stored
// step by step) → pick → calendar item → manual planner reusing the bought
// data → writer with the material and its links → fact check.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  apiCalls,
  articleChecks,
  articles,
  articleVersions,
  calendarItems,
  customerMaterials,
  priceBook,
  researchPacks,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import {
  createMaterial,
  discardMaterial,
  failMaterial,
  pickTopic,
  retryMaterial,
  suggestTopics,
} from "@/lib/planning/material.js";
import { runPlan, startManualRun } from "@/lib/planning/runs.js";
import { listCalendar } from "@/lib/planning/calendar.js";
import { LIMITS } from "@/lib/limits.js";
import { handOffItem } from "@/lib/articles/handoff.js";
import { factCheckArticle, writeArticle } from "@/lib/articles/writer.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import {
  fakePlanner,
  fakeResearch,
  fakeSerp,
  plannedSite,
  validPlan,
} from "../helpers/planning.js";
import { fakeAnthropic, GOV, goodArticle } from "../helpers/writer.js";

beforeEach(async () => {
  await resetDb();
  const price = (item, unit, usdPerUnit) => ({
    provider: "anthropic",
    item,
    unit,
    usdPerUnit,
    validFrom: "2026-01-01",
    sourceUrl: "https://example.test/pricing",
  });
  await getDb()
    .insert(priceBook)
    .values([
      price("claude-haiku-5-5", "input_token", "0.0000001"),
      price("claude-haiku-5-5", "output_token", "0.0000005"),
      price("claude-sonnet-5-5", "input_token", "0.000002"),
      price("claude-sonnet-5-5", "output_token", "0.00001"),
    ]);
});
afterAll(closeDb);

const db = () => getDb();
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];
const TEXT = `Kazanie o przeglądzie pieca gazowego. ${"Punkt pierwszy i przykład z życia. ".repeat(20)}`;

const TOPICS = {
  topics: [
    {
      primary_keyword: "przegląd pieca gazowego",
      title: "Przegląd pieca gazowego: o czym mówiliśmy?",
      angle: "Pierwsza część kazania.",
      target_word_count: 1100,
      clash: null,
    },
    {
      primary_keyword: "awaria pieca gazowego",
      title: "Awaria pieca gazowego: co robić?",
      angle: "Przykład z drugiej części.",
      target_word_count: 900,
      clash: null,
    },
    {
      primary_keyword: "fraza bez danych",
      title: "Fraza bez danych: test",
      angle: "Zakończenie.",
      target_word_count: 700,
      clash: null,
    },
  ],
};

async function newMaterial(over = {}) {
  const ctx = await plannedSite();
  const material = await createMaterial({
    siteId: ctx.site.id,
    userId: ctx.user.id,
    text: TEXT,
    notes: "Dla nowych osób.",
    links: [{ url: `${ctx.site.url}/nagrania/kazanie-1`, description: "nagranie kazania" }],
    ...over,
  });
  return { ...ctx, material };
}

describe("creating a material", () => {
  it("stores it with clean links and caps the suggestions per day", async () => {
    const { site, user, material } = await newMaterial();
    expect(material).toMatchObject({
      status: "suggesting",
      sourceMode: "mixed",
      notes: "Dla nowych osób.",
      links: [{ url: `${site.url}/nagrania/kazanie-1`, description: "nagranie kazania" }],
    });
    await expect(
      createMaterial({
        siteId: site.id,
        userId: user.id,
        text: TEXT,
        links: [{ url: "https://youtube.com/watch?v=1", description: "film" }],
      }),
    ).rejects.toMatchObject({ code: "link_not_own_site" });
    await expect(
      createMaterial({ siteId: site.id, userId: user.id, text: "za krótko" }),
    ).rejects.toMatchObject({ code: "material_short" });
    for (let i = 1; i < LIMITS.materialsPerDay; i += 1) {
      await createMaterial({ siteId: site.id, userId: user.id, text: TEXT });
    }
    await expect(
      createMaterial({ siteId: site.id, userId: user.id, text: TEXT }),
    ).rejects.toMatchObject({ code: "too_many_today" });
  });
});

describe("suggesting topics", () => {
  it("asks the planner once, buys each phrase once, even across a failed try", async () => {
    const { site, material } = await newMaterial();
    const planner = fakePlanner((input) => {
      expect(input.mode).toBe("material");
      expect(input.material).toEqual({ text: material.text, notes: "Dla nowych osób." });
      expect(input.keyword_data).toBeUndefined();
      return TOPICS;
    });
    const ok = fakeResearch();
    let n = 0;
    const flaky = async (args) => {
      n += 1;
      if (n === 2) throw Object.assign(new Error("DataForSEO timeout"), { code: "timeout" });
      return ok.research(args);
    };
    await expect(suggestTopics(material.id, { sdk: planner.sdk, research: flaky })).rejects.toThrow(
      "timeout",
    );
    let row = await reload(customerMaterials, material.id);
    expect(row.status).toBe("suggesting");
    expect(row.suggestions[0].research).toBeTruthy();
    expect(row.suggestions[1].research).toBeUndefined();

    expect(await suggestTopics(material.id, { sdk: planner.sdk, research: flaky })).toEqual({
      topics: 3,
    });
    expect(planner.sent).toHaveLength(1);
    expect(ok.calls.map((c) => c.seed)).toEqual([
      "przegląd pieca gazowego",
      "awaria pieca gazowego",
      "fraza bez danych",
    ]);
    expect(ok.calls[0].limit).toBe(50);
    row = await reload(customerMaterials, material.id);
    expect(row.status).toBe("ready");
    // One "topics ready" event (F3) for the e-mail, written with the status.
    const events = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(events.filter((e) => e.code === "material_ready")).toEqual([
      expect.objectContaining({ params: { materialId: material.id, topics: 3 } }),
    ]);
    expect(row.suggestions.map((s) => [s.search_volume, s.keyword_difficulty])).toEqual([
      [590, 18],
      [140, 12],
      [null, null],
    ]);
    const [call] = await db().select().from(apiCalls).where(eq(apiCalls.siteId, site.id));
    expect(call).toMatchObject({ purpose: "material_topics", customerId: site.customerId });
    expect(await suggestTopics(material.id, { sdk: planner.sdk, research: flaky })).toEqual({
      skipped: "ready",
    });
  });

  it("asks once more with the problems, then fails; retry is capped", async () => {
    const { site, material } = await newMaterial();
    const planner = fakePlanner(() => ({ topics: [{ primary_keyword: "modlitwa", title: "X" }] }));
    await expect(suggestTopics(material.id, { sdk: planner.sdk })).rejects.toMatchObject({
      code: "bad_topics",
      permanent: true,
    });
    expect(planner.sent).toHaveLength(2);
    expect(planner.sent[1].messages.at(-1).content).toContain("2 to 8 word search phrase");
    await failMaterial(material.id, "bad_topics");
    expect((await reload(customerMaterials, material.id)).status).toBe("failed");

    for (let i = 0; i < 2; i += 1) {
      await retryMaterial({ siteId: site.id, materialId: material.id });
      await failMaterial(material.id, "again");
    }
    await expect(retryMaterial({ siteId: site.id, materialId: material.id })).rejects.toMatchObject(
      { code: "too_many_retries" },
    );
    await discardMaterial({ siteId: site.id, materialId: material.id });
    // "Usuń" erases what the customer gave us (F15); the row stays for costs.
    expect(await reload(customerMaterials, material.id)).toMatchObject({
      status: "discarded",
      text: "",
      notes: null,
      links: [],
    });
  });
});

async function readyMaterial(over) {
  const ctx = await newMaterial(over);
  const planner = fakePlanner(() => TOPICS);
  await suggestTopics(ctx.material.id, { sdk: planner.sdk, research: fakeResearch().research });
  return ctx;
}

describe("picking a topic", () => {
  it("puts it on the calendar once and the manual planner reuses the bought data", async () => {
    const { site, user, material } = await readyMaterial();
    const item = await pickTopic({
      siteId: site.id,
      materialId: material.id,
      index: "0",
      userId: user.id,
    });
    expect(item).toMatchObject({
      origin: "customer",
      customerTitle: "Przegląd pieca gazowego: o czym mówiliśmy?",
      customerKeyword: "przegląd pieca gazowego",
      notes: "Dla nowych osób.",
      sourceMode: "mixed",
      status: "scheduled",
    });
    const used = await reload(customerMaterials, material.id);
    expect(used).toMatchObject({ status: "used", calendarItemId: item.id });
    expect(used.pick).toMatchObject({ index: 0, target_word_count: 1100 });
    await expect(
      pickTopic({ siteId: site.id, materialId: material.id, index: "1", userId: user.id }),
    ).rejects.toMatchObject({ code: "material_gone" });
    const cal = await listCalendar(site.id);
    expect(cal.scheduled.find((i) => i.id === item.id).fromMaterial).toBe(true);

    const run = await startManualRun({ siteId: site.id, itemId: item.id, userId: user.id });
    const research = async () => {
      throw new Error("must not buy the data again");
    };
    const planner = fakePlanner((input) => {
      expect(input.mode).toBe("manual");
      expect(input.manual).toEqual({
        title: "Przegląd pieca gazowego: o czym mówiliśmy?",
        keyword: "przegląd pieca gazowego",
        notes: "Pierwsza część kazania.\n\nDla nowych osób.",
        target_word_count: 1100,
      });
      expect(input.keyword_data[0].keyword).toBe("przegląd pieca gazowego");
      return validPlan(input, ["przegląd pieca gazowego"], { title: input.manual.title });
    });
    expect(
      (await runPlan(run.id, { sdk: planner.sdk, research, serp: fakeSerp().serp })).status,
    ).toBe("ok");
    expect((await reload(calendarItems, item.id)).job.suggested_title).toBe(
      "Przegląd pieca gazowego: o czym mówiliśmy?",
    );
  });

  it("an own title after a failed suggestion run works too", async () => {
    const { site, user, material } = await newMaterial({ sourceMode: "only_mine" });
    await failMaterial(material.id, "bad_topics");
    const item = await pickTopic({
      siteId: site.id,
      materialId: material.id,
      index: null,
      title: "Mój tytuł z kazania",
      userId: user.id,
    });
    expect(item).toMatchObject({ customerTitle: "Mój tytuł z kazania", sourceMode: "only_mine" });
  });
});

describe("writing from material", () => {
  const DAY = 24 * 60 * 60 * 1000;

  /** A material item handed off and researched (one source), ready to write. */
  async function materialArticle() {
    const ctx = await plannedSite();
    await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
    const link = `${ctx.site.url}/nagrania/kazanie-1`;
    const [it] = await db()
      .insert(calendarItems)
      .values({
        siteId: ctx.site.id,
        customerId: ctx.site.customerId,
        origin: "customer",
        customerTitle: "Przegląd pieca: kiedy i jak go zrobić?",
        primaryKeyword: "przegląd pieca",
        primaryQueryKey: "przeglad pieca",
        job: { id: "x", primary_keyword: "przegląd pieca", suggested_title: "Przegląd pieca" },
        status: "scheduled",
        scheduledPublishAt: new Date(Date.now() + 2 * DAY),
        writeStartAt: new Date(Date.now() - 0.1 * DAY),
      })
      .returning();
    await db()
      .insert(customerMaterials)
      .values({
        siteId: ctx.site.id,
        customerId: ctx.site.customerId,
        text: TEXT,
        links: [{ url: link, description: "nagranie kazania" }],
        status: "used",
        calendarItemId: it.id,
      });
    await handOffItem(it.id, { send: async () => {} });
    const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
    const [pack] = await db()
      .insert(researchPacks)
      .values({
        articleId: a.id,
        sourceMode: "mixed",
        serpNotes: "Notes.",
        sources: [{ id: "s1", url: GOV, title: "Przeglądy", summary: "S.", key_facts: ["F."] }],
        serpRaw: { top: [], pages: [], source_meta: [], rejected: [], dropped: [] },
      })
      .returning();
    await db()
      .update(articles)
      .set({ status: "writing", researchPackId: pack.id })
      .where(eq(articles.id, a.id));
    return { ...ctx, article: await reload(articles, a.id), link };
  }

  const linked = (link) => {
    const a = goodArticle();
    a.body_markdown = a.body_markdown.replace(
      "Regularny przegląd to spokój na całą zimę.",
      `Regularny przegląd to spokój na całą zimę. Posłuchaj [nagrania kazania](${link}).`,
    );
    return a;
  };

  it("gives the writer the material, links it first, and retries when a link is missing", async () => {
    const { article, link } = await materialArticle();
    const writer = fakeAnthropic((params, n) => (n === 1 ? goodArticle() : linked(link)));
    const sent = [];
    const send = async (queue, data) => sent.push({ queue, ...data });

    const first = await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(first).toMatchObject({ outcome: "retry", cause: "lint" });
    expect(first.failures).toEqual([`material link missing (link it once): ${link}`]);
    const input = JSON.parse(writer.sent[0].params.messages[0].content);
    expect(input.material).toEqual({
      text: TEXT,
      links: [{ url: link, description: "nagranie kazania" }],
      only_material: false,
    });
    expect(input.internal_link_targets[0]).toEqual({
      url: link,
      title: "nagranie kazania",
      topic: null,
    });
    const [v1] = await db()
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.articleId, article.id));
    const [check] = await db()
      .select()
      .from(articleChecks)
      .where(eq(articleChecks.articleVersionId, v1.id));
    expect(check.failures).toContain(`material link missing (link it once): ${link}`);

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    const retryInput = JSON.parse(writer.sent[1].params.messages[0].content);
    expect(retryInput.material.links[0].url).toBe(link);

    // The fact checker gets the material as a source without a URL.
    const versions = await db()
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.articleId, article.id));
    const v2 = versions.find((v) => v.id !== v1.id);
    const checker = fakeAnthropic(() => ({ claims: [], red_flags: [], style_notes: [] }));
    await factCheckArticle(article.id, v2.id, { sdk: checker.sdk, send });
    const factInput = JSON.parse(checker.sent[0].params.messages[0].content);
    expect(factInput.sources.at(-1)).toMatchObject({
      id: "material",
      url: null,
      title: "Materiał klienta",
      text: TEXT,
    });
  });
});
