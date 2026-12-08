// Category commands answered by the plugin (D142, src/lib/categories.js):
// the answer lists every category WordPress has, stored in wp_terms.
import { and, eq, isNull, notInArray, sql } from "drizzle-orm";
import { z } from "zod";
import { wpTerms } from "../../db/schema/index.js";

export const CATEGORY_KINDS = ["upsert_category", "delete_category"];

const categoryItem = z.object({
  taxonomy: z.literal("category"),
  id: z.number().int().positive(),
  name: z.string().max(500),
  slug: z.string().max(500),
  parent: z.number().int().nonnegative().nullish(),
  count: z.number().int().nonnegative().nullish(),
  description: z.string().max(10000).nullish(),
  default: z.boolean().nullish(),
});
export const CATEGORIES_MAX = 2000;
const categoryResult = z.object({
  term: categoryItem.nullish(),
  deleted: z.number().int().positive().nullish(),
  categories: z.array(categoryItem).max(CATEGORIES_MAX),
});

/** Category rows for wp_terms from the plugin (sync and command answers). */
export function categoryRow(siteId, t, now = new Date()) {
  return {
    siteId,
    taxonomy: "category",
    wpTermId: t.id,
    name: t.name,
    slug: t.slug,
    parentWpTermId: t.parent || null,
    postCount: t.count ?? null,
    description: t.description ?? null,
    isDefault: Boolean(t.default),
    syncedAt: now,
    removedAt: null,
  };
}

/**
 * Store an acked category command's result: every category WordPress has
 * (rows missing from a complete list are marked removed). Returns false when
 * the result can't be read (the command then counts as failed).
 */
export async function applyCategoryAck(tx, siteId, cmd, result) {
  const parsed = categoryResult.safeParse(result);
  if (!parsed.success) return false;
  const { categories, deleted } = parsed.data;
  const now = new Date();
  if (categories.length) {
    await tx
      .insert(wpTerms)
      .values(categories.map((t) => categoryRow(siteId, t, now)))
      .onConflictDoUpdate({
        target: [wpTerms.siteId, wpTerms.taxonomy, wpTerms.wpTermId],
        set: {
          name: sql`excluded.name`,
          slug: sql`excluded.slug`,
          parentWpTermId: sql`excluded.parent_wp_term_id`,
          postCount: sql`excluded.post_count`,
          description: sql`excluded.description`,
          isDefault: sql`excluded.is_default`,
          syncedAt: now,
          removedAt: null,
        },
      });
  }
  const live = categories.map((t) => t.id);
  if (categories.length < CATEGORIES_MAX) {
    await tx
      .update(wpTerms)
      .set({ removedAt: now })
      .where(
        and(
          eq(wpTerms.siteId, siteId),
          eq(wpTerms.taxonomy, "category"),
          isNull(wpTerms.removedAt),
          live.length ? notInArray(wpTerms.wpTermId, live) : undefined,
        ),
      );
  } else if (deleted) {
    await tx
      .update(wpTerms)
      .set({ removedAt: now })
      .where(
        and(
          eq(wpTerms.siteId, siteId),
          eq(wpTerms.taxonomy, "category"),
          eq(wpTerms.wpTermId, deleted),
        ),
      );
  }
  return true;
}
