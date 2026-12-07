// Review links (D108 session b, D122, D124): sending to the credited author
// or anyone named, one link per person, at most 5 open, Pro only; the
// recipient's comments (one e-mail per link and hour to the customer) and
// approval ("Może akceptować", counts as manual approval); expiry after 14
// days, closing at publication, stopping; a comment turned into a revision.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  articles,
  articleVersions,
  auditLog,
  customers,
  emailLog,
  reviewComments,
  reviewLinks,
  revisionRequests,
  siteAuthors,
  siteEvents,
  sites,
  wpUsers,
} from "@/db/schema/index.js";
import {
  addReviewComment,
  approveByLink,
  commentToRevision,
  findReviewLink,
  linkState,
  listReviewLinks,
  markCommentDone,
  MAX_OPEN_LINKS,
  revokeReviewLink,
  sendReviewLink,
  setReviewLinkMode,
  updateAuthorReview,
} from "@/lib/review-links.js";
import { saveCustomerVersion } from "@/lib/articles/review.js";
import { notifyEvents } from "@/lib/notify/events.js";
import { emailSend } from "@/jobs/handlers/email-send.js";
import { hit, resetRateLimits } from "@/lib/rate-limit.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

vi.mock("@/jobs/producer.js", () => ({ sendJob: async () => "job-id" }));

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const DAY = 24 * 60 * 60 * 1000;
const tokenOf = (url) => url.split("/opinia/")[1];

/** An article in review whose current version is signed by "Pastor Jan" (WordPress user 7). */
async function withAuthor(opts = {}) {
  const ctx = await reviewArticle(opts);
  await db()
    .insert(wpUsers)
    .values({ siteId: ctx.site.id, wpUserId: 7, displayName: "Jan", roles: ["author"] });
  const [author] = await db()
    .insert(siteAuthors)
    .values({ siteId: ctx.site.id, wpUserId: 7, name: "Pastor Jan" })
    .returning();
  await db()
    .update(articleVersions)
    .set({ authorWpUserId: 7 })
    .where(eq(articleVersions.id, ctx.version.id));
  return { ...ctx, author };
}

/** Send and capture the queued e-mail job. */
async function send(ctx, args = {}, opts = {}) {
  const jobs = [];
  const res = await sendReviewLink(
    { siteId: ctx.site.id, articleId: ctx.article.id, userId: ctx.user.id, ...args },
    { send: async (_q, data) => jobs.push(data), ...opts },
  );
  return { ...res, token: tokenOf(res.url), job: jobs[0] ?? null };
}

const articleRow = async (id) => (await db().select().from(articles).where(eq(articles.id, id)))[0];

