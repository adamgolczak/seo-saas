// Article pipeline, writing: content-writer via the Batch API or directly
// (D33), mechanical fixes and the lint gate, D70 recovery, the fact check
// and the topic swap.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, asc, eq, sql } from "drizzle-orm";
import {
  apiCalls,
  articleChecks,
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  calendarItems,
  imageSearches,
  keywordClusters,
  media,
  priceBook,
  providerBatches,
  researchPacks,
  siteEvents,
  sites,
  wpTerms,
} from "@/db/schema/index.js";
import { handOffItem } from "@/lib/articles/handoff.js";
import {
  acceptBatchResult,
  factCheckArticle,
  REPAIR_INSTRUCTION,
  writeArticle,
} from "@/lib/articles/writer.js";
import { pollBatches } from "@/lib/ai/batch.js";
import { imageArticle, passWithoutImage } from "@/lib/articles/image.js";
import { failedArticles, qualityStats } from "@/lib/articles/stats.js";
import { listSiteArticles } from "@/lib/articles/review.js";
import { EDIT_INSTRUCTION } from "@/lib/articles/edits.js";
import { approveTopic, listCalendar } from "@/lib/planning/calendar.js";
import { waitingBySite } from "@/lib/waiting.js";
import { emailForEvent } from "@/lib/notify/events.js";
import { markStaleApiCalls } from "@/lib/costs.js";
import { QUEUES } from "@/jobs/queues.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { plannedSite } from "../helpers/planning.js";
import { fakeAnthropic, fakePixabay, GOV, goodArticle, pixabayHit } from "../helpers/writer.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 24 * 60 * 60 * 1000;
const now = new Date();

function fakeSend() {
  const sent = [];
  return { sent, send: async (queue, data, opts) => sent.push({ queue, ...data, opts }) };
}

async function activeSite() {
  const ctx = await plannedSite();
  await db().update(sites).set({ status: "active" }).where(eq(sites.id, ctx.site.id));
  const [site] = await db().select().from(sites).where(eq(sites.id, ctx.site.id));
  return { ...ctx, site };
}

async function item(site, name, { writeIn = -0.1, publishIn = 3, ...values } = {}) {
  const [row] = await db()
    .insert(calendarItems)
    .values({
      siteId: site.id,
      customerId: site.customerId,
      origin: "planner",
      primaryKeyword: name,
      primaryQueryKey: queryKey(name),
      job: { id: "x", primary_keyword: name, suggested_title: `${name}: poradnik` },
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + publishIn * DAY),
      writeStartAt: new Date(now.getTime() + writeIn * DAY),
      ...values,
    })
    .returning();
  return row;
}

const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

/** An article after research: `writing`, with a one-source pack. */
async function writingArticle(site, values = {}) {
  const it = await item(site, "przegląd pieca", values);
  await handOffItem(it.id, { send: fakeSend().send });
  const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
  const [pack] = await db()
    .insert(researchPacks)
    .values({
      articleId: a.id,
      sourceMode: "mixed",
      serpNotes: "Top results explain the yearly check.",
      sources: [
        {
          id: "s1",
          url: GOV,
          title: "Przeglądy",
          summary: "Obowiązek przeglądu.",
          key_facts: ["Przegląd instalacji gazowej trzeba robić raz w roku."],
        },
      ],
      serpRaw: {
        top: [],
        pages: [
          {
            page_id: "p1",
            origin: "serp",
            url: GOV,
            title: "Przeglądy",
            text: "Przegląd instalacji gazowej trzeba robić co najmniej raz w roku.",
          },
        ],
        source_meta: [
          { id: "s1", page_id: "p1", origin: "serp", publication: "gov.pl", year: 2025 },
        ],
        rejected: [],
        dropped: [],
      },
    })
    .returning();
  await db()
    .update(articles)
    .set({ status: "writing", researchPackId: pack.id })
    .where(eq(articles.id, a.id));
  return { article: await reload(articles, a.id), item: it };
}

const runsOf = (articleId) =>
  db()
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.articleId, articleId))
    .orderBy(asc(articleRuns.createdAt));
const versionsOf = (articleId) =>
  db()
    .select()
    .from(articleVersions)
    .where(eq(articleVersions.articleId, articleId))
    .orderBy(asc(articleVersions.versionNo));
const checksOf = (versionId, kind) =>
  db()
    .select()
    .from(articleChecks)
    .where(and(eq(articleChecks.articleVersionId, versionId), eq(articleChecks.kind, kind)));

const passingCheck = () =>
  fakeAnthropic(() => ({
    claims: [{ id: "c1", claim: "Przegląd robi się raz w roku.", verdict: "supported" }],
    red_flags: [],
    style_notes: [{ section: "Wstęp", note: "Można krócej." }],
  }));

