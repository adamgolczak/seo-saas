"use server";
// "Kategorie" screen and the "Tylko moje kategorie" setting (D142).
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAccess } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  CategoryError,
  deleteCategory,
  saveCategory,
  setOnlyOwnCategories,
} from "@/lib/categories.js";
import { lintMessage } from "@/lib/articles/lint-messages.js";
import { logger } from "@/lib/logger.js";

async function ownSite(formData) {
  const ctx = await requireAccess();
  const site = await getCustomerSite(ctx.scope, String(formData.get("siteId")));
  if (!site) redirect("/app/sites");
  return { ...ctx, site };
}

function fail(err, action) {
  if (err instanceof CategoryError) return { ok: false, error: err.code };
  logger.error("category action failed", { action, err: err.message });
  return { ok: false, error: "generic" };
}

/** lintArticle findings → Categories.warnings.* keys. */
const warningView = (raw) =>
  raw
    .map(lintMessage)
    .filter(Boolean)
    .map((w) =>
      w.key === "emDash"
        ? {
            key: w.values.field === "body" ? "emDashDescription" : "emDashName",
            values: { count: w.values.count },
          }
        : w,
    );

const termId = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Add or edit a category; lint findings come back as warnings (D22). */
export async function saveCategoryAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  let out;
  try {
    out = await saveCategory({
      siteId: site.id,
      userId: user.id,
      wpTermId: termId(formData.get("wpTermId")),
      name: String(formData.get("name") ?? ""),
      slug: String(formData.get("slug") ?? ""),
      description: String(formData.get("description") ?? ""),
      parent: termId(formData.get("parent")) ?? 0,
    });
  } catch (err) {
    return fail(err, "save");
  }
  refresh();
  return {
    ok: true,
    message: out.queued ? "queued" : "unchanged",
    warnings: warningView(out.warnings),
    at: Date.now(),
  };
}

export async function deleteCategoryAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  const id = termId(formData.get("wpTermId"));
  if (!id) return { ok: false, error: "no_category" };
  try {
    await deleteCategory({ siteId: site.id, wpTermId: id, userId: user.id });
  } catch (err) {
    return fail(err, "delete");
  }
  refresh();
  return { ok: true, message: "deleteQueued" };
}

export async function onlyOwnCategoriesAction(_prev, formData) {
  const { user, site } = await ownSite(formData);
  try {
    await setOnlyOwnCategories({
      siteId: site.id,
      userId: user.id,
      value: formData.get("onlyOwn") === "on",
    });
  } catch (err) {
    return fail(err, "onlyOwn");
  }
  refresh();
  return { ok: true, message: "saved" };
}
