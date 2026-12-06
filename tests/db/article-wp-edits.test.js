// After publishing (M5, step 7c): edits saved in the app go to WordPress at
// once (with a changed alt text), and edits made in WordPress come back as
// the newest version before anyone edits again, never overwritten silently
// (D23, D29, D41).
import { createHash } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articleChecks,
  articles,
  articleVersions,
  incidents,
  media,
  outboxCommands,
  siteEvents,
  sites,
  wpChangeReports,
} from "@/db/schema/index.js";
import { publishDue, startPublish } from "@/lib/articles/publish.js";
import { getReview } from "@/lib/articles/review.js";
import { getEditor, restoreVersion, saveEditor } from "@/lib/articles/editor.js";
import { ackCommand, leaseCommands, storeChangeReports } from "@/lib/plugin/outbox.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const HOUR = 60 * 60 * 1000;
const PERMALINK = "https://firma.pl/przeglad-pieca/";
const wakeup = async () => {};

// WordPress's clock: every ack and report a minute later than the last.
let clock = Date.parse("2026-12-10T08:00:00Z");
const wpTime = () => {
  clock += 60_000;
  return new Date(clock).toISOString().slice(0, 19).replace("T", " ");
};

/** SEOA_Posts::content_hash */
const postHash = (p, status) =>
  createHash("sha256")
    .update([p.title, p.content, p.excerpt ?? "", p.slug, status].join("\n"))
    .digest("hex");

const reload = async (table, id) => (await getDb().select().from(table).where(eq(table.id, id)))[0];
const commandsOf = (articleId, status) =>
  getDb()
    .select()
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.articleId, articleId),
        status ? eq(outboxCommands.status, status) : undefined,
      ),
    )
    .orderBy(outboxCommands.seq);
const eventsOf = async (siteId, code) =>
  getDb()
    .select()
    .from(siteEvents)
    .where(and(eq(siteEvents.siteId, siteId), eq(siteEvents.code, code)));
const versionsOf = (articleId) =>
  getDb().select().from(articleVersions).where(eq(articleVersions.articleId, articleId));

/** Lease the next command and answer like the plugin: the post as the payload left it. */
async function ackNext(siteId, { fail } = {}) {
  const [cmd] = await leaseCommands(siteId, { hasAccess: true });
  if (fail) {
    await ackCommand(siteId, { command_id: cmd.id, ok: false, error: fail });
    return cmd;
  }
  const p = cmd.payload.post;
  const fi = cmd.payload.featured_image;
  await ackCommand(siteId, {
    command_id: cmd.id,
    ok: true,
    result: {
      wp_post_id: 77,
      status: "publish",
      title: p.title,
      permalink: PERMALINK,
      slug: p.slug,
      modified_gmt: wpTime(),
      content_hash: postHash(p, "publish"),
      featured_media: fi ? { media_id: fi.media_id, wp_media_id: 501 } : null,
    },
  });
  return cmd;
}

/** A person's save in WordPress, as the plugin reports it (SEOA_Posts::snapshot). */
function wpReport(articleId, post, { status = "publish", ...over } = {}) {
  const p = {
    title: post.title,
    content: post.content,
    excerpt: post.excerpt ?? "",
    slug: post.slug,
    ...over,
  };
  return {
    ref: articleId,
    wp_post_id: 77,
    modified_gmt: wpTime(),
    status,
    permalink: PERMALINK,
    author: 1,
    categories: [],
    tags: [],
    featured_image: 0,
    seo: [],
    ...p,
    content_hash: postHash(p, status),
  };
}

/** A published article (optionally with an image already copied to WordPress). */
async function publishedArticle({ image = false } = {}) {
  const ctx = await reviewArticle();
  const db = getDb();
  await db
    .update(sites)
    .set({ connectionStatus: "connected", lastCheckinAt: new Date() })
    .where(eq(sites.id, ctx.site.id));
  let picture = null;
  if (image) {
    [picture] = await db
      .insert(media)
      .values({
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        source: "upload",
        storagePath: "x/kociol.webp",
        fileName: "kociol.webp",
        altText: "Kocioł gazowy",
        sha256: "d".repeat(64),
      })
      .returning();
    await db
      .update(articleVersions)
      .set({ featuredMediaId: picture.id })
      .where(eq(articleVersions.id, ctx.version.id));
  }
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
  const cmd = await ackNext(ctx.site.id);
  expect((await reload(articles, ctx.article.id)).status).toBe("published");
  return { ...ctx, picture, cmd };
}