describe("writing through the Batch API", () => {
  it("submits, waits, collects the result, lints, fact-checks and hands the article to review", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 6 });
    const writer = fakeAnthropic(() => goodArticle());
    const { sent, send } = fakeSend();
    // The rows drizzle/0011_batch_prices.sql seeds (tests empty price_book).
    const priced = (unit, usd) => ({
      provider: "anthropic",
      item: "claude-sonnet-5-5:batch",
      unit,
      usdPerUnit: usd,
      validFrom: "2026-11-01",
      sourceUrl: "https://platform.claude.com/docs/en/about-claude/pricing",
    });
    await db()
      .insert(priceBook)
      .values([priced("input_token", "0.000001"), priced("output_token", "0.000005")]);

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      submitted: "batch",
    });
    const [run] = await runsOf(article.id);
    expect(run).toMatchObject({ kind: "write", status: "running", model: "claude-sonnet-5-5" });
    const call = await reload(apiCalls, run.apiCallId);
    expect(call).toMatchObject({
      outcome: "pending",
      purpose: "write",
      batchCustomId: `ar-${run.id}`,
      customerId: site.customerId,
      articleId: article.id,
    });
    expect(call.providerBatchId).toBeTruthy();

    // What the writer got: the skill files, medium effort (D159), the frozen inputs.
    const { params } = writer.sent[0];
    expect(params.output_config).toEqual({ effort: "medium" });
    expect(params.system).toContain("# Content writer");
    const input = JSON.parse(params.messages[0].content);
    expect(input.job.primary_keyword).toBe("przegląd pieca");
    expect(input.research.sources.map((s) => s.url)).toEqual([GOV]);
    expect(input.internal_link_targets).toEqual([]);
    expect(input.site_terms).toEqual({ categories: [], tags: [] });
    expect(input.revision).toBeNull();
    expect((await reload(articles, article.id)).internalLinkTargets).toEqual([]);

    // A batch request stays pending past the 1-hour sweep.
    await db()
      .update(apiCalls)
      .set({ occurredAt: sql`now() - interval '2 hours'` })
      .where(eq(apiCalls.id, call.id));
    await markStaleApiCalls();
    expect((await reload(apiCalls, call.id)).outcome).toBe("pending");

    // In flight: nothing is sent twice, nothing is collected yet.
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toEqual({
      skipped: "in_batch",
    });
    const onResult = (out) => acceptBatchResult(out, { send });
    expect(await pollBatches({ sdk: writer.sdk, onResult })).toBe(0);
    writer.endAll();
    expect(await pollBatches({ sdk: writer.sdk, onResult })).toBe(1);
    expect(await pollBatches({ sdk: writer.sdk, onResult })).toBe(0);
    expect(writer.sent).toHaveLength(1);

    const [batch] = await db().select().from(providerBatches);
    expect(batch.status).toBe("ended");
    const settled = await reload(apiCalls, call.id);
    expect(settled.outcome).toBe("ok");
    // 15,000 in x $1/MTok + 8,000 out x $5/MTok (batch prices).
    expect(Number(settled.costUsd)).toBeCloseTo(0.055, 6);

    const [v] = await versionsOf(article.id);
    expect(v).toMatchObject({
      origin: "ai_draft",
      title: "Przegląd pieca: kiedy i jak go zrobić?",
      gateStatus: "pending",
      newCategoryName: "Porady",
      newTagNames: ["piec", "przegląd"],
    });
    const [lint] = await checksOf(v.id, "lint");
    expect(lint).toMatchObject({ ok: true, blocking: false });
    expect(sent).toEqual([
      {
        queue: QUEUES.ARTICLE_FACT_CHECK,
        articleId: article.id,
        versionId: v.id,
        opts: { singletonKey: v.id },
      },
    ]);

    const checker = passingCheck();
    expect(await factCheckArticle(article.id, v.id, { sdk: checker.sdk, send })).toEqual({
      outcome: "fact_check_passed",
      versionId: v.id,
    });
    expect(sent.at(-1)).toEqual({
      queue: QUEUES.ARTICLE_IMAGE,
      articleId: article.id,
      versionId: v.id,
      opts: { singletonKey: v.id },
    });
    expect((await reload(articles, article.id)).status).toBe("writing");
    const factInput = JSON.parse(checker.sent[0].params.messages[0].content);
    expect(checker.sent[0].params.model).toBe("claude-haiku-5-5");
    expect(factInput.sources[0]).toMatchObject({ id: "s1", url: GOV, publication: "gov.pl" });
    expect(factInput.sources[0].text).toContain("raz w roku");
    expect(factInput.article.title).toBe(v.title);

    // The featured image, then the customer's review.
    const pixabay = await fakePixabay();
    expect(await imageArticle(article.id, v.id, { fetchImpl: pixabay.fetchImpl })).toMatchObject({
      outcome: "in_review",
      versionId: v.id,
    });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "in_review", currentVersionId: v.id });
    expect(a.approvalDueAt.getTime()).toBe(a.publishAt.getTime());
    expect((await reload(articleVersions, v.id)).gateStatus).toBe("passed");
    const [fact] = await checksOf(v.id, "fact_check");
    expect(fact).toMatchObject({ ok: true, blocking: false, warnings: ["Wstęp: Można krócej."] });

    // Dziennik pracy (D67)
    const evs = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(evs.map((e) => e.code)).toEqual(["article_ready"]);
    expect(evs[0]).toMatchObject({ articleId: article.id });
    expect(evs[0].params).toEqual({
      title: v.title,
      manual: false,
      dueAt: a.publishAt.toISOString(),
    });
  });

  it("resubmits an expired request from the stored input, then fails after three tries", async () => {
    const { site } = await activeSite();
    const { article, item: it } = await writingArticle(site, { publishIn: 6 });
    const writer = fakeAnthropic(() => goodArticle());
    const { sent, send } = fakeSend();
    const onResult = (out) => acceptBatchResult(out, { send });

    for (let i = 1; i <= 3; i += 1) {
      expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
        submitted: "batch",
      });
      writer.endAll(() => ({ type: "expired" }));
      await pollBatches({ sdk: writer.sdk, onResult });
    }
    expect(sent.filter((s) => s.queue === QUEUES.ARTICLE_WRITE)).toHaveLength(2);
    const calls = await db().select().from(apiCalls).where(eq(apiCalls.articleId, article.id));
    expect(calls.map((c) => c.outcome)).toEqual(["expired", "expired", "expired"]);
    // The same request every time.
    expect(new Set(writer.sent.map((s) => s.params.messages[0].content)).size).toBe(1);
    expect((await reload(articles, article.id)).status).toBe("failed");
    // An outage doesn't move topics.
    expect((await reload(calendarItems, it.id)).status).toBe("handed_off");
  });
});

