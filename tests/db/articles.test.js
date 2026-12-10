// Article pipeline, first steps: calendar handoff (D30) and research
// (SERP → pages → source summary → research pack, D18, D53).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  apiCalls,
  articleRuns,
  articles,
  auditLog,
  briefVersions,
  calendarItems,
  customerSources,
  researchPacks,
  serpSnapshots,
  siteEvents,
  sites,
} from "@/db/schema/index.js";
import { handOffDue, handOffItem } from "@/lib/articles/handoff.js";
import { failResearch, researchArticle } from "@/lib/articles/research.js";
import { QUEUES } from "@/jobs/queues.js";
import { queryKey } from "@/lib/gates.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { fakePlanner, fakeSerp, plannedSite } from "../helpers/planning.js";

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

/** A scheduled item; `writeIn` / `publishIn` in days from now. */
async function item(site, name, { writeIn = -0.1, publishIn = 3, ...values } = {}) {
  const [row] = await db()
    .insert(calendarItems)
    .values({
      siteId: site.id,
      customerId: site.customerId,
      origin: "planner",
      primaryKeyword: name,
      primaryQueryKey: queryKey(name),
      job: {
        id: "x",
        primary_keyword: name,
        suggested_title: `${name}: poradnik`,
        notes: "planner",
      },
      status: "scheduled",
      scheduledPublishAt: new Date(now.getTime() + publishIn * DAY),
      writeStartAt: new Date(now.getTime() + writeIn * DAY),
      ...values,
    })
    .returning();
  return row;
}

const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

describe("handoff", () => {
  it("does nothing while ARTICLE_PIPELINE is off", async () => {
    const { site } = await activeSite();
    await item(site, "przegląd pieca");
    expect(await handOffDue({ enabled: false, send: fakeSend().send })).toBe(0);
    expect(await db().select().from(articles)).toHaveLength(0);
  });

  it("creates the article, hands the item off and queues research in one go", async () => {
    const { site } = await activeSite();
    const due = await item(site, "przegląd pieca", { notes: "Bez cen." });
    const later = await item(site, "wymiana pieca", { writeIn: 2, publishIn: 6 });
    const { sent, send } = fakeSend();

    expect(await handOffDue({ enabled: true, send })).toBe(1);
    const [a] = await db().select().from(articles);
    expect(a).toMatchObject({
      calendarItemId: due.id,
      status: "researching",
      briefVersionId: site.activeBriefVersionId,
      requiresManualApproval: false,
    });
    expect(a.publishAt.getTime()).toBe(due.scheduledPublishAt.getTime());
    // The job carries the item id and the customer's notes (D19).
    expect(a.job).toMatchObject({
      id: due.id,
      primary_keyword: "przegląd pieca",
      notes: "Bez cen.",
    });
    expect((await reload(calendarItems, due.id)).status).toBe("handed_off");
    expect((await reload(calendarItems, later.id)).status).toBe("scheduled");
    expect(sent).toEqual([
      { queue: QUEUES.ARTICLE_RESEARCH, articleId: a.id, opts: { singletonKey: a.id } },
    ]);
    // Running again changes nothing.
    expect(await handOffDue({ enabled: true, send })).toBe(0);
  });

  it("skips customers without access and sites that aren't active", async () => {
    const { site } = await activeSite();
    await item(site, "przegląd pieca");
    await db().update(sites).set({ status: "paused" }).where(eq(sites.id, site.id));
    expect(await handOffDue({ enabled: true, send: fakeSend().send })).toBe(0);
  });

  it("waits for an own title's data lookup (no job yet)", async () => {
    const { site } = await activeSite();
    const own = await item(site, "mój tytuł", { origin: "customer", job: null });
    expect(await handOffItem(own.id, { send: fakeSend().send })).toEqual({ outcome: "no_job" });
  });

  it("D30: an unapproved topic swaps dates with the next approved planner topic", async () => {
    const { site } = await activeSite();
    const pending = await item(site, "temat do akceptacji", { topicApproval: "pending" });
    const edited = await item(site, "przesunięty", {
      writeIn: 1,
      publishIn: 4,
      customerEditedAt: now,
    });
    const next = await item(site, "zatwierdzony", {
      writeIn: 2,
      publishIn: 5,
      topicApproval: "approved",
    });
    const { sent, send } = fakeSend();

    expect(await handOffItem(pending.id, { send })).toMatchObject({ outcome: "swapped" });
    const p = await reload(calendarItems, pending.id);
    const n = await reload(calendarItems, next.id);
    expect(p.status).toBe("scheduled");
    expect(p.scheduledPublishAt.getTime()).toBe(next.scheduledPublishAt.getTime());
    expect(n.status).toBe("handed_off");
    expect(n.scheduledPublishAt.getTime()).toBe(pending.scheduledPublishAt.getTime());
    // The customer-moved item is never used for a swap.
    expect((await reload(calendarItems, edited.id)).status).toBe("scheduled");
    const [a] = await db().select().from(articles);
    expect(a.calendarItemId).toBe(next.id);
    expect(a.publishAt.getTime()).toBe(pending.scheduledPublishAt.getTime());
    expect(sent).toHaveLength(1);
    const evs = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(evs).toHaveLength(1);
    expect(evs[0]).toMatchObject({
      code: "topic_swapped_unapproved",
      calendarItemId: pending.id,
      params: { title: expect.any(String), written: expect.any(String) },
    });
  });

  it("D30: with nothing to swap, the unapproved topic goes back to reserve", async () => {
    const { site } = await activeSite();
    const pending = await item(site, "temat do akceptacji", { topicApproval: "pending" });
    expect(await handOffItem(pending.id, { send: fakeSend().send })).toEqual({
      outcome: "to_reserve",
    });
    const p = await reload(calendarItems, pending.id);
    expect(p).toMatchObject({ status: "reserve", scheduledPublishAt: null, writeStartAt: null });
    const logs = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "calendar.unapproved_to_reserve"));
    expect(logs).toHaveLength(1);
    const evs = await db().select().from(siteEvents).where(eq(siteEvents.siteId, site.id));
    expect(evs.map((e) => e.code)).toEqual(["topic_to_reserve_unapproved"]);
  });
});

