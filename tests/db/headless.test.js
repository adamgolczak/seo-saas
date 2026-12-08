// Headless WordPress (D137): joining an existing site at connect, the public
// address held against other customers, changing it in Ustawienia, the
// indexing check on the public address and the daily check of both
// addresses (noindex on WordPress's, SEO tags on the public one).
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { articles, auditLog, siteEvents, sites, wpPosts } from "@/db/schema/index.js";
import { challengeFor, createConnectCode, exchangeConnectCode } from "@/lib/plugin/connect.js";
import {
  SiteAddressError,
  createSite,
  findOtherCustomerSiteByKey,
  setPostsFolder,
  setPublicUrl,
} from "@/lib/sites.js";
import { isHeadless } from "@/lib/site-address.js";
import { setSiteAuth } from "@/lib/site-auth.js";
import { queueDueHeadlessChecks, requestHeadlessCheck, runHeadlessCheck } from "@/lib/headless.js";
import { startPublish } from "@/lib/articles/publish.js";
import { runIndexCheck } from "@/lib/articles/indexing.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import {
  connectedSite,
  customerWithAccess,
  newInstallId,
  newVerifier,
  pluginEnv,
} from "../helpers/plugin.js";
import { reviewArticle } from "../helpers/review.js";
import { coreSite, fakeSite, page, POST, urlset } from "../helpers/fake-site.js";

beforeEach(resetDb);
afterAll(closeDb);

const reload = async (id) => (await getDb().select().from(sites).where(eq(sites.id, id)))[0];

/** Connect the WordPress at `wpUrl` to the customer's existing `site`. */
async function join(c, site, wpUrl) {
  const verifier = newVerifier();
  const code = await createConnectCode({
    customerId: c.customerId,
    siteId: site.id,
    userId: c.user.id,
    siteUrl: wpUrl,
    codeChallenge: challengeFor(verifier),
  });
  return exchangeConnectCode({
    code,
    verifier,
    installId: newInstallId(),
    env: pluginEnv(wpUrl),
  });
}

async function headlessSite(customer) {
  const c = customer ?? (await customerWithAccess());
  const site = await createSite({ customerId: c.customerId, url: "https://example.pl" });
  await join(c, site, "https://wp.example.pl");
  return { ...c, site: await reload(site.id) };
}

describe("connect: join an existing site", () => {
  it("keeps the public address and takes WordPress's as the second one", async () => {
    const { site } = await headlessSite();
    expect(site).toMatchObject({
      url: "https://example.pl",
      homeUrlKey: "wp.example.pl",
      connectionStatus: "connected",
    });
    expect(isHeadless(site)).toBe(true);
  });

  it("another customer can't connect a WordPress on the public address", async () => {
    const a = await headlessSite();
    const b = await customerWithAccess();
    expect(await findOtherCustomerSiteByKey("example.pl", b.customerId)).toMatchObject({
      id: a.site.id,
    });
    expect(await findOtherCustomerSiteByKey("example.pl", a.customerId)).toBeNull();
    const own = await createSite({ customerId: b.customerId, url: "https://example.pl" });
    await expect(join(b, own, "https://example.pl")).rejects.toMatchObject({ code: "url_taken" });
  });

  it("a site never connected doesn't hold its typed address", async () => {
    const a = await customerWithAccess();
    await createSite({ customerId: a.customerId, url: "https://example.pl" });
    const b = await customerWithAccess();
    expect(await findOtherCustomerSiteByKey("example.pl", b.customerId)).toBeNull();
  });
});

