"use server";
// Article review (M5): approve, withdraw an approval (D69), fill in or remove
// a [TK] marker (D74).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  ReviewError,
  approveArticle,
  resolveTkMarker,
  withdrawApproval,
} from "@/lib/articles/review.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.customerId, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof ReviewError) return { ok: false, error: err.code };
  logger.error("article action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

/** Approve (`intent=approve`, with the version shown) or withdraw (`intent=withdraw`). */
export async function reviewAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const articleId = String(formData.get("articleId"));
  const intent = String(formData.get("intent"));
  try {
    if (intent === "approve") {
      await approveArticle({
        siteId: site.id,
        articleId,
        versionId: String(formData.get("versionId")),
        userId: user.id,
      });
    } else if (intent === "withdraw") {
      await withdrawApproval({ siteId: site.id, articleId, userId: user.id });
    } else return { ok: false, error: "bad_request" };
  } catch (err) {
    return fail(err, intent);
  }
  refresh();
  return { ok: true, intent, at: Date.now() };
}

/** Fill a [TK] marker in (`intent=fill`, `value`) or drop its sentence (`intent=remove`). */
export async function tkAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const intent = String(formData.get("intent"));
  if (intent !== "fill" && intent !== "remove") return { ok: false, error: "bad_request" };
  try {
    await resolveTkMarker({
      siteId: site.id,
      articleId: String(formData.get("articleId")),
      baseVersionId: String(formData.get("versionId")),
      raw: String(formData.get("raw")),
      value: intent === "fill" ? String(formData.get("value") ?? "") : null,
      userId: user.id,
    });
  } catch (err) {
    return fail(err, `tk_${intent}`);
  }
  refresh();
  return { ok: true, intent };
}