describe("batch submit crash window (M5 review #14)", () => {
  it("an earlier submit whose batch was never recorded shows as unknown; the new one is linked", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 6 });
    const writer = fakeAnthropic(() => goodArticle());
    const { send } = fakeSend();
    // First try: the run exists, its create call went out, then the process died.
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      submitted: "batch",
    });
    const [run] = await runsOf(article.id);
    const [orphan] = await db()
      .insert(apiCalls)
      .values({
        customerId: site.customerId,
        siteId: site.id,
        articleId: article.id,
        provider: "anthropic",
        operation: "messages.batches.create",
        purpose: "write",
        costScope: "customer",
        batchCustomId: `ar-${run.id}`,
      })
      .returning();
    await db()
      .update(articleRuns)
      .set({ status: "queued", apiCallId: null })
      .where(eq(articleRuns.id, run.id));

    await writeArticle(article.id, { sdk: writer.sdk, send });
    const marked = await db().select().from(apiCalls).where(eq(apiCalls.id, orphan.id));
    expect(marked[0]).toMatchObject({ outcome: "unknown" });
    const linked = (await runsOf(article.id))[0];
    const [call] = await db().select().from(apiCalls).where(eq(apiCalls.id, linked.apiCallId));
    expect(call).toMatchObject({ outcome: "pending", batchCustomId: `ar-${run.id}` });
    expect(call.providerBatchId).not.toBeNull();
  });
});

describe("category guard (D141)", () => {
  it("sends the site's terms and keeps a small cluster out of a new category", async () => {
    const { site } = await activeSite();
    const [cluster] = await db()
      .insert(keywordClusters)
      .values({ siteId: site.id, name: "piece gazowe" })
      .returning();
    await db()
      .insert(wpTerms)
      .values([
        {
          siteId: site.id,
          taxonomy: "category",
          wpTermId: 1,
          name: "Bez kategorii",
          slug: "bez-kategorii",
          postCount: 9,
        },
        {
          siteId: site.id,
          taxonomy: "category",
          wpTermId: 7,
          name: "Instalacje gazowe",
          slug: "instalacje-gazowe",
          postCount: 4,
        },
        {
          siteId: site.id,
          taxonomy: "post_tag",
          wpTermId: 20,
          name: "piec",
          slug: "piec",
          postCount: 2,
        },
      ]);
    const { article } = await writingArticle(site, { publishIn: 2, clusterId: cluster.id });
    const writer = fakeAnthropic(() => goodArticle());
    await writeArticle(article.id, { sdk: writer.sdk, send: fakeSend().send });

    const input = JSON.parse(writer.sent[0].params.messages[0].content);
    expect(input.site_terms).toEqual({
      categories: [{ name: "Instalacje gazowe", posts: 4 }],
      tags: [{ name: "piec", posts: 2 }],
    });
    const [v] = await versionsOf(article.id);
    // "Porady" is new and the cluster has one article; the brief has no
    // default category, so the most used real category.
    expect(input.brief.publishing.default_category.value).toBeNull();
    expect(v).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
    expect(v).toMatchObject({ tagWpTermIds: [20], newTagNames: ["przegląd"] });
  });
});

