"use server";
// Review links (D108, D124), the account's side: send a link to the
// credited author or (in "Każdy" mode) anyone named, stop a link, handle a
// comment ("Poproś o poprawkę" or "Załatwione"), the per-site mode in
// Ustawienia and the author's e-mail and "Może akceptować" on Autorzy.
// Owners and members alike (D108: members do everything but billing).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { ReviewError } from "@/lib/articles/review.js";
import {
  ReviewLinkError,
  commentToRevision,
  markCommentDone,
  revokeReviewLink,
  sendReviewLink,
  setReviewLinkMode,
  updateAuthorReview,
} from "@/lib/review-links.js";
import { logger } from "@/lib/logger.js";

const UUID = /^[0-9a-f-]{36}$/;
const log = logger.child({ mod: "review-links" });

async function ownSite(formData) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

const id = (formData, key) => {
  const v = String(formData.get(key) ?? "");
  return UUID.test(v) ? v : null;
};

function fail(err, action) {
  if (err instanceof ReviewLinkError || err instanceof ReviewError) {
    return { ok: false, error: err.code };
  }
  log.error("review link action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

/** `recipient=author` (`authorId`, optional `email`) or `recipient=other` (`name`, `email`, `canApprove`). */
export async function sendReviewLinkAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const articleId = id(formData, "articleId");
  if (!articleId) return { ok: false, error: "not_found" };
  const toAuthor = formData.get("recipient") === "author";
  try {
    const res = await sendReviewLink({
      siteId: site.id,
      articleId,
      userId: user.id,
      authorId: toAuthor ? id(formData, "authorId") : null,
      name: toAuthor ? "" : String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      canApprove: !toAuthor && formData.get("canApprove") === "on",
    });
    refresh();
    return { ok: true, ...res, at: Date.now() };
  } catch (err) {
    return fail(err, "send");
  }
}

export async function revokeReviewLinkAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const linkId = id(formData, "linkId");
  if (!linkId) return { ok: false, error: "not_found" };
  try {
    await revokeReviewLink({ siteId: site.id, linkId, userId: user.id });
  } catch (err) {
    return fail(err, "revoke");
  }
  refresh();
  return { ok: true };
}

/** `intent=revision` (with the version shown, `versionId`) or `intent=done`. */
export async function reviewCommentAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const commentId = id(formData, "commentId");
  const intent = String(formData.get("intent"));
  if (!commentId) return { ok: false, error: "not_found" };
  try {
    if (intent === "revision") {
      await commentToRevision({
        siteId: site.id,
        commentId,
        baseVersionId: id(formData, "versionId"),
        userId: user.id,
      });
    } else if (intent === "done") {
      await markCommentDone({ siteId: site.id, commentId, userId: user.id });
    } else return { ok: false, error: "bad_request" };
  } catch (err) {
    return fail(err, `comment_${intent}`);
  }
  refresh();
  return { ok: true, intent };
}

export async function reviewLinkModeAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await setReviewLinkMode({
      siteId: site.id,
      mode: String(formData.get("mode")),
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "mode");
  }
  refresh();
  return { ok: true, message: "saved" };
}

export async function authorReviewAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const authorId = id(formData, "authorId");
  if (!authorId) return { ok: false, error: "not_found" };
  try {
    await updateAuthorReview({
      siteId: site.id,
      authorId,
      email: String(formData.get("reviewEmail") ?? ""),
      canApprove: formData.get("reviewCanApprove") === "on",
      consentRequired: formData.get("consentRequired") === "on",
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "author");
  }
  refresh();
  return { ok: true, message: "saved" };
}
