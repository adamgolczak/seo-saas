// Publish step (M5, step 7a): when an article goes to WordPress (approval
// window, hour + random 0–30 min, D31, manual sites), what blocks it, the
// command it becomes, and what the plugin's ack or failure does to it.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articles,
  articleVersions,
  auditLog,
  customers,
  incidents,
  outboxCommands,
  revisionRequests,
  siteEvents,
  sites,
  wpTerms,
} from "@/db/schema/index.js";
import { publishDue, publishDueAt, publishJitterMs, startPublish } from "@/lib/articles/publish.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const HOUR = 60 * 60 * 1000;
const HASH = "c".repeat(64);

/** An article in review on a connected site, its publish hour `ago` ms in the past. */
async function dueArticle({ manual = false, ago = HOUR, body, status } = {}) {
  const ctx = await reviewArticle({ manual, body });
  const db = getDb();
  await db
    .update(sites)
    .set({ connectionStatus: "connected", lastCheckinAt: new Date() })
    .where(eq(sites.id, ctx.site.id));
  const publishAt = new Date(Date.now() - ago);
  await db
    .update(articles)
    .set({
      publishAt,
      approvalDueAt: manual ? null : publishAt,
      ...(status === "approved"
        ? { status: "approved", approvedVersionId: ctx.version.id, approvalDueAt: null }
        : {}),
    })
    .where(eq(articles.id, ctx.article.id));
  const [article] = await db.select().from(articles).where(eq(articles.id, ctx.article.id));
  return { ...ctx, article };
}

const wakeups = [];
const wakeup = async (siteId, reason) => wakeups.push({ siteId, reason });
const run = (id, now = new Date()) => startPublish(id, { now, wakeup });
const reload = async (id) => (await getDb().select().from(articles).where(eq(articles.id, id)))[0];
const commandsOf = (articleId) =>
  getDb().select().from(outboxCommands).where(eq(outboxCommands.articleId, articleId));

beforeEach(() => {
  wakeups.length = 0;
});

