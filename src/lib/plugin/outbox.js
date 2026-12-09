// Plugin commands (SCHEMA.md §7 outbox_commands [C12], R11, R12) and
// reports of posts edited in WordPress (wp_change_reports, D23).
//
// The app never pushes: it writes commands here, nudges the site, and the
// plugin pulls them (lease), runs them and acks each by ID.
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import {
  articles,
  auditLog,
  incidents,
  media,
  outboxCommands,
  siteAuthors,
  sites,
  wpChangeReports,
  wpPosts,
  wpTerms,
  wpUsers,
} from "../../db/schema/index.js";
import { onPublishAcked, onPublishFailed } from "../articles/publish.js";
import { importWpChanges } from "../articles/wp-import.js";
import { applyAdoptAck } from "../articles/adopt.js";
import { logger } from "../logger.js";
import { reportSweepError } from "../incidents.js";
import { CATEGORY_KINDS, applyCategoryAck } from "./category-ack.js";
import { requestSync } from "./checkin.js";
import { onVerificationAck, onVerificationFailed } from "../google/connection.js";

export const LEASE_SECONDS = 10 * 60;
export const MAX_LEASES = 5;
export const LEASE_BATCH = 5;
const POST_KINDS = ["upsert_post", "unpublish_post"];

/**
 * Add a command in the caller's transaction. A post command for an article
 * supersedes that article's pending one, whatever its kind, so only the
 * newest desired state is sent (R12). Returns the new row.
 */
export async function enqueueCommand(
  tx,
  { siteId, kind, payload, articleId = null, articleVersionId = null },
) {
  if (articleId) {
    await tx
      .update(outboxCommands)
      .set({ status: "superseded" })
      .where(and(eq(outboxCommands.articleId, articleId), eq(outboxCommands.status, "pending")));
  }
  const [row] = await tx
    .insert(outboxCommands)
    .values({ siteId, kind, payload, articleId, articleVersionId })
    .returning();
  return row;
}

/** The ref a post command or report is about: article ID or "test:<site>". */
export function commandRef(cmd) {
  return cmd.articleId ?? cmd.payload?.ref ?? null;
}

/**
 * Baseline for D23: the post as we last knew it in WordPress. Articles use
 * the article row (moved by acks and by imports of WordPress edits); other
 * refs (test posts) use the newest of the last ack and the last change report
 * received before the command was created.
 */
async function baselineFor(tx, cmd) {
  if (cmd.articleId) {
    const [a] = await tx
      .select({ modified: articles.wpModifiedGmt, hash: articles.wpContentHash })
      .from(articles)
      .where(eq(articles.id, cmd.articleId));
    return a?.hash ? { modified: a.modified, hash: a.hash } : null;
  }
  const ref = cmd.payload?.ref;
  if (!ref) return null;
  const [ack] = await tx
    .select({ result: outboxCommands.ackResult, at: outboxCommands.ackedAt })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.siteId, cmd.siteId),
        eq(outboxCommands.status, "acked"),
        inArray(outboxCommands.kind, POST_KINDS),
        sql`${outboxCommands.payload}->>'ref' = ${ref}`,
        sql`${outboxCommands.ackResult}->>'content_hash' IS NOT NULL`,
      ),
    )
    .orderBy(desc(outboxCommands.ackedAt))
    .limit(1);
  const [report] = await tx
    .select({ modified: wpChangeReports.modifiedGmt, hash: wpChangeReports.contentHash })
    .from(wpChangeReports)
    .where(
      and(
        eq(wpChangeReports.siteId, cmd.siteId),
        sql`${wpChangeReports.payload}->>'ref' = ${ref}`,
        sql`${wpChangeReports.ignoredReason} IS DISTINCT FROM 'own_push'`,
        // Only edits the app knew about when the command was created: a
        // command written before an edit arrived must be refused, not
        // overwrite it (D23).
        sql`${wpChangeReports.receivedAt} < ${cmd.createdAt}`,
      ),
    )
    .orderBy(desc(wpChangeReports.receivedAt))
    .limit(1);
  const fromAck = ack
    ? {
        modified: wpGmtToDate(ack.result.modified_gmt),
        hash: ack.result.content_hash,
        at: ack.at,
      }
    : null;
  if (report && (!fromAck || !fromAck.modified || report.modified >= fromAck.modified)) {
    return { modified: report.modified, hash: report.hash };
  }
  return fromAck;
}

