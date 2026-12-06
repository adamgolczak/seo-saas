// Indexing check after publishing (D10, M5 step 7d): armed by the publish
// or update ack, run by the sweep against the live site (a fake one here),
// repeated after failures, told to the customer after two failures in a row
// and again when it changes, and run at once by "Sprawdź ponownie".
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { apiCalls, articles, indexingChecks, siteEvents, sites } from "@/db/schema/index.js";
import { startPublish } from "@/lib/articles/publish.js";
import {
  checkIndexing,
  FIRST_CHECK_MIN,
  indexChecksDue,
  requestIndexCheck,
  runIndexCheck,
} from "@/lib/articles/indexing.js";
import { getReview, listSiteArticles } from "@/lib/articles/review.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";
import {
  coreSite,
  fakeSite,
  page,
  POST,
  redirect,
  sitemapIndex,
  urlset,
} from "../helpers/fake-site.js";

beforeEach(resetDb);
afterAll(closeDb);

const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;
const wakeup = async () => {};

const reload = async (id) => (await getDb().select().from(articles).where(eq(articles.id, id)))[0];
const checksOf = (articleId) =>
  getDb()
    .select()
    .from(indexingChecks)
    .where(eq(indexingChecks.articleId, articleId))
    .orderBy(indexingChecks.checkedAt);
const eventsOf = (siteId, code) =>
  getDb()
    .select()
    .from(siteEvents)
    .where(and(eq(siteEvents.siteId, siteId), eq(siteEvents.code, code)));

async function ackNext(siteId, permalink = POST) {
  const [cmd] = await leaseCommands(siteId, { hasAccess: true });
  await ackCommand(siteId, {
    command_id: cmd.id,
    ok: true,
    result: {
      wp_post_id: 77,
      status: "publish",
      title: cmd.payload.post.title,
      permalink,
      slug: cmd.payload.post.slug,
      modified_gmt: "2026-12-10 08:00:00",
      content_hash: "c".repeat(64),
    },
  });
  return cmd;
}

/** A published article on https://firma.pl/, acked just now. */
async function publishedArticle() {
  const ctx = await reviewArticle();
  const db = getDb();
  await db
    .update(sites)
    .set({ url: "https://firma.pl", connectionStatus: "connected", lastCheckinAt: new Date() })
    .where(eq(sites.id, ctx.site.id));
  await db
    .update(articles)
    .set({
      publishAt: new Date(Date.now() - HOUR),
      status: "approved",
      approvedVersionId: ctx.version.id,
      approvalDueAt: null,
    })
    .where(eq(articles.id, ctx.article.id));
  expect((await startPublish(ctx.article.id, { wakeup })).outcome).toBe("queued");
  await ackNext(ctx.site.id);
  return { ...ctx, article: await reload(ctx.article.id) };
}

/** Run the sweep at `at` (a Date) against `routes`. */
const sweep = (routes, at) => {
  const site = fakeSite(routes);
  return { site, run: indexChecksDue({ now: () => at, request: site.request }) };
};
const later = (a, ms) => new Date(a.getTime() + ms);

