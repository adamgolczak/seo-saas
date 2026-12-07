"use server";
// Article review (M5): approve, withdraw an approval (D69), fill in or remove
// a [TK] marker (D74), ask for a revision (D8) and apply or discard an AI
// version that arrived after the customer's own edit (R10). The editor
// (D22, D73): save a new version, restore an old one as the newest, and
// find a new featured image (Pixabay search and pick, or an upload). After
// publishing: run the indexing check again (D10).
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
import {
  imageRequestStatus,
  startImagePick,
  startImageSearch,
  uploadImage,
} from "@/lib/articles/image-change.js";
import { requestIndexCheck } from "@/lib/articles/indexing.js";
import { logger } from "@/lib/logger.js";
import { getDb } from "@/db/index.js";
import { describePlaceholder, osisFromPl, refLabel, verseTextHtml } from "@/lib/bible/refs.js";
import { editorVerses, lookupRefs, translationOf } from "@/lib/bible/verses.js";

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
    // A new body: the chips' check and text for what was saved (F17).
    const verses =
      fields?.bodyMarkdown != null && out.version?.bodyFormat === "markdown" && !out.unchanged
        ? await editorVerses(getDb(), out.version, site)
        : null;
    return {
      ok: true,
      unchanged: Boolean(out.unchanged),
      altOnly: Boolean(out.altOnly),
      push: out.push ?? null,
      versionId: out.version.id,
      versionNo: out.version.versionNo,
      // Readable, never the {{…}} syntax (F20): the editor finds them by ref.
      broken: (out.broken ?? []).map(describePlaceholder),
      verses,
      lint: out.lint ? lintMessages(out.lint) : null,
      at: Date.now(),
    };
  } catch (err) {
    return fail(err, "editor_save");
  }
}

/**
 * The editor's verse field (F18): a reference typed in Polish ("J 3,16") →
 * its OSIS form, checked against the site's translation. Returns
 * `{ ok, ref, label, html, translation }` or `{ ok: false, error }` with
 * `format` (can't read it) or `missing` (the translation doesn't have it,
 * or more than 10 verses).
 */
export async function verseAction({ siteId, input }) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.customerId, String(siteId));
  if (!site) return { ok: false, error: "not_found" };
  const ref = osisFromPl(input);
  if (!ref) return { ok: false, error: "format" };
  try {
    const { verses, translation } = await lookupRefs(getDb(), [ref], {
      translation: translationOf(site),
    });
    const entry = verses.get(ref);
    if (!entry) return { ok: false, error: "missing", label: refLabel(ref) };
    return { ok: true, ref, label: entry.refPl, html: verseTextHtml(entry.text), translation };
  } catch (err) {
    logger.error("verse check failed", { err: err.message });
    return { ok: false, error: "generic" };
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

// --- "Zmień obraz" (step 4d) ----------------------------------------------

async function customerSite(siteId) {
  const ctx = await requireCustomer();
  const site = await getCustomerSite(ctx.customerId, String(siteId));
  return site ? { ...ctx, site } : null;
}

/** Search Pixabay: hits at once from the cache, or a request to poll. */
export async function imageSearchAction({ siteId, articleId, query }) {
  const ctx = await customerSite(siteId);
  if (!ctx) return { ok: false, error: "not_found" };
  try {
    const out = await startImageSearch({
      siteId: ctx.site.id,
      articleId: String(articleId),
      query: String(query ?? ""),
      userId: ctx.user.id,
    });
    return { ok: true, ...out };
  } catch (err) {
    return fail(err, "image_search");
  }
}

/** Take one hit of a finished search: the stored image, or a request to poll. */
export async function imagePickAction({ siteId, articleId, searchRequestId, pixabayId }) {
  const ctx = await customerSite(siteId);
  if (!ctx) return { ok: false, error: "not_found" };
  try {
    const out = await startImagePick({
      siteId: ctx.site.id,
      articleId: String(articleId),
      searchRequestId: String(searchRequestId),
      pixabayId: Number(pixabayId),
      userId: ctx.user.id,
    });
    return { ok: true, ...out };
  } catch (err) {
    return fail(err, "image_pick");
  }
}

/** The editor's poll for one search or pick. */
export async function imageStatusAction({ siteId, requestId }) {
  const ctx = await customerSite(siteId);
  if (!ctx) return { ok: false, error: "not_found" };
  try {
    return {
      ok: true,
      ...(await imageRequestStatus({ siteId: ctx.site.id, requestId: String(requestId) })),
    };
  } catch (err) {
    return fail(err, "image_status");
  }
}

/** The customer's own photo (`file`), stored as WebP. */
export async function imageUploadAction(formData) {
  const ctx = await customerSite(formData.get("siteId"));
  if (!ctx) return { ok: false, error: "not_found" };
  const file = formData.get("file");
  if (!file || typeof file.arrayBuffer !== "function") return { ok: false, error: "bad_image" };
  try {
    const media = await uploadImage({
      siteId: ctx.site.id,
      articleId: String(formData.get("articleId")),
      data: Buffer.from(await file.arrayBuffer()),
      userId: ctx.user.id,
    });
    return { ok: true, status: "done", media };
  } catch (err) {
    return fail(err, "image_upload");
  }
}

/** "Sprawdź ponownie" (D10): run a live article's indexing check now. */
export async function indexCheckAction(_prev, formData) {
  const { site } = await ownSite(formData);
  try {
    const { outcome } = await requestIndexCheck({
      siteId: site.id,
      articleId: String(formData.get("articleId")),
    });
    if (outcome === "not_live") return { ok: false, error: "status" };
    refresh();
    return { ok: outcome === "queued", outcome, at: Date.now() };
  } catch (err) {
    return fail(err, "index_check");
  }
}