// ---------------------------------------------------------------------------
// Research

const GOV = "https://www.gov.pl/web/przeglady";
const PORADNIK = "https://poradnik.pl/przeglad";
const GUS = "https://stat.gov.pl/obszary/piece";

const html = (title, body, extra = "") =>
  `<html><head><title>${title}</title>${extra}</head><body><main>${body}</main></body></html>`;

const PAGES = {
  [GOV]: html(
    "Przeglądy instalacji",
    `<p>${"Wstęp o przeglądach. ".repeat(12)}</p><p>Przegląd instalacji gazowej trzeba robić co najmniej raz w roku.</p>`,
    '<meta property="article:published_time" content="2025-02-01">',
  ),
  [PORADNIK]: html(
    "Poradnik",
    `<p>${"Piece i ich obsługa. ".repeat(12)}</p><p><a href="${GUS}">dane GUS</a></p>`,
  ),
  [GUS]: html(
    "GUS",
    `<p>${"Statystyka. ".repeat(20)}</p><p>W 2024 roku w Polsce było 7 mln pieców gazowych.</p>`,
  ),
  "https://klient.pl/moj-artykul": html(
    "Mój artykuł",
    `<p>${"Tekst klienta. ".repeat(15)}</p><p>Serwisujemy piece od 2005 roku.</p>`,
  ),
};

/** Fake HTTP: serves PAGES, 404 for the rest; records URLs. */
function fakeRequest() {
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    const body = PAGES[url];
    const bytes = Buffer.from(body ?? "not found");
    return {
      status: body ? 200 : 404,
      headers: { "content-type": "text/html; charset=utf-8" },
      body: bytes.toString("utf8"),
      bytes,
    };
  };
  return { request, urls };
}

/** Summarizer reply built from the pages it was sent. */
function summarizer() {
  return fakePlanner((input) => ({
    serp_notes: "Top results explain the yearly check.",
    sources: input.pages.map((p) => ({
      page_id: p.page_id,
      title: p.title,
      rank: p.origin === "linked" ? 1 : 2,
      summary: `Streszczenie ${p.page_id}.`,
      key_facts: [
        { fact: `Fakt z ${p.page_id}.`, quote: p.text.split("\n").filter(Boolean).at(-1) },
        { fact: "Wymyślony fakt.", quote: "tego zdania nie ma na stronie" },
      ],
    })),
    rejected: [],
  }));
}

async function articleFor(site, values = {}) {
  const it = await item(site, "przegląd pieca", values);
  await handOffItem(it.id, { send: fakeSend().send });
  const [a] = await db().select().from(articles).where(eq(articles.calendarItemId, it.id));
  return { article: a, item: it };
}