describe("customer categories (D142)", () => {
  /** A cluster big enough for a new category (3 items), the site's categories with a description. */
  async function bigCluster({ strict }) {
    const { site } = await activeSite();
    await db().update(sites).set({ onlyOwnCategories: strict }).where(eq(sites.id, site.id));
    const [cluster] = await db()
      .insert(keywordClusters)
      .values({ siteId: site.id, name: "piece gazowe" })
      .returning();
    await db()
      .insert(wpTerms)
      .values([
        {
          siteId: site.id,
          taxonomy: "category",
          wpTermId: 7,
          name: "Instalacje gazowe",
          slug: "instalacje-gazowe",
          postCount: 4,
          description: "Piece, kotły i przeglądy.",
        },
        {
          siteId: site.id,
          taxonomy: "category",
          wpTermId: 8,
          name: "Kominki",
          slug: "kominki",
          postCount: 1,
          removedAt: new Date(),
        },
      ]);
    await item(site, "wymiana pieca", { clusterId: cluster.id, writeIn: 3, publishIn: 7 });
    await item(site, "piec kondensacyjny", { clusterId: cluster.id, writeIn: 5, publishIn: 9 });
    const { article } = await writingArticle(site, { publishIn: 2, clusterId: cluster.id });
    return { site, article };
  }

  it("strict: the writer is told, gets the descriptions, and no new AI category is kept", async () => {
    const { article } = await bigCluster({ strict: true });
    const writer = fakeAnthropic(() => goodArticle()); // proposes "Porady" (new)
    await writeArticle(article.id, { sdk: writer.sdk, send: fakeSend().send });
    const input = JSON.parse(writer.sent[0].params.messages[0].content);
    expect(input.site_terms).toEqual({
      categories: [
        { name: "Instalacje gazowe", posts: 4, description: "Piece, kotły i przeglądy." },
      ],
      tags: [],
      only_existing_categories: true,
    });
    const [v] = await versionsOf(article.id);
    expect(v).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
  });

  it("off: the same cluster keeps the new category (D141 unchanged)", async () => {
    const { article } = await bigCluster({ strict: false });
    const writer = fakeAnthropic(() => goodArticle());
    await writeArticle(article.id, { sdk: writer.sdk, send: fakeSend().send });
    const input = JSON.parse(writer.sent[0].params.messages[0].content);
    expect(input.site_terms.only_existing_categories).toBeUndefined();
    const [v] = await versionsOf(article.id);
    expect(v).toMatchObject({ categoryWpTermId: null, newCategoryName: "Porady" });
  });

  it("a category the customer deleted isn't re-created by the AI", async () => {
    const { article } = await bigCluster({ strict: false });
    const writer = fakeAnthropic(() => goodArticle({ category: "Kominki" }));
    await writeArticle(article.id, { sdk: writer.sdk, send: fakeSend().send });
    const [v] = await versionsOf(article.id);
    expect(v).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
  });
});

