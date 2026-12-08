// Author consent (D145): an author with "Wymaga zgody autora na publikację"
// approves every text credited to them, through their own link, before it
// publishes. The customer can't approve for them (only change the author);
// the app sends and renews the link itself; Pro only.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import {
  articles,
  articleVersions,
  customers,
  emailLog,
  reviewComments,
  reviewLinks,
  siteAuthors,
  siteEvents,
  sites,
  wpUsers,
} from "@/db/schema/index.js";
import {
  approveByLink,
  findReviewLink,
  refuseByLink,
  sendReviewLink,
  updateAuthorReview,
} from "@/lib/review-links.js";
import { approveArticle, saveCustomerVersion } from "@/lib/articles/review.js";
import { startPublish } from "@/lib/articles/publish.js";
import { authorConsent } from "@/lib/author-consent.js";
import {
  CONSENT_MAX_SENDS,
  CONSENT_REMIND_AFTER_MS,
  sendConsentLinks,
} from "@/lib/notify/consent.js";
import { sendReviewReminders } from "@/lib/notify/reminders.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

vi.mock("@/jobs/producer.js", () => ({ sendJob: async () => "job-id" }));

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const HOUR = 60 * 60 * 1000;
const tokenOf = (url) => url.split("/opinia/")[1];
const reload = async (id) => (await db().select().from(articles).where(eq(articles.id, id)))[0];

/** An article in review credited to "Anna Nowak" (WordPress user 7), who must consent. */
async function consentArticle({ manual = false, consent = true, email = "anna@firma.pl" } = {}) {
  const ctx = await reviewArticle({ manual });
  await db()
    .insert(wpUsers)
    .values({ siteId: ctx.site.id, wpUserId: 7, displayName: "Anna", roles: ["author"] });
  const [author] = await db()
    .insert(siteAuthors)
    .values({
      siteId: ctx.site.id,
      wpUserId: 7,
      name: "Anna Nowak",
      reviewEmail: email,
      consentRequired: consent,
    })
    .returning();
  await db()
    .update(articleVersions)
    .set({ authorWpUserId: 7 })
    .where(eq(articleVersions.id, ctx.version.id));
  return { ...ctx, author, article: await reload(ctx.article.id) };
}

/** The app's own consent sends (the sweep), capturing the e-mail jobs. */
async function sweep(now = new Date()) {
  const jobs = [];
  const n = await sendConsentLinks({ now, send: async (_q, data) => jobs.push(data) });
  return { n, jobs };
}

/** The author's open link token, from a fresh send by the sweep. */
async function authorToken(ctx) {
  const res = await sendReviewLink(
    { siteId: ctx.site.id, articleId: ctx.article.id, authorId: ctx.author.id, system: true },
    { send: async () => {} },
  );
  return tokenOf(res.url);
}

/** A connected site with the article's publish hour (and window) an hour ago. */
async function makeDue(ctx, { approved = false } = {}) {
  await db()
    .update(sites)
    .set({ connectionStatus: "connected", lastCheckinAt: new Date() })
    .where(eq(sites.id, ctx.site.id));
  const publishAt = new Date(Date.now() - HOUR);
  await db()
    .update(articles)
    .set({
      publishAt,
      approvalDueAt: ctx.article.requiresManualApproval ? null : publishAt,
      ...(approved
        ? {
            status: "approved",
            approvedVersionId: ctx.version.id,
            approvedBy: "customer",
            approvalDueAt: null,
          }
        : {}),
    })
    .where(eq(articles.id, ctx.article.id));
}

describe("who approves", () => {
  it("the customer can't approve a text whose author must consent", async () => {
    const ctx = await consentArticle();
    await expect(
      approveArticle({
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        versionId: ctx.version.id,
        userId: ctx.user.id,
      }),
    ).rejects.toMatchObject({ code: "author_consent" });
  });

  it("the author's link approves even without 'Może akceptować'", async () => {
    const ctx = await consentArticle();
    expect((await authorConsent(db(), ctx.article)).needed).toBe(true);
    const token = await authorToken(ctx);
    expect(await approveByLink({ token, versionId: ctx.version.id })).toEqual({
      status: "approved",
    });
    const c = await authorConsent(db(), await reload(ctx.article.id));
    expect(c).toMatchObject({ needed: true, given: true });
  });

  it("nobody else's link approves for the author, even with its own approval switch", async () => {
    const ctx = await consentArticle();
    await db().update(sites).set({ reviewLinkMode: "anyone" }).where(eq(sites.id, ctx.site.id));
    const res = await sendReviewLink(
      {
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        userId: ctx.user.id,
        name: "Wspólnik",
        canApprove: true,
      },
      { send: async () => {} },
    );
    await expect(
      approveByLink({ token: tokenOf(res.url), versionId: ctx.version.id }),
    ).rejects.toMatchObject({ code: "no_approve" });
  });

  it("is off on Starter (no review links, so nobody could consent)", async () => {
    const ctx = await consentArticle();
    await db()
      .update(customers)
      .set({ planOverrideCode: "starter" })
      .where(eq(customers.id, ctx.site.customerId));
    expect((await authorConsent(db(), ctx.article)).needed).toBe(false);
  });

  it("an edit by the customer sends an author-approved text back to the author", async () => {
    const ctx = await consentArticle();
    await approveByLink({ token: await authorToken(ctx), versionId: ctx.version.id });
    const { version } = await saveCustomerVersion({
      siteId: ctx.site.id,
      articleId: ctx.article.id,
      baseVersionId: ctx.version.id,
      userId: ctx.user.id,
      changes: { title: "Przegląd pieca: nowy tytuł" },
    });
    const a = await reload(ctx.article.id);
    expect(a).toMatchObject({ status: "in_review", currentVersionId: version.id });
    expect(version.title).toBe("Przegląd pieca: nowy tytuł");
    expect((await authorConsent(db(), a)).given).toBe(false);
  });
});

