// Posts from WordPress (D158). Artykuły → "Z WordPressa" lists the site's
// published posts the app didn't write. "Edytuj" takes one over: the plugin
// (0.1.7+, command `adopt_post`) marks the post with the app's ref and
// answers with the whole post; the app makes it an article (`origin =
// 'wordpress'`, no calendar item, no topic, no AI runs) whose first version
// is the post as WordPress has it (D29: Markdown when it renders back to the
// same post, else the HTML kept and the body locked). From then on it is an
// ordinary published article: the editor, its history, pushes of saved
// edits (queueUpdate) and WordPress change reports (D23) all apply. It never
// counts toward the plan, the monthly summary or the writing stats.
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import { articles, auditLog, outboxCommands, sites, wpPosts } from "../../db/schema/index.js";
import { enqueueCommand, wpGmtToDate } from "../plugin/outbox.js";
import { requestWakeup } from "../plugin/nudge.js";
import { PLUGIN_FEATURES, versionAtLeast } from "../plugin/releases.js";
import { toPublicUrl } from "../site-address.js";
import { insertAdoptedVersion } from "./wp-import.js";

export const ADOPT_PLUGIN_VERSION = PLUGIN_FEATURES.find((f) => f.key === "adopt").version;

/** Can this site's plugin hand posts over? */
export const adoptSupported = (site) => versionAtLeast(site?.pluginVersion, ADOPT_PLUGIN_VERSION);

/** Rows shown in the tab (newest first). */
const LIST_LIMIT = 500;
/** A failed take-over is shown on its row this long. */
const FAILED_SHOWN_H = 72;

/**
 * The "Z WordPressa" tab: published posts not written by the app, newest
 * first, each `{ wpPostId, title, slug, url, modifiedGmt, articleId,
 * state }`. `state`: `adopted` (opens in the app), `adopting` (the plugin
 * hasn't answered yet), `failed` (with `error`), or null.
 */
export async function wordpressPosts(site, db = getDb()) {
  const rows = await db
    .select({
      wpPostId: wpPosts.wpPostId,
      title: wpPosts.title,
      slug: wpPosts.slug,
      permalink: wpPosts.permalink,
      modifiedGmt: wpPosts.modifiedGmt,
      articleId: articles.id,
      origin: articles.origin,
    })
    .from(wpPosts)
    .leftJoin(
      articles,
      and(eq(articles.siteId, wpPosts.siteId), eq(articles.wpPostId, wpPosts.wpPostId)),
    )
    .where(
      and(
        eq(wpPosts.siteId, site.id),
        eq(wpPosts.postType, "post"),
        eq(wpPosts.wpStatus, "publish"),
        isNull(wpPosts.removedAt),
      ),
    )
    .orderBy(desc(wpPosts.modifiedGmt))
    .limit(LIST_LIMIT);
  const commands = await db
    .select({
      wpPostId: sql`(${outboxCommands.payload}->>'wp_post_id')::bigint`.mapWith(Number),
      status: outboxCommands.status,
      error: outboxCommands.error,
    })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.siteId, site.id),
        eq(outboxCommands.kind, "adopt_post"),
        sql`(${outboxCommands.status} IN ('pending', 'leased') OR (${outboxCommands.status} = 'failed'
          AND ${outboxCommands.createdAt} > now() - make_interval(hours => ${FAILED_SHOWN_H})))`,
      ),
    )
    .orderBy(outboxCommands.seq);
  const cmdOf = new Map(commands.map((c) => [c.wpPostId, c]));
  return rows
    .filter((r) => r.origin !== "app")
    .map((r) => {
      const c = cmdOf.get(r.wpPostId);
      const state = r.articleId
        ? "adopted"
        : c?.status === "failed"
          ? "failed"
          : c
            ? "adopting"
            : null;
      return {
        wpPostId: r.wpPostId,
        title: r.title,
        slug: r.slug,
        url: r.permalink ? toPublicUrl(site, r.permalink) : null,
        modifiedGmt: r.modifiedGmt,
        articleId: r.articleId ?? null,
        state,
        error: state === "failed" ? String(c.error ?? "").split(":")[0] : null,
      };
    });
}

export class AdoptError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/**
 * "Edytuj" on a post: its article when it already has one
 * (`{ articleId }`), else the take-over is queued (`{ queued: true }`, once
 * per post while it waits). Throws AdoptError: `not_found` (not a published
 * post of this site), `not_connected`, `plugin_old`, `app_article` (the app
 * wrote it: it is in the other tabs).
 */
