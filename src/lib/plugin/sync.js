// Site sync (M2): WordPress users, categories, tags and posts/pages, sent by
// the plugin in pages. The last page of each part carries every ID WordPress
// still has, so rows missing from it get `removed_at` (no extra state).
// No email addresses are stored [C17].
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import { wpPosts, wpTerms, wpUsers } from "../../db/schema/index.js";
import { wpGmtToDate } from "./outbox.js";

const id = z.number().int().positive();
const text = (max) => z.string().max(max);

const userItem = z.object({
  id,
  display_name: text(250),
  roles: z.array(text(60)).max(20),
  bio: text(5000).nullish(),
  profile_url: text(2000).nullish(),
});
const termItem = z.object({
  taxonomy: z.enum(["category", "post_tag"]),
  id,
  name: text(500),
  slug: text(500),
  parent: z.number().int().nonnegative().nullish(),
  count: z.number().int().nonnegative().nullish(),
  // Categories only, plugin 0.1.4+ (D142).
  description: text(10000).nullish(),
  default: z.boolean().nullish(),
});
const postItem = z.object({
  id,
  type: z.enum(["post", "page"]),
  status: text(40),
  title: text(1000).nullish(),
  permalink: text(2000).nullish(),
  slug: text(500).nullish(),
  author: z.number().int().nonnegative().nullish(), // plugin 0.1.2+
  modified_gmt: text(40).nullish(),
  content_hash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullish(),
});

export const syncPageSchema = z.discriminatedUnion("part", [
  z.object({
    part: z.literal("users"),
    items: z.array(userItem).max(500),
    last: z.boolean(),
    all_ids: z.array(id).max(100000).optional(),
  }),
  z.object({
    part: z.literal("terms"),
    items: z.array(termItem).max(500),
    last: z.boolean(),
    all_ids: z
      .object({
        category: z.array(id).max(100000),
        post_tag: z.array(id).max(100000),
      })
      .optional(),
  }),
  z.object({
    part: z.literal("posts"),
    items: z.array(postItem).max(500),
    last: z.boolean(),
    all_ids: z.array(id).max(200000).optional(),
  }),
]);

const CHUNK = 5000;
const chunks = (arr) => {
  const out = [];
  for (let i = 0; i < arr.length; i += CHUNK) out.push(arr.slice(i, i + CHUNK));
  return out;
};

/** Mark rows whose WordPress ID isn't in `keep` as removed. */
async function markRemoved(tx, table, idColumn, where, keep) {
  const now = new Date();
  if (!keep.length) {
    await tx
      .update(table)
      .set({ removedAt: now })
      .where(and(where, isNull(table.removedAt)));
    return;
  }
  // Stage the IDs in a temp table: a NOT IN list of 100k values is slow.
  await tx.execute(sql`CREATE TEMP TABLE IF NOT EXISTS seoa_keep_ids (id bigint) ON COMMIT DROP`);
  await tx.execute(sql`TRUNCATE seoa_keep_ids`);
  for (const part of chunks(keep)) {
    await tx.execute(
      sql`INSERT INTO seoa_keep_ids (id) SELECT unnest(${`{${part.join(",")}}`}::bigint[])`,
    );
  }
  await tx
    .update(table)
    .set({ removedAt: now })
    .where(
      and(
        where,
        isNull(table.removedAt),
        sql`NOT EXISTS (SELECT 1 FROM seoa_keep_ids k WHERE k.id = ${idColumn})`,
      ),
    );
}

/** Apply one sync page. Returns { ok, part, count } or { ok: false, error }. */
export async function applySyncPage(siteId, raw, db = getDb()) {
  const parsed = syncPageSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "bad_sync_page" };
  const page = parsed.data;
  const now = new Date();
  await db.transaction(async (tx) => {
    if (page.part === "users" && page.items.length) {
      await tx
        .insert(wpUsers)
        .values(
          page.items.map((u) => ({
            siteId,
            wpUserId: u.id,
            displayName: u.display_name,
            roles: u.roles,
            bio: u.bio || null,
            profileUrl: u.profile_url || null,
            syncedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [wpUsers.siteId, wpUsers.wpUserId],
          set: {
            displayName: sql`excluded.display_name`,
            roles: sql`excluded.roles`,
            bio: sql`excluded.bio`,
            profileUrl: sql`excluded.profile_url`,
            syncedAt: now,
            removedAt: null,
          },
        });
    }
    if (page.part === "terms" && page.items.length) {
      // Plugins before 0.1.4 send no description or default flag: keep ours.
      const full = page.items.some((t) => t.taxonomy === "category" && t.default != null);
      await tx
        .insert(wpTerms)
        .values(
          page.items.map((t) => ({
            siteId,
            taxonomy: t.taxonomy,
            wpTermId: t.id,
            name: t.name,
            slug: t.slug,
            parentWpTermId: t.parent || null,
            postCount: t.count ?? null,
            description: t.description ?? null,
            isDefault: Boolean(t.default),
            syncedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [wpTerms.siteId, wpTerms.taxonomy, wpTerms.wpTermId],
          set: {
            name: sql`excluded.name`,
            slug: sql`excluded.slug`,
            parentWpTermId: sql`excluded.parent_wp_term_id`,
            postCount: sql`excluded.post_count`,
            ...(full
              ? { description: sql`excluded.description`, isDefault: sql`excluded.is_default` }
              : {}),
            syncedAt: now,
            removedAt: null,
          },
        });
    }
    if (page.part === "posts" && page.items.length) {
      await tx
        .insert(wpPosts)
        .values(
          page.items.map((p) => ({
            siteId,
            wpPostId: p.id,
            postType: p.type,
            wpStatus: p.status,
            title: p.title ?? null,
            permalink: p.permalink ?? null,
            slug: p.slug ?? null,
            authorWpUserId: p.author || null,
            modifiedGmt: wpGmtToDate(p.modified_gmt),
            contentHash: p.content_hash ?? null,
            lastSyncedAt: now,
          })),
        )
        .onConflictDoUpdate({
          target: [wpPosts.siteId, wpPosts.wpPostId],
          set: {
            postType: sql`excluded.post_type`,
            wpStatus: sql`excluded.wp_status`,
            title: sql`excluded.title`,
            permalink: sql`excluded.permalink`,
            slug: sql`excluded.slug`,
            // An older plugin sends no author: keep what a newer one sent.
            authorWpUserId: sql`coalesce(excluded.author_wp_user_id, ${wpPosts.authorWpUserId})`,
            modifiedGmt: sql`excluded.modified_gmt`,
            contentHash: sql`excluded.content_hash`,
            lastSyncedAt: now,
            removedAt: null,
          },
        });
    }

    if (page.last && page.all_ids) {
      if (page.part === "users") {
        await markRemoved(tx, wpUsers, wpUsers.wpUserId, eq(wpUsers.siteId, siteId), page.all_ids);
      } else if (page.part === "posts") {
        await markRemoved(tx, wpPosts, wpPosts.wpPostId, eq(wpPosts.siteId, siteId), page.all_ids);
      } else {
        for (const taxonomy of ["category", "post_tag"]) {
          await markRemoved(
            tx,
            wpTerms,
            wpTerms.wpTermId,
            and(eq(wpTerms.siteId, siteId), eq(wpTerms.taxonomy, taxonomy)),
            page.all_ids[taxonomy],
          );
        }
      }
    }
  });
  return { ok: true, part: page.part, count: page.items.length };
}