describe("setPublicUrl", () => {
  it("changes the public address, audits it and queues the check", async () => {
    const c = await connectedSite({ url: "https://firma.pl" });
    const changed = [];
    const r = await setPublicUrl({
      customerId: c.customerId,
      siteId: c.siteId,
      url: "www.Nowa-Firma.pl/",
      userId: c.user.id,
      onChanged: async (s) => changed.push(s.id),
    });
    expect(r.changed).toBe(true);
    const s = await reload(c.siteId);
    expect(s).toMatchObject({ url: "https://www.nowa-firma.pl", homeUrlKey: "firma.pl" });
    expect(isHeadless(s)).toBe(true);
    expect(changed).toEqual([c.siteId]);
    const [a] = await getDb()
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.siteId, c.siteId), eq(auditLog.action, "site.public_url_changed")));
    expect(a.data).toMatchObject({
      before: "https://firma.pl",
      after: "https://www.nowa-firma.pl",
    });
    // The same address again changes nothing.
    const again = await setPublicUrl({
      customerId: c.customerId,
      siteId: c.siteId,
      url: "https://www.nowa-firma.pl",
      userId: c.user.id,
    });
    expect(again.changed).toBe(false);
  });

  it("refuses another customer's address, the customer's other site, bad URLs", async () => {
    const other = await connectedSite({ url: "https://inna.pl" });
    const c = await connectedSite({ url: "https://firma.pl" });
    const set = (url) =>
      setPublicUrl({ customerId: c.customerId, siteId: c.siteId, url, userId: c.user.id });
    await expect(set("https://www.inna.pl")).rejects.toMatchObject({ code: "url_taken" });
    await expect(set("ftp://x.pl")).rejects.toMatchObject({ code: "invalid_url" });
    await expect(set("https://firma.pl/?a=1")).rejects.toMatchObject({ code: "invalid_url" });
    const second = await createSite({
      customerId: c.customerId,
      url: "https://druga.pl",
      skipLimit: true,
    });
    await getDb()
      .update(sites)
      .set({ homeUrlKey: "druga.pl", connectionStatus: "connected" })
      .where(eq(sites.id, second.id));
    await expect(set("https://druga.pl")).rejects.toMatchObject({ code: "url_own" });
    expect(other.siteId).toBeTruthy();
  });

  it("needs a connected site", async () => {
    const c = await customerWithAccess();
    const site = await createSite({ customerId: c.customerId, url: "https://firma.pl" });
    await expect(
      setPublicUrl({ customerId: c.customerId, siteId: site.id, url: "https://x.pl" }),
    ).rejects.toMatchObject({ code: "not_connected" });
  });
});

describe("indexing check on a headless site", () => {
  it("checks the article on the public address", async () => {
    const ctx = await reviewArticle();
    const db = getDb();
    await db
      .update(sites)
      .set({
        url: "https://firma.pl",
        homeUrlKey: "wp.firma.pl",
        connectionStatus: "connected",
        lastCheckinAt: new Date(),
      })
      .where(eq(sites.id, ctx.site.id));
    await db
      .update(articles)
      .set({
        publishAt: new Date(Date.now() - 3600_000),
        status: "approved",
        approvedVersionId: ctx.version.id,
        approvalDueAt: null,
      })
      .where(eq(articles.id, ctx.article.id));
    await startPublish(ctx.article.id, { wakeup: async () => {} });
    const [cmd] = await leaseCommands(ctx.site.id, { hasAccess: true });
    await ackCommand(ctx.site.id, {
      command_id: cmd.id,
      ok: true,
      result: {
        wp_post_id: 77,
        status: "publish",
        title: cmd.payload.post.title,
        permalink: "https://wp.firma.pl/przeglad-pieca/",
        slug: cmd.payload.post.slug,
        modified_gmt: "2026-12-10 08:00:00",
        content_hash: "c".repeat(64),
      },
    });
    const [pub] = await db
      .select()
      .from(siteEvents)
      .where(and(eq(siteEvents.siteId, ctx.site.id), eq(siteEvents.code, "article_published")));
    expect(pub.params.url).toBe(POST);
    const fake = fakeSite(coreSite());
    const r = await runIndexCheck(ctx.article.id, { request: fake.request });
    expect(r.outcome).toBe("ok");
    expect(fake.calls[0]).toBe(POST);
    expect(fake.calls.some((u) => u.includes("wp.firma.pl"))).toBe(false);
  });
});

