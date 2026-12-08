// Review links (D108 session b, D122, D124). A person in the account sends a
// private link for one article to its credited author or, when the site's
// setting is "Każdy", to anyone they name. No account is needed: the token
// is the key (only its hash is stored). The recipient reads the current
// version (verses filled, credit line, image, FAQ), leaves comments, and
// approves when allowed ("Może akceptować"; for the credited author read
// from `site_authors` when the link is used). Comments go one way: the
// customer reads them in the app and by e-mail, turns one into a revision
// request or marks it as handled; the recipient sees which.
//
// A link works for 14 days, until it is revoked, and only while the article
// isn't published. Several people per article, one link each, at most
// MAX_OPEN_LINKS open at once. Pro only (`plans.review_links`), checked
// both when sending and when the link is used.
import { createHash, randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  articles,
  articleVersions,
  auditLog,
  authUsers,
  reviewComments,
  reviewLinks,
  siteAuthors,
  sites,
} from "../db/schema/index.js";
import { approveLocked, lockArticle, ReviewError } from "./articles/review.js";
import { requestRevision } from "./articles/revision.js";
import { articleTitle, logEvent, logPersonEvent } from "./events.js";
import { LIMITS, planLimits } from "./limits.js";
import { appLink, queueEmail, siteLabel } from "./notify/send.js";
import { normalizeEmail } from "./team.js";
import { authorConsent } from "./author-consent.js";

export const REVIEW_LINK_DAYS = 14;
export const MAX_OPEN_LINKS = 5;
export const COMMENT_MAX = 2000;
export const NAME_MAX = 120;
export const REVIEW_LINK_EMAIL_KIND = "review_link";
/** The link e-mail to an author whose consent is needed (D145). */
export const CONSENT_EMAIL_KIND = "review_consent";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Article statuses in which a link can be sent and used. */
export const LINK_STATUSES = ["in_review", "approved", "revising"];

export class ReviewLinkError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export const hashToken = (token) => createHash("sha256").update(String(token)).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
export const reviewUrl = (token) => appLink(`/opinia/${token}`);

/**
 * `open`, `revoked`, `expired`, or `closed` (the article is published or
 * otherwise out of review). Pure.
 */
export function linkState(link, articleStatus, now = new Date()) {
  if (!link) return "invalid";
  if (link.revokedAt) return "revoked";
  if (link.expiresAt <= now) return "expired";
  if (!LINK_STATUSES.includes(articleStatus)) return "closed";
  return "open";
}

/**
 * The recipient may approve: the author's switch, or the link's own for
 * anyone else. When the credited author must consent (D145, `consent` from
 * authorConsent), only that author's link approves, switch or not.
 */
export const mayApprove = (link, author, consent = null) =>
  consent?.needed
    ? Boolean(link.siteAuthorId) && link.siteAuthorId === consent.author?.id
    : link.siteAuthorId
      ? Boolean(author?.reviewCanApprove)
      : Boolean(link.canApprove);

/** Who a link is for, as the key of the one-open-link-per-person index. */
export function recipientKey({ authorId, email, name }) {
  if (authorId) return `a:${authorId}`;
  if (email) return `e:${email}`;
  return `n:${String(name).trim().toLowerCase()}`;
}

/** The article's credited author (`site_authors` row of the current version), or null. */
async function creditedAuthor(db, siteId, versionId) {
  if (!versionId) return null;
  const [row] = await db
    .select({ author: siteAuthors })
    .from(articleVersions)
    .innerJoin(
      siteAuthors,
      and(eq(siteAuthors.siteId, siteId), eq(siteAuthors.wpUserId, articleVersions.authorWpUserId)),
    )
    .where(eq(articleVersions.id, versionId));
  return row?.author ?? null;
}

/**
 * Everything the review screen's "Opinie" panel shows: whether links are in
 * the plan, the site's mode, the credited author, the links (newest first)
 * with their state, and the comments (newest first) with who wrote them.
 */
