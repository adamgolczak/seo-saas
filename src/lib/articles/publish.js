// Publish step (M5): approved articles go to WordPress through the plugin
// outbox (D15: the plugin pulls signed commands; the app only nudges).
//
// When:
// - `approved`: at `publish_at` + a random 0–30 minutes, never earlier
//   (D60). Approved after that time (D31): at once.
// - `in_review` on an auto-publish site: the approval window ends at
//   `approval_due_at` (= `publish_at`, or later after a revision), then the
//   current version is approved by the system and goes out at the same
//   random minute. Never on manual-approval sites (checked again live, the
//   setting may have changed since the article was created).
// - Never with [TK] markers left (D74), verse placeholders before M6 fills
//   them, a gate that hasn't passed, or a revision queued or running (R9).
//   [TK] markers on an auto-publish site start the automatic repair
//   (tk-repair.js, D74/D75), which approves the result for the next sweep.
// - Only while the site is active and connected (or stale: it may still
//   pull) and the customer has access (keep mode publishes nothing, D5).
//
// How: one transaction locks the article, re-checks all of the above,
// moves it to `publishing`, stores the rendered HTML on the version and
// queues an `upsert_post` command, then nudges the site. The plugin's ack
// (`onPublishAcked`) makes it `published`; a failed command
// (`onPublishFailed`) puts it back to `approved` with a growing delay, so
// publishing retries by itself forever (the admin sees the incident).
//
// The minute is derived from the article ID (sha256), so it stays the same
// across sweeps and restarts without storing it.
import { createHash } from "node:crypto";
import { and, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  articleVersions,
  auditLog,
  customerAccess,
  media,
  revisionRequests,
  siteAuthors,
  sites,
  wpTerms,
} from "../../db/schema/index.js";
import { articleSchema } from "../jsonld.js";
import { manualApproval } from "../planning/schedule.js";
import { enqueueCommand } from "../plugin/outbox.js";
import { requestWakeup } from "../plugin/nudge.js";
import { articleTitle, logEvent } from "../events.js";
import { findTk, VERSE_RE } from "./markdown.js";
import { renderPublishHtml, sha256 } from "./publish-html.js";
import { periodOf } from "./revision.js";
import { startTkRepair } from "./tk-repair.js";
import { sendJob } from "../../jobs/producer.js";

/** Spread after the chosen hour (D60): 0 to 30 minutes, in seconds. */
export const PUBLISH_SPREAD_S = 30 * 60;
/** Delay before the next try after a failed push: 30 min, 2 h, 6 h, then daily. */
export const RETRY_DELAYS_MIN = [30, 120, 360, 1440];
/** Connection states in which the plugin still pulls. */
const PULLING = ["connected", "stale"];

/** The article's random minute after the hour, in ms (stable per article). */
export function publishJitterMs(articleId) {
  const n = createHash("sha256").update(String(articleId)).digest().readUInt32BE(0);
  return (n % (PUBLISH_SPREAD_S + 1)) * 1000;
}

/** When the article may go out, or null if it never auto-publishes as it is. */
export function publishDueAt(article) {
  if (!["approved", "in_review"].includes(article.status)) return null;
  if (
    article.status === "in_review" &&
    (article.requiresManualApproval || !article.approvalDueAt)
  ) {
    return null;
  }
  let at = new Date(article.publishAt).getTime() + publishJitterMs(article.id);
  if (article.status === "in_review") at = Math.max(at, new Date(article.approvalDueAt).getTime());
  if (article.publishRetryAt) at = Math.max(at, new Date(article.publishRetryAt).getTime());
  return new Date(at);
}

export function nextRetryAt(attempts, now = new Date()) {
  const min = RETRY_DELAYS_MIN[Math.min(attempts, RETRY_DELAYS_MIN.length) - 1] ?? 30;
  return new Date(now.getTime() + min * 60 * 1000);
}

const textOf = (v) => ({
  title: v.title,
  metaTitle: v.metaTitle,
  metaDescription: v.metaDescription,
  excerpt: v.excerpt,
  bodyFormat: v.bodyFormat,
  bodyMarkdown: v.bodyMarkdown,
  faq: v.faq,
});

/** Verse placeholders anywhere in the version (filled in M6, never published raw). */
export function hasVerses(version) {
  const texts = [version.bodyFormat === "html" ? version.bodyHtml : version.bodyMarkdown];
  for (const q of Array.isArray(version.faq) ? version.faq : []) texts.push(q?.question, q?.answer);
  texts.push(version.title, version.excerpt, version.metaDescription);
  return texts.some((t) => t && new RegExp(VERSE_RE.source).test(String(t)));
}