describe("the check against a site", () => {
  const meta = {};
  const check = (routes) => {
    const site = fakeSite(routes);
    return checkIndexing({
      url: POST,
      homeUrl: "https://firma.pl",
      meta,
      request: site.request,
    }).then((r) => ({ ...r, calls: site.calls }));
  };

  it("passes on a WordPress core site, reading post sitemaps newest first", async () => {
    const r = await check(coreSite());
    expect(r).toMatchObject({
      ok: true,
      httpStatus: 200,
      hasNoindex: false,
      canonicalOk: true,
      inSitemap: true,
      sitemapUrl: "https://firma.pl/wp-sitemap-posts-post-2.xml",
    });
    expect(r.calls).not.toContain("https://firma.pl/wp-sitemap-posts-post-1.xml");
    expect(r.calls).not.toContain("https://firma.pl/wp-sitemap-users-1.xml");
  });

  it("follows Yoast's redirect from /wp-sitemap.xml and reads its index once", async () => {
    const r = await check({
      [POST]: page(),
      "https://firma.pl/wp-sitemap.xml": redirect("https://firma.pl/sitemap_index.xml"),
      "https://firma.pl/sitemap_index.xml": sitemapIndex(
        "https://firma.pl/post-sitemap.xml",
        "https://firma.pl/page-sitemap.xml",
      ),
      "https://firma.pl/post-sitemap.xml": urlset("https://firma.pl/przeglad-pieca/"),
    });
    expect(r).toMatchObject({ ok: true, sitemapUrl: "https://firma.pl/post-sitemap.xml" });
    expect(r.calls.filter((u) => u.endsWith("sitemap_index.xml"))).toHaveLength(1);
  });

  it("reports noindex (meta or header), a foreign canonical and a missing entry", async () => {
    const r = await check(
      coreSite({
        [POST]: {
          ...page({ canonical: "https://firma.pl/" }),
          headers: { "content-type": "text/html", "x-robots-tag": "noindex" },
        },
        "https://firma.pl/wp-sitemap-posts-post-2.xml": urlset("https://firma.pl/inny/"),
      }),
    );
    expect(r.ok).toBe(false);
    expect(r.details.noindexSource).toBe("header");
    expect(r.problems).toEqual([
      { code: "noindex" },
      { code: "canonical", url: "https://firma.pl/" },
      { code: "not_in_sitemap", url: "https://firma.pl/wp-sitemap.xml" },
    ]);
  });

  it("reports a missing page, a dead server and a site without a sitemap", async () => {
    const gone = await check({ ...coreSite(), [POST]: { status: 404, body: "" } });
    expect(gone.problems).toEqual([{ code: "http", status: 404 }]);

    const dead = await check({ [POST]: { error: "ECONNREFUSED" } });
    expect(dead.problems.map((p) => p.code)).toEqual(["unreachable", "no_sitemap"]);

    // "Discourage search engines": WordPress adds noindex and turns sitemaps off.
    const hidden = await check({ [POST]: page({ robots: "noindex, nofollow" }) });
    expect(hidden.problems.map((p) => p.code)).toEqual(["noindex", "no_sitemap"]);
  });

  it("treats a redirect to another page as a problem, a trailing slash as the same page", async () => {
    const moved = await check({
      ...coreSite(),
      [POST]: redirect("https://firma.pl/blog/"),
      "https://firma.pl/blog/": page({ canonical: "https://firma.pl/blog/" }),
    });
    expect(moved.problems[0]).toEqual({ code: "redirect", url: "https://firma.pl/blog/" });

    const offsite = await check({ ...coreSite(), [POST]: redirect("https://inna.pl/") });
    expect(offsite.problems[0]).toEqual({ code: "redirect", url: "https://inna.pl/" });

    const slash = await check({
      ...coreSite(),
      [POST]: redirect("https://firma.pl/przeglad-pieca"),
      "https://firma.pl/przeglad-pieca": page(),
    });
    expect(slash.ok).toBe(true);
  });
});