export async function listReviewLinks(
  { siteId, articleId },
  { now = new Date(), db = getDb() } = {},
) {
  const [row] = await db
    .select({ article: articles, site: sites })
    .from(articles)
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)));
  if (!row) return null;
  const { article, site } = row;
  const { reviewLinks: allowed } = await planLimits(article.customerId, db);
  const author = await creditedAuthor(db, siteId, article.currentVersionId);
  const consent = await authorConsent(db, article);
  const links = await db
    .select({ link: reviewLinks, author: siteAuthors, sender: authUsers.name })
    .from(reviewLinks)
    .leftJoin(siteAuthors, eq(siteAuthors.id, reviewLinks.siteAuthorId))
    .leftJoin(authUsers, eq(authUsers.id, reviewLinks.createdBy))
    .where(eq(reviewLinks.articleId, articleId))
    .orderBy(desc(reviewLinks.createdAt));
  const comments = await db
    .select({
      comment: reviewComments,
      name: reviewLinks.name,
      versionNo: articleVersions.versionNo,
    })
    .from(reviewComments)
    .innerJoin(reviewLinks, eq(reviewLinks.id, reviewComments.linkId))
    .leftJoin(articleVersions, eq(articleVersions.id, reviewComments.versionId))
    .where(eq(reviewComments.articleId, articleId))
    .orderBy(desc(reviewComments.createdAt));
  const approvedBy =
    article.approvedBy === "reviewer"
      ? (links.find((l) => l.link.approvedVersionId === article.approvedVersionId)?.link.name ??
        null)
      : null;
  return {
    allowed,
    mode: site.reviewLinkMode,
    status: article.status,
    canSend: allowed && LINK_STATUSES.includes(article.status),
    author: author
      ? {
          id: author.id,
          name: author.name,
          email: author.reviewEmail,
          canApprove: author.reviewCanApprove || consent.needed,
          consentRequired: consent.needed,
        }
      : null,
    approvedBy,
    links: links
      .filter((l) => !l.link.revokedAt)
      .map(({ link, author: a, sender }) => ({
        id: link.id,
        name: link.name,
        email: link.email,
        isAuthor: Boolean(link.siteAuthorId),
        canApprove: mayApprove(link, a, consent),
        state: linkState(link, article.status, now),
        expiresAt: link.expiresAt,
        lastSentAt: link.lastSentAt,
        lastViewedAt: link.lastViewedAt,
        approvedAt: link.approvedAt,
        sender,
      })),
    comments: comments.map(({ comment: c, name, versionNo }) => ({
      id: c.id,
      name,
      body: c.body,
      refusal: c.refusal,
      createdAt: c.createdAt,
      versionNo,
      handledAt: c.handledAt,
      handledKind: c.handledKind,
    })),
  };
}

const audit = (tx, { customerId, siteId, actorKind = "user", userId = null, action, data }) =>
  tx.insert(auditLog).values({ actorKind, actorUserId: userId, customerId, siteId, action, data });

/** Links sent or renewed by a customer in the last 24 h. */
async function sentToday(tx, customerId, now) {
  const [row] = await tx
    .select({ n: sql`count(*)::int` })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.customerId, customerId),
        eq(auditLog.action, "review.link_sent"),
        gt(auditLog.at, new Date(now.getTime() - DAY_MS)),
      ),
    );
  return row?.n ?? 0;
}

/**
 * Send a link for an article (a person in the account). Recipient: the
 * credited author (`authorId`; `email` optional, then saved as the author's
 * `review_email`), or in "Każdy" mode anyone by `name` with an optional
 * `email` and `canApprove`. Without an e-mail the customer copies the link.
 * The same person again gets a new link (the old one stops working) and 14
 * more days. Returns { linkId, url, emailed, renewed }; `url` is shown once.
 */