const save = (ctx, baseVersionId, fields) =>
  saveEditor(
    {
      siteId: ctx.site.id,
      articleId: ctx.article.id,
      baseVersionId,
      fields,
      userId: ctx.user.id,
    },
    { wakeup },
  );

describe("editing after publishing", () => {
  it("an edit saved in the app goes to WordPress at once; the article stays published", async () => {
    const ctx = await publishedArticle();
    const { article, site, version } = ctx;
    const out = await save(ctx, version.id, { title: "Przegląd pieca gazowego krok po kroku" });
    expect(out.push).toBe("queued");

    let a = await reload(articles, article.id);
    expect(a).toMatchObject({
      status: "published",
      currentVersionId: out.version.id,
      publishedVersionId: version.id,
    });
    const [cmd] = await commandsOf(article.id, "pending");
    expect(cmd).toMatchObject({ kind: "upsert_post", articleVersionId: out.version.id });
    expect(cmd.payload.post).toMatchObject({
      title: "Przegląd pieca gazowego krok po kroku",
      status: "publish",
    });
    expect((await getReview(site.id, article.id)).update).toEqual({
      block: null,
      retrying: false,
    });

    await ackNext(site.id);
    a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", publishedVersionId: out.version.id });
    expect(await eventsOf(site.id, "article_updated")).toHaveLength(1);
    expect((await getReview(site.id, article.id)).update).toBeNull();
  });

  it("an edit with a broken verse placeholder is saved but not pushed", async () => {
    const ctx = await publishedArticle();
    const out = await save(ctx, ctx.version.id, {
      bodyMarkdown: `${ctx.version.bodyMarkdown}\n\n{{verse:nie-ma-takiego}}`,
    });
    expect(out.push).toBe("gate");
    expect(await commandsOf(ctx.article.id, "pending")).toEqual([]);
    expect((await getReview(ctx.site.id, ctx.article.id)).update.block).toBe("gate");
  });

  it("a new alt text alone is pushed onto the attachment WordPress already has", async () => {
    const ctx = await publishedArticle({ image: true });
    expect(ctx.cmd.payload.featured_image).toMatchObject({
      alt: "Kocioł gazowy",
      update_alt: true,
    });
    const out = await save(ctx, ctx.version.id, { imageAlt: "Serwisant przy kotle gazowym" });
    expect(out).toMatchObject({ altOnly: true, push: "queued" });
    const cmd = await ackNext(ctx.site.id);
    expect(cmd.payload.featured_image).toMatchObject({
      media_id: ctx.picture.id,
      alt: "Serwisant przy kotle gazowym",
      update_alt: true,
    });

    // A later text edit leaves the alt text in WordPress alone (it may have
    // been changed in the media library since).
    await save(ctx, ctx.version.id, { title: "Inny tytuł o przeglądzie pieca" });
    const [next] = await commandsOf(ctx.article.id, "pending");
    expect(next.payload.featured_image.update_alt).toBe(false);
  });

  it("a failed update retries by itself; a refusal over a WordPress edit doesn't", async () => {
    const ctx = await publishedArticle();
    const { article, site } = ctx;
    const out = await save(ctx, ctx.version.id, { title: "Przegląd pieca: nowy tytuł" });
    await ackNext(site.id, { fail: { code: "insert_failed", retryable: false } });
    let a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", publishAttempts: 1 });
    expect(a.publishRetryAt.getTime()).toBeGreaterThan(Date.now() + 25 * 60 * 1000);
    expect((await getReview(site.id, article.id)).update.retrying).toBe(true);

    expect((await startPublish(article.id, { wakeup })).outcome).toBe("not_due");
    const later = new Date(a.publishRetryAt.getTime() + 1000);
    expect(await publishDue({ wakeup, now: later })).toBe(1);
    await ackNext(site.id);
    a = await reload(articles, article.id);
    expect(a).toMatchObject({
      publishAttempts: 0,
      publishRetryAt: null,
      publishedVersionId: out.version.id,
    });

    await save(ctx, out.version.id, { title: "Przegląd pieca: jeszcze inny" });
    await ackNext(site.id, { fail: { code: "changed_in_wp", retryable: false } });
    a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", publishAttempts: 0, publishRetryAt: null });
  });
});

