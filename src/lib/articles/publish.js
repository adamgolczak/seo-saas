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
// - Never with [TK] markers left (D74), a verse placeholder UBG doesn't have
//   (M6: the rest are filled with the exact text, plus the credit line), a
//   gate that hasn't passed, or a revision queued or running (R9).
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
//
// After publishing (step 7c): the article stays `published` and an edit
// saved in the app, or a new alt text of its image, is pushed at once
// (`queueUpdate`); a failed update retries by itself like a first push.
// Edits made in WordPress come back through wp-import.js (D23).
//
// Every publish or update ack arms the indexing check (D10, indexing.js).
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  articleVersions,
  auditLog,
  customerAccess,
  incidents,
  media,
  outboxCommands,
  revisionRequests,
  siteAuthors,
  siteEvents,
  sites,
  wpTerms,
} from "../../db/schema/index.js";
import { articleSchema } from "../jsonld.js";
import { manualApproval } from "../planning/schedule.js";
import { enqueueCommand } from "../plugin/outbox.js";
import { requestWakeup } from "../plugin/nudge.js";
import { articleTitle, logEvent } from "../events.js";
import { logger } from "../logger.js";
import { findTk, VERSE_RE } from "./markdown.js";
import {
  fillHtmlBody,
  creditHtml,
  CREDIT_CLASS,
  renderPublishHtml,
  sha256,
} from "./publish-html.js";
import { creditLine, lookupVersion } from "../bible/verses.js";
import { fillPlain } from "../bible/refs.js";
import { periodOf } from "./revision.js";
import { startTkRepair } from "./tk-repair.js";
import { importPendingReports } from "./wp-import.js";
import { indexCheckSoon } from "./indexing.js";
import { sendJob } from "../../jobs/producer.js";
import { toPublicUrl } from "../site-address.js";
import { reportSweepError, resolvePublishFailed } from "../incidents.js";
import { authorConsent } from "../author-consent.js";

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

/** Verse placeholders anywhere in the version (filled when pushed, never published raw). */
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
export function publishBlock({
  article,
  site,
  hasAccess,
  version,
  revisionOpen,
  now,
  versesMissing,
}) {
  const due = publishDueAt(article);
  if (!due) return "status";
  if (article.status === "in_review" && manualApproval(site)) return "manual";
  // Approved by the app, not the customer, on a site that turned manual (M5 review #6).
  if (article.status === "approved" && article.approvedBy === "system" && manualApproval(site)) {
    return "manual";
  }
  if (due > now) return "not_due";
  if (site.status !== "active" || site.archivedAt) return "site";
  if (!PULLING.includes(site.connectionStatus)) return "not_connected";
  if (!hasAccess) return "no_access";
  if (revisionOpen || article.pendingAiVersionId) return "revision";
  if (!version) return "no_version";
  if (version.gateStatus !== "passed") return "gate";
  if (findTk(textOf(version)).length) return "tk";
  if (versesBlock(version, versesMissing)) return "verses";
  return null;
}

/**
 * Placeholders block when one can't be filled. `versesMissing` comes from
 * `lookupVersion`; not given (a caller that didn't look up) means any
 * placeholder blocks.
 */
const versesBlock = (version, versesMissing) =>
  versesMissing === undefined ? hasVerses(version) : Boolean(versesMissing);

/**
 * The post body and text fields with verses filled (M6, D106): plain text
 * in title, meta, excerpt and FAQ; marked spans and the credit line in the
 * body. Returns `{ html, fields }`.
 */