describe("publishing", () => {
  it("holds an auto-publish article until the author consents, with one Dziennik entry", async () => {
    const ctx = await consentArticle();
    await makeDue(ctx);
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toEqual({
      outcome: "author_consent",
    });
    await startPublish(ctx.article.id, { wakeup: async () => {} });
    const waiting = await db()
      .select()
      .from(siteEvents)
      .where(eq(siteEvents.code, "consent_waiting"));
    expect(waiting).toHaveLength(1);
    expect(waiting[0].params).toMatchObject({ author: "Anna Nowak", version: ctx.version.id });

    await approveByLink({ token: await authorToken(ctx), versionId: ctx.version.id });
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toMatchObject({
      outcome: "queued",
    });
  });

  it("holds a text the customer approved before the switch, until the author approves it", async () => {
    const ctx = await consentArticle();
    await makeDue(ctx, { approved: true });
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toEqual({
      outcome: "author_consent",
    });
    await approveByLink({ token: await authorToken(ctx), versionId: ctx.version.id });
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toMatchObject({
      outcome: "queued",
    });
  });

  it("publishes as before when the author doesn't need to consent", async () => {
    const ctx = await consentArticle({ consent: false });
    await makeDue(ctx);
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toMatchObject({
      outcome: "queued",
    });
  });
});

describe("the app sends the link", () => {
  it("sends the consent e-mail once, reminds after 2 days, stops after 3 sends", async () => {
    const ctx = await consentArticle();
    const t0 = new Date();
    const first = await sweep(t0);
    expect(first.n).toBe(1);
    expect(first.jobs[0]).toMatchObject({ kind: "review_consent" });
    expect(first.jobs[0].params).toMatchObject({ approve: "yes", recipient: "Anna Nowak" });
    const [ev] = await db().select().from(siteEvents).where(eq(siteEvents.code, "consent_sent"));
    expect(ev.params).toMatchObject({ to: "Anna Nowak", again: "no" });

    expect((await sweep(new Date(t0.getTime() + HOUR))).n).toBe(0);
    let at = t0.getTime();
    for (let i = 1; i < CONSENT_MAX_SENDS; i++) {
      at += CONSENT_REMIND_AFTER_MS + HOUR;
      expect((await sweep(new Date(at))).n).toBe(1);
    }
    at += CONSENT_REMIND_AFTER_MS + HOUR;
    expect((await sweep(new Date(at))).n).toBe(0);
    const [link] = await db().select().from(reviewLinks);
    expect(link.sentCount).toBe(CONSENT_MAX_SENDS);
  });

  it("sends nothing once the author consented, or for authors without the switch", async () => {
    const ctx = await consentArticle();
    await approveByLink({ token: await authorToken(ctx), versionId: ctx.version.id });
    expect((await sweep(new Date(Date.now() + 3 * CONSENT_REMIND_AFTER_MS))).n).toBe(0);
    await resetDb();
    await consentArticle({ consent: false });
    expect((await sweep()).n).toBe(0);
  });

  it("doesn't remind the customer about an article only the author can approve", async () => {
    const reminders = async (consent) => {
      await resetDb();
      const ctx = await consentArticle({ manual: true, consent });
      await db()
        .insert(siteEvents)
        .values({
          siteId: ctx.site.id,
          articleId: ctx.article.id,
          code: "article_ready",
          params: { title: ctx.version.title },
          at: new Date(Date.now() - 3 * 24 * HOUR),
        });
      await sendReviewReminders({ send: async () => {} });
      const sent = await db().select().from(emailLog);
      return sent.filter((e) => e.kind === "review_reminder").length;
    };
    expect(await reminders(false)).toBeGreaterThan(0);
    expect(await reminders(true)).toBe(0);
  });
});

