// Posts from WordPress (D158): the "Z WordPressa" list, taking a post over
// through the plugin's `adopt_post`, the article it becomes, an edit pushed
// back without touching its focus keyword, and what never counts it.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { articles, articleVersions, outboxCommands, sites, wpPosts } from "@/db/schema/index.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import {
  AdoptError,
  adoptedArticleId,
  requestAdoption,
  wordpressPosts,
} from "@/lib/articles/adopt.js";
import { getReview, listSiteArticles } from "@/lib/articles/review.js";
import { saveEditor } from "@/lib/articles/editor.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite } from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const HASH = "a".repeat(64);
const noWake = async () => {};

async function setup({ version = "0.1.7" } = {}) {
  const ctx = await connectedSite();
  await db().update(sites).set({ pluginVersion: version }).where(eq(sites.id, ctx.siteId));
  await db().delete(outboxCommands).where(eq(outboxCommands.siteId, ctx.siteId));
  await db()
    .insert(wpPosts)
    .values([
      {
        siteId: ctx.siteId,
        wpPostId: 41,
        postType: "post",
        wpStatus: "publish",
        title: "Stary wpis",
        slug: "stary-wpis",
        permalink: "https://firma.pl/stary-wpis/",
        modifiedGmt: new Date("2026-01-02T10:00:00Z"),
      },
      {
        siteId: ctx.siteId,
        wpPostId: 42,
        postType: "page",
        wpStatus: "publish",
        title: "Kontakt",
        slug: "kontakt",
        permalink: "https://firma.pl/kontakt/",
      },
      {
        siteId: ctx.siteId,
        wpPostId: 43,
        postType: "post",
        wpStatus: "draft",
        title: "Szkic",
        slug: "szkic",
      },
    ]);
  const [site] = await db().select().from(sites).where(eq(sites.id, ctx.siteId));
  return { ...ctx, site };
}

const snapshot = (ref, over = {}) => ({
  ref,
  wp_post_id: 41,
  modified_gmt: "2026-01-02 10:00:00",
  date_gmt: "2025-11-20 08:00:00",
  content_hash: HASH,
  status: "publish",
  title: "Stary wpis",
  content: "<p>Pierwszy akapit starego wpisu.</p>\n<h2>Śródtytuł</h2>\n<p>Drugi akapit.</p>",
  excerpt: "",
  slug: "stary-wpis",
  permalink: "https://firma.pl/stary-wpis/",
  author: 0,
  categories: [],
  tags: [],
  featured_image: 0,
  seo: { title: "", description: "Opis z Yoasta." },
  adopted: true,
  ...over,
});

/** Request the take-over, lease it like the plugin and answer. */
async function adopt(ctx, over = {}) {
  await requestAdoption(
    { siteId: ctx.siteId, wpPostId: 41, userId: ctx.user.id },
    { wakeup: noWake },
  );
  const [cmd] = await leaseCommands(ctx.siteId, { hasAccess: true });
  expect(cmd).toMatchObject({ kind: "adopt_post", payload: { wp_post_id: 41 } });
  const out = await ackCommand(ctx.siteId, {
    command_id: cmd.id,
    ok: true,
    result: snapshot(cmd.payload.ref, over),
  });
  return { cmd, out };
}

describe("the Z WordPressa list", () => {
  it("lists published posts only, then shows the waiting and adopted states", async () => {
    const ctx = await setup();
    let list = await wordpressPosts(ctx.site);
    expect(list.map((p) => [p.wpPostId, p.state])).toEqual([[41, null]]);
    expect(list[0].url).toBe("https://firma.pl/stary-wpis/");

    await requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake });
    list = await wordpressPosts(ctx.site);
    expect(list[0].state).toBe("adopting");
    // A second click while it waits doesn't queue another command.
    const again = await requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake });
    expect(again.again).toBe(true);
    const cmds = await db()
      .select()
      .from(outboxCommands)
      .where(eq(outboxCommands.siteId, ctx.siteId));
    expect(cmds).toHaveLength(1);
  });

  it("refuses pages, drafts, unknown posts and old plugins", async () => {
    const ctx = await setup({ version: "0.1.6" });
    for (const wpPostId of [42, 43, 99]) {
      await expect(
        requestAdoption({ siteId: ctx.siteId, wpPostId }, { wakeup: noWake }),
      ).rejects.toMatchObject({ code: "not_found" });
    }
    await expect(
      requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake }),
    ).rejects.toBeInstanceOf(AdoptError);
  });
});