async function filledPost(db, { version, site, lookup }) {
  const { verses, placeholders, translation } = lookup;
  const plain = (t) => (placeholders.length ? fillPlain(t, verses, translation) : t);
  const fields = {
    title: plain(version.title),
    metaTitle: plain(version.metaTitle),
    metaDescription: plain(version.metaDescription),
    excerpt: plain(version.excerpt),
    faq: (Array.isArray(version.faq) ? version.faq : []).map((q) => ({
      ...q,
      question: plain(q?.question),
      answer: plain(q?.answer),
    })),
  };
  if (!placeholders.length) {
    const html =
      version.bodyFormat === "html"
        ? version.bodyHtml
        : renderPublishHtml(version.bodyMarkdown, { siteUrl: site.url });
    return { html, fields };
  }
  const credit = await creditLine(db, translation);
  const quotedOutsideBody = placeholdersInFields(version).some((p) => p.kind === "verse");
  if (version.bodyFormat === "html") {
    const { html, quoted } = fillHtmlBody(version.bodyHtml, { verses, translation });
    const needsCredit =
      credit && (quoted || quotedOutsideBody) && !String(html).includes(CREDIT_CLASS);
    return { html: needsCredit ? `${html}\n${creditHtml(credit, translation)}` : html, fields };
  }
  const html = renderPublishHtml(version.bodyMarkdown, {
    siteUrl: site.url,
    verses,
    translation,
    credit,
    quotedElsewhere: quotedOutsideBody,
  });
  return { html, fields };
}

const PLACEHOLDER = /\{\{(verse|ref):([^{}\n]*)\}\}/g;

/** Placeholders outside the body (FAQ, title, meta): they need the credit line too. */
function placeholdersInFields(version) {
  const texts = [version.title, version.metaTitle, version.metaDescription, version.excerpt];
  for (const q of Array.isArray(version.faq) ? version.faq : []) texts.push(q?.question, q?.answer);
  return texts.flatMap((t) =>
    [...String(t ?? "").matchAll(PLACEHOLDER)].map((m) => ({ kind: m[1] })),
  );
}

/** The `upsert_post` payload for a version (plugin: SEOA_Commands::upsert_post). */
export async function buildPostPayload(db, { article, version: stored, site, lookup = null }) {
  const found = lookup ?? (await lookupVersion(db, stored, site));
  const { html, fields } = await filledPost(db, { version: stored, site, lookup: found });
  // Everything below reads the filled text; the stored version keeps its placeholders.
  const version = { ...stored, ...fields };

  const termIds = [version.categoryWpTermId, ...(version.tagWpTermIds ?? [])].filter(Boolean);
  const known = termIds.length
    ? await db
        .select()
        .from(wpTerms)
        .where(and(eq(wpTerms.siteId, site.id), inArray(wpTerms.wpTermId, termIds)))
    : [];
  const term = (taxonomy, wpTermId) => {
    const t = known.find((k) => k.taxonomy === taxonomy && k.wpTermId === wpTermId);
    if (t?.removedAt) return null;
    return t ? { id: t.wpTermId, name: t.name, slug: t.slug } : { id: wpTermId };
  };
  // A category deleted since the version was written (D142): the plugin
  // would re-create it by name, so the post goes to the default category,
  // as WordPress did with the posts it already had.
  let category = version.categoryWpTermId
    ? term("category", version.categoryWpTermId)
    : version.newCategoryName
      ? { name: version.newCategoryName }
      : null;
  if (version.categoryWpTermId && !category) {
    const [fallback] = await db
      .select()
      .from(wpTerms)
      .where(
        and(
          eq(wpTerms.siteId, site.id),
          eq(wpTerms.taxonomy, "category"),
          eq(wpTerms.isDefault, true),
          isNull(wpTerms.removedAt),
        ),
      );
    category = fallback
      ? { id: fallback.wpTermId, name: fallback.name, slug: fallback.slug }
      : null;
  }
  const tags = [
    ...(version.tagWpTermIds ?? []).map((id) => term("post_tag", id)).filter(Boolean),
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
        update_alt: await altChanged(db, article.id, m),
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
    // An image the customer set in WordPress (D23 import): leave it there.
    ...(featuredImage || !version.wpFeaturedMediaId ? { featured_image: featuredImage } : {}),
    // A post taken over from WordPress (D158) keeps what it had there: only
    // the SEO fields the customer filled are sent, never a focus keyword
    // (plugin 0.1.7 writes only the fields sent).
    seo:
      article.origin === "wordpress"
        ? {
            ...(version.metaTitle ? { title: version.metaTitle } : {}),
            ...(version.metaDescription ? { description: version.metaDescription } : {}),
          }
        : {
            title: version.metaTitle || version.title,
            description: version.metaDescription || version.excerpt || "",
            focus_keyword: keyword ?? "",
          },
    schema: articleSchema({ version, author, keyword, language: site.language }),
  };
  return { payload, html };
}