describe("the author says no", () => {
  it("needs a reason, keeps the article held and tells the customer", async () => {
    const ctx = await consentArticle();
    const token = await authorToken(ctx);
    await expect(
      refuseByLink({ token, versionId: ctx.version.id, reason: "  " }),
    ).rejects.toMatchObject({ code: "empty" });
    expect(
      await refuseByLink({ token, versionId: ctx.version.id, reason: "Nie podpiszę akapitu 2." }),
    ).toMatchObject({ status: "refused" });

    const [comment] = await db().select().from(reviewComments);
    expect(comment).toMatchObject({ refusal: true, body: "Nie podpiszę akapitu 2." });
    const c = await authorConsent(db(), await reload(ctx.article.id));
    expect(c).toMatchObject({ needed: true, given: false });
    expect(c.refusal).toMatchObject({ reason: "Nie podpiszę akapitu 2.", commentId: comment.id });
    const [ev] = await db().select().from(siteEvents).where(eq(siteEvents.code, "consent_refused"));
    expect(ev.params).toMatchObject({ by: "Anna Nowak", reason: "Nie podpiszę akapitu 2." });

    await makeDue(ctx);
    expect(await startPublish(ctx.article.id, { wakeup: async () => {} })).toEqual({
      outcome: "author_consent",
    });
    // They may change their mind on the same text.
    const found = await findReviewLink(token);
    expect(found).toMatchObject({ consentPending: true, refusedHere: true, canApprove: true });
    await approveByLink({ token, versionId: ctx.version.id });
    expect((await authorConsent(db(), await reload(ctx.article.id))).given).toBe(true);
  });

  it("takes back a consent already given to this text", async () => {
    const ctx = await consentArticle();
    const token = await authorToken(ctx);
    await approveByLink({ token, versionId: ctx.version.id });
    await refuseByLink({ token, versionId: ctx.version.id, reason: "Jednak nie." });
    expect(await reload(ctx.article.id)).toMatchObject({
      status: "in_review",
      approvedVersionId: null,
    });
  });

  it("only the consenting author can refuse", async () => {
    const ctx = await consentArticle({ consent: false });
    await db()
      .update(siteAuthors)
      .set({ reviewCanApprove: true })
      .where(eq(siteAuthors.id, ctx.author.id));
    const res = await sendReviewLink(
      {
        siteId: ctx.site.id,
        articleId: ctx.article.id,
        userId: ctx.user.id,
        authorId: ctx.author.id,
      },
      { send: async () => {} },
    );
    await expect(
      refuseByLink({ token: tokenOf(res.url), versionId: ctx.version.id, reason: "Nie." }),
    ).rejects.toMatchObject({ code: "no_refuse" });
  });

  it("no reminders after a refusal; a new text gets a new link at once", async () => {
    const ctx = await consentArticle();
    const t0 = new Date();
    await sweep(t0);
    // The token from the sweep's e-mail isn't kept; renew to act as the author.
    const token = await authorToken(ctx);
    await refuseByLink({ token, versionId: ctx.version.id, reason: "Za mało konkretów." });
    expect((await sweep(new Date(t0.getTime() + 3 * CONSENT_REMIND_AFTER_MS))).n).toBe(0);

    await saveCustomerVersion({
      siteId: ctx.site.id,
      articleId: ctx.article.id,
      baseVersionId: ctx.version.id,
      userId: ctx.user.id,
      changes: { title: "Przegląd pieca: konkretnie" },
    });
    const later = new Date(Date.now() + HOUR);
    const again = await sweep(later);
    expect(again.n).toBe(1);
    expect(again.jobs[0]).toMatchObject({ kind: "review_consent" });
    expect((await sweep(new Date(later.getTime() + HOUR))).n).toBe(0);
  });
});

describe("author settings", () => {
  it("needs the author's e-mail and turns 'Może akceptować' on", async () => {
    const ctx = await consentArticle({ consent: false, email: null });
    await expect(
      updateAuthorReview({
        siteId: ctx.site.id,
        authorId: ctx.author.id,
        email: "",
        canApprove: false,
        consentRequired: true,
        userId: ctx.user.id,
      }),
    ).rejects.toMatchObject({ code: "consent_needs_email" });
    await updateAuthorReview({
      siteId: ctx.site.id,
      authorId: ctx.author.id,
      email: "anna@firma.pl",
      canApprove: false,
      consentRequired: true,
      userId: ctx.user.id,
    });
    const [a] = await db().select().from(siteAuthors).where(eq(siteAuthors.id, ctx.author.id));
    expect(a).toMatchObject({ consentRequired: true, reviewCanApprove: true });
  });
});