describe("edits made in WordPress (D23)", () => {
  it("become the newest version, the published one and the new baseline", async () => {
    const ctx = await publishedArticle();
    const { article, site, version, cmd } = ctx;
    const r = wpReport(article.id, cmd.payload.post, {
      title: "Przegląd pieca: poradnik 2027",
      content: cmd.payload.post.content.replace(
        "Zwykle około godziny.",
        "Zwykle około półtorej godziny.",
      ),
    });
    expect(await storeChangeReports(site.id, [r])).toBe(1);

    const a = await reload(articles, article.id);
    expect(a.status).toBe("published");
    expect(a.currentVersionId).not.toBe(version.id);
    expect(a.publishedVersionId).toBe(a.currentVersionId);
    expect(a.wpContentHash).toBe(r.content_hash);
    const v = await reload(articleVersions, a.currentVersionId);
    expect(v).toMatchObject({
      origin: "wordpress_import",
      title: "Przegląd pieca: poradnik 2027",
      bodyFormat: "markdown",
      parentVersionId: version.id,
      baseVersionId: version.id,
      gateStatus: "passed",
    });
    expect(v.bodyMarkdown).toContain("Zwykle około półtorej godziny.");
    expect(v.bodyMarkdown).toContain("## ");
    const [check] = await getDb()
      .select()
      .from(articleChecks)
      .where(eq(articleChecks.articleVersionId, v.id));
    expect(check).toMatchObject({ kind: "lint", blocking: false });
    const [stored] = await getDb()
      .select()
      .from(wpChangeReports)
      .where(eq(wpChangeReports.articleId, article.id));
    expect(stored.resultVersionId).toBe(v.id);
    expect(stored.processedAt).not.toBeNull();
    const [ev] = await eventsOf(site.id, "article_wp_edited");
    expect(ev.params).toMatchObject({ title: "Przegląd pieca: poradnik 2027", unsent: false });
    expect((await getReview(site.id, article.id)).wpEdit).toMatchObject({ unsent: false });

    // The next push from the app is accepted: it expects the edited post.
    await save(ctx, v.id, { metaDescription: "Nowy opis w Google o przeglądzie pieca." });
    const [next] = await leaseCommands(site.id, { hasAccess: true });
    expect(next.expected.content_hash).toBe(r.content_hash);
    expect(next.payload.post.title).toBe("Przegląd pieca: poradnik 2027");
  });

  it("an app edit not in WordPress yet isn't pushed over them; restoring it is explicit", async () => {
    const ctx = await publishedArticle();
    const { article, site, version, cmd } = ctx;
    const mine = await save(ctx, version.id, { title: "Mój tytuł z aplikacji o piecu" });
    const r = wpReport(article.id, cmd.payload.post, { title: "Tytuł z WordPressa o piecu" });
    await storeChangeReports(site.id, [r]);

    const cmds = await commandsOf(article.id);
    expect(cmds.at(-1)).toMatchObject({ articleVersionId: mine.version.id, status: "superseded" });
    const a = await reload(articles, article.id);
    const v = await reload(articleVersions, a.currentVersionId);
    expect(v).toMatchObject({
      origin: "wordpress_import",
      title: "Tytuł z WordPressa o piecu",
      parentVersionId: mine.version.id,
      baseVersionId: version.id,
    });
    expect((await getReview(site.id, article.id)).wpEdit.unsent).toBe(true);
    expect((await eventsOf(site.id, "article_wp_edited"))[0].params.unsent).toBe(true);

    // "Przywróć jako nową wersję" sends the app's text on purpose.
    await restoreVersion(
      {
        siteId: site.id,
        articleId: article.id,
        baseVersionId: v.id,
        versionId: mine.version.id,
        userId: ctx.user.id,
      },
      { wakeup },
    );
    const [pending] = await commandsOf(article.id, "pending");
    expect(pending.payload.post.title).toBe("Mój tytuł z aplikacji o piecu");
  });

  it("HTML the editor can't hold stays HTML and goes back unchanged (D29)", async () => {
    const ctx = await publishedArticle();
    const { article, site, cmd } = ctx;
    const html = `${cmd.payload.post.content}\n<!-- wp:gallery {"ids":[1,2]} --><figure class="wp-block-gallery"></figure><!-- /wp:gallery -->`;
    await storeChangeReports(site.id, [wpReport(article.id, cmd.payload.post, { content: html })]);
    const a = await reload(articles, article.id);
    const v = await reload(articleVersions, a.currentVersionId);
    expect(v).toMatchObject({ bodyFormat: "html", bodyHtml: html, bodyMarkdown: null });
    expect(v.wordCount).toBeGreaterThan(50);

    const editor = await getEditor(site.id, article.id);
    expect(editor).toMatchObject({ editable: true });
    expect(editor.version.bodyFormat).toBe("html");
    await save(ctx, v.id, { title: "Przegląd pieca z galerią zdjęć" });
    const [pending] = await commandsOf(article.id, "pending");
    expect(pending.payload.post.content).toBe(html);
  });

  it("moved to the bin, then published again: the status follows, no new version", async () => {
    const ctx = await publishedArticle();
    const { article, site, version, cmd } = ctx;
    await storeChangeReports(site.id, [
      wpReport(article.id, cmd.payload.post, { status: "trash" }),
    ]);
    let a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "unpublished", currentVersionId: version.id });
    expect(await versionsOf(article.id)).toHaveLength(1);
    expect((await eventsOf(site.id, "article_wp_status"))[0].params).toMatchObject({
      live: false,
    });
    expect((await getEditor(site.id, article.id)).editable).toBe(false);

    await storeChangeReports(site.id, [wpReport(article.id, cmd.payload.post)]);
    a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", currentVersionId: version.id });
    expect(await versionsOf(article.id)).toHaveLength(1);
    expect(await eventsOf(site.id, "article_wp_status")).toHaveLength(2);
  });

  it("a copy of the post (same ref, another post ID) is not the article", async () => {
    const ctx = await publishedArticle();
    const { article, site, version, cmd } = ctx;
    const copy = { ...wpReport(article.id, cmd.payload.post, { status: "draft", title: "Kopia" }) };
    copy.wp_post_id = 78;
    await storeChangeReports(site.id, [copy]);
    expect(await reload(articles, article.id)).toMatchObject({
      status: "published",
      currentVersionId: version.id,
    });
    const [r] = await getDb()
      .select()
      .from(wpChangeReports)
      .where(eq(wpChangeReports.articleId, article.id));
    expect(r.ignoredReason).toBe("other_post");
  });

  it("deleted in WordPress: unpublished and no longer linked to the post", async () => {
    const ctx = await publishedArticle();
    const { article, site, cmd } = ctx;
    const r = wpReport(article.id, cmd.payload.post, { status: "deleted" });
    r.content_hash = createHash("sha256").update("deleted:77").digest("hex");
    await storeChangeReports(site.id, [r]);
    expect(await reload(articles, article.id)).toMatchObject({
      status: "unpublished",
      wpPostId: null,
      wpContentHash: null,
    });
  });

  it("a report still waiting is imported before the editor opens, or by the sweep", async () => {
    const ctx = await publishedArticle();
    const { article, site, cmd } = ctx;
    const insert = (title) => {
      const r = wpReport(article.id, cmd.payload.post, { title });
      return getDb()
        .insert(wpChangeReports)
        .values({
          siteId: site.id,
          wpPostId: 77,
          articleId: article.id,
          modifiedGmt: new Date(`${r.modified_gmt.replace(" ", "T")}Z`),
          contentHash: r.content_hash,
          payload: r,
        });
    };
    await insert("Tytuł czekający na import");
    await getDb()
      .update(articles)
      .set({ wpChangedAt: new Date() })
      .where(eq(articles.id, article.id));
    const editor = await getEditor(site.id, article.id);
    expect(editor.version).toMatchObject({
      origin: "wordpress_import",
      title: "Tytuł czekający na import",
    });

    await insert("Tytuł z drugiej edycji");
    await publishDue({ wakeup });
    const a = await reload(articles, article.id);
    expect((await reload(articleVersions, a.currentVersionId)).title).toBe(
      "Tytuł z drugiej edycji",
    );
  });

  it("a featured image set in WordPress stays there; ours is recognised", async () => {
    const ctx = await publishedArticle({ image: true });
    const { article, site, cmd, picture } = ctx;
    await storeChangeReports(site.id, [
      wpReport(article.id, cmd.payload.post, {
        title: "Nowe zdjęcie z WordPressa",
        featured_image: 999,
      }),
    ]);
    let a = await reload(articles, article.id);
    let v = await reload(articleVersions, a.currentVersionId);
    expect(v).toMatchObject({ featuredMediaId: null, wpFeaturedMediaId: 999 });
    expect((await getEditor(site.id, article.id)).wpImage).toBe(true);
    await save(ctx, v.id, { title: "Tytuł zmieniony w aplikacji" });
    const [pending] = await commandsOf(article.id, "pending");
    expect(Object.hasOwn(pending.payload, "featured_image")).toBe(false);
    await ackNext(site.id);

    // Back to our image (attachment 501, set by the first push's ack).
    const now = await reload(articles, article.id);
    const pushed = await reload(articleVersions, now.currentVersionId);
    await storeChangeReports(site.id, [
      wpReport(
        article.id,
        { ...cmd.payload.post, title: pushed.title },
        { title: "Znowu nasze zdjęcie", featured_image: 501 },
      ),
    ]);
    a = await reload(articles, article.id);
    v = await reload(articleVersions, a.currentVersionId);
    expect(v).toMatchObject({ featuredMediaId: picture.id, wpFeaturedMediaId: null });
  });

  it("a lost first ack, then an edit in WordPress: the refusal waits for the import", async () => {
    const ctx = await reviewArticle();
    const { article, site } = ctx;
    await getDb().update(sites).set({ connectionStatus: "connected" }).where(eq(sites.id, site.id));
    await getDb()
      .update(articles)
      .set({ publishAt: new Date(Date.now() - HOUR), approvalDueAt: new Date(Date.now() - HOUR) })
      .where(eq(articles.id, article.id));
    await startPublish(article.id, { wakeup });
    const cmd = await ackNext(site.id, {
      fail: { code: "changed_in_wp", message: "edited", retryable: false },
    });
    let a = await reload(articles, article.id);
    expect(a.status).toBe("approved");
    expect(a.publishRetryAt.getTime()).toBeGreaterThan(Date.now());
    expect(await eventsOf(site.id, "article_publish_retry")).toEqual([]);
    expect(await getDb().select().from(incidents).where(eq(incidents.siteId, site.id))).toEqual([]);

    await storeChangeReports(site.id, [
      wpReport(article.id, cmd.payload.post, { title: "Poprawione w WordPressie" }),
    ]);
    a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", wpPostId: 77, publishRetryAt: null });
    expect(await eventsOf(site.id, "article_published")).toHaveLength(1);
  });
});