/**
 * Whether the plugin should write the alt text onto an attachment it already
 * has: not when the last accepted push sent this image with the same text,
 * so an alt text changed in WordPress's media library stays until the
 * customer changes it in the app.
 */
async function altChanged(db, articleId, m) {
  const [last] = await db
    .select({ payload: outboxCommands.payload })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.articleId, articleId),
        eq(outboxCommands.kind, "upsert_post"),
        eq(outboxCommands.status, "acked"),
      ),
    )
    .orderBy(desc(outboxCommands.seq))
    .limit(1);
  const sent = last?.payload?.featured_image;
  return !(sent?.media_id === m.id && (sent.alt ?? "") === (m.altText ?? ""));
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
    let [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    if (!a) return { outcome: "status" };
    if (a.status === "published") return retryUpdate(tx, a, { now, wakeup });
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
    const lookup = version ? await lookupVersion(tx, version, site) : null;
    const versesMissing = lookup ? lookup.missing.length > 0 : undefined;
    // The window ended with an AI version still waiting for the customer
    // (R10): their own text stands and goes out (D93).
    if (a.pendingAiVersionId && !open) {
      const without = { ...a, pendingAiVersionId: null };
      const probe = publishBlock({
        article: without,
        site,
        hasAccess: Boolean(access?.hasAccess),
        version,
        revisionOpen: false,
        now,
        versesMissing,
      });
      if (!probe || probe === "tk") {
        await tx
          .update(articles)
          .set({ pendingAiVersionId: null, updatedAt: now })
          .where(eq(articles.id, a.id));
        await audit(tx, a, "article.ai_version_discarded", {
          version: a.pendingAiVersionId,
          reason: "window_end",
        });
        a = without;
      }
    }
    const block = publishBlock({
      article: a,
      site,
      hasAccess: Boolean(access?.hasAccess),
      version,
      revisionOpen: Boolean(open),
      now,
      versesMissing,
    });
    if (block === "tk" && !a.requiresManualApproval && !manualApproval(site)) {
      const outcome = await startTkRepair(tx, { article: a, site, version, now, send, periodOf });
      return { outcome };
    }
    if (block) return { outcome: block };
    // D145: held until the credited author approves this very text (also on
    // auto-publish sites and for approvals made before the switch was on).
    const consent = await authorConsent(tx, a, version.id);
    if (consent.needed && !consent.given) {
      // Dziennik: once per version, so the customer sees why it didn't go out.
      const [seen] = await tx
        .select({ id: siteEvents.id })
        .from(siteEvents)
        .where(
          and(
            eq(siteEvents.articleId, a.id),
            eq(siteEvents.code, "consent_waiting"),
            sql`${siteEvents.params}->>'version' = ${version.id}`,
          ),
        )
        .limit(1);
      if (!seen) {
        await logEvent(tx, {
          siteId: site.id,
          articleId: a.id,
          code: "consent_waiting",
          params: { title: version.title ?? "", author: consent.author.name, version: version.id },
          at: now,
        });
      }
      return { outcome: "author_consent" };
    }

    const autoApproved = a.status === "in_review";
    const { payload, html } = await buildPostPayload(tx, { article: a, version, site, lookup });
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
        approvedBy: autoApproved ? "system" : a.approvedBy,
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
          // A failed update of a live post (step 7c).
          and(eq(articles.status, "published"), isNotNull(articles.publishRetryAt)),
        ),
      ),
    )
    .orderBy(articles.publishAt)
    .limit(200);
}

/**
 * `article-publish` job (every minute): import WordPress edits that are
 * still waiting (D23; normally imported on arrival), then start every due
 * article.
 */
export async function publishDue({
  db = getDb(),
  now = new Date(),
  wakeup,
  send,
  log = logger,
} = {}) {
  await importPendingReports({ db, now });
  let queued = 0;
  for (const { id } of await publishCandidates(db, now)) {
    // One article that throws is logged and skipped; it can't hold back
    // every other site's publications (M5 review #12).
    try {
      const { outcome } = await startPublish(id, {
        db,
        now,
        ...(wakeup ? { wakeup } : {}),
        ...(send ? { send } : {}),
      });
      if (outcome === "queued") queued += 1;
    } catch (err) {
      log.error("publish failed", { articleId: id, err: err.message });
      await reportSweepError("publish", { articleId: id, err }, db);
    }
  }
  return queued;
}