/**
 * Lease the next commands for a site (the plugin's pull). Pending commands
 * and expired leases, by seq. Without access (keep mode, D5) only sync
 * requests are handed out. Returns [{ id, kind, payload, expected }].
 */
export async function leaseCommands(siteId, { hasAccess, limit = LEASE_BATCH } = {}, db = getDb()) {
  return db.transaction(async (tx) => {
    const kinds = hasAccess ? null : ["sync_request"];
    const rows = await tx
      .select()
      .from(outboxCommands)
      .where(
        and(
          eq(outboxCommands.siteId, siteId),
          sql`(${outboxCommands.status} = 'pending' OR (${outboxCommands.status} = 'leased' AND ${outboxCommands.leaseExpiresAt} < now()))`,
          kinds ? inArray(outboxCommands.kind, kinds) : undefined,
        ),
      )
      .orderBy(outboxCommands.seq)
      .limit(limit)
      .for("update", { skipLocked: true });

    const out = [];
    for (const cmd of rows) {
      if (cmd.leaseCount >= MAX_LEASES) {
        await failCommand(tx, cmd, "too_many_attempts");
        continue;
      }
      if (cmd.articleId) {
        // A newer command of the article already reached WordPress: running
        // this one would undo it (R12).
        const [newerAcked] = await tx
          .select({ id: outboxCommands.id })
          .from(outboxCommands)
          .where(
            and(
              eq(outboxCommands.articleId, cmd.articleId),
              sql`${outboxCommands.seq} > ${cmd.seq}`,
              eq(outboxCommands.status, "acked"),
            ),
          )
          .limit(1);
        if (newerAcked) {
          await tx
            .update(outboxCommands)
            .set({ status: "superseded" })
            .where(eq(outboxCommands.id, cmd.id));
          continue;
        }
        // One post command per article at a time (M5 review #8): an older one
        // still leased may have run with its ack lost. It goes out again (the
        // plugin acks it with `repeated()`), and this one waits for that ack,
        // so it expects the state WordPress really has.
        const [olderOpen] = await tx
          .select({ id: outboxCommands.id })
          .from(outboxCommands)
          .where(
            and(
              eq(outboxCommands.articleId, cmd.articleId),
              sql`${outboxCommands.seq} < ${cmd.seq}`,
              eq(outboxCommands.status, "leased"),
            ),
          )
          .limit(1);
        if (olderOpen) continue;
      }
      // R11: expected state is filled at lease time, not at enqueue.
      const base = POST_KINDS.includes(cmd.kind) ? await baselineFor(tx, cmd) : null;
      const [leased] = await tx
        .update(outboxCommands)
        .set({
          status: "leased",
          leaseExpiresAt: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,
          leaseCount: sql`${outboxCommands.leaseCount} + 1`,
          expectedWpModifiedGmt: base?.modified ?? null,
          expectedContentHash: base?.hash ?? null,
        })
        .where(eq(outboxCommands.id, cmd.id))
        .returning();
      out.push({
        id: leased.id,
        kind: leased.kind,
        payload: leased.payload,
        expected: base
          ? {
              wp_modified_gmt: base.modified?.toISOString() ?? null,
              content_hash: base.hash,
            }
          : null,
      });
    }
    return out;
  });
}