describe("sending a link", () => {
  it("goes to the credited author, saves the typed e-mail on the author, e-mails it", async () => {
    const ctx = await withAuthor();
    const res = await send(ctx, { authorId: ctx.author.id, email: "Jan@Kosciol.pl" });
    expect(res.emailed).toBe(true);
    expect(res.url).toMatch(/\/opinia\/[A-Za-z0-9_-]{43}$/);
    expect(res.job.kind).toBe("review_link");
    expect(res.job.params).toMatchObject({ title: ctx.version.title, approve: "no", days: 14 });
    const [a] = await db().select().from(siteAuthors).where(eq(siteAuthors.id, ctx.author.id));
    expect(a.reviewEmail).toBe("jan@kosciol.pl");
    // Only the hash is stored.
    const [link] = await db().select().from(reviewLinks);
    expect(link.tokenHash).not.toContain(res.token);
    expect(link).toMatchObject({ name: "Pastor Jan", email: "jan@kosciol.pl" });
    const [ev] = await db()
      .select()
      .from(siteEvents)
      .where(eq(siteEvents.code, "review_sent"));
    expect(ev.params).toMatchObject({ to: "Pastor Jan", emailed: "yes", by: ctx.user.name });
  });

  it("without an e-mail gives a link to copy and queues nothing", async () => {
    const ctx = await withAuthor();
    const res = await send(ctx, { authorId: ctx.author.id });
    expect(res.emailed).toBe(false);
    expect(res.job).toBeNull();
    expect(await db().select().from(emailLog)).toEqual([]);
  });

  it("in 'Tylko autorzy' refuses anyone else and an author who isn't credited", async () => {
    const ctx = await withAuthor();
    await expect(send(ctx, { name: "Starszy Piotr" })).rejects.toMatchObject({
      code: "authors_only",
    });
    const [other] = await db()
      .insert(siteAuthors)
      .values({ siteId: ctx.site.id, name: "Ktoś", wpState: "creating" })
      .returning();
    await expect(send(ctx, { authorId: other.id })).rejects.toMatchObject({ code: "not_author" });
  });

  it("in 'Każdy' sends to a named person with their own approval switch", async () => {
    const ctx = await reviewArticle();
    await setReviewLinkMode({ siteId: ctx.site.id, mode: "anyone", userId: ctx.user.id });
    await expect(send(ctx, { name: "  " })).rejects.toMatchObject({ code: "no_name" });
    await expect(send(ctx, { name: "Piotr", email: "nie-adres" })).rejects.toMatchObject({
      code: "bad_email",
    });
    const res = await send(ctx, { name: "Starszy  Piotr", email: "piotr@x.pl", canApprove: true });
    expect(res.job.params.approve).toBe("yes");
    const view = await listReviewLinks({ siteId: ctx.site.id, articleId: ctx.article.id });
    expect(view.links).toEqual([
      expect.objectContaining({ name: "Starszy Piotr", canApprove: true, state: "open" }),
    ]);
  });

  it("the same person again gets a new link; the old one and its e-mail stop", async () => {
    const ctx = await withAuthor();
    const first = await send(ctx, { authorId: ctx.author.id, email: "jan@k.pl" });
    const second = await send(ctx, { authorId: ctx.author.id });
    expect(second.renewed).toBe(true);
    expect(second.linkId).toBe(first.linkId);
    expect(await findReviewLink(first.token)).toBeNull();
    expect((await findReviewLink(second.token)).state).toBe("open");
    // Only the latest send's e-mail goes out.
    const log = { info: vi.fn(), warn: vi.fn() };
    const job = (data) => ({ id: "j", data });
    await emailSend(log)([job(first.job), job(second.job)]);
    const rows = await db().select().from(emailLog);
    expect(rows.map((r) => r.status).sort()).toEqual(["pending", "sent"]);
    expect(log.info).toHaveBeenCalledWith(
      "email (dev, not sent)",
      expect.objectContaining({ to: "jan@k.pl" }),
    );
  });

  it(`allows at most ${MAX_OPEN_LINKS} open links per article`, async () => {
    const ctx = await reviewArticle();
    await setReviewLinkMode({ siteId: ctx.site.id, mode: "anyone", userId: ctx.user.id });
    for (let i = 0; i < MAX_OPEN_LINKS; i += 1) await send(ctx, { name: `Osoba ${i}` });
    await expect(send(ctx, { name: "Jeszcze jedna" })).rejects.toMatchObject({ code: "limit" });
    // Renewing someone who has a link is fine; stopping one frees a place.
    await send(ctx, { name: "Osoba 0" });
    const [l] = await db().select().from(reviewLinks).where(eq(reviewLinks.name, "Osoba 1"));
    await revokeReviewLink({ siteId: ctx.site.id, linkId: l.id, userId: ctx.user.id });
    await send(ctx, { name: "Jeszcze jedna" });
  });

  it("is Pro only", async () => {
    const ctx = await withAuthor();
    await db()
      .update(customers)
      .set({ planOverrideCode: "starter" })
      .where(eq(customers.id, ctx.site.customerId));
    await expect(send(ctx, { authorId: ctx.author.id })).rejects.toMatchObject({ code: "plan" });
    const view = await listReviewLinks({ siteId: ctx.site.id, articleId: ctx.article.id });
    expect(view.allowed).toBe(false);
  });
});

describe("the link page", () => {
  it("is open until 14 days pass, closes at publication, and stops when revoked", async () => {
    const ctx = await withAuthor();
    const { token, linkId } = await send(ctx, { authorId: ctx.author.id });
    expect((await findReviewLink(token)).state).toBe("open");
    expect((await findReviewLink(token, { now: new Date(Date.now() + 15 * DAY) })).state).toBe(
      "expired",
    );
    await db().update(articles).set({ status: "published" }).where(eq(articles.id, ctx.article.id));
    expect((await findReviewLink(token)).state).toBe("closed");
    await db().update(articles).set({ status: "in_review" }).where(eq(articles.id, ctx.article.id));
    await revokeReviewLink({ siteId: ctx.site.id, linkId, userId: ctx.user.id });
    expect((await findReviewLink(token)).state).toBe("revoked");
    await expect(addReviewComment({ token, body: "x" })).rejects.toMatchObject({
      code: "revoked",
    });
  });

  it("stops working when the customer is no longer on Pro", async () => {
    const ctx = await withAuthor();
    const { token } = await send(ctx, { authorId: ctx.author.id });
    await db()
      .update(customers)
      .set({ planOverrideCode: "starter" })
      .where(eq(customers.id, ctx.site.customerId));
    expect((await findReviewLink(token)).state).toBe("off");
    await expect(addReviewComment({ token, body: "Uwaga" })).rejects.toMatchObject({
      code: "off",
    });
  });

  it("shows the current version: a new version keeps the link working", async () => {
    const ctx = await withAuthor();
    const { token } = await send(ctx, { authorId: ctx.author.id });
    const { version } = await saveCustomerVersion({
      siteId: ctx.site.id,
      articleId: ctx.article.id,
      baseVersionId: ctx.version.id,
      changes: { title: "Nowy tytuł" },
      userId: ctx.user.id,
    });
    const found = await findReviewLink(token);
    expect(found.state).toBe("open");
    expect(found.article.currentVersionId).toBe(version.id);
  });

  it("works out link states (pure)", () => {
    const now = new Date();
    const link = { revokedAt: null, expiresAt: new Date(now.getTime() + DAY) };
    expect(linkState(link, "in_review", now)).toBe("open");
    expect(linkState(link, "revising", now)).toBe("open");
    expect(linkState(link, "approved", now)).toBe("open");
    expect(linkState(link, "publishing", now)).toBe("closed");
    expect(linkState({ ...link, expiresAt: now }, "in_review", now)).toBe("expired");
    expect(linkState({ ...link, revokedAt: now }, "in_review", now)).toBe("revoked");
    expect(linkState(null, "in_review", now)).toBe("invalid");
  });
});