export async function requestAdoption(
  { siteId, wpPostId, userId = null },
  { db = getDb(), wakeup = requestWakeup } = {},
) {
  const out = await db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site || site.archivedAt) throw new AdoptError("not_found");
    const [post] = await tx
      .select()
      .from(wpPosts)
      .where(
        and(
          eq(wpPosts.siteId, siteId),
          eq(wpPosts.wpPostId, wpPostId),
          eq(wpPosts.postType, "post"),
          eq(wpPosts.wpStatus, "publish"),
          isNull(wpPosts.removedAt),
        ),
      );
    if (!post) throw new AdoptError("not_found");
    const [a] = await tx
      .select({ id: articles.id, origin: articles.origin })
      .from(articles)
      .where(and(eq(articles.siteId, siteId), eq(articles.wpPostId, wpPostId)));
    if (a?.origin === "app") throw new AdoptError("app_article");
    if (a) return { articleId: a.id };
    if (!["connected", "stale"].includes(site.connectionStatus)) {
      throw new AdoptError("not_connected");
    }
    if (!adoptSupported(site)) throw new AdoptError("plugin_old");
    const [open] = await tx
      .select({ id: outboxCommands.id })
      .from(outboxCommands)
      .where(
        and(
          eq(outboxCommands.siteId, siteId),
          eq(outboxCommands.kind, "adopt_post"),
          inArray(outboxCommands.status, ["pending", "leased"]),
          sql`(${outboxCommands.payload}->>'wp_post_id')::bigint = ${wpPostId}`,
        ),
      )
      .limit(1);
    if (open) return { queued: true, commandId: open.id, again: true };
    // The post already carries a ref of ours that no article holds (an
    // earlier take-over whose answer never arrived): ask with that one.
    const [refused] = await tx
      .select({ error: outboxCommands.error })
      .from(outboxCommands)
      .where(
        and(
          eq(outboxCommands.siteId, siteId),
          eq(outboxCommands.kind, "adopt_post"),
          eq(outboxCommands.status, "failed"),
          sql`(${outboxCommands.payload}->>'wp_post_id')::bigint = ${wpPostId}`,
          sql`${outboxCommands.error} LIKE 'has\_ref: %'`,
        ),
      )
      .orderBy(desc(outboxCommands.seq))
      .limit(1);
    const oldRef = refused?.error?.match(/^has_ref: ([0-9a-f-]{36})$/)?.[1];
    const [held] = oldRef
      ? await tx.select({ id: articles.id }).from(articles).where(eq(articles.id, oldRef))
      : [];
    const cmd = await enqueueCommand(tx, {
      siteId,
      kind: "adopt_post",
      payload: { ref: oldRef && !held ? oldRef : randomUUID(), wp_post_id: wpPostId },
    });
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "article.adopt_requested",
      data: { wp_post_id: wpPostId, command: cmd.id },
    });
    return { queued: true, commandId: cmd.id };
  });
  if (out.queued && !out.again) await wakeup(siteId, "adopt");
  return out;
}

const resultSchema = z
  .object({
    ref: z.string(),
    wp_post_id: z.number().int().positive(),
    status: z.string().max(40),
    title: z.string().max(100_000),
    content: z.string(),
    slug: z.string().max(500),
    permalink: z.string().max(2000).nullish(),
    modified_gmt: z.string().max(40),
    date_gmt: z.string().max(40).nullish(),
    content_hash: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .passthrough();

/**
 * The plugin's answer to `adopt_post` (inside ackCommand's transaction):
 * make the article and its first version. Returns false when the answer is
 * unusable (the command then fails).
 */
export async function applyAdoptAck(tx, siteId, cmd, result, now = new Date()) {
  const parsed = resultSchema.safeParse(result);
  const ref = cmd.payload?.ref;
  if (!parsed.success || parsed.data.ref !== ref) return false;
  const p = parsed.data;
  if (p.wp_post_id !== Number(cmd.payload?.wp_post_id)) return false;
  const [existing] = await tx
    .select({ id: articles.id })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, siteId),
        sql`(${articles.id} = ${ref} OR ${articles.wpPostId} = ${p.wp_post_id})`,
      ),
    );
  if (existing) return true; // a repeated answer, or the app wrote it meanwhile
  const [site] = await tx.select().from(sites).where(eq(sites.id, siteId));
  const modified = wpGmtToDate(p.modified_gmt);
  const live = p.status === "publish";
  const [article] = await tx
    .insert(articles)
    .values({
      id: ref,
      siteId,
      customerId: site.customerId,
      origin: "wordpress",
      calendarItemId: null,
      job: {},
      status: live ? "published" : "unpublished",
      publishAt: wpGmtToDate(p.date_gmt) ?? modified ?? now,
      wpPostId: p.wp_post_id,
      wpPermalink: p.permalink ?? null,
      wpSlug: p.slug || null,
      wpModifiedGmt: modified,
      wpContentHash: p.content_hash,
    })
    .returning();
  const version = await insertAdoptedVersion(tx, { article, site, p, now });
  await tx
    .update(articles)
    .set({ currentVersionId: version.id, ...(live ? { publishedVersionId: version.id } : {}) })
    .where(eq(articles.id, article.id));
  // The post's title as WordPress has it now (the list reads wp_posts).
  await tx
    .update(wpPosts)
    .set({ title: p.title.slice(0, 1000), slug: p.slug || null, lastSyncedAt: now })
    .where(and(eq(wpPosts.siteId, siteId), eq(wpPosts.wpPostId, p.wp_post_id)));
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId,
    action: "article.adopted",
    data: {
      article: article.id,
      wp_post_id: p.wp_post_id,
      version: version.id,
      body: version.bodyFormat,
    },
  });
  return true;
}

/** The article a queued take-over became, once the plugin answered. */
export async function adoptedArticleId(siteId, wpPostId, db = getDb()) {
  const [a] = await db
    .select({ id: articles.id })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, siteId),
        eq(articles.wpPostId, wpPostId),
        eq(articles.origin, "wordpress"),
      ),
    );
  return a?.id ?? null;
}