describe("researchArticle", () => {
  it("reads the SERP pages and the official pages they link to, stores the pack, moves on", async () => {
    const { site } = await activeSite();
    const { article } = await articleFor(site);
    const { serp, calls } = fakeSerp({ "przegląd pieca": [PORADNIK, GOV, `${site.url}/blog/x`] });
    const { request, urls } = fakeRequest();
    const { sdk, sent } = summarizer();

    const jobs = fakeSend();
    const result = await researchArticle(article.id, { serp, request, sdk, send: jobs.send });
    expect(result).toEqual({ sources: 3, dropped: 3 });
    // The writer is queued with the pack, in the same transaction.
    expect(jobs.sent).toEqual([{ queue: QUEUES.ARTICLE_WRITE, articleId: article.id, opts: {} }]);
    expect(calls).toEqual(["przegląd pieca"]);
    // Own site never fetched; the GUS page linked from a result was.
    expect(urls).toEqual(expect.arrayContaining([PORADNIK, GOV, GUS]));
    expect(urls.some((u) => u.startsWith(site.url))).toBe(false);

    const input = JSON.parse(sent[0].messages[0].content);
    expect(sent[0].model).toBe("claude-haiku-5-5");
    expect(input.topic).toMatchObject({ primary_keyword: "przegląd pieca", notes: "planner" });
    expect(input.source_mode).toBe("mixed");
    expect(input.pages.map((p) => [p.url, p.origin])).toEqual([
      [PORADNIK, "serp"],
      [GOV, "serp"],
      [GUS, "linked"],
    ]);
    expect(input.pages[1].published).toBe("2025-02-01");

    const a = await reload(articles, article.id);
    expect(a.status).toBe("writing");
    const pack = await reload(researchPacks, a.researchPackId);
    expect(pack.serpNotes).toBe("Top results explain the yearly check.");
    // Linked official page ranks first; invented facts are gone.
    expect(pack.sources.map((s) => [s.id, s.url, s.key_facts])).toEqual([
      ["s1", GUS, ["Fakt z p3."]],
      ["s2", PORADNIK, ["Fakt z p1."]],
      ["s3", GOV, ["Fakt z p2."]],
    ]);
    const [run] = await db()
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.articleId, article.id));
    expect(run).toMatchObject({ kind: "summary", status: "done" });
    expect(run.apiCallId).toBeTruthy();

    // Costs attributed to the article (page fetches cost 0, the Haiku call is priced).
    const calls2 = await db().select().from(apiCalls).where(eq(apiCalls.articleId, article.id));
    expect(calls2.filter((c) => c.purpose === "page_fetch").length).toBeGreaterThanOrEqual(3);
    expect(calls2.filter((c) => c.purpose === "summary")).toHaveLength(1);
    expect(calls2.every((c) => c.customerId === site.customerId)).toBe(true);
  });

  it("only my sources: reads just the customer's sources, never the SERP pages", async () => {
    const { site } = await activeSite();
    const { article, item: it } = await articleFor(site, { sourceMode: "only_mine" });
    await db()
      .insert(customerSources)
      .values([
        { calendarItemId: it.id, position: 1, kind: "url", url: "https://klient.pl/moj-artykul" },
        {
          calendarItemId: it.id,
          position: 2,
          kind: "text",
          title: "Notatka",
          text: "Przegląd robimy w 40 minut.",
        },
      ]);
    const { serp } = fakeSerp({ "przegląd pieca": [GOV] });
    const { request, urls } = fakeRequest();
    const { sdk, sent } = summarizer();

    await researchArticle(article.id, { send: fakeSend().send, serp, request, sdk });
    expect(urls).toEqual(["https://klient.pl/moj-artykul"]);
    const input = JSON.parse(sent[0].messages[0].content);
    expect(input.source_mode).toBe("only_mine");
    expect(input.pages.map((p) => p.origin)).toEqual(["customer_url", "customer_text"]);
    const pack = await reload(researchPacks, (await reload(articles, article.id)).researchPackId);
    expect(pack.sourceMode).toBe("only_mine");
    expect(pack.sources.map((s) => s.url)).toEqual(["https://klient.pl/moj-artykul", null]);
  });

  it("a retry after a failed AI call reuses the stored pages (nothing bought twice)", async () => {
    const { site } = await activeSite();
    const { article } = await articleFor(site);
    const { serp, calls } = fakeSerp({ "przegląd pieca": [GOV] });
    const first = fakeRequest();
    const broken = fakePlanner(() => "not json at all");
    await expect(
      researchArticle(article.id, {
        send: fakeSend().send,
        serp,
        request: first.request,
        sdk: broken.sdk,
      }),
    ).rejects.toThrow("unparseable");
    const [queued] = await db()
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.articleId, article.id));
    expect(queued.status).toBe("queued");

    const second = fakeRequest();
    await researchArticle(article.id, {
      send: fakeSend().send,
      serp,
      request: second.request,
      sdk: summarizer().sdk,
    });
    expect(calls).toHaveLength(1);
    expect(second.urls).toEqual([]);
    expect((await reload(articles, article.id)).status).toBe("writing");
    // A finished article is left alone.
    expect(
      await researchArticle(article.id, { send: fakeSend().send, serp, sdk: summarizer().sdk }),
    ).toEqual({
      skipped: "writing",
    });
  });

  it("an evangelical church also reads a qualified SERP; all-Catholic sources get a note (D132)", async () => {
    const { site } = await activeSite();
    await db().update(sites).set({ industryCode: "church" }).where(eq(sites.id, site.id));
    const [bv] = await db()
      .select()
      .from(briefVersions)
      .where(eq(briefVersions.id, site.activeBriefVersionId));
    const content = structuredClone(bv.content);
    content.industry = {
      ...content.industry,
      preset_inputs: {
        value: { tradition: "evangelical" },
        source: "customer",
        confidence: "high",
      },
    };
    await db().update(briefVersions).set({ content }).where(eq(briefVersions.id, bv.id));
    const { article } = await articleFor(site);

    const DEON = "https://deon.pl/wiara/przeglad";
    const OMNES = "https://www.omnesmag.com/pl/przeglad";
    const page = (t) =>
      html(
        t,
        `<p>${"Wstęp do modlitwy. ".repeat(20)}</p><p>Modlitwa to rozmowa z Bogiem każdego dnia.</p>`,
      );
    const pages = { [DEON]: page("Deon"), [OMNES]: page("Omnes") };
    const request = async (url) => {
      const body = pages[url];
      const bytes = Buffer.from(body ?? "not found");
      return {
        status: body ? 200 : 404,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: bytes.toString("utf8"),
        bytes,
      };
    };
    const { serp, calls } = fakeSerp({
      "przegląd pieca": [DEON],
      "przegląd pieca ewangeliczny": [OMNES, DEON],
    });
    const { sdk, sent } = summarizer();
    await researchArticle(article.id, { serp, request, sdk, send: fakeSend().send });

    expect(calls).toEqual(["przegląd pieca", "przegląd pieca ewangeliczny"]);
    const input = JSON.parse(sent[0].messages[0].content);
    // Both lists, alternated, each URL once.
    expect(input.serp.map((r) => r.url)).toEqual([DEON, OMNES]);
    expect(input.pages.map((p) => p.url)).toEqual([DEON, OMNES]);
    const a = await reload(articles, article.id);
    const pack = await reload(researchPacks, a.researchPackId);
    expect(pack.serpNotes).toMatch(
      /^Top results explain the yearly check\.\n\nAll sources below are Catholic/,
    );
  });

  it("a non-church site reads only the plain SERP and gets no note (D132)", async () => {
    const { site } = await activeSite();
    const { article } = await articleFor(site);
    const { serp, calls } = fakeSerp({ "przegląd pieca": [PORADNIK] });
    await researchArticle(article.id, {
      serp,
      request: fakeRequest().request,
      sdk: summarizer().sdk,
      send: fakeSend().send,
    });
    expect(calls).toEqual(["przegląd pieca"]);
  });

  it("reuses a stored SERP under 30 days old, buys a new one when it is older", async () => {
    const { site } = await activeSite();
    const { serp, calls } = fakeSerp({ "przegląd pieca": [GOV] });
    // Own titles may share a keyword (planner topics can't, D64).
    const run = async (publishIn) => {
      const { article } = await articleFor(site, { publishIn, origin: "customer" });
      await researchArticle(article.id, {
        send: fakeSend().send,
        serp,
        request: fakeRequest().request,
        sdk: summarizer().sdk,
      });
    };
    await run(3);
    expect(calls).toHaveLength(1);
    await run(4); // same keyword, fresh snapshot: reused
    expect(calls).toHaveLength(1);
    await db()
      .update(serpSnapshots)
      .set({ fetchedAt: new Date(Date.now() - 40 * DAY) });
    await run(5);
    expect(calls).toHaveLength(2);
  });

  it("failResearch marks the article failed for the admin", async () => {
    const { site } = await activeSite();
    const { article } = await articleFor(site);
    await failResearch(article.id, "boom");
    expect((await reload(articles, article.id)).status).toBe("failed");
    const runs = await db()
      .select()
      .from(articleRuns)
      .where(and(eq(articleRuns.articleId, article.id), eq(articleRuns.status, "failed")));
    expect(runs).toHaveLength(0); // no run had started
  });
});