describe("lint gate and D70 recovery", () => {
  it("fixes em dashes in code (no retry); a real failure gets one retry with the failures", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const writer = fakeAnthropic((params, n) =>
      n === 1
        ? goodArticle({ title: "Przegląd pieca — kiedy i jak?", meta_description: "Za krótki." })
        : goodArticle(),
    );
    const { sent, send } = fakeSend();

    const first = await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(first).toMatchObject({ outcome: "retry", cause: "lint" });
    expect(first.failures).toEqual(["meta_description length 10 (120 to 160)"]);
    expect(writer.sent[0].via).toBe("stream");
    const [v1] = await versionsOf(article.id);
    expect(v1.title).toBe("Przegląd pieca – kiedy i jak?");
    expect(v1.gateStatus).toBe("blocked");
    const [lint1] = await checksOf(v1.id, "lint");
    expect(lint1.warnings).toContain("auto-fix em_dash x1");
    expect(sent.map((s) => s.queue)).toEqual([QUEUES.ARTICLE_WRITE]);
    const retryRun = (await runsOf(article.id))[1];
    expect(retryRun).toMatchObject({ kind: "lint_retry", status: "queued", baseVersionId: v1.id });
    expect(retryRun.input.mode).toBe("retry");

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    const msgs = writer.sent[1].params.messages;
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[1].content).toContain("Przegląd pieca – kiedy i jak?");
    expect(msgs[2].content).toContain("meta_description length 10");
    expect(msgs[2].content).not.toContain(REPAIR_INSTRUCTION);
    expect(writer.sent[1].params.output_config).toEqual({ effort: "medium" });
    const [, v2] = await versionsOf(article.id);
    expect(v2).toMatchObject({ origin: "ai_lint_retry", parentVersionId: v1.id });
    const calls = await db().select().from(apiCalls).where(eq(apiCalls.articleId, article.id));
    expect(calls.map((c) => c.purpose).sort()).toEqual(["lint_retry", "write"]);
  });

  it("after the retry and one targeted repair the topic swaps out (D70)", async () => {
    const { site } = await activeSite();
    const { article, item: it } = await writingArticle(site, { publishIn: 2 });
    const partner = await item(site, "wymiana pieca", {
      writeIn: 3,
      publishIn: 7,
      topicApproval: "approved",
    });
    const writer = fakeAnthropic(() => goodArticle({ meta_description: "Za krótki." }));
    const { send } = fakeSend();

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "retry",
    });
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "repair",
    });
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "swapped_out",
      reason: "lint",
      partnerId: partner.id,
    });
    expect(writer.sent).toHaveLength(3);
    expect(writer.sent[2].params.messages[2].content).toContain(EDIT_INSTRUCTION);

    expect((await reload(articles, article.id)).status).toBe("failed");
    const old = await reload(calendarItems, it.id);
    expect(old).toMatchObject({ status: "skipped", skipReason: "write_failed" });
    const p = await reload(calendarItems, partner.id);
    expect(p.status).toBe("scheduled");
    expect(p.scheduledPublishAt.getTime()).toBe(it.scheduledPublishAt.getTime());
    // The partner's write time has come: the next handoff writes it.
    expect(await handOffItem(partner.id, { send })).toMatchObject({ outcome: "handed_off" });

    const [copy] = await db()
      .select()
      .from(calendarItems)
      .where(and(eq(calendarItems.siteId, site.id), eq(calendarItems.status, "reserve")));
    expect(copy.primaryKeyword).toBe("przegląd pieca");
    expect(copy.job.write_failures).toBe(1);
    expect(copy.warnings.map((w) => w.code)).toEqual(["write_failed"]);
    const [log] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "article.swapped_out"));
    expect(log.data).toMatchObject({
      reason: "lint",
      written_instead: partner.id,
      reserve: copy.id,
    });
    const [ev] = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(ev).toMatchObject({ code: "article_swapped", articleId: article.id });
    expect(ev.params).toEqual({
      title: expect.any(String),
      duplicate: false,
      technical: false,
      written: expect.any(String),
      toReserve: true,
    });

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toEqual({
      skipped: "failed",
    });

    // /admin lists the failed article with why and what took its date (D131).
    const failed = (await failedArticles()).find((f) => f.id === article.id);
    expect(failed).toMatchObject({ check_kind: "lint", replaced_by: expect.any(String) });
    expect(failed.failures.length).toBeGreaterThan(0);

    // /admin statistics per rule (D70).
    const stats = await qualityStats({ days: 30 });
    expect(stats.rules).toEqual([{ rule: "meta_description", first: 1, later: 2 }]);
    expect(stats.swapped).toEqual({ lint: 1 });
    expect(stats.outcomes).toMatchObject({ failed: 1, researching: 1 });
  });

  it("no approved topic for the date: the customer is asked, approval fills it (D130)", async () => {
    const { site, user } = await activeSite();
    const { article, item: it } = await writingArticle(site, { publishIn: 2 });
    const waiting = await item(site, "wymiana pieca", {
      writeIn: 3,
      publishIn: 7,
      topicApproval: "pending",
    });
    const writer = fakeAnthropic(() => goodArticle({ meta_description: "Za krótki." }));
    const { send } = fakeSend();
    for (let i = 0; i < 3; i += 1) await writeArticle(article.id, { sdk: writer.sdk, send });
    expect((await reload(articles, article.id)).status).toBe("failed");

    const [ev] = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(ev.params.slot).toBe(it.scheduledPublishAt.toISOString());
    expect(
      emailForEvent({ ...ev, site_id: ev.siteId }, { name: "Firma", timezone: "Europe/Warsaw" }),
    ).toMatchObject({
      kind: "slot_needs_topic",
      path: `/app/sites/${site.id}/calendar`,
    });
    // Customers don't see an ended article (J.1); admins do.
    expect(
      Object.values(await listSiteArticles(site.id))
        .flat()
        .some((r) => r.id === article.id),
    ).toBe(false);
    const lists = await listSiteArticles(site.id, { withEnded: true });
    const row = Object.values(lists)
      .flat()
      .find((r) => r.id === article.id);
    expect(row.ended).toBe("needsTopic");

    // Kalendarz shows the empty date once; Przegląd and the sidebar count the topic (J.1).
    expect((await listCalendar(site.id)).vacant).toEqual([it.scheduledPublishAt]);
    expect((await waitingBySite(db(), [site.id]))[site.id]).toEqual({
      articles: 0,
      topics: 1,
      reserveTopics: 0,
      materials: 0,
      total: 1,
    });

    const { filled } = await approveTopic({ siteId: site.id, itemId: waiting.id, userId: user.id });
    expect(filled.getTime()).toBe(it.scheduledPublishAt.getTime());
    const moved = await reload(calendarItems, waiting.id);
    expect(moved).toMatchObject({ status: "scheduled", topicApproval: "approved" });
    expect(moved.scheduledPublishAt.getTime()).toBe(it.scheduledPublishAt.getTime());
    expect(await handOffItem(waiting.id, { send })).toMatchObject({ outcome: "handed_off" });
    expect((await listCalendar(site.id)).vacant).toEqual([]);
    expect((await waitingBySite(db(), [site.id]))[site.id].total).toBe(0);

    const after = Object.values(await listSiteArticles(site.id, { withEnded: true }))
      .flat()
      .find((r) => r.id === article.id);
    expect(after.ended).toBe("replaced");
  });

  it("a customer-moved topic doesn't jump into an empty date (D130)", async () => {
    const { site, user } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const waiting = await item(site, "wymiana pieca", {
      writeIn: 3,
      publishIn: 7,
      topicApproval: "pending",
      customerEditedAt: now,
    });
    const writer = fakeAnthropic(() => goodArticle({ meta_description: "Za krótki." }));
    const { send } = fakeSend();
    for (let i = 0; i < 3; i += 1) await writeArticle(article.id, { sdk: writer.sdk, send });
    const { filled } = await approveTopic({ siteId: site.id, itemId: waiting.id, userId: user.id });
    expect(filled).toBeNull();
    const kept = await reload(calendarItems, waiting.id);
    expect(kept.scheduledPublishAt.getTime()).toBe(waiting.scheduledPublishAt.getTime());
  });

  it("a reply that isn't JSON gets the retry with that failure", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const writer = fakeAnthropic((p, n) => (n === 1 ? "Oto artykuł: ..." : goodArticle()));
    const { send } = fakeSend();
    const res = await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(res).toMatchObject({ outcome: "retry" });
    expect(res.failures[0]).toMatch(/not one valid JSON object/);
    const [write] = await runsOf(article.id);
    expect(write).toMatchObject({ status: "failed", output: { raw: "Oto artykuł: ..." } });
    await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(writer.sent[1].params.messages[1].content).toBe("Oto artykuł: ...");
  });

  it("a duplicate rejection ends the article without putting the topic back", async () => {
    const { site } = await activeSite();
    const { article, item: it } = await writingArticle(site, { publishIn: 2 });
    const writer = fakeAnthropic(() => ({
      status: "rejected_duplicate",
      job_id: "x",
      duplicate_of: `${site.url}/blog/przeglad`,
    }));
    expect(
      await writeArticle(article.id, { sdk: writer.sdk, send: fakeSend().send }),
    ).toMatchObject({ outcome: "swapped_out", reason: "rejected_duplicate", reserveId: null });
    expect((await reload(articles, article.id)).status).toBe("rejected_duplicate");
    expect((await reload(calendarItems, it.id)).status).toBe("skipped");
    const [log] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "article.swapped_out"));
    expect(log.data.duplicate_of).toBe(`${site.url}/blog/przeglad`);
  });

  it("a topic that already failed once doesn't go back to reserve again", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, {
      publishIn: 2,
      job: { id: "x", primary_keyword: "przegląd pieca", write_failures: 1 },
    });
    const writer = fakeAnthropic(() => goodArticle({ meta_description: "Za krótki." }));
    const { send } = fakeSend();
    for (let i = 0; i < 2; i += 1) await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "swapped_out",
      reserveId: null,
    });
  });
});