export async function sendReviewLink(
  {
    siteId,
    articleId,
    userId = null,
    authorId = null,
    name = "",
    email = "",
    canApprove = false,
    system = false,
  },
  { now = new Date(), db = getDb(), send } = {},
) {
  // `system`: sent by the app itself to an author whose consent is needed
  // (D145, sendConsentLinks), not by a person in the account.
  if (system && !authorId) throw new ReviewLinkError("not_author");
  const typedEmail = String(email ?? "").trim();
  const address = typedEmail ? normalizeEmail(typedEmail) : null;
  if (typedEmail && !address) throw new ReviewLinkError("bad_email");
  return db.transaction(async (tx) => {
    const a = await lockArticle(tx, siteId, articleId).catch(() => {
      throw new ReviewLinkError("not_found");
    });
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
    const { reviewLinks: allowed } = await planLimits(a.customerId, tx);
    if (!allowed) throw new ReviewLinkError("plan");
    if (!LINK_STATUSES.includes(a.status)) throw new ReviewLinkError("status");

    let recipient;
    let consent = { needed: false };
    if (authorId) {
      const author = await creditedAuthor(tx, siteId, a.currentVersionId);
      if (!author || author.id !== authorId) throw new ReviewLinkError("not_author");
      consent = await authorConsent(tx, a);
      const to = address ?? author.reviewEmail ?? null;
      if (address && address !== author.reviewEmail) {
        await tx
          .update(siteAuthors)
          .set({ reviewEmail: address, updatedAt: now })
          .where(eq(siteAuthors.id, author.id));
      }
      recipient = {
        authorId: author.id,
        name: author.name,
        email: to,
        canApprove: false,
        mayApprove: author.reviewCanApprove || consent.needed,
      };
    } else {
      if (site.reviewLinkMode !== "anyone") throw new ReviewLinkError("authors_only");
      const cleanName = String(name ?? "")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleanName) throw new ReviewLinkError("no_name");
      if (cleanName.length > NAME_MAX) throw new ReviewLinkError("name_too_long");
      recipient = {
        authorId: null,
        name: cleanName,
        email: address,
        canApprove: Boolean(canApprove),
        mayApprove: Boolean(canApprove),
      };
    }
    const key = recipientKey(recipient);

    if ((await sentToday(tx, a.customerId, now)) >= LIMITS.reviewLinksPerDay) {
      throw new ReviewLinkError("too_many");
    }
    const [existing] = await tx
      .select()
      .from(reviewLinks)
      .where(
        and(
          eq(reviewLinks.articleId, a.id),
          eq(reviewLinks.recipientKey, key),
          isNull(reviewLinks.revokedAt),
        ),
      )
      .for("update");
    if (!existing || existing.expiresAt <= now) {
      const [{ n }] = await tx
        .select({ n: sql`count(*)::int` })
        .from(reviewLinks)
        .where(
          and(
            eq(reviewLinks.articleId, a.id),
            isNull(reviewLinks.revokedAt),
            gt(reviewLinks.expiresAt, now),
          ),
        );
      if (n >= MAX_OPEN_LINKS) throw new ReviewLinkError("limit");
    }

    const token = newToken();
    const values = {
      name: recipient.name,
      email: recipient.email,
      canApprove: recipient.canApprove,
      tokenHash: hashToken(token),
      createdBy: userId,
      expiresAt: new Date(now.getTime() + REVIEW_LINK_DAYS * DAY_MS),
      lastSentAt: now,
    };
    const [link] = existing
      ? await tx
          .update(reviewLinks)
          .set({ ...values, sentCount: sql`${reviewLinks.sentCount} + 1` })
          .where(eq(reviewLinks.id, existing.id))
          .returning()
      : await tx
          .insert(reviewLinks)
          .values({
            ...values,
            articleId: a.id,
            siteId,
            customerId: a.customerId,
            siteAuthorId: recipient.authorId,
            recipientKey: key,
          })
          .returning();

    const title = await articleTitle(tx, a);
    await audit(tx, {
      customerId: a.customerId,
      siteId,
      userId,
      actorKind: system ? "system" : "user",
      action: "review.link_sent",
      data: {
        article: a.id,
        link: link.id,
        name: link.name,
        email: link.email,
        renewed: Boolean(existing),
      },
    });
    if (system) {
      await logEvent(tx, {
        siteId,
        articleId: a.id,
        code: "consent_sent",
        params: { title, to: link.name, again: existing ? "yes" : "no" },
        at: now,
      });
    } else {
      await logPersonEvent(tx, {
        siteId,
        articleId: a.id,
        code: "review_sent",
        userId,
        params: { title, to: link.name, emailed: link.email ? "yes" : "no" },
        now,
      });
    }

    const url = reviewUrl(token);
    let emailed = false;
    if (link.email) {
      const [sender] = userId
        ? await tx.select({ name: authUsers.name }).from(authUsers).where(eq(authUsers.id, userId))
        : [];
      emailed = await queueEmail(
        tx,
        {
          customerId: a.customerId,
          userId: null,
          kind: consent.needed ? CONSENT_EMAIL_KIND : REVIEW_LINK_EMAIL_KIND,
          periodKey: `${link.id}:${link.sentCount}`,
          params: {
            linkId: link.id,
            sentCount: link.sentCount,
            url,
            sender: sender?.name ?? "",
            site: siteLabel(site),
            title,
            days: REVIEW_LINK_DAYS,
            approve: recipient.mayApprove ? "yes" : "no",
            recipient: link.name,
          },
        },
        ...(send ? [send] : []),
      );
    }
    return { linkId: link.id, url, emailed, renewed: Boolean(existing) };
  });
}