describe("taking a post over", () => {
  it("makes a published article without a topic, its text as version 1", async () => {
    const ctx = await setup();
    const { cmd, out } = await adopt(ctx);
    expect(out).toEqual({ status: "acked" });
    const id = await adoptedArticleId(ctx.siteId, 41);
    expect(id).toBe(cmd.payload.ref);
    const [a] = await db().select().from(articles).where(eq(articles.id, id));
    expect(a).toMatchObject({
      origin: "wordpress",
      calendarItemId: null,
      status: "published",
      wpPostId: 41,
      wpContentHash: HASH,
      publishAt: new Date("2025-11-20T08:00:00Z"),
    });
    expect(a.publishedVersionId).toBe(a.currentVersionId);
    const [v] = await db()
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, a.currentVersionId));
    expect(v).toMatchObject({
      versionNo: 1,
      origin: "wordpress_import",
      title: "Stary wpis",
      metaTitle: null,
      metaDescription: "Opis z Yoasta.",
      bodyFormat: "markdown",
      gateStatus: "passed",
    });
    expect(v.bodyMarkdown).toContain("## Śródtytuł");
    // The post's text isn't kept twice on the command row.
    const [row] = await db().select().from(outboxCommands).where(eq(outboxCommands.id, cmd.id));
    expect(row.ackResult.content).toBeUndefined();

    // The review screen opens without a calendar item; the list links it.
    const review = await getReview(ctx.siteId, id);
    expect(review.item).toBeNull();
    expect((await wordpressPosts(ctx.site))[0]).toMatchObject({ state: "adopted", articleId: id });
    // Not one of the app's articles (tabs, plan usage).
    const tabs = await listSiteArticles(ctx.siteId);
    expect(Object.values(tabs).flat()).toHaveLength(0);
    // "Edytuj" again opens the same article.
    expect(await requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake })).toEqual(
      { articleId: id },
    );
  });

  it("an edit goes back to WordPress without a focus keyword", async () => {
    const ctx = await setup();
    await adopt(ctx);
    const id = await adoptedArticleId(ctx.siteId, 41);
    const [a] = await db().select().from(articles).where(eq(articles.id, id));
    const out = await saveEditor(
      {
        siteId: ctx.siteId,
        articleId: id,
        baseVersionId: a.currentVersionId,
        fields: { title: "Stary wpis, poprawiony" },
        userId: ctx.user.id,
      },
      { wakeup: noWake },
    );
    expect(out.version.origin).toBe("customer_edit");
    const [push] = await db()
      .select()
      .from(outboxCommands)
      .where(and(eq(outboxCommands.articleId, id), eq(outboxCommands.kind, "upsert_post")));
    expect(push.payload.ref).toBe(id);
    expect(push.payload.post.title).toBe("Stary wpis, poprawiony");
    expect(push.payload.seo).toEqual({ description: "Opis z Yoasta." });
  });

  it("a post marked by an earlier lost take-over is asked for with that ref", async () => {
    const ctx = await setup();
    await requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake });
    const [first] = await leaseCommands(ctx.siteId, { hasAccess: true });
    const old = "0190a5b2-0000-7000-8000-000000000001";
    await ackCommand(ctx.siteId, {
      command_id: first.id,
      ok: false,
      error: { code: "has_ref", message: old, retryable: false },
    });
    expect((await wordpressPosts(ctx.site))[0]).toMatchObject({
      state: "failed",
      error: "has_ref",
    });
    await requestAdoption({ siteId: ctx.siteId, wpPostId: 41 }, { wakeup: noWake });
    const [second] = await leaseCommands(ctx.siteId, { hasAccess: true });
    expect(second.payload.ref).toBe(old);
  });

  it("an answer about another post is refused", async () => {
    const ctx = await setup();
    const { out } = await adopt(ctx, { wp_post_id: 77 });
    expect(out).toEqual({ status: "failed" });
    expect(await adoptedArticleId(ctx.siteId, 41)).toBeNull();
  });
});