// ---------------------------------------------------------------------------
// Updates of a live post (step 7c)

/** Why a published article's current version can't go to WordPress, or null. */
export function updateBlock(version, { versesMissing } = {}) {
  if (!version) return "no_version";
  if (version.gateStatus !== "passed") return "gate";
  if (findTk(textOf(version)).length) return "tk";
  if (versesBlock(version, versesMissing)) return "verses";
  return null;
}

/**
 * Push a published article's current version to WordPress again (an edit
 * saved in the app, or a new alt text of its image). The caller holds the
 * article's row lock. The article stays `published`; the ack moves
 * `published_version_id`. The command waits in the outbox while the site
 * doesn't pull or the customer has no access (D5). Returns `{ outcome }`:
 * `queued`, or why not (`status`, `site`, a block from `updateBlock`; such
 * a version stays in the app until it is fixed).
 */
export async function queueUpdate(tx, article, { now = new Date(), wakeup = requestWakeup } = {}) {
  if (article.status !== "published") return { outcome: "status" };
  const [site] = await tx.select().from(sites).where(eq(sites.id, article.siteId));
  if (!site || site.archivedAt) return { outcome: "site" };
  const [version] = article.currentVersionId
    ? await tx
        .select()
        .from(articleVersions)
        .where(eq(articleVersions.id, article.currentVersionId))
    : [];
  const lookup = version ? await lookupVersion(tx, version, site) : null;
  const block = updateBlock(version, {
    versesMissing: lookup ? lookup.missing.length > 0 : undefined,
  });
  if (block) return { outcome: block };
  const { payload, html } = await buildPostPayload(tx, { article, version, site, lookup });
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
    articleId: article.id,
    articleVersionId: version.id,
  });
  await tx
    .update(articles)
    .set({ publishRetryAt: null, updatedAt: now })
    .where(eq(articles.id, article.id));
  await audit(tx, article, "article.update_started", { version: version.id, command: cmd.id });
  await wakeup(site.id, "publish", tx);
  return { outcome: "queued", commandId: cmd.id };
}

/** The sweep's retry of a failed update (`publish_retry_at` passed). */
async function retryUpdate(tx, a, { now, wakeup }) {
  if (!a.publishRetryAt || a.publishRetryAt > now) return { outcome: "not_due" };
  const [open] = await tx
    .select({ id: outboxCommands.id })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.articleId, a.id),
        inArray(outboxCommands.status, ["pending", "leased"]),
      ),
    )
    .limit(1);
  if (open) return { outcome: "in_flight" };
  return queueUpdate(tx, a, { now, wakeup });
}

// ---------------------------------------------------------------------------
// Outbox hooks (called inside ackCommand's transaction)

/** The plugin published the post: the article is live; its indexing check (D10) in 10 minutes. */
export async function onPublishAcked(tx, cmd, result, now = new Date()) {
  if (cmd.kind !== "upsert_post") return;
  if (result.status !== "publish") return heldByWordPress(tx, cmd, result, now);
  const [a] = await tx.select().from(articles).where(eq(articles.id, cmd.articleId)).for("update");
  if (a?.status === "published") {
    // An update of the live post (step 7c).
    await tx
      .update(articles)
      .set({ publishAttempts: 0, publishRetryAt: null, updatedAt: now, ...indexCheckSoon(now) })
      .where(eq(articles.id, a.id));
    await audit(tx, a, "article.updated", { version: cmd.articleVersionId });
    await resolvePublishFailed(tx, a.siteId, now);
    await logEvent(tx, {
      siteId: a.siteId,
      code: "article_updated",
      articleId: a.id,
      params: {
        title: await articleTitle(tx, a),
        url: await publicUrlOf(tx, a.siteId, result.permalink ?? a.wpPermalink),
      },
      at: now,
    });
    return;
  }
  if (!a || a.status !== "publishing") return;
  await tx
    .update(articles)
    .set({
      status: "published",
      publishAttempts: 0,
      publishRetryAt: null,
      updatedAt: now,
      ...indexCheckSoon(now),
    })
    .where(eq(articles.id, a.id));
  await audit(tx, a, "article.published", {
    version: cmd.articleVersionId,
    wp_post_id: result.wp_post_id ?? null,
  });
  await resolvePublishFailed(tx, a.siteId, now);
  await logEvent(tx, {
    siteId: a.siteId,
    code: "article_published",
    articleId: a.id,
    params: {
      title: await articleTitle(tx, a),
      url: await publicUrlOf(tx, a.siteId, result.permalink ?? null),
    },
    at: now,
  });
}