/** A person in the account stops a link; it shows "nie działa" from now on. */
export async function revokeReviewLink(
  { siteId, linkId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const [link] = await tx
      .select()
      .from(reviewLinks)
      .where(
        and(
          eq(reviewLinks.id, linkId),
          eq(reviewLinks.siteId, siteId),
          isNull(reviewLinks.revokedAt),
        ),
      )
      .for("update");
    if (!link) throw new ReviewLinkError("not_found");
    await tx
      .update(reviewLinks)
      .set({ revokedAt: now, revokedBy: userId })
      .where(eq(reviewLinks.id, link.id));
    await audit(tx, {
      customerId: link.customerId,
      siteId,
      userId,
      action: "review.link_revoked",
      data: { article: link.articleId, link: link.id, name: link.name },
    });
    return { ok: true };
  });
}

async function lockComment(tx, siteId, commentId) {
  const [row] = await tx
    .select({ comment: reviewComments, link: reviewLinks })
    .from(reviewComments)
    .innerJoin(reviewLinks, eq(reviewLinks.id, reviewComments.linkId))
    .where(and(eq(reviewComments.id, commentId), eq(reviewLinks.siteId, siteId)))
    .for("update", { of: reviewComments });
  if (!row) throw new ReviewLinkError("not_found");
  if (row.comment.handledAt) throw new ReviewLinkError("handled");
  return row;
}

/** "Załatwione": the comment needs nothing more. */
export async function markCommentDone(
  { siteId, commentId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const { comment, link } = await lockComment(tx, siteId, commentId);
    await tx
      .update(reviewComments)
      .set({ handledAt: now, handledBy: userId, handledKind: "done" })
      .where(eq(reviewComments.id, comment.id));
    await audit(tx, {
      customerId: link.customerId,
      siteId,
      userId,
      action: "review.comment_done",
      data: { article: comment.articleId, comment: comment.id },
    });
    return { ok: true };
  });
}

/**
 * "Poproś o poprawkę" on a comment: one revision request (one unit of the
 * monthly quota, D8) with the comment's text, on the version shown now
 * (`baseVersionId`). The comment is marked in the same transaction.
 * Errors are the revision's (ReviewError: quota, status, conflict…).
 */
export async function commentToRevision(
  { siteId, commentId, baseVersionId, userId },
  { now = new Date(), db = getDb(), send } = {},
) {
  const [row] = await db
    .select({ comment: reviewComments })
    .from(reviewComments)
    .innerJoin(reviewLinks, eq(reviewLinks.id, reviewComments.linkId))
    .where(and(eq(reviewComments.id, commentId), eq(reviewLinks.siteId, siteId)));
  if (!row) throw new ReviewLinkError("not_found");
  if (row.comment.handledAt) throw new ReviewLinkError("handled");
  return requestRevision(
    {
      siteId,
      articleId: row.comment.articleId,
      baseVersionId,
      text: row.comment.body,
      userId,
    },
    {
      now,
      db,
      ...(send ? { send } : {}),
      after: async (tx, req) => {
        const { comment } = await lockComment(tx, siteId, commentId);
        await tx
          .update(reviewComments)
          .set({
            handledAt: now,
            handledBy: userId,
            handledKind: "revision",
            revisionRequestId: req.id,
          })
          .where(eq(reviewComments.id, comment.id));
      },
    },
  );
}