async function failCommand(tx, cmd, error, { incident = true } = {}) {
  await tx
    .update(outboxCommands)
    .set({ status: "failed", error: String(error).slice(0, 2000) })
    .where(eq(outboxCommands.id, cmd.id));
  if (cmd.kind === "upsert_author") await authorCommandFailed(tx, cmd, error);
  if (cmd.kind === "set_site_verification") await onVerificationFailed(tx, cmd, error);
  // WordPress refused a category change (D142): its categories differ from
  // our copy (e.g. one added in wp-admin), so fetch them again.
  if (CATEGORY_KINDS.includes(cmd.kind)) await requestSync(tx, cmd.siteId, "category_failed");
  if (cmd.articleId) await onPublishFailed(tx, cmd, error);
  if (incident && POST_KINDS.includes(cmd.kind)) {
    const [site] = await tx
      .select({ customerId: sites.customerId })
      .from(sites)
      .where(eq(sites.id, cmd.siteId));
    await tx
      .insert(incidents)
      .values({
        customerId: site?.customerId ?? null,
        siteId: cmd.siteId,
        kind: "publish_failed",
        details: { command_id: cmd.id, kind: cmd.kind, ref: commandRef(cmd), error },
      })
      .onConflictDoNothing();
  }
}

const termSchema = z.object({
  taxonomy: z.enum(["category", "post_tag"]),
  id: z.number().int().positive(),
  name: z.string().max(500),
  slug: z.string().max(500),
  parent: z.number().int().nonnegative().nullish(),
});

export const ackSchema = z.object({
  command_id: z.uuid(),
  ok: z.boolean(),
  result: z
    .object({
      wp_post_id: z.number().int().positive().optional(),
      status: z.string().max(40).optional(),
      permalink: z.string().max(2000).optional(),
      slug: z.string().max(500).optional(),
      modified_gmt: z.string().max(40).optional(),
      content_hash: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      terms: z.array(termSchema).max(200).optional(),
      featured_media: z
        .object({
          media_id: z.uuid(),
          wp_media_id: z.number().int().positive(),
          url: z.string().max(2000).optional(),
        })
        .nullish(),
      synced: z.record(z.string(), z.number().int()).optional(),
    })
    .passthrough()
    .optional(),
  error: z
    .object({
      code: z.string().max(80),
      message: z.string().max(2000).optional(),
      retryable: z.boolean().optional(),
    })
    .optional(),
});

// ---------------------------------------------------------------------------
// Author accounts (D47): `upsert_author` creates an Author user in WordPress
// or updates an existing user's bio. The e-mail the customer typed is only
// needed by WordPress: it's removed from the stored command once done [C17].

const authorResultSchema = z.object({
  wp_user_id: z.number().int().positive(),
  display_name: z.string().min(1).max(250),
  roles: z.array(z.string().max(60)).max(20),
  bio: z.string().max(5000).nullish(),
  profile_url: z.string().max(2000).nullish(),
});

async function scrubAuthorEmail(tx, cmd) {
  if (cmd.payload?.email === undefined) return;
  await tx
    .update(outboxCommands)
    .set({ payload: sql`${outboxCommands.payload} - 'email'` })
    .where(eq(outboxCommands.id, cmd.id));
}

async function applyAuthorAck(tx, siteId, cmd, result) {
  await scrubAuthorEmail(tx, cmd);
  const parsed = authorResultSchema.safeParse(result);
  const ref = cmd.payload?.ref;
  if (!parsed.success) {
    await authorCommandFailed(tx, cmd, "bad_result");
    return;
  }
  const r = parsed.data;
  await tx
    .insert(wpUsers)
    .values({
      siteId,
      wpUserId: r.wp_user_id,
      displayName: r.display_name,
      roles: r.roles,
      bio: r.bio || null,
      profileUrl: r.profile_url || null,
    })
    .onConflictDoUpdate({
      target: [wpUsers.siteId, wpUsers.wpUserId],
      set: {
        displayName: r.display_name,
        roles: r.roles,
        bio: r.bio || null,
        profileUrl: r.profile_url || null,
        removedAt: null,
        syncedAt: new Date(),
      },
    });
  if (cmd.payload?.wp_user_id) return; // bio update of a linked author
  const [taken] = await tx
    .select({ id: siteAuthors.id })
    .from(siteAuthors)
    .where(and(eq(siteAuthors.siteId, siteId), eq(siteAuthors.wpUserId, r.wp_user_id)));
  if (taken && taken.id !== ref) {
    // Already an author (e.g. added from the sync meanwhile): drop the duplicate.
    await tx
      .delete(siteAuthors)
      .where(and(eq(siteAuthors.id, ref), eq(siteAuthors.siteId, siteId)));
    return;
  }
  await tx
    .update(siteAuthors)
    .set({
      wpUserId: r.wp_user_id,
      wpState: "ok",
      wpError: null,
      name: r.display_name,
      updatedAt: new Date(),
    })
    .where(and(eq(siteAuthors.id, ref), eq(siteAuthors.siteId, siteId)));
}