/**
 * A publish command failed for good (plugin error or too many leases): the
 * article goes back to `approved` and the sweep tries again after a delay.
 * The customer's log says so once; the admin has the `publish_failed` incident.
 */
/**
 * The plugin wrote the post but WordPress didn't make it public (an
 * editorial-workflow or security plugin turned it into a draft, pending
 * review or scheduled post). Retrying would end the same way, so the article
 * becomes `unpublished`: the customer is told, the admin gets an incident,
 * and publishing the post in WordPress brings it back through the import
 * (D23) (M5 review #13).
 */
async function heldByWordPress(tx, cmd, result, now) {
  const [a] = await tx.select().from(articles).where(eq(articles.id, cmd.articleId)).for("update");
  if (!a || a.status !== "publishing") return;
  const status = String(result.status ?? "").slice(0, 40) || null;
  await tx
    .update(articles)
    .set({
      status: "unpublished",
      publishAttempts: 0,
      publishRetryAt: null,
      approvalDueAt: null,
      indexCheckDueAt: null,
      updatedAt: now,
    })
    .where(eq(articles.id, a.id));
  await audit(tx, a, "article.publish_held", { version: cmd.articleVersionId, wp_status: status });
  // One open per site (`incidents_one_open`): a second one is already known.
  await tx
    .insert(incidents)
    .values({
      customerId: a.customerId,
      siteId: a.siteId,
      kind: "publish_failed",
      details: { command_id: cmd.id, ref: a.id, error: "wp_status", wp_status: status },
    })
    .onConflictDoNothing();
  await logEvent(tx, {
    siteId: a.siteId,
    code: "article_wp_status",
    articleId: a.id,
    params: { title: await articleTitle(tx, a), live: false, held: true },
    at: now,
  });
}

export async function onPublishFailed(tx, cmd, error, now = new Date()) {
  if (cmd.kind !== "upsert_post" || !cmd.articleId) return;
  const [a] = await tx.select().from(articles).where(eq(articles.id, cmd.articleId)).for("update");
  if (!a) return;
  // Refused because a person edited the post in WordPress (D23, D41): the
  // plugin reports the edit and its import decides what is current.
  const wpEdit = String(error).startsWith("changed_in_wp");
  if (a.status === "published") {
    // A failed update: retried later, unless something newer replaced it.
    if (wpEdit || cmd.articleVersionId !== a.currentVersionId) return;
    const attempts = (a.publishAttempts ?? 0) + 1;
    await tx
      .update(articles)
      .set({
        publishAttempts: attempts,
        publishRetryAt: nextRetryAt(attempts, now),
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    await audit(tx, a, "article.update_failed", { attempts, error: String(error).slice(0, 500) });
    return;
  }
  if (a.status !== "publishing") return;
  if (wpEdit) {
    // The post exists (its first ack was lost) and was edited since: wait
    // for the import instead of pushing over it. A retry after the usual
    // delay if the report never comes.
    await tx
      .update(articles)
      .set({ status: "approved", publishRetryAt: nextRetryAt(1, now), updatedAt: now })
      .where(eq(articles.id, a.id));
    await audit(tx, a, "article.publish_refused", { error: String(error).slice(0, 500) });
    return;
  }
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

/** The address readers see (D137: the public one on a headless site). */
async function publicUrlOf(tx, siteId, url) {
  if (!url) return url;
  const [site] = await tx
    .select({ url: sites.url, homeUrlKey: sites.homeUrlKey, postsPath: sites.postsPath })
    .from(sites)
    .where(eq(sites.id, siteId));
  return toPublicUrl(site, url);
}