/** Ustawienia: who may get a link, `authors` (default) or `anyone` (D122). */
export async function setReviewLinkMode({ siteId, mode, userId }, { db = getDb() } = {}) {
  if (!["authors", "anyone"].includes(mode)) throw new ReviewLinkError("bad_request");
  return db.transaction(async (tx) => {
    const [site] = await tx
      .update(sites)
      .set({ reviewLinkMode: mode })
      .where(eq(sites.id, siteId))
      .returning({ customerId: sites.customerId });
    if (!site) throw new ReviewLinkError("not_found");
    await audit(tx, {
      customerId: site.customerId,
      siteId,
      userId,
      action: "review.mode_changed",
      data: { mode },
    });
    return { ok: true };
  });
}

/**
 * Autorzy: the author's e-mail for review links (empty clears it), "Może
 * akceptować" and "Wymaga zgody autora na publikację" (D145: needs the
 * e-mail, since the app sends the link itself; implies "Może akceptować").
 * Applies to the author's open links at once.
 */
export async function updateAuthorReview(
  { siteId, authorId, email, canApprove, consentRequired = false, userId },
  { db = getDb() } = {},
) {
  const typed = String(email ?? "").trim();
  const address = typed ? normalizeEmail(typed) : null;
  if (typed && !address) throw new ReviewLinkError("bad_email");
  if (consentRequired && !address) throw new ReviewLinkError("consent_needs_email");
  return db.transaction(async (tx) => {
    const [a] = await tx
      .update(siteAuthors)
      .set({
        reviewEmail: address,
        reviewCanApprove: Boolean(canApprove || consentRequired),
        consentRequired: Boolean(consentRequired),
        updatedAt: new Date(),
      })
      .where(and(eq(siteAuthors.id, authorId), eq(siteAuthors.siteId, siteId)))
      .returning({ id: siteAuthors.id });
    if (!a) throw new ReviewLinkError("not_found");
    const [site] = await tx
      .select({ customerId: sites.customerId })
      .from(sites)
      .where(eq(sites.id, siteId));
    await audit(tx, {
      customerId: site.customerId,
      siteId,
      userId,
      action: "review.author_settings",
      data: {
        author: authorId,
        email: address,
        canApprove: Boolean(canApprove || consentRequired),
        consentRequired: Boolean(consentRequired),
      },
    });
    return { ok: true };
  });
}

// ---------------------------------------------------------------------------
// The recipient's side (public, no account)

/**
 * The link behind a token with what its page needs, or null when the token
 * matches nothing. `state`: open, revoked, expired, closed, or `off` (the
 * customer lost access or Pro). Comments: the recipient's own, oldest first.
 */
export async function findReviewLink(token, { now = new Date(), db = getDb() } = {}) {
  if (!token || typeof token !== "string" || token.length > 200) return null;
  const [row] = await db
    .select({ link: reviewLinks, article: articles, site: sites, author: siteAuthors })
    .from(reviewLinks)
    .innerJoin(articles, eq(articles.id, reviewLinks.articleId))
    .innerJoin(sites, eq(sites.id, reviewLinks.siteId))
    .leftJoin(siteAuthors, eq(siteAuthors.id, reviewLinks.siteAuthorId))
    .where(eq(reviewLinks.tokenHash, hashToken(token)));
  if (!row) return null;
  const { link, article, site, author } = row;
  let state = linkState(link, article.status, now);
  if (state === "open") {
    const { rows } = await db.execute(
      sql`SELECT has_access FROM customer_access WHERE customer_id = ${link.customerId}`,
    );
    const { reviewLinks: allowed } = await planLimits(link.customerId, db);
    if (!rows[0]?.has_access || !allowed || site.archivedAt) state = "off";
  }
  const comments = await db
    .select({
      id: reviewComments.id,
      body: reviewComments.body,
      refusal: reviewComments.refusal,
      createdAt: reviewComments.createdAt,
      handledKind: reviewComments.handledKind,
    })
    .from(reviewComments)
    .where(eq(reviewComments.linkId, link.id))
    .orderBy(asc(reviewComments.createdAt));
  const consent = await authorConsent(db, article);
  return {
    link,
    article,
    site,
    state,
    canApprove: mayApprove(link, author, consent),
    // D145: this link's author must consent and hasn't yet (also when the
    // customer approved the text before the switch was turned on).
    consentPending: consent.needed && !consent.given && link.siteAuthorId === consent.author?.id,
    // They already said no to the text as it is now (they may still approve).
    refusedHere:
      Boolean(link.refusedVersionId) && link.refusedVersionId === article.currentVersionId,
    approvedHere: Boolean(link.approvedAt) && link.approvedVersionId === article.approvedVersionId,
    comments,
  };
}