describe("comments", () => {
  it("reach the customer: Dziennik pracy and one e-mail per link and hour", async () => {
    const ctx = await withAuthor();
    const { token, linkId } = await send(ctx, { authorId: ctx.author.id });
    await expect(addReviewComment({ token, body: "   " })).rejects.toMatchObject({
      code: "empty",
    });
    await expect(addReviewComment({ token, body: "x".repeat(2001) })).rejects.toMatchObject({
      code: "too_long",
    });
    const now = new Date();
    await addReviewComment({ token, body: "Za długi wstęp.", versionId: ctx.version.id }, { now });
    await addReviewComment({ token, body: "Dodaj werset." }, { now });
    const events = await db()
      .select()
      .from(siteEvents)
      .where(eq(siteEvents.code, "review_comment"));
    expect(events).toHaveLength(2);
    expect(events[0].params).toMatchObject({ by: "Pastor Jan", linkId });

    const sent = [];
    expect(await notifyEvents({ send: async (_q, d) => sent.push(d), now })).toBe(1);
    expect(sent[0]).toMatchObject({ kind: "review_comment" });
    expect(sent[0].params).toMatchObject({ by: "Pastor Jan", comment: "Za długi wstęp." });

    const [audit] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "review.comment"));
    expect(audit.actorKind).toBe("reviewer");

    const found = await findReviewLink(token);
    expect(found.comments.map((c) => c.body)).toEqual(["Za długi wstęp.", "Dodaj werset."]);
    expect(found.comments[0].handledKind).toBeNull();
  });

  it("are capped per link and day", async () => {
    const ctx = await withAuthor();
    const { token, linkId } = await send(ctx, { authorId: ctx.author.id });
    const [{ articleId }] = await db().select().from(reviewLinks);
    await db()
      .insert(reviewComments)
      .values(Array.from({ length: 30 }, () => ({ linkId, articleId, body: "x" })));
    await expect(addReviewComment({ token, body: "Jeszcze" })).rejects.toMatchObject({
      code: "too_many",
    });
  });

  it("turn into a revision request (one unit) or are marked done; the recipient sees which", async () => {
    const ctx = await withAuthor();
    const { token } = await send(ctx, { authorId: ctx.author.id });
    const { commentId: first } = await addReviewComment({ token, body: "Skróć wstęp, proszę." });
    const { commentId: second } = await addReviewComment({ token, body: "Dziękuję!" });

    await markCommentDone({ siteId: ctx.site.id, commentId: second, userId: ctx.user.id });
    await expect(
      markCommentDone({ siteId: ctx.site.id, commentId: second, userId: ctx.user.id }),
    ).rejects.toMatchObject({ code: "handled" });

    const res = await commentToRevision(
      { siteId: ctx.site.id, commentId: first, baseVersionId: ctx.version.id, userId: ctx.user.id },
      { send: async () => {} },
    );
    expect(res.used).toBe(1);
    const [req] = await db().select().from(revisionRequests);
    expect(req.requestText).toBe("Skróć wstęp, proszę.");
    expect((await articleRow(ctx.article.id)).status).toBe("revising");

    const found = await findReviewLink(token);
    expect(found.comments.map((c) => c.handledKind)).toEqual(["revision", "done"]);
    const view = await listReviewLinks({ siteId: ctx.site.id, articleId: ctx.article.id });
    expect(view.comments.every((c) => c.handledAt)).toBe(true);
  });

  it("can't be handled from another site", async () => {
    const ctx = await withAuthor();
    const other = await reviewArticle();
    const { token } = await send(ctx, { authorId: ctx.author.id });
    const { commentId } = await addReviewComment({ token, body: "Uwaga" });
    await expect(
      markCommentDone({ siteId: other.site.id, commentId, userId: other.user.id }),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("approval through a link", () => {
  it("needs 'Może akceptować', read from the author when the link is used", async () => {
    const ctx = await withAuthor({ manual: true });
    const { token, linkId } = await send(ctx, { authorId: ctx.author.id });
    await expect(approveByLink({ token, versionId: ctx.version.id })).rejects.toMatchObject({
      code: "no_approve",
    });
    await updateAuthorReview({
      siteId: ctx.site.id,
      authorId: ctx.author.id,
      email: "",
      canApprove: true,
      userId: ctx.user.id,
    });
    expect((await findReviewLink(token)).canApprove).toBe(true);
    await approveByLink({ token, versionId: ctx.version.id });

    const a = await articleRow(ctx.article.id);
    // Counts as a person's approval, also on a manual (e.g. church) site.
    expect(a).toMatchObject({
      status: "approved",
      approvedBy: "reviewer",
      approvedVersionId: ctx.version.id,
    });
    const [link] = await db().select().from(reviewLinks).where(eq(reviewLinks.id, linkId));
    expect(link.approvedVersionId).toBe(ctx.version.id);
    const [ev] = await db()
      .select()
      .from(siteEvents)
      .where(eq(siteEvents.code, "review_approved"));
    expect(ev.params).toMatchObject({ by: "Pastor Jan" });
    const view = await listReviewLinks({ siteId: ctx.site.id, articleId: ctx.article.id });
    expect(view.approvedBy).toBe("Pastor Jan");
    expect((await findReviewLink(token)).approvedHere).toBe(true);

    const sent = [];
    await notifyEvents({ send: async (_q, d) => sent.push(d) });
    expect(sent.map((s) => s.kind)).toContain("review_approved");
  });

  it("is refused for an older version and while blocked", async () => {
    const ctx = await reviewArticle({ body: undefined });
    await setReviewLinkMode({ siteId: ctx.site.id, mode: "anyone", userId: ctx.user.id });
    const { token } = await send(ctx, { name: "Starszy Piotr", canApprove: true });
    const { version } = await saveCustomerVersion({
      siteId: ctx.site.id,
      articleId: ctx.article.id,
      baseVersionId: ctx.version.id,
      changes: { title: "Inny tytuł" },
      userId: ctx.user.id,
    });
    await expect(approveByLink({ token, versionId: ctx.version.id })).rejects.toMatchObject({
      code: "conflict",
    });
    await db()
      .update(articleVersions)
      .set({ gateStatus: "blocked" })
      .where(eq(articleVersions.id, version.id));
    await expect(approveByLink({ token, versionId: version.id })).rejects.toMatchObject({
      code: "gate",
    });
  });
});

describe("settings", () => {
  it("mode and the author's review e-mail are checked", async () => {
    const ctx = await withAuthor();
    await expect(
      setReviewLinkMode({ siteId: ctx.site.id, mode: "all", userId: ctx.user.id }),
    ).rejects.toMatchObject({ code: "bad_request" });
    await setReviewLinkMode({ siteId: ctx.site.id, mode: "anyone", userId: ctx.user.id });
    const [s] = await db().select().from(sites).where(eq(sites.id, ctx.site.id));
    expect(s.reviewLinkMode).toBe("anyone");
    await expect(
      updateAuthorReview({
        siteId: ctx.site.id,
        authorId: ctx.author.id,
        email: "zły",
        canApprove: false,
        userId: ctx.user.id,
      }),
    ).rejects.toMatchObject({ code: "bad_email" });
    await updateAuthorReview({
      siteId: ctx.site.id,
      authorId: ctx.author.id,
      email: " Jan@K.pl ",
      canApprove: true,
      userId: ctx.user.id,
    });
    const [a] = await db()
      .select()
      .from(siteAuthors)
      .where(and(eq(siteAuthors.id, ctx.author.id)));
    expect(a).toMatchObject({ reviewEmail: "jan@k.pl", reviewCanApprove: true });
  });
});

describe("rate limit", () => {
  it("counts hits per key in a fixed window", () => {
    resetRateLimits();
    const opts = { limit: 2, windowMs: 1000, now: 0 };
    expect(hit("a", opts)).toBe(true);
    expect(hit("a", opts)).toBe(true);
    expect(hit("a", opts)).toBe(false);
    expect(hit("b", opts)).toBe(true);
    expect(hit("a", { ...opts, now: 1000 })).toBe(true);
  });
});