describe("the daily check of both addresses", () => {
  const wpOpen = page({ canonical: "https://wp.example.pl/" });
  const pubBare = {
    status: 200,
    headers: { "content-type": "text/html" },
    body: "<html><head><title>Example</title></head><body>Front</body></html>",
  };
  const pubGood = page({
    canonical: "https://example.pl/",
    head: '<meta name="description" content="Opis">',
  });
  const events = (siteId) =>
    getDb().select().from(siteEvents).where(eq(siteEvents.siteId, siteId)).orderBy(siteEvents.at);

  it("sends the site's .htaccess login to both addresses (D139)", async () => {
    const { site, user } = await headlessSite();
    await setSiteAuth({ site, userId: user.id, user: "lifehouse", password: "password" });
    const seen = [];
    const base = fakeSite({ "https://wp.example.pl/": wpOpen, "https://example.pl/": pubGood });
    const request = (url, opts) => {
      seen.push([url, opts.headers?.authorization ?? null]);
      return base.request(url, opts);
    };
    await runHeadlessCheck(site.id, { request });
    const basic = `Basic ${Buffer.from("lifehouse:password").toString("base64")}`;
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every(([, auth]) => auth === basic)).toBe(true);
  });

  it("warns once about an open WordPress and a bare public page, then all clear", async () => {
    const { site } = await headlessSite();
    let fake = fakeSite({ "https://wp.example.pl/": wpOpen, "https://example.pl/": pubBare });
    const first = await runHeadlessCheck(site.id, { request: fake.request });
    expect(first).toEqual({
      outcome: "problem",
      problems: ["wp_indexable", "public_no_description"],
    });
    await runHeadlessCheck(site.id, { request: fake.request });
    let ev = await events(site.id);
    expect(ev.map((e) => e.code)).toEqual(["headless_problem"]);
    expect(ev[0].params.problems).toEqual(["wp_indexable", "public_no_description"]);

    fake = fakeSite({
      "https://wp.example.pl/": page({ robots: "noindex, nofollow" }),
      "https://example.pl/": pubGood,
    });
    expect((await runHeadlessCheck(site.id, { request: fake.request })).outcome).toBe("ok");
    ev = await events(site.id);
    expect(ev.map((e) => e.code)).toEqual(["headless_problem", "headless_ok"]);
    const s = await reload(site.id);
    expect(s.headlessCheck.wp).toMatchObject({ state: "noindex", source: "meta" });
    expect(s.headlessCheckedAt).toBeInstanceOf(Date);
  });

  it("a redirect from WordPress's address to the public one is fine", async () => {
    const { site } = await headlessSite();
    const fake = fakeSite({
      "https://wp.example.pl/": { status: 301, headers: { location: "https://example.pl/" } },
      "https://example.pl/": pubGood,
    });
    expect(await runHeadlessCheck(site.id, { request: fake.request })).toMatchObject({
      outcome: "ok",
    });
  });

  it("canonical on WordPress's address is a problem", async () => {
    const { site } = await headlessSite();
    const fake = fakeSite({
      "https://wp.example.pl/": page({ robots: "noindex" }),
      "https://example.pl/": page({
        canonical: "https://wp.example.pl/",
        head: '<meta name="description" content="Opis">',
      }),
    });
    expect((await runHeadlessCheck(site.id, { request: fake.request })).problems).toEqual([
      "public_wp_address",
    ]);
  });

  it("a site that isn't headless has nothing checked and its old result cleared", async () => {
    const c = await connectedSite({ url: "https://firma.pl" });
    await getDb()
      .update(sites)
      .set({ headlessCheck: { problems: [] }, headlessCheckedAt: new Date() })
      .where(eq(sites.id, c.siteId));
    expect(await runHeadlessCheck(c.siteId, { request: fakeSite({}).request })).toEqual({
      outcome: "not_headless",
    });
    expect((await reload(c.siteId)).headlessCheck).toBeNull();
    expect(await requestHeadlessCheck(await reload(c.siteId))).toEqual({
      outcome: "not_headless",
    });
  });

  it("maintenance queues headless sites not checked for a day; manual checks wait 2 minutes", async () => {
    const { site } = await headlessSite();
    await connectedSite({ url: "https://firma.pl" });
    const sent = [];
    const send = async (id) => sent.push(id);
    expect(await queueDueHeadlessChecks({ send })).toBe(1);
    expect(sent).toEqual([site.id]);
    await getDb().update(sites).set({ headlessCheckedAt: new Date() }).where(eq(sites.id, site.id));
    expect(await queueDueHeadlessChecks({ send })).toBe(0);
    expect(await requestHeadlessCheck(await reload(site.id), { send })).toEqual({
      outcome: "too_soon",
    });
    expect(
      await requestHeadlessCheck(await reload(site.id), {
        send,
        now: new Date(Date.now() + 3 * 60_000),
      }),
    ).toEqual({ outcome: "queued" });
  });
});