/** Remember when the recipient last opened the link (at most every 10 minutes). */
export async function markViewed(linkId, { now = new Date(), db = getDb() } = {}) {
  await db
    .update(reviewLinks)
    .set({ lastViewedAt: now })
    .where(
      and(
        eq(reviewLinks.id, linkId),
        sql`(${reviewLinks.lastViewedAt} IS NULL OR ${reviewLinks.lastViewedAt} < ${new Date(now.getTime() - 10 * 60 * 1000)})`,
      ),
    );
}

/** Lock the link behind a token and check it is open (else ReviewLinkError). */
async function lockOpenLink(tx, token, now) {
  if (!token || typeof token !== "string" || token.length > 200) {
    throw new ReviewLinkError("invalid");
  }
  const [link] = await tx
    .select()
    .from(reviewLinks)
    .where(eq(reviewLinks.tokenHash, hashToken(token)))
    .for("update");
  if (!link) throw new ReviewLinkError("invalid");
  const a = await lockArticle(tx, link.siteId, link.articleId);
  const state = linkState(link, a.status, now);
  if (state !== "open") throw new ReviewLinkError(state);
  const [site] = await tx.select().from(sites).where(eq(sites.id, link.siteId));
  const { rows } = await tx.execute(
    sql`SELECT has_access FROM customer_access WHERE customer_id = ${link.customerId}`,
  );
  const { reviewLinks: allowed } = await planLimits(link.customerId, tx);
  if (!rows[0]?.has_access || !allowed || site.archivedAt) throw new ReviewLinkError("off");
  return { link, article: a, site };
}

/** The recipient leaves a comment on the version they read. */
export async function addReviewComment(
  { token, body, versionId = null },
  { now = new Date(), db = getDb() } = {},
) {
  const text = String(body ?? "").trim();
  if (!text) throw new ReviewLinkError("empty");
  if (text.length > COMMENT_MAX) throw new ReviewLinkError("too_long");
  return db.transaction(async (tx) => {
    const { link, article: a } = await lockOpenLink(tx, token, now);
    const [{ n }] = await tx
      .select({ n: sql`count(*)::int` })
      .from(reviewComments)
      .where(
        and(
          eq(reviewComments.linkId, link.id),
          gt(reviewComments.createdAt, new Date(now.getTime() - DAY_MS)),
        ),
      );
    if (n >= LIMITS.reviewCommentsPerDay) throw new ReviewLinkError("too_many");
    // The version they read, if it is still this article's; else the current one.
    let seen = a.currentVersionId;
    if (versionId && /^[0-9a-f-]{36}$/.test(versionId)) {
      const [v] = await tx
        .select({ id: articleVersions.id })
        .from(articleVersions)
        .where(and(eq(articleVersions.id, versionId), eq(articleVersions.articleId, a.id)));
      if (v) seen = v.id;
    }
    const [comment] = await tx
      .insert(reviewComments)
      .values({ linkId: link.id, articleId: a.id, versionId: seen, body: text, createdAt: now })
      .returning();
    await audit(tx, {
      customerId: a.customerId,
      siteId: a.siteId,
      actorKind: "reviewer",
      action: "review.comment",
      data: { article: a.id, link: link.id, comment: comment.id },
    });
    await logEvent(tx, {
      siteId: a.siteId,
      articleId: a.id,
      code: "review_comment",
      params: {
        title: await articleTitle(tx, a),
        by: link.name,
        linkId: link.id,
        comment: text.length > 160 ? `${text.slice(0, 157)}…` : text,
      },
      at: now,
    });
    return { commentId: comment.id };
  });
}

/**
 * The recipient approves the version they read. Only with "Może
 * akceptować"; counts like the customer's approval, also where approval is
 * manual (a named person approved, D108). Same blocks as the customer's
 * (`conflict`, `gate`, `tk`, `status`) as ReviewError.
 */