/**
 * Why the article can't start publishing now, or null. Pure: the caller
 * loads the rows. `revisionOpen`: a revision request queued or running.
 */
export function publishBlock({ article, site, hasAccess, version, revisionOpen, now }) {
  const due = publishDueAt(article);
  if (!due) return "status";
  if (article.status === "in_review" && manualApproval(site)) return "manual";
  if (due > now) return "not_due";
  if (site.status !== "active" || site.archivedAt) return "site";
  if (!PULLING.includes(site.connectionStatus)) return "not_connected";
  if (!hasAccess) return "no_access";
  if (revisionOpen || article.pendingAiVersionId) return "revision";
  if (!version) return "no_version";
  if (version.gateStatus !== "passed") return "gate";
  if (findTk(textOf(version)).length) return "tk";
  if (hasVerses(version)) return "verses";
  return null;
}

/** The `upsert_post` payload for a version (plugin: SEOA_Commands::upsert_post). */
export async function buildPostPayload(db, { article, version, site }) {
  const html =
    version.bodyFormat === "html"
      ? version.bodyHtml
      : renderPublishHtml(version.bodyMarkdown, { siteUrl: site.url });

  const termIds = [version.categoryWpTermId, ...(version.tagWpTermIds ?? [])].filter(Boolean);
  const known = termIds.length
    ? await db
        .select()
        .from(wpTerms)
        .where(and(eq(wpTerms.siteId, site.id), inArray(wpTerms.wpTermId, termIds)))
    : [];
  const term = (taxonomy, wpTermId) => {
    const t = known.find((k) => k.taxonomy === taxonomy && k.wpTermId === wpTermId);
    return t ? { id: t.wpTermId, name: t.name, slug: t.slug } : { id: wpTermId };
  };
  const category = version.categoryWpTermId
    ? term("category", version.categoryWpTermId)
    : version.newCategoryName
      ? { name: version.newCategoryName }
      : null;
  const tags = [
    ...(version.tagWpTermIds ?? []).map((id) => term("post_tag", id)),
    ...(version.newTagNames ?? []).map((name) => ({ name })),
  ];

  let featuredImage = null;
  if (version.featuredMediaId) {
    const [m] = await db
      .select()
      .from(media)
      .where(and(eq(media.id, version.featuredMediaId), eq(media.siteId, site.id)));
    if (m?.sha256) {
      featuredImage = {
        media_id: m.id,
        sha256: m.sha256,
        file_name: m.fileName,
        alt: m.altText ?? "",
        title: version.title,
        mime: "image/webp",
      };
    }
  }

  let author = null;
  if (version.authorWpUserId) {
    [author] = await db
      .select()
      .from(siteAuthors)
      .where(
        and(eq(siteAuthors.siteId, site.id), eq(siteAuthors.wpUserId, version.authorWpUserId)),
      );
  }
  const keyword = article.job?.primary_keyword ?? null;

  const payload = {
    ref: article.id,
    post: {
      title: version.title,
      slug: version.slug ?? undefined,
      content: html,
      excerpt: version.excerpt ?? "",
      status: "publish",
      author: version.authorWpUserId ?? null,
    },
    terms: { category, tags },
    featured_image: featuredImage,
    seo: {
      title: version.metaTitle || version.title,
      description: version.metaDescription || version.excerpt || "",
      focus_keyword: keyword ?? "",
    },
    schema: articleSchema({ version, author, keyword, language: site.language }),
  };
  return { payload, html };
}

const audit = (tx, a, action, data) =>
  tx.insert(auditLog).values({
    actorKind: "system",
    customerId: a.customerId,
    siteId: a.siteId,
    action,
    data: { article: a.id, ...data },
  });

/**
 * Start publishing one article if it is due. Returns `{ outcome }`:
 * `queued` (command written, site nudged) or the block reason.
 */
