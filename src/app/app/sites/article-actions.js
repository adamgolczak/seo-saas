"use server";
// Article review (M5): approve, withdraw an approval (D69), fill in or remove
// a [TK] marker (D74), ask for a revision (D8) and apply or discard an AI
// version that arrived after the customer's own edit (R10). The editor
// (D22, D73): save a new version, restore an old one as the newest.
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
import {
  applyPendingVersion,
  discardPendingVersion,
  requestRevision,
} from "@/lib/articles/revision.js";
import { restoreVersion, saveEditor } from "@/lib/articles/editor.js";
import { lintMessages } from "@/lib/articles/lint-messages.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.customerId, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof ReviewError) {
    return { ok: false, error: err.code, currentVersionId: err.currentVersionId ?? null };
  }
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

/**
 * `intent=request` (the version shown, `text`), `intent=apply` or
 * `intent=discard` (the waiting AI version, `versionId`).
 */
export async function revisionAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const intent = String(formData.get("intent"));
  const args = {
    siteId: site.id,
    articleId: String(formData.get("articleId")),
    userId: user.id,
  };
  const versionId = String(formData.get("versionId"));
  try {
    if (intent === "request") {
      await requestRevision({
        ...args,
        baseVersionId: versionId,
        text: String(formData.get("text") ?? ""),
      });
    } else if (intent === "apply") {
      await applyPendingVersion({ ...args, versionId });
    } else if (intent === "discard") {
      await discardPendingVersion({ ...args, versionId });
    } else return { ok: false, error: "bad_request" };
  } catch (err) {
    return fail(err, `revision_${intent}`);
  }
  refresh();
  return { ok: true, intent, at: Date.now() };
}

/**
 * Save the editor (`fields` as editorFields in lib/articles/editor.js). The
 * page isn't re-rendered: the editor keeps its state and takes the new
 * version as its base.
 */
export async function editorAction({ siteId, articleId, baseVersionId, fields }) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.customerId, String(siteId));
  if (!site) return { ok: false, error: "not_found" };
  try {
    const out = await saveEditor({
      siteId: site.id,
      articleId: String(articleId),
      baseVersionId: String(baseVersionId),
      fields,
      userId: ctx.user.id,
    });
    return {
      ok: true,
      unchanged: Boolean(out.unchanged),
      versionId: out.version.id,
      versionNo: out.version.versionNo,
      broken: out.broken ?? [],
      lint: out.lint ? lintMessages(out.lint) : null,
      at: Date.now(),
    };
  } catch (err) {
    return fail(err, "editor_save");
  }
}

/** "Przywróć jako nową wersję" (`versionId`, on top of `baseVersionId`). */
export async function restoreAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const articleId = String(formData.get("articleId"));
  try {
    await restoreVersion({
      siteId: site.id,
      articleId,
      baseVersionId: String(formData.get("baseVersionId")),
      versionId: String(formData.get("versionId")),
      userId: user.id,
    });
  } catch (err) {
    return fail(err, "editor_restore");
  }
  redirect(`/app/sites/${site.id}/articles/${articleId}/edit`);
}