export async function approveByLink({ token, versionId }, { now = new Date(), db = getDb() } = {}) {
  return db.transaction(async (tx) => {
    const { link, article: a } = await lockOpenLink(tx, token, now);
    let author = null;
    if (link.siteAuthorId) {
      [author] = await tx.select().from(siteAuthors).where(eq(siteAuthors.id, link.siteAuthorId));
    }
    const consent = await authorConsent(tx, a);
    if (!mayApprove(link, author, consent)) throw new ReviewLinkError("no_approve");
    // An author consenting to a text the customer had already approved (D145).
    const consenting = consent.needed && !consent.given && a.status === "approved";
    const v = await approveLocked(
      tx,
      consenting ? { ...a, status: "in_review" } : a,
      String(versionId),
      {
        approvedBy: "reviewer",
        now,
      },
    );
    await tx
      .update(reviewLinks)
      .set({ approvedAt: now, approvedVersionId: v.id, refusedAt: null, refusedVersionId: null })
      .where(eq(reviewLinks.id, link.id));
    if (a.pendingAiVersionId) {
      await audit(tx, {
        customerId: a.customerId,
        siteId: a.siteId,
        actorKind: "reviewer",
        action: "article.ai_version_discarded",
        data: { article: a.id, version: a.pendingAiVersionId, reason: "approved", link: link.id },
      });
    }
    await audit(tx, {
      customerId: a.customerId,
      siteId: a.siteId,
      actorKind: "reviewer",
      action: "article.approved",
      data: { article: a.id, version: v.id, link: link.id, name: link.name },
    });
    await logEvent(tx, {
      siteId: a.siteId,
      articleId: a.id,
      code: "review_approved",
      params: { title: v.title ?? "", by: link.name, linkId: link.id },
      at: now,
    });
    return { status: "approved" };
  });
}

/**
 * D145: the author whose consent is needed says no to the version they
 * read, with a reason (required). The reason is a review comment (with
 * `refusal`), so the customer can turn it into a revision request with one
 * click; the article stays held. A consent already given to this version is
 * taken back (approved → in review). Reminders stop until the text changes;
 * a new version gets the author a new link at once (notify/consent.js).
 */
export async function refuseByLink(
  { token, versionId, reason },
  { now = new Date(), db = getDb() } = {},
) {
  const text = String(reason ?? "").trim();
  if (!text) throw new ReviewLinkError("empty");
  if (text.length > COMMENT_MAX) throw new ReviewLinkError("too_long");
  return db.transaction(async (tx) => {
    const { link, article: a } = await lockOpenLink(tx, token, now);
    const consent = await authorConsent(tx, a);
    if (!consent.needed || link.siteAuthorId !== consent.author?.id) {
      throw new ReviewLinkError("no_refuse");
    }
    if (String(versionId) !== a.currentVersionId) throw new ReviewError("conflict");
    const [comment] = await tx
      .insert(reviewComments)
      .values({
        linkId: link.id,
        articleId: a.id,
        versionId: a.currentVersionId,
        body: text,
        refusal: true,
        createdAt: now,
      })
      .returning();
    await tx
      .update(reviewLinks)
      .set({
        refusedAt: now,
        refusedVersionId: a.currentVersionId,
        ...(link.approvedVersionId === a.currentVersionId
          ? { approvedAt: null, approvedVersionId: null }
          : {}),
      })
      .where(eq(reviewLinks.id, link.id));
    if (a.status === "approved" && a.approvedVersionId === a.currentVersionId) {
      await tx
        .update(articles)
        .set({ status: "in_review", approvedVersionId: null, approvedBy: null, updatedAt: now })
        .where(eq(articles.id, a.id));
    }
    await audit(tx, {
      customerId: a.customerId,
      siteId: a.siteId,
      actorKind: "reviewer",
      action: "review.consent_refused",
      data: { article: a.id, link: link.id, comment: comment.id, version: a.currentVersionId },
    });
    await logEvent(tx, {
      siteId: a.siteId,
      articleId: a.id,
      code: "consent_refused",
      params: {
        title: await articleTitle(tx, a),
        by: link.name,
        linkId: link.id,
        reason: text.length > 300 ? `${text.slice(0, 297)}…` : text,
      },
      at: now,
    });
    return { status: "refused", commentId: comment.id };
  });
}

export { ReviewError };