async function authorCommandFailed(tx, cmd, error) {
  await scrubAuthorEmail(tx, cmd);
  const ref = cmd.payload?.ref;
  if (!ref) return;
  const code = String(error).split(":")[0].slice(0, 200);
  if (cmd.payload?.wp_user_id) {
    await tx.update(siteAuthors).set({ wpError: code }).where(eq(siteAuthors.id, ref));
    return;
  }
  await tx
    .update(siteAuthors)
    .set({ wpState: "failed", wpError: code })
    .where(and(eq(siteAuthors.id, ref), eq(siteAuthors.wpState, "creating")));
}

/** GMT time string from WordPress ("2026-12-02 10:00:00" or ISO) to a Date, or null. */
export function wpGmtToDate(value) {
  if (!value || typeof value !== "string" || value.startsWith("0000")) return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? `${value.replace(" ", "T")}Z`
    : value;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Apply the plugin's ack for one command. Idempotent: acking an acked
 * command again changes nothing. Returns { status } or { error }.
 */
export async function ackCommand(siteId, rawAck, db = getDb()) {
  const parsed = ackSchema.safeParse(rawAck);
  if (!parsed.success) return { error: "bad_ack" };
  const ack = parsed.data;
  return db.transaction(async (tx) => {
    const [cmd] = await tx
      .select()
      .from(outboxCommands)
      .where(and(eq(outboxCommands.id, ack.command_id), eq(outboxCommands.siteId, siteId)))
      .for("update");
    if (!cmd) return { error: "unknown_command" };
    if (cmd.status === "acked") return { status: "acked", duplicate: true };
    // A late ack of a command already settled (failed after too many leases,
    // or superseded): kept for the record; it only changes the article when
    // it's still the article's latest state (M5 review #10).
    const settled = !["leased", "pending"].includes(cmd.status);

    if (!ack.ok && settled) {
      const code = ack.error?.code ?? "unknown_error";
      await tx
        .update(outboxCommands)
        .set({
          error: `late: ${code}${ack.error?.message ? `: ${ack.error.message}` : ""}`.slice(
            0,
            2000,
          ),
        })
        .where(eq(outboxCommands.id, cmd.id));
      return { status: cmd.status, late: true };
    }

    if (!ack.ok) {
      const code = ack.error?.code ?? "unknown_error";
      const message = `${code}${ack.error?.message ? `: ${ack.error.message}` : ""}`;
      if (ack.error?.retryable && cmd.leaseCount < MAX_LEASES) {
        await tx
          .update(outboxCommands)
          .set({ status: "pending", leaseExpiresAt: null, error: message.slice(0, 2000) })
          .where(eq(outboxCommands.id, cmd.id));
        return { status: "pending" };
      }
      // A post edited in WordPress is expected (D23): the edit report is the
      // follow-up, not an alert.
      await failCommand(tx, cmd, message, { incident: code !== "changed_in_wp" });
      return { status: "failed" };
    }

    const result = ack.result ?? {};
    if (settled && cmd.status === "superseded") {
      // A newer state replaced it (an app edit or a WordPress edit): the
      // post rows and terms are facts, the article's baseline isn't.
      await tx
        .update(outboxCommands)
        .set({ ackedAt: new Date(), ackResult: result })
        .where(eq(outboxCommands.id, cmd.id));
      if (POST_KINDS.includes(cmd.kind)) {
        await applyPostAck(tx, siteId, cmd, result, { article: false });
      }
      return { status: cmd.status, late: true };
    }
    await tx
      .update(outboxCommands)
      .set({
        status: "acked",
        ackedAt: new Date(),
        ackResult: storedResult(cmd, result),
        error: null,
      })
      .where(eq(outboxCommands.id, cmd.id));

    if (cmd.kind === "sync_request") {
      await tx.update(sites).set({ lastSyncedAt: new Date() }).where(eq(sites.id, siteId));
    }
    if (POST_KINDS.includes(cmd.kind)) await applyPostAck(tx, siteId, cmd, result);
    if (cmd.kind === "upsert_author") await applyAuthorAck(tx, siteId, cmd, result);
    if (cmd.kind === "set_site_verification") await onVerificationAck(tx, siteId, cmd);
    if (cmd.kind === "adopt_post" && !(await applyAdoptAck(tx, siteId, cmd, result))) {
      await failCommand(tx, cmd, "bad_result");
      return { status: "failed" };
    }
    if (CATEGORY_KINDS.includes(cmd.kind) && !(await applyCategoryAck(tx, siteId, cmd, result))) {
      await failCommand(tx, cmd, "bad_result");
      return { status: "failed" };
    }
    return { status: "acked" };
  });
}

/** What the command row keeps of an answer: a taken-over post's text lives in its version (D158). */
function storedResult(cmd, result) {
  if (cmd.kind !== "adopt_post") return result;
  const { content: _content, excerpt: _excerpt, ...rest } = result;
  return rest;
}

async function applyPostAck(tx, siteId, cmd, result, { article = true } = {}) {
  const modified = wpGmtToDate(result.modified_gmt);
  for (const t of result.terms ?? []) {
    await tx
      .insert(wpTerms)
      .values({
        siteId,
        taxonomy: t.taxonomy,
        wpTermId: t.id,
        name: t.name,
        slug: t.slug,
        parentWpTermId: t.parent || null,
      })
      .onConflictDoUpdate({
        target: [wpTerms.siteId, wpTerms.taxonomy, wpTerms.wpTermId],
        set: { name: t.name, slug: t.slug, removedAt: null, syncedAt: new Date() },
      });
  }
  if (result.featured_media) {
    await tx
      .update(media)
      .set({
        wpMediaId: result.featured_media.wp_media_id,
        wpUrl: result.featured_media.url ?? null,
      })
      .where(and(eq(media.id, result.featured_media.media_id), eq(media.siteId, siteId)));
  }
  if (result.wp_post_id) {
    await tx
      .insert(wpPosts)
      .values({
        siteId,
        wpPostId: result.wp_post_id,
        postType: "post",
        wpStatus: result.status ?? "publish",
        title: typeof result.title === "string" ? result.title.slice(0, 1000) : null,
        permalink: result.permalink ?? null,
        slug: result.slug ?? null,
        modifiedGmt: modified,
        contentHash: result.content_hash ?? null,
      })
      .onConflictDoUpdate({
        target: [wpPosts.siteId, wpPosts.wpPostId],
        set: {
          wpStatus: result.status ?? "publish",
          permalink: result.permalink ?? null,
          slug: result.slug ?? null,
          modifiedGmt: modified,
          contentHash: result.content_hash ?? null,
          lastSyncedAt: new Date(),
          removedAt: null,
        },
      });
  }
  if (cmd.articleId && article) {
    // Never back in time: an ack older than the baseline we have (an edit
    // imported from WordPress since) leaves the article alone (M5 review #10).
    const [a] = await tx
      .select({ modified: articles.wpModifiedGmt })
      .from(articles)
      .where(eq(articles.id, cmd.articleId));
    if (modified && a?.modified && modified < a.modified) return;
    // The article's WordPress baseline (D23) and the exact version pushed (R1).
    // The status change (publishing → published) is the publish step's.
    const set = {
      wpPostId: result.wp_post_id ?? undefined,
      wpPermalink: result.permalink ?? undefined,
      wpSlug: result.slug ?? undefined,
      wpModifiedGmt: modified ?? undefined,
      wpContentHash: result.content_hash ?? undefined,
    };
    if (cmd.kind === "upsert_post" && result.status === "publish" && cmd.articleVersionId) {
      set.publishedVersionId = cmd.articleVersionId;
    }
    await tx.update(articles).set(set).where(eq(articles.id, cmd.articleId));
    await onPublishAcked(tx, cmd, result);
  }
}

const changeSchema = z
  .object({
    ref: z.string().max(80),
    wp_post_id: z.number().int().positive(),
    modified_gmt: z.string().max(40),
    content_hash: z.string().regex(/^[0-9a-f]{64}$/),
    status: z.string().max(40),
  })
  .passthrough();

/**
 * Store reports of our posts edited in WordPress (D23), sent with a pull.
 * A report whose hash matches the state we last pushed is our own push (echo
 * filter, R26). An article's edit is then imported as its newest version
 * (wp-import.js); if that fails, the publish sweep and the editor retry it.
 * Returns count stored.
 */
export async function storeChangeReports(siteId, reports, db = getDb()) {
  let stored = 0;
  const toImport = new Set();
  for (const raw of Array.isArray(reports) ? reports.slice(0, 50) : []) {
    const r = changeSchema.safeParse(raw);
    if (!r.success) continue;
    const report = r.data;
    const modified = wpGmtToDate(report.modified_gmt);
    if (!modified) continue;
    const articleId = /^[0-9a-f-]{36}$/.test(report.ref) ? report.ref : null;
    await db.transaction(async (tx) => {
      let article = null;
      if (articleId) {
        [article] = await tx
          .select({ id: articles.id, hash: articles.wpContentHash })
          .from(articles)
          .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)));
      }
      const validArticle = article?.id ?? null;
      // Our own push echoed back: the state we last knew, not any older one
      // (a post restored from the bin, or an edit undone in WordPress, can
      // match an earlier push and is a real change). Articles: their
      // baseline (moved by acks and imports); test posts: the latest ack.
      let own = false;
      if (article) own = article.hash === report.content_hash;
      else {
        const [last] = await tx
          .select({ hash: sql`${outboxCommands.ackResult}->>'content_hash'` })
          .from(outboxCommands)
          .where(
            and(
              eq(outboxCommands.siteId, siteId),
              inArray(outboxCommands.status, ["leased", "acked"]),
              sql`${outboxCommands.payload}->>'ref' = ${report.ref}`,
              isNotNull(outboxCommands.ackResult),
              sql`${outboxCommands.ackResult}->>'content_hash' IS NOT NULL`,
            ),
          )
          .orderBy(desc(outboxCommands.ackedAt))
          .limit(1);
        own = last?.hash === report.content_hash;
      }
      const ignoredReason = own ? "own_push" : validArticle ? null : "not_article";
      const inserted = await tx
        .insert(wpChangeReports)
        .values({
          siteId,
          wpPostId: report.wp_post_id,
          articleId: validArticle,
          modifiedGmt: modified,
          contentHash: report.content_hash,
          payload: report,
          ignoredReason,
          processedAt: ignoredReason ? new Date() : null,
        })
        .onConflictDoNothing()
        .returning({ id: wpChangeReports.id });
      if (!inserted.length) return;
      stored += 1;
      if (validArticle && !own) {
        await tx
          .update(articles)
          .set({ wpChangedAt: new Date() })
          .where(eq(articles.id, validArticle));
        toImport.add(validArticle);
      }
      if (!own) {
        await tx.insert(auditLog).values({
          actorKind: "system",
          siteId,
          action: "wp.post_changed",
          data: { ref: report.ref, wp_post_id: report.wp_post_id, status: report.status },
        });
      }
    });
  }
  for (const articleId of toImport) {
    try {
      await importWpChanges(articleId, { db });
    } catch (err) {
      logger.error("wp import failed", { siteId, articleId, err: err.message });
      await reportSweepError("wp_import", { articleId, err }, db);
    }
  }
  return stored;
}

/** Recent commands for a site (site page, admin tools). */
export async function recentCommands(siteId, limit = 10, db = getDb()) {
  return db
    .select()
    .from(outboxCommands)
    .where(eq(outboxCommands.siteId, siteId))
    .orderBy(desc(outboxCommands.seq))
    .limit(limit);
}
