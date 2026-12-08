"use server";
// Review link (D108), the recipient's side: leave a comment, approve. No
// login: the token is the key, checked again in src/lib/review-links.js.
// Rate limited per address on top of the per-link daily comment cap.
import { refresh } from "next/cache";
import { headers } from "next/headers";
import { ReviewError } from "@/lib/articles/review.js";
import {
  ReviewLinkError,
  addReviewComment,
  approveByLink,
  refuseByLink,
} from "@/lib/review-links.js";
import { clientIp, hit, REVIEW_ACTION_LIMIT } from "@/lib/rate-limit.js";
import { logger } from "@/lib/logger.js";

const log = logger.child({ mod: "review-link-public" });

async function limited() {
  return !hit(`review-action:${clientIp(await headers())}`, REVIEW_ACTION_LIMIT);
}

function fail(err, action) {
  if (err instanceof ReviewLinkError || err instanceof ReviewError) {
    return { ok: false, error: err.code };
  }
  log.error("review link public action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

export async function reviewLinkCommentAction(_prev, formData) {
  if (await limited()) return { ok: false, error: "too_fast" };
  const body = String(formData.get("body") ?? "");
  try {
    await addReviewComment({
      token: String(formData.get("token") ?? ""),
      body,
      versionId: String(formData.get("versionId") ?? ""),
    });
  } catch (err) {
    // Keep what they typed when it didn't go through.
    return { ...fail(err, "comment"), body };
  }
  refresh();
  return { ok: true, at: Date.now() };
}

export async function reviewLinkApproveAction(_prev, formData) {
  if (await limited()) return { ok: false, error: "too_fast" };
  try {
    await approveByLink({
      token: String(formData.get("token") ?? ""),
      versionId: String(formData.get("versionId") ?? ""),
    });
  } catch (err) {
    return fail(err, "approve");
  }
  refresh();
  return { ok: true };
}

/** D145: the author whose consent is needed says no, with a reason. */
export async function reviewLinkRefuseAction(_prev, formData) {
  if (await limited()) return { ok: false, error: "too_fast" };
  const reason = String(formData.get("reason") ?? "");
  try {
    await refuseByLink({
      token: String(formData.get("token") ?? ""),
      versionId: String(formData.get("versionId") ?? ""),
      reason,
    });
  } catch (err) {
    return { ...fail(err, "refuse"), reason };
  }
  refresh();
  return { ok: true, at: Date.now() };
}
