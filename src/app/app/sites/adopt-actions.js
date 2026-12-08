"use server";
// Artykuły → "Z WordPressa" (D158): take a post written outside the app
// over, to edit it here.
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { AdoptError, adoptedArticleId, requestAdoption } from "@/lib/articles/adopt.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

const postId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** "Edytuj": the editor at once when the post is already ours, else the take-over is queued. */
export async function adoptPostAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const wpPostId = postId(formData.get("wpPostId"));
  if (!wpPostId) return { ok: false, error: "not_found" };
  let out;
  try {
    out = await requestAdoption({ siteId: site.id, wpPostId, userId: user.id });
  } catch (err) {
    if (err instanceof AdoptError) return { ok: false, error: err.code };
    logger.error("adopt post failed", { siteId: site.id, wpPostId, err: err.message });
    return { ok: false, error: "generic" };
  }
  if (out.articleId) redirect(`/app/sites/${site.id}/articles/${out.articleId}/edit`);
  refresh();
  return { ok: true, queued: true, at: Date.now() };
}

/** Polled while a take-over waits: the article's ID once the plugin answered. */
export async function adoptedArticleAction(siteId, wpPostId) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.scope, String(siteId));
  const id = postId(wpPostId);
  if (!site || !id) return null;
  return adoptedArticleId(site.id, id);
}