describe("after publishing", () => {
  it("the ack arms the check; the sweep stores it, logs it and costs nothing", async () => {
    const ctx = await publishedArticle();
    const a = ctx.article;
    expect(a.indexCheckAttempts).toBe(0);
    const inMin = (a.indexCheckDueAt.getTime() - Date.now()) / MIN;
    expect(inMin).toBeGreaterThan(FIRST_CHECK_MIN - 1);
    expect(inMin).toBeLessThanOrEqual(FIRST_CHECK_MIN);

    // Not yet due: nothing happens.
    const early = sweep(coreSite(), new Date());
    expect(await early.run).toMatchObject({ checked: 0 });
    expect(early.site.calls).toEqual([]);

    const at = later(a.indexCheckDueAt, 1000);
    const { run } = sweep(coreSite(), at);
    expect(await run).toEqual({ checked: 1, ok: 1, problem: 0 });

    const [c] = await checksOf(a.id);
    expect(c).toMatchObject({ url: POST, ok: true, httpStatus: 200, inSitemap: true });
    const after = await reload(a.id);
    expect(after).toMatchObject({
      indexCheckDueAt: null,
      indexCheckAttempts: 0,
      indexReportedOk: true,
    });
    const [ev] = await eventsOf(ctx.site.id, "article_index_ok");
    expect(ev.params).toMatchObject({ url: POST });

    const calls = await getDb().select().from(apiCalls).where(eq(apiCalls.articleId, a.id));
    const fetches = calls.filter((x) => x.operation === "indexing.get");
    expect(fetches.length).toBeGreaterThan(2);
    expect(fetches.every((x) => x.purpose === "page_fetch" && x.provider === "wordpress")).toBe(
      true,
    );
    expect(
      fetches.every((x) => x.customerId === a.customerId && Number(x.costUsd ?? 0) === 0),
    ).toBe(true);

    expect((await getReview(ctx.site.id, a.id)).indexing).toMatchObject({ state: "ok" });
    const list = await listSiteArticles(ctx.site.id);
    expect(list.published[0].indexing).toBe("ok");
  });

  it("a failure is repeated and told after the second; a fix is told too", async () => {
    const ctx = await publishedArticle();
    const id = ctx.article.id;
    const broken = coreSite({ [POST]: page({ robots: "noindex" }) });

    let at = later(ctx.article.indexCheckDueAt, 1000);
    expect(await sweep(broken, at).run).toMatchObject({ problem: 1 });
    let a = await reload(id);
    expect(a.indexCheckAttempts).toBe(1);
    expect((a.indexCheckDueAt.getTime() - at.getTime()) / MIN).toBe(60);
    expect(await eventsOf(ctx.site.id, "article_index_problem")).toHaveLength(0);
    expect((await getReview(ctx.site.id, id)).indexing.state).toBe("pending");

    at = later(a.indexCheckDueAt, 1000);
    await sweep(broken, at).run;
    a = await reload(id);
    expect(a).toMatchObject({ indexCheckAttempts: 2, indexReportedOk: false });
    expect((a.indexCheckDueAt.getTime() - at.getTime()) / MIN).toBe(360);
    const [ev] = await eventsOf(ctx.site.id, "article_index_problem");
    expect(ev.params).toMatchObject({ problems: ["noindex"], url: POST });
    const review = await getReview(ctx.site.id, id);
    expect(review.indexing).toMatchObject({ state: "problem", problems: [{ code: "noindex" }] });
    expect((await listSiteArticles(ctx.site.id)).published[0].indexing).toBe("problem");

    // Still broken: no second event.
    at = later(a.indexCheckDueAt, 1000);
    await sweep(broken, at).run;
    expect(await eventsOf(ctx.site.id, "article_index_problem")).toHaveLength(1);

    // Fixed before the last scheduled check.
    a = await reload(id);
    at = later(a.indexCheckDueAt, 1000);
    expect(await sweep(coreSite(), at).run).toMatchObject({ ok: 1 });
    expect(await reload(id)).toMatchObject({ indexCheckDueAt: null, indexReportedOk: true });
    expect(await eventsOf(ctx.site.id, "article_index_ok")).toHaveLength(1);
  });

  it("after four failures it stops; the customer sees the problem and can check again", async () => {
    const ctx = await publishedArticle();
    const id = ctx.article.id;
    const gone = { [POST]: { status: 404, body: "" } };
    for (let i = 0; i < 4; i++) {
      const a = await reload(id);
      await sweep(gone, later(a.indexCheckDueAt, 1000)).run;
    }
    let a = await reload(id);
    expect(a).toMatchObject({ indexCheckDueAt: null, indexCheckAttempts: 4 });
    expect((await checksOf(id)).length).toBe(4);

    // Checked just now: too soon. The sends are counted, not run.
    const sends = [];
    const send = async () => sends.push(1);
    const last = (await checksOf(id)).at(-1).checkedAt;
    expect(
      await requestIndexCheck({ siteId: ctx.site.id, articleId: id, now: later(last, MIN), send }),
    ).toEqual({ outcome: "too_soon" });

    const now = later(last, 10 * MIN);
    expect(await requestIndexCheck({ siteId: ctx.site.id, articleId: id, now, send })).toEqual({
      outcome: "queued",
    });
    expect(sends).toHaveLength(1);
    a = await reload(id);
    expect(a.indexCheckDueAt).toEqual(now);
    // Asking again while it waits keeps the due time (the sweep job is a
    // pg-boss singleton, so the second send adds nothing).
    await requestIndexCheck({ siteId: ctx.site.id, articleId: id, now, send });
    expect(sends).toHaveLength(2);
    expect((await reload(id)).indexCheckDueAt).toEqual(now);

    // Another site's article, or one not live, is refused.
    expect(
      await requestIndexCheck({ siteId: ctx.article.customerId, articleId: id, now, send }),
    ).toEqual({ outcome: "not_live" });
  });

  it("a manual check reports a failure at once", async () => {
    const ctx = await publishedArticle();
    const id = ctx.article.id;
    await getDb()
      .update(articles)
      .set({ indexCheckDueAt: null, indexCheckAttempts: 0 })
      .where(eq(articles.id, id));
    expect((await getReview(ctx.site.id, id)).indexing.state).toBe("none");
    const now = new Date();
    await requestIndexCheck({ siteId: ctx.site.id, articleId: id, now, send: async () => {} });
    await sweep({ [POST]: page({ robots: "noindex" }) }, later(now, 1000)).run;
    expect(await eventsOf(ctx.site.id, "article_index_problem")).toHaveLength(1);
    expect((await getReview(ctx.site.id, id)).indexing.state).toBe("problem");
  });

  it("an update re-arms the check; a re-arm during a check is kept", async () => {
    const ctx = await publishedArticle();
    const id = ctx.article.id;
    // During the requests, an update ack re-arms the check.
    const rearmAt = new Date(Date.now() + 5 * MIN);
    const routes = coreSite();
    const site = fakeSite(routes);
    const request = async (url) => {
      if (url === POST) {
        await getDb()
          .update(articles)
          .set({ indexCheckDueAt: rearmAt, indexCheckAttempts: 0 })
          .where(eq(articles.id, id));
      }
      return site.request(url);
    };
    const at = later(ctx.article.indexCheckDueAt, 1000);
    await indexChecksDue({ now: () => at, request });
    const a = await reload(id);
    expect(a.indexCheckDueAt).toEqual(rearmAt);
    expect(await checksOf(id)).toHaveLength(1);
  });

  it("an article that is no longer live is skipped and its check dropped", async () => {
    const ctx = await publishedArticle();
    const id = ctx.article.id;
    await getDb().update(articles).set({ status: "unpublished" }).where(eq(articles.id, id));
    const site = fakeSite(coreSite());
    expect(await runIndexCheck(id, { request: site.request })).toEqual({ outcome: "not_live" });
    expect(site.calls).toEqual([]);
    expect((await reload(id)).indexCheckDueAt).toBeNull();
  });
});