describe("article folder (D156)", () => {
  const goodPost = page({
    canonical: "https://example.pl/czytelnia/jak-czytac",
    head: '<meta name="description" content="Opis"><script type="application/ld+json">{}</script>',
  });

  async function withPost(site) {
    await getDb().insert(wpPosts).values({
      siteId: site.id,
      wpPostId: 7,
      postType: "post",
      wpStatus: "publish",
      title: "Jak czytać",
      slug: "jak-czytac",
      permalink: "https://wp.example.pl/jak-czytac/",
      modifiedGmt: new Date(),
    });
  }

  it("finds the folder in the public sitemap and checks that page", async () => {
    const { site } = await headlessSite();
    await withPost(site);
    const fake = fakeSite({
      "https://example.pl/sitemap.xml": urlset(
        "https://example.pl/",
        "https://example.pl/czytelnia/jak-czytac",
      ),
      "https://wp.example.pl/jak-czytac/": page({ robots: "noindex" }),
      "https://example.pl/czytelnia/jak-czytac": goodPost,
    });
    const r = await runHeadlessCheck(site.id, { request: fake.request });
    expect(r.outcome).toBe("ok");
    const s = await reload(site.id);
    expect(s.postsPath).toBe("/czytelnia/{slug}");
    expect(s.headlessCheck.public.url).toBe("https://example.pl/czytelnia/jak-czytac");
    expect(s.headlessCheck.postsPathDetected).toEqual({
      postsPath: "/czytelnia/{slug}",
      url: "https://example.pl/czytelnia/jak-czytac",
    });
  });

  it("falls back to the home page's links; same path as WordPress stores ''", async () => {
    const { site } = await headlessSite();
    await withPost(site);
    const fake = fakeSite({
      "https://example.pl/": {
        status: 200,
        headers: { "content-type": "text/html" },
        body: '<html><head><title>x</title></head><body><a href="/jak-czytac/">Jak</a></body></html>',
      },
    });
    await runHeadlessCheck(site.id, { request: fake.request });
    expect((await reload(site.id)).postsPath).toBe("");
  });

  it("nothing found: stays unset; the customer's folder is never replaced", async () => {
    const { site, customerId, user } = await headlessSite();
    await withPost(site);
    await runHeadlessCheck(site.id, { request: fakeSite({}).request });
    expect((await reload(site.id)).postsPath).toBeNull();

    await expect(
      setPostsFolder({ customerId, siteId: site.id, folder: "../x", userId: user.id }),
    ).rejects.toBeInstanceOf(SiteAddressError);
    const { changed } = await setPostsFolder({
      customerId,
      siteId: site.id,
      folder: "/blog/",
      userId: user.id,
    });
    expect(changed).toBe(true);
    const fake = fakeSite({
      "https://example.pl/sitemap.xml": urlset("https://example.pl/czytelnia/jak-czytac"),
    });
    await runHeadlessCheck(site.id, { request: fake.request });
    const s = await reload(site.id);
    expect(s.postsPath).toBe("/blog/{slug}");
    expect(s.headlessCheck.public.url).toBe("https://example.pl/blog/jak-czytac");
    expect(fake.calls).not.toContain("https://example.pl/sitemap.xml");
  });
});