describe("one push at a time and late acks (M5 review #7, #8, #10)", () => {
  const expireLeases = (articleId) =>
    getDb()
      .update(outboxCommands)
      .set({ leaseExpiresAt: new Date(Date.now() - 60_000) })
      .where(and(eq(outboxCommands.articleId, articleId), eq(outboxCommands.status, "leased")));

  /** The plugin's answer to `cmd` (its post as the payload left it). */
  const okResult = (cmd) => {
    const p = cmd.payload.post;
    return {
      wp_post_id: 77,
      status: "publish",
      title: p.title,
      permalink: PERMALINK,
      slug: p.slug,
      modified_gmt: wpTime(),
      content_hash: postHash(p, "publish"),
    };
  };

  it("a lost ack and a quick second edit: the older push is acked first, no false import", async () => {
    const ctx = await publishedArticle();
    const { article, site } = ctx;
    const v2 = await save(ctx, ctx.version.id, { title: "Druga wersja" });
    const [c2] = await leaseCommands(site.id, { hasAccess: true }); // runs, ack lost
    const result2 = okResult(c2);
    const v3 = await save(ctx, v2.version.id, { title: "Trzecia wersja" });

    // While C2 is out, C3 waits.
    expect(await leaseCommands(site.id, { hasAccess: true })).toEqual([]);
    await expireLeases(article.id);
    // C2 goes out again (not superseded); the plugin's repeated() acks it.
    const again = await leaseCommands(site.id, { hasAccess: true });
    expect(again.map((c) => c.id)).toEqual([c2.id]);
    await ackCommand(site.id, { command_id: c2.id, ok: true, result: result2 });

    // Now C3, expecting the state C2 left.
    const [c3] = await leaseCommands(site.id, { hasAccess: true });
    expect(c3.payload.post.title).toBe("Trzecia wersja");
    expect(c3.expected.content_hash).toBe(result2.content_hash);
    await ackCommand(site.id, { command_id: c3.id, ok: true, result: okResult(c3) });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "published", publishedVersionId: v3.version.id });
    expect((await versionsOf(article.id)).map((v) => v.origin)).not.toContain("wordpress_import");
  });

  it("a WordPress edit supersedes a leased push too; its late ack doesn't move the baseline", async () => {
    const ctx = await publishedArticle();
    const { article, site } = ctx;
    await save(ctx, ctx.version.id, { title: "Z aplikacji" });
    const [c2] = await leaseCommands(site.id, { hasAccess: true }); // not run (time budget)
    const late = okResult(c2);

    await storeChangeReports(site.id, [
      wpReport(article.id, ctx.cmd.payload.post, { title: "Poprawione w WordPressie" }),
    ]);
    let a = await reload(articles, article.id);
    const imported = { hash: a.wpContentHash, version: a.publishedVersionId };
    expect((await reload(outboxCommands, c2.id)).status).toBe("superseded");

    // Its lease ends: it never goes out again over the person's edit.
    await expireLeases(article.id);
    expect(await leaseCommands(site.id, { hasAccess: true })).toEqual([]);

    // A late ack of it (from before the edit) is recorded, nothing more.
    expect(await ackCommand(site.id, { command_id: c2.id, ok: true, result: late })).toEqual({
      status: "superseded",
      late: true,
    });
    a = await reload(articles, article.id);
    expect(a.wpContentHash).toBe(imported.hash);
    expect(a.publishedVersionId).toBe(imported.version);
  });

  it("a late failure ack of a command that already failed changes nothing", async () => {
    const ctx = await reviewArticle();
    const { article, site } = ctx;
    await getDb().update(sites).set({ connectionStatus: "connected" }).where(eq(sites.id, site.id));
    await getDb()
      .update(articles)
      .set({ publishAt: new Date(Date.now() - HOUR), approvalDueAt: new Date(Date.now() - HOUR) })
      .where(eq(articles.id, article.id));
    await startPublish(article.id, { wakeup });
    const [c1] = await leaseCommands(site.id, { hasAccess: true });
    // Too many leases: the command fails and the article waits for its retry.
    await getDb()
      .update(outboxCommands)
      .set({ leaseCount: 5, leaseExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(outboxCommands.id, c1.id));
    await leaseCommands(site.id, { hasAccess: true });
    const before = await reload(articles, article.id);
    expect(before.status).toBe("approved");
    const incidentsBefore = await getDb()
      .select()
      .from(incidents)
      .where(eq(incidents.siteId, site.id));

    const out = await ackCommand(site.id, {
      command_id: c1.id,
      ok: false,
      error: { code: "timeout", message: "late", retryable: false },
    });
    expect(out).toEqual({ status: "failed", late: true });
    const after = await reload(articles, article.id);
    expect(after).toMatchObject({
      status: "approved",
      publishAttempts: before.publishAttempts,
    });
    expect(after.publishRetryAt.getTime()).toBe(before.publishRetryAt.getTime());
    expect(
      await getDb().select().from(incidents).where(eq(incidents.siteId, site.id)),
    ).toHaveLength(incidentsBefore.length);
  });

  it("WordPress keeps the post as a draft: unpublished, told, and no endless publishing (M5 review #13)", async () => {
    const ctx = await reviewArticle();
    const { article, site } = ctx;
    await getDb().update(sites).set({ connectionStatus: "connected" }).where(eq(sites.id, site.id));
    await getDb()
      .update(articles)
      .set({ publishAt: new Date(Date.now() - HOUR), approvalDueAt: new Date(Date.now() - HOUR) })
      .where(eq(articles.id, article.id));
    await startPublish(article.id, { wakeup });
    const [c1] = await leaseCommands(site.id, { hasAccess: true });
    await ackCommand(site.id, {
      command_id: c1.id,
      ok: true,
      result: { ...okResult(c1), status: "pending" },
    });
    const a = await reload(articles, article.id);
    expect(a).toMatchObject({ status: "unpublished", wpPostId: 77, publishedVersionId: null });
    const [ev] = await eventsOf(site.id, "article_wp_status");
    expect(ev.params).toMatchObject({ live: false, held: true });
    const [inc] = await getDb().select().from(incidents).where(eq(incidents.siteId, site.id));
    expect(inc.details).toMatchObject({ error: "wp_status", wp_status: "pending" });
  });
});