describe("fact check", () => {
  it("red flags block the version and get one targeted repair", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const writer = fakeAnthropic(() => goodArticle());
    const { sent, send } = fakeSend();
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    const [v1] = await versionsOf(article.id);

    const checker = fakeAnthropic(() => ({
      claims: [{ id: "c1", section: "Ile trwa przegląd pieca?", claim: "Przegląd trwa godzinę." }],
      red_flags: [{ claim_id: "c1", code: "no_source", note: "Brak w źródłach." }],
      style_notes: [],
    }));
    expect(await factCheckArticle(article.id, v1.id, { sdk: checker.sdk, send })).toMatchObject({
      outcome: "repair",
      cause: "fact_check",
    });
    expect((await reload(articleVersions, v1.id)).gateStatus).toBe("blocked");
    const [fact] = await checksOf(v1.id, "fact_check");
    expect(fact).toMatchObject({ ok: false, blocking: true });
    expect(fact.failures[0]).toContain("Przegląd trwa godzinę.");
    expect((await reload(articles, article.id)).status).toBe("writing");
    expect(sent.at(-1).queue).toBe(QUEUES.ARTICLE_WRITE);

    // Running the same check again changes nothing (done).
    expect(await factCheckArticle(article.id, v1.id, { sdk: checker.sdk, send })).toEqual({
      skipped: "done",
    });

    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    const last = writer.sent[1].params.messages[2].content;
    expect(last).toContain("fact check no_source");
    expect(last).toContain(EDIT_INSTRUCTION);
    const repair = (await runsOf(article.id)).find((r) => r.kind === "lint_retry");
    expect(repair.input).toMatchObject({ mode: "repair", cause: "fact_check", edits: true });
  });

  it("a repair answered with edits changes only those passages, FAQ included (D134)", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const { send } = fakeSend();
    await writeArticle(article.id, { sdk: fakeAnthropic(() => goodArticle()).sdk, send });
    const [v1] = await versionsOf(article.id);
    const checker = fakeAnthropic(() => ({
      claims: [{ id: "c1", section: "Ile trwa przegląd pieca?", claim: "Przegląd trwa godzinę." }],
      red_flags: [{ claim_id: "c1", code: "no_source", note: "Brak w źródłach." }],
      style_notes: [],
    }));
    await factCheckArticle(article.id, v1.id, { sdk: checker.sdk, send });

    const editor = fakeAnthropic(() => ({
      edits: [
        { find: "Zwykle około godziny.", replace: "Czas zależy od stanu urządzenia." },
        { find: "Tego zdania nie ma.", replace: "" },
      ],
    }));
    expect(await writeArticle(article.id, { sdk: editor.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    const [, v2] = await versionsOf(article.id);
    expect(v2.bodyMarkdown).toContain("Czas zależy od stanu urządzenia. Dłużej trwa");
    expect(v2.bodyMarkdown).not.toContain("Zwykle około godziny.");
    expect(v2.faq[1].answer).toBe(
      "Czas zależy od stanu urządzenia. Dłużej trwa tylko wtedy, gdy serwisant znajdzie usterkę.",
    );
    // Everything else is the previous draft word for word.
    expect(v2.title).toBe(v1.title);
    expect(v2.metaDescription).toBe(v1.metaDescription);
    const [lint] = await checksOf(v2.id, "lint");
    expect(lint.warnings).toEqual(
      expect.arrayContaining(["repair edits applied 1/2", "repair edit 2 skipped: not_found"]),
    );
  });
});

describe("featured image", () => {
  /** An article whose version passed lint and the fact check (direct write). */
  async function checkedArticle(site, values = {}, reply = goodArticle()) {
    const { article } = await writingArticle(site, values);
    const { send } = fakeSend();
    await writeArticle(article.id, { sdk: fakeAnthropic(() => reply).sdk, send });
    const [v] = await versionsOf(article.id);
    await factCheckArticle(article.id, v.id, { sdk: passingCheck().sdk, send });
    return { article, version: v };
  }

  it("searches the writer's query, re-hosts the photo as WebP and caches the search", async () => {
    const { site } = await activeSite();
    const { article, version } = await checkedArticle(
      site,
      {},
      goodArticle({
        image: { pixabay_query: "gas boiler", alt_text: "Serwisant przy piecu gazowym" },
      }),
    );
    const pixabay = await fakePixabay();
    const out = await imageArticle(article.id, version.id, { fetchImpl: pixabay.fetchImpl });
    expect(out).toMatchObject({ outcome: "in_review" });

    const search = new URL(pixabay.searches()[0]);
    expect(Object.fromEntries(search.searchParams)).toMatchObject({
      key: "test-pixabay-key",
      q: "gas boiler",
      lang: "en",
      image_type: "photo",
      orientation: "horizontal",
      safesearch: "true",
    });
    expect(pixabay.calls[1]).toBe(pixabayHit(1).largeImageURL);

    const [m] = await db().select().from(media).where(eq(media.articleId, article.id));
    expect(m).toMatchObject({
      source: "pixabay",
      pixabayId: 1001,
      pixabayPageUrl: pixabayHit(1).pageURL,
      fileName: "serwisant-przy-piecu-gazowym.webp",
      altText: "Serwisant przy piecu gazowym",
      originalMime: "image/jpeg",
      width: 1400,
    });
    expect((await reload(articleVersions, version.id)).featuredMediaId).toBe(m.id);

    // Both calls are in the cost ledger, free, on the customer.
    const calls = await db().select().from(apiCalls).where(eq(apiCalls.provider, "pixabay"));
    expect(calls.map((c) => [c.operation, c.purpose, c.outcome, Number(c.costUsd)])).toEqual([
      ["api/search", "image", "ok", 0],
      ["image/download", "image", "ok", 0],
    ]);
    expect(calls[0].customerId).toBe(site.customerId);
    // The key never reaches the cache.
    const [cached] = await db().select().from(imageSearches);
    expect(JSON.stringify(cached)).not.toContain("test-pixabay-key");

    // The same search within 24 h is answered from the cache; a photo the
    // site already has is skipped.
    const second = await checkedArticle(site, { primaryQueryKey: "q2", publishIn: 2.5 });
    const p2 = await fakePixabay((q) => (q === "gas boiler" ? [pixabayHit(1), pixabayHit(2)] : []));
    await db().delete(imageSearches);
    await imageArticle(second.article.id, second.version.id, { fetchImpl: p2.fetchImpl });
    const [m2] = await db().select().from(media).where(eq(media.articleId, second.article.id));
    expect(m2.pixabayId).toBe(1002);
    const third = await checkedArticle(site, { primaryQueryKey: "q3", publishIn: 2 });
    const p3 = await fakePixabay(() => []);
    await imageArticle(third.article.id, third.version.id, { fetchImpl: p3.fetchImpl });
    // "gas boiler" comes from the cache; both its photos are used, so the
    // Polish keyword is tried before settling for a repeat.
    expect(p3.searches().map((u) => new URL(u).searchParams.get("q"))).toEqual(["przegląd pieca"]);
    // Every photo was used: a repeat beats no image.
    const [m3] = await db().select().from(media).where(eq(media.articleId, third.article.id));
    expect(m3.pixabayId).toBe(1001);
  });

  it("tries shorter queries, then the keyword in Polish; nothing found → review without an image", async () => {
    const { site } = await activeSite();
    const { article, version } = await checkedArticle(
      site,
      {},
      goodArticle({ image: { pixabay_query: "old gas boiler repair", alt_text: "Piec" } }),
    );
    const pixabay = await fakePixabay(() => []);
    expect(
      await imageArticle(article.id, version.id, { fetchImpl: pixabay.fetchImpl }),
    ).toMatchObject({ outcome: "in_review", mediaId: null });
    expect(pixabay.searches().map((u) => new URL(u).searchParams.get("q"))).toEqual([
      "old gas boiler repair",
      "old gas boiler",
      "old gas",
      "przegląd pieca",
    ]);
    expect((await reload(articles, article.id)).status).toBe("in_review");
    expect((await reload(articleVersions, version.id)).featuredMediaId).toBeNull();
    const [audit] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "article.no_image"));
    expect(audit.data).toMatchObject({ article: article.id, reason: "no_results" });
    expect((await qualityStats()).noImage).toEqual({ no_results: 1 });
  });

  it("a bad key fails for good; giving up sends the article to review without an image", async () => {
    const { site } = await activeSite();
    const { article, version } = await checkedArticle(site);
    const pixabay = await fakePixabay(undefined, {
      failSearch: { status: 400, text: "[ERROR 400] Invalid or missing API key" },
    });
    const err = await imageArticle(article.id, version.id, { fetchImpl: pixabay.fetchImpl }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ code: "http_400", permanent: true });
    const [call] = await db().select().from(apiCalls).where(eq(apiCalls.provider, "pixabay"));
    expect(call).toMatchObject({ outcome: "error", httpStatus: 400 });
    expect((await reload(articles, article.id)).status).toBe("writing");

    await passWithoutImage(article.id, version.id, "http_400: bad key");
    expect((await reload(articles, article.id)).status).toBe("in_review");
    expect((await qualityStats()).noImage).toEqual({ error: 1 });
  });

  it("never runs for a version without both passing gates", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site);
    const { send } = fakeSend();
    await writeArticle(article.id, { sdk: fakeAnthropic(() => goodArticle()).sdk, send });
    const [v] = await versionsOf(article.id);
    const pixabay = await fakePixabay();
    expect(await imageArticle(article.id, v.id, { fetchImpl: pixabay.fetchImpl })).toEqual({
      skipped: "gates",
    });
    expect(await passWithoutImage(article.id, v.id, "x")).toEqual({ skipped: "gates" });
    expect(pixabay.calls).toEqual([]);
    expect((await reload(articles, article.id)).status).toBe("writing");
  });
});