export async function startPublish(
  articleId,
  { db = getDb(), now = new Date(), wakeup = requestWakeup, send = sendJob } = {},
) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    if (!a) return { outcome: "status" };
    const [site] = await tx.select().from(sites).where(eq(sites.id, a.siteId));
    const [access] = await tx
      .select({ hasAccess: customerAccess.hasAccess })
      .from(customerAccess)
      .where(eq(customerAccess.customerId, a.customerId));
    const versionId = a.status === "approved" ? a.approvedVersionId : a.currentVersionId;
    const [version] = versionId
      ? await tx.select().from(articleVersions).where(eq(articleVersions.id, versionId))
      : [];
    const [open] = await tx
      .select({ id: revisionRequests.id })
      .from(revisionRequests)
      .where(
        and(
          eq(revisionRequests.articleId, a.id),
          inArray(revisionRequests.status, ["queued", "running"]),
        ),
      )
      .limit(1);
    const block = publishBlock({
      article: a,
      site,
      hasAccess: Boolean(access?.hasAccess),
      version,
      revisionOpen: Boolean(open),
      now,
    });
    if (block === "tk" && !a.requiresManualApproval && !manualApproval(site)) {
      const outcome = await startTkRepair(tx, { article: a, site, version, now, send, periodOf });
      return { outcome };
    }
    if (block) return { outcome: block };

    const autoApproved = a.status === "in_review";
    const { payload, html } = await buildPostPayload(tx, { article: a, version, site });
    if (version.bodyFormat !== "html") {
      await tx
        .update(articleVersions)
        .set({ renderedHtml: html, renderedHash: sha256(html) })
        .where(eq(articleVersions.id, version.id));
    }
    const cmd = await enqueueCommand(tx, {
      siteId: site.id,
      kind: "upsert_post",
      payload,
      articleId: a.id,
      articleVersionId: version.id,
    });
    await tx
      .update(articles)
      .set({
        status: "publishing",
        approvedVersionId: version.id,
        approvalDueAt: null,
        publishRetryAt: null,
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    if (autoApproved) await audit(tx, a, "article.auto_approved", { version: version.id });
    await audit(tx, a, "article.publish_started", { version: version.id, command: cmd.id });
    await wakeup(site.id, "publish", tx);
    return { outcome: "queued", commandId: cmd.id };
  });
}

/** Articles that may be due: cheap SQL filter, `startPublish` decides. */
export async function publishCandidates(db, now) {
  const latest = now;
  return db
    .select({ id: articles.id })
    .from(articles)
    .where(
      and(
        lte(articles.publishAt, latest),
        or(isNull(articles.publishRetryAt), lte(articles.publishRetryAt, latest)),
        or(
          eq(articles.status, "approved"),
          and(
            eq(articles.status, "in_review"),
            eq(articles.requiresManualApproval, false),
            lte(articles.approvalDueAt, latest),
          ),
        ),
      ),
    )
    .orderBy(articles.publishAt)
    .limit(200);
}

/** `article-publish` job (every minute): start every due article. */
export async function publishDue({ db = getDb(), now = new Date(), wakeup, send } = {}) {
  let queued = 0;
  for (const { id } of await publishCandidates(db, now)) {
    const { outcome } = await startPublish(id, {
      db,
      now,
      ...(wakeup ? { wakeup } : {}),
      ...(send ? { send } : {}),
    });
    if (outcome === "queued") queued += 1;
  }
  return queued;
}

// ---------------------------------------------------------------------------
// Outbox hooks (called inside ackCommand's transaction)

/** The plugin published the post: the article is live (D10 check: step 7d). */
export async function onPublishAcked(tx, cmd, result, now = new Date()) {
  if (cmd.kind !== "upsert_post" || result.status !== "publish") return;
  const [a] = await tx.select().from(articles).where(eq(articles.id, cmd.articleId)).for("update");
  if (!a || a.status !== "publishing") return;
  await tx
    .update(articles)
    .set({ status: "published", publishAttempts: 0, publishRetryAt: null, updatedAt: now })
    .where(eq(articles.id, a.id));
  await audit(tx, a, "article.published", {
    version: cmd.articleVersionId,
    wp_post_id: result.wp_post_id ?? null,
  });
  await logEvent(tx, {
    siteId: a.siteId,
    code: "article_published",
    articleId: a.id,
    params: { title: await articleTitle(tx, a), url: result.permalink ?? null },
    at: now,
  });
}

/**
 * A publish command failed for good (plugin error or too many leases): the
 * article goes back to `approved` and the sweep tries again after a delay.
 * The customer's log says so once; the admin has the `publish_failed` incident.
 */
export async function onPublishFailed(tx, cmd, error, now = new Date()) {
  if (cmd.kind !== "upsert_post" || !cmd.articleId) return;
  const [a] = await tx.select().from(articles).where(eq(articles.id, cmd.articleId)).for("update");
  if (!a || a.status !== "publishing") return;
  const attempts = (a.publishAttempts ?? 0) + 1;
  await tx
    .update(articles)
    .set({
      status: "approved",
      publishAttempts: attempts,
      publishRetryAt: nextRetryAt(attempts, now),
      updatedAt: now,
    })
    .where(eq(articles.id, a.id));
  await audit(tx, a, "article.publish_failed", {
    attempts,
    error: String(error).slice(0, 500),
  });
  if (attempts === 1) {
    await logEvent(tx, {
      siteId: a.siteId,
      code: "article_publish_retry",
      articleId: a.id,
      params: { title: await articleTitle(tx, a) },
      at: now,
    });
  }
}