describe("publish time (D60)", () => {
  it("adds a stable 0–30 minute spread per article", () => {
    const ids = Array.from(
      { length: 200 },
      (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, "0")}`,
    );
    const values = ids.map(publishJitterMs);
    expect(Math.min(...values)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...values)).toBeLessThanOrEqual(30 * 60 * 1000);
    expect(new Set(values).size).toBeGreaterThan(100);
    expect(publishJitterMs(ids[7])).toBe(publishJitterMs(ids[7]));
  });

  it("never publishes before the hour + the article's minute", async () => {
    const { article } = await dueArticle({ ago: 0 });
    const due = publishDueAt(article);
    expect(due.getTime()).toBe(article.publishAt.getTime() + publishJitterMs(article.id));
    expect((await run(article.id, new Date(due.getTime() - 1000))).outcome).toBe("not_due");
    expect((await run(article.id, due)).outcome).toBe("queued");
  });

  it("waits for a later approval window (after a revision)", async () => {
    const { article } = await dueArticle();
    const later = new Date(Date.now() + 5 * HOUR);
    await getDb().update(articles).set({ approvalDueAt: later }).where(eq(articles.id, article.id));
    expect((await run(article.id)).outcome).toBe("not_due");
    expect((await run(article.id, later)).outcome).toBe("queued");
  });
});

describe("auto-publish and approval", () => {
  it("auto-approves the current version when the window ends and queues the post", async () => {
    const { article, version, site } = await dueArticle();
    expect(await publishDue({ wakeup })).toBe(1);

    const a = await reload(article.id);
    expect(a).toMatchObject({
      status: "publishing",
      approvedVersionId: version.id,
      approvalDueAt: null,
    });
    const [cmd] = await commandsOf(article.id);
    expect(cmd).toMatchObject({
      kind: "upsert_post",
      status: "pending",
      articleVersionId: version.id,
    });
    expect(cmd.payload).toMatchObject({
      ref: article.id,
      post: { title: version.title, slug: version.slug, status: "publish" },
      seo: {
        title: version.metaTitle,
        description: version.metaDescription,
        focus_keyword: "przegląd pieca",
      },
    });
    expect(cmd.payload.post.content).toMatch(/<h2[^>]*>/);
    expect(cmd.payload.post.content).not.toMatch(/\{\{|\[TK:/);
    expect(cmd.payload.schema.standalone["@graph"].map((n) => n["@type"])).toContain("FAQPage");
    expect(wakeups).toEqual([{ siteId: site.id, reason: "publish" }]);

    const [v] = await getDb()
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, version.id));
    expect(v.renderedHtml).toBe(cmd.payload.post.content);
    expect(v.renderedHash).toMatch(/^[0-9a-f]{64}$/);
    const actions = (await getDb().select().from(auditLog).where(eq(auditLog.siteId, site.id))).map(
      (r) => r.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(["article.auto_approved", "article.publish_started"]),
    );

    // A second sweep doesn't queue it again.
    expect(await publishDue({ wakeup })).toBe(0);
    expect(await commandsOf(article.id)).toHaveLength(1);
  });

  it("a category deleted since the version was written goes to the default one (D142)", async () => {
    const { article, version, site } = await dueArticle();
    const db = getDb();
    const now = new Date();
    await db.insert(wpTerms).values([
      {
        siteId: site.id,
        taxonomy: "category",
        wpTermId: 1,
        name: "Bez kategorii",
        slug: "bez-kategorii",
        isDefault: true,
      },
      {
        siteId: site.id,
        taxonomy: "category",
        wpTermId: 5,
        name: "Porady",
        slug: "porady",
        removedAt: now,
      },
      { siteId: site.id, taxonomy: "post_tag", wpTermId: 20, name: "piec", slug: "piec" },
      {
        siteId: site.id,
        taxonomy: "post_tag",
        wpTermId: 21,
        name: "stary",
        slug: "stary",
        removedAt: now,
      },
    ]);
    await db
      .update(articleVersions)
      .set({ categoryWpTermId: 5, newCategoryName: null, tagWpTermIds: [20, 21], newTagNames: [] })
      .where(eq(articleVersions.id, version.id));
    expect(await publishDue({ wakeup })).toBe(1);
    const [cmd] = await commandsOf(article.id);
    // Never by name: the plugin would create "Porady" again.
    expect(cmd.payload.terms).toEqual({
      category: { id: 1, name: "Bez kategorii", slug: "bez-kategorii" },
      tags: [{ id: 20, name: "piec", slug: "piec" }],
    });
  });

  it("never auto-publishes on manual sites, but publishes an approval given late at once (D31)", async () => {
    const { article, version } = await dueArticle({ manual: true });
    expect((await run(article.id)).outcome).toBe("status");
    await getDb()
      .update(articles)
      .set({ status: "approved", approvedVersionId: version.id })
      .where(eq(articles.id, article.id));
    expect((await run(article.id)).outcome).toBe("queued");
  });

  it("checks the site's approval setting again (switched to manual meanwhile)", async () => {
    const { article, site } = await dueArticle();
    await getDb().update(sites).set({ approvalMode: "always_manual" }).where(eq(sites.id, site.id));
    expect((await run(article.id)).outcome).toBe("manual");
  });
});

describe("what blocks publishing", () => {
  it("[TK] markers left (D74): manual sites wait, auto sites get the repair (step 7b)", async () => {
    const body = "## Cena\n\nKosztuje [TK: cena przeglądu] zł.";
    const manual = await dueArticle({ manual: true, body });
    await getDb()
      .update(articles)
      .set({ status: "approved", approvedVersionId: manual.version.id })
      .where(eq(articles.id, manual.article.id));
    expect((await run(manual.article.id)).outcome).toBe("tk");
    const auto = await dueArticle({ body });
    const send = async () => {};
    expect((await startPublish(auto.article.id, { wakeup, send })).outcome).toBe("tk_repair");
    expect(await commandsOf(auto.article.id)).toEqual([]);
  });

  it("a verse placeholder UBG doesn't have (M6)", async () => {
    const { article } = await dueArticle({ body: "## Słowo\n\n{{verse:Ps.151.1}}" });
    expect((await run(article.id)).outcome).toBe("verses");
  });

  it("verse placeholders are filled with the UBG text, plus the credit line once (M6)", async () => {
    const { article, version } = await dueArticle({
      body: "## Słowo\n\nJezus mówi: {{verse:John.3.16}} Zob. {{ref:Rom.8.28-30}}.",
    });
    await getDb()
      .update(articleVersions)
      .set({ faq: [{ question: "Co mówi J 3,16?", answer: "{{verse:John.3.16}}" }] })
      .where(eq(articleVersions.id, version.id));
    expect((await run(article.id)).outcome).toBe("queued");
    const [cmd] = await commandsOf(article.id);
    const html = cmd.payload.post.content;
    expect(html).toContain(
      '<span class="seoa-verse" data-verse="John.3.16" data-kind="verse">„Tak bowiem Bóg umiłował świat, że dał swego jednorodzonego Syna, aby każdy, kto w niego wierzy, nie zginął, ale miał życie wieczne.” (J 3,16 UBG)</span>',
    );
    expect(html).toContain('data-kind="ref">Rz 8,28-30</span>');
    expect(html).not.toContain("{{");
    expect(html.match(/seoa-bible-credit/g)).toHaveLength(1);
    expect(html).toContain(
      "Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei",
    );
    // The FAQ in the schema gets plain text; the stored version keeps its placeholders.
    expect(JSON.stringify(cmd.payload.schema)).toContain("„Tak bowiem Bóg umiłował świat");
    const [stored] = await getDb()
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, version.id));
    expect(stored.bodyMarkdown).toContain("{{verse:John.3.16}}");
  });

  it("a gate that hasn't passed", async () => {
    const { article, version } = await dueArticle();
    await getDb()
      .update(articleVersions)
      .set({ gateStatus: "blocked" })
      .where(eq(articleVersions.id, version.id));
    expect((await run(article.id)).outcome).toBe("gate");
  });

  it("a revision queued or running (R9)", async () => {
    const { article, site, user } = await dueArticle({ status: "approved" });
    await getDb().insert(revisionRequests).values({
      articleId: article.id,
      siteId: site.id,
      requestedBy: user.id,
      requestText: "Krócej",
      baseVersionId: article.approvedVersionId,
      status: "queued",
      periodMonth: "2026-12-01",
    });
    expect((await run(article.id)).outcome).toBe("revision");
  });

  it("a site that isn't connected, or a customer without access", async () => {
    const { article, site, customerId } = await dueArticle({ status: "approved" });
    await getDb()
      .update(sites)
      .set({ connectionStatus: "disconnected" })
      .where(eq(sites.id, site.id));
    expect((await run(article.id)).outcome).toBe("not_connected");

    await getDb().update(sites).set({ connectionStatus: "stale" }).where(eq(sites.id, site.id));
    await getDb()
      .update(customers)
      .set({ complimentaryUntil: null })
      .where(eq(customers.id, customerId));
    expect((await run(article.id)).outcome).toBe("no_access");
  });
});

describe("plugin answers", () => {
  async function queued() {
    const ctx = await dueArticle();
    await run(ctx.article.id);
    const [cmd] = await leaseCommands(ctx.site.id, { hasAccess: true });
    return { ...ctx, cmd };
  }

  it("an ack makes the article published and logs it", async () => {
    const { article, version, site, cmd } = await queued();
    const result = {
      wp_post_id: 77,
      status: "publish",
      title: version.title,
      permalink: "https://firma.pl/przeglad-pieca/",
      slug: "przeglad-pieca",
      modified_gmt: "2026-12-10 08:12:00",
      content_hash: HASH,
    };
    expect(await ackCommand(site.id, { command_id: cmd.id, ok: true, result })).toEqual({
      status: "acked",
    });
    const a = await reload(article.id);
    expect(a).toMatchObject({
      status: "published",
      publishedVersionId: version.id,
      wpPostId: 77,
      wpPermalink: "https://firma.pl/przeglad-pieca/",
      publishAttempts: 0,
    });
    const [ev] = await getDb()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, site.id), eq(siteEvents.code, "article_published")));
    expect(ev).toMatchObject({
      articleId: article.id,
      params: { title: version.title, url: "https://firma.pl/przeglad-pieca/" },
    });
  });

  it("a failed push goes back to approved and retries later by itself", async () => {
    const { article, site, cmd } = await queued();
    await ackCommand(site.id, {
      command_id: cmd.id,
      ok: false,
      error: { code: "insert_failed", message: "db error", retryable: false },
    });
    const a = await reload(article.id);
    expect(a.status).toBe("approved");
    expect(a.publishAttempts).toBe(1);
    expect(a.publishRetryAt.getTime()).toBeGreaterThan(Date.now() + 25 * 60 * 1000);
    const [inc] = await getDb().select().from(incidents).where(eq(incidents.siteId, site.id));
    expect(inc.kind).toBe("publish_failed");
    const evs = await getDb()
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, site.id), eq(siteEvents.code, "article_publish_retry")));
    expect(evs).toHaveLength(1);

    expect((await run(article.id)).outcome).toBe("not_due");
    expect((await run(article.id, new Date(a.publishRetryAt.getTime() + 1000))).outcome).toBe(
      "queued",
    );
    expect((await reload(article.id)).publishRetryAt).toBeNull();
  });
});
