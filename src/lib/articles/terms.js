// Category and tags of an AI version (PLAN.md "Categories and tags", D141,
// D142). The writer picks from the site's terms (`site_terms` in its input);
// this guard keeps a wrong guess from growing the site's taxonomy: a new
// category only for a cluster with enough planned articles, the cluster's
// earlier choice reused, at most NEW_TAGS_MAX new tags. Customer values
// always win: with "Tylko moje kategorie" (`strict`) the AI never adds a
// category, and a category the customer deleted is never brought back.
import { fold } from "../../../skills/content-writer/scripts/lint-article.mjs";

export const NEW_TAGS_MAX = 2;
export const CLUSTER_MIN_FOR_NEW_CATEGORY = 3;
export const SITE_TAGS_MAX = 100;
const UNCATEGORIZED = new Set(["uncategorized", "bez-kategorii"]);

const text = (s) => (typeof s === "string" && s.trim() ? s.trim() : null);
const same = (a, b) => fold(a).trim() === fold(b).trim();
const isUncategorized = (t) => UNCATEGORIZED.has(t.slug);

/**
 * `site_terms` for the writer: the categories (WordPress's "uncategorized"
 * left out, with the customer's descriptions) and the most used tags, each
 * with its post count. `onlyExisting`: "Tylko moje kategorie" is on.
 */
export function siteTermsInput(rows, { onlyExisting = false } = {}) {
  const list = (taxonomy, max) =>
    rows
      .filter((t) => t.taxonomy === taxonomy && !(taxonomy === "category" && isUncategorized(t)))
      .sort((a, b) => (b.postCount ?? 0) - (a.postCount ?? 0) || a.name.localeCompare(b.name))
      .slice(0, max)
      .map((t) => ({
        name: t.name,
        posts: t.postCount ?? 0,
        ...(taxonomy === "category" && text(t.description)
          ? { description: text(t.description) }
          : {}),
      }));
  return {
    categories: list("category", Infinity),
    tags: list("post_tag", SITE_TAGS_MAX),
    ...(onlyExisting ? { only_existing_categories: true } : {}),
  };
}

/**
 * Columns of the version: `categoryWpTermId` / `newCategoryName`,
 * `tagWpTermIds` / `newTagNames`.
 * - `siteTerms`: `[{taxonomy, id, name, slug, postCount}]` (wp_terms).
 * - `others`: the latest version of the site's other live articles,
 *   `[{clusterId, categoryWpTermId, newCategoryName, newTagNames}]`.
 * - `clusterId`, `clusterSize`: this article's cluster and how many of its
 *   calendar items are not skipped (this one included).
 * - `keep`: `{category, tags}` new names of the base version (the customer's
 *   own or an earlier choice), kept as they are.
 * - `strict`: "Tylko moje kategorie" (D142): no new AI category; the
 *   cluster's earlier existing category, then `defaultCategory` if it
 *   exists, then the most used category.
 * - `removedCategories`: names of categories deleted from the site; never
 *   proposed again as new ones.
 */
export function chooseTerms({
  reply,
  siteTerms = [],
  others = [],
  clusterId = null,
  clusterSize = 0,
  defaultCategory = null,
  keep = {},
  strict = false,
  removedCategories = [],
}) {
  const find = (taxonomy, name) =>
    siteTerms.find((t) => t.taxonomy === taxonomy && same(t.name, name));
  const termExists = (id) =>
    siteTerms.some((t) => t.taxonomy === "category" && Number(t.id) === Number(id));
  const pendingCategory = (name) =>
    others.find((o) => o.newCategoryName && same(o.newCategoryName, name))?.newCategoryName;
  // May the AI add this category? Never in strict mode or after a delete.
  const allowNew = (name) =>
    !strict && !find("category", name) && !removedCategories.some((r) => same(r, name));

  const asCategory = (name) => {
    const hit = find("category", name);
    if (hit) return { categoryWpTermId: hit.id, newCategoryName: null };
    return { categoryWpTermId: null, newCategoryName: pendingCategory(name) ?? name };
  };
  const fallback = (wanted) => {
    const preset = text(defaultCategory);
    if (preset && (find("category", preset) || allowNew(preset))) return asCategory(preset);
    const best = siteTerms
      .filter((t) => t.taxonomy === "category" && !isUncategorized(t))
      .sort((a, b) => (b.postCount ?? 0) - (a.postCount ?? 0))[0];
    if (best) return { categoryWpTermId: best.id, newCategoryName: null };
    return wanted && allowNew(wanted)
      ? asCategory(wanted)
      : { categoryWpTermId: null, newCategoryName: null };
  };

  let category;
  const wanted = text(reply?.category);
  const mate =
    clusterId &&
    others.find(
      (o) =>
        o.clusterId === clusterId &&
        ((o.categoryWpTermId != null && termExists(o.categoryWpTermId)) ||
          (text(o.newCategoryName) &&
            (find("category", o.newCategoryName) || allowNew(o.newCategoryName)))),
    );
  if (wanted && find("category", wanted)) category = asCategory(wanted);
  else if (wanted && text(keep.category) && same(keep.category, wanted))
    category = asCategory(wanted);
  else if (wanted && pendingCategory(wanted) && allowNew(wanted)) category = asCategory(wanted);
  else if (mate)
    category =
      mate.categoryWpTermId != null && termExists(mate.categoryWpTermId)
        ? { categoryWpTermId: mate.categoryWpTermId, newCategoryName: null }
        : asCategory(mate.newCategoryName);
  else if (wanted && allowNew(wanted) && clusterId && clusterSize >= CLUSTER_MIN_FOR_NEW_CATEGORY)
    category = asCategory(wanted);
  else category = fallback(wanted);

  const out = { ...category, tagWpTermIds: [], newTagNames: [] };
  const keptTags = (keep.tags ?? []).filter(text);
  const pendingTags = others.flatMap((o) => o.newTagNames ?? []);
  let fresh = 0;
  for (const raw of Array.isArray(reply?.tags) ? reply.tags : []) {
    const tag = text(raw);
    if (!tag) continue;
    const hit = find("post_tag", tag);
    if (hit) {
      if (!out.tagWpTermIds.includes(hit.id)) out.tagWpTermIds.push(hit.id);
      continue;
    }
    if (out.newTagNames.some((t) => same(t, tag))) continue;
    const reused = [...keptTags, ...pendingTags].find((t) => same(t, tag));
    if (reused) out.newTagNames.push(reused);
    else if (fresh < NEW_TAGS_MAX) {
      out.newTagNames.push(tag);
      fresh += 1;
    }
  }
  return out;
}