describe("church preset (M6)", () => {
  /** A church site: verse placeholders, manual approval, doctrinal check. */
  async function churchSite() {
    const { site } = await activeSite();
    await db()
      .update(sites)
      .set({
        industryCode: "church",
        presetVersePlaceholders: true,
        presetForceManualApproval: true,
        presetDoctrinalCheck: true,
      })
      .where(eq(sites.id, site.id));
    return reload(sites, site.id);
  }
  const withVerse = (ref) => {
    const a = goodArticle({ requires_manual_approval: true, verse_refs: [`{{verse:${ref}}}`] });
    return {
      ...a,
      body_markdown: a.body_markdown.replace(
        "Regularny przegląd to spokój na całą zimę.",
        `Regularny przegląd to spokój na całą zimę. Jak czytamy: {{verse:${ref}}}`,
      ),
    };
  };

  it("a verse UBG doesn't have is a lint failure with one retry; the fact check gets the verse text and the doctrine", async () => {
    const site = await churchSite();
    const { article } = await writingArticle(site, { publishIn: 1 });
    const writer = fakeAnthropic((params, n) => withVerse(n === 1 ? "Ps.151.1" : "John.3.16"));
    const { send } = fakeSend();

    const first = await writeArticle(article.id, { sdk: writer.sdk, send });
    expect(first).toMatchObject({ outcome: "retry", cause: "lint" });
    expect(first.failures).toEqual([
      "verse not found in the Bible text: {{verse:Ps.151.1}}; use a reference that exists",
    ]);
    expect(await writeArticle(article.id, { sdk: writer.sdk, send })).toMatchObject({
      outcome: "lint_passed",
    });
    expect(writer.sent[1].params.messages[2].content).toContain("{{verse:Ps.151.1}}");
    const [, v2] = await versionsOf(article.id);

    const checker = passingCheck();
    await factCheckArticle(article.id, v2.id, { sdk: checker.sdk, send });
    const params = checker.sent[0].params;
    const input = JSON.parse(params.messages[0].content);
    expect(input.verses).toEqual([
      {
        ref: "John.3.16",
        text: "Tak bowiem Bóg umiłował świat, że dał swego jednorodzonego Syna, aby każdy, kto w niego wierzy, nie zginął, ale miał życie wieczne. (J 3,16 UBG)",
      },
    ]);
    expect(input.doctrine).toMatchObject({ tradition: "unknown" });
    // Tradition unknown → the evangelical core comes along (D103).
    expect(JSON.stringify(params.system)).toContain("presets/church-evangelical.md");
  });

  it("the customer's setting decides approval, not the writer's preset flag (D140)", async () => {
    for (const approvalMode of ["auto_after_days", "always_manual"]) {
      const site = await churchSite();
      await db().update(sites).set({ approvalMode }).where(eq(sites.id, site.id));
      const { article } = await writingArticle(await reload(sites, site.id), { publishIn: 1 });
      const writer = fakeAnthropic(() => withVerse("John.3.16"));
      const { send } = fakeSend();
      await writeArticle(article.id, { sdk: writer.sdk, send });
      const [v] = await versionsOf(article.id);
      expect(v.writerOutput.requires_manual_approval).toBe(true);
      await factCheckArticle(article.id, v.id, { sdk: passingCheck().sdk, send });
      const pixabay = await fakePixabay();
      await imageArticle(article.id, v.id, { fetchImpl: pixabay.fetchImpl });
      const a = await reload(articles, article.id);
      expect(a.status).toBe("in_review");
      expect(a.requiresManualApproval).toBe(approvalMode === "always_manual");
    }
  });

  it("a doctrine red flag blocks and goes to the targeted repair (D104)", async () => {
    const site = await churchSite();
    const { article } = await writingArticle(site, { publishIn: 1 });
    const writer = fakeAnthropic(() => withVerse("John.3.16"));
    const { send } = fakeSend();
    await writeArticle(article.id, { sdk: writer.sdk, send });
    const [v1] = await versionsOf(article.id);
    const checker = fakeAnthropic(() => ({
      claims: [
        { id: "c1", section: "Podsumowanie", claim: "Módl się przez świętych.", kind: "doctrine" },
      ],
      red_flags: [{ claim_id: "c1", code: "doctrine", note: "Wbrew wyznaniu wiary." }],
      style_notes: [],
    }));
    expect(await factCheckArticle(article.id, v1.id, { sdk: checker.sdk, send })).toMatchObject({
      outcome: "repair",
      cause: "fact_check",
    });
    const [fact] = await checksOf(v1.id, "fact_check");
    expect(fact.failures[0]).toContain("fact check doctrine");
  });

  it("other sites get neither verses nor doctrine", async () => {
    const { site } = await activeSite();
    const { article } = await writingArticle(site, { publishIn: 2 });
    const { send } = fakeSend();
    await writeArticle(article.id, { sdk: fakeAnthropic(() => goodArticle()).sdk, send });
    const [v] = await versionsOf(article.id);
    const checker = passingCheck();
    await factCheckArticle(article.id, v.id, { sdk: checker.sdk, send });
    const input = JSON.parse(checker.sent[0].params.messages[0].content);
    expect(input).not.toHaveProperty("verses");
    expect(input).not.toHaveProperty("doctrine");
  });
});
