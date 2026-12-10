// The customer's side of an article (M5; docs/ux-plan.md 3.2 to 3.4):
// the articles list, the review screen's data, approving and withdrawing an
// approval (D69), and saving the customer's own changes as a new version
// (D22: checked by lintArticle, but only broken verse placeholders block).
//
// [TK: …] markers block approval (D74): the customer fills each one in or
// removes its sentence, which is a customer edit like any other.
//
// A published article stays editable: a saved edit goes to WordPress at once
// (publish.js `queueUpdate`, step 7c). Edits made in WordPress are imported
// as the newest version before the review screen or the editor opens (D23,
// wp-import.js). Its indexing check (D10) shows on both screens (indexing.js).
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { indexingState, latestIndexCheck } from "./indexing.js";
import {
  articleChecks,
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  calendarItems,
  media,
  siteAuthors,
  sites,
} from "../../db/schema/index.js";
import { creditLine, lookupVersion, verseFailures } from "../bible/verses.js";
import { lintArticle } from "../gates.js";
import { brokenVerses, countWords, findTk, resolveTk, VERSE_RE } from "./markdown.js";
import { queueUpdate, updateBlock } from "./publish.js";
import { articleTitle, logPersonEvent } from "../events.js";
import { approvalBlock, resumeDue, tabOf } from "./status.js";
import { importIfChanged } from "./wp-import.js";
import { entityFindings } from "./wp-html.js";
import { pendingTopicCount } from "./handoff.js";
import { toPublicUrl } from "../site-address.js";
import { authorConsent } from "../author-consent.js";

export class ReviewError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    Object.assign(this, details);
  }
}

/**
 * Statuses in which the customer can change the text in the app. While a
 * revision runs too: the AI version then waits for them (R10). Published:
 * the edit is pushed to WordPress at once (step 7c).
 */
export const EDITABLE = ["in_review", "approved", "revising", "published"];
const PUBLISHED_SHOWN = 100;

const textOf = (v) =>
  v
    ? {
        title: v.title,
        metaTitle: v.metaTitle,
        metaDescription: v.metaDescription,
        excerpt: v.excerpt,
        bodyFormat: v.bodyFormat,
        bodyMarkdown: v.bodyMarkdown,
        faq: v.faq,
      }
    : null;

/**
 * Every article of a site for the list, with what each row shows. An
 * article that ended for good (`endedState`: failed or a duplicate, its
 * topic back in reserve or its date taken) is the app's own business: the
 * customer sees its topic once, in Kalendarz (J.1, F2). `withEnded` keeps
 * those rows (admins).
 */
export async function listSiteArticles(siteId, { withEnded = false } = {}, db = getDb()) {
  const rows = await db
    .select({
      id: articles.id,
      status: articles.status,
      recoveryDueAt: articles.recoveryDueAt,
      failureKind: articles.failureKind,
      // Another topic holds a failed article's date now (D130).
      dateTaken: sql`(${articles.status} IN ('failed', 'rejected_duplicate') AND EXISTS (SELECT 1 FROM calendar_items o WHERE o.site_id = ${articles.siteId} AND o.status <> 'skipped' AND o.scheduled_publish_at = ${articles.publishAt}))`,
      publishAt: articles.publishAt,
      approvalDueAt: articles.approvalDueAt,
      requiresManualApproval: articles.requiresManualApproval,
      instant: articles.instant,
      job: articles.job,
      wpPermalink: articles.wpPermalink,
      indexCheckDueAt: articles.indexCheckDueAt,
      indexCheckAttempts: articles.indexCheckAttempts,
      indexOk: sql`(SELECT c.ok FROM indexing_checks c WHERE c.article_id = ${articles.id} ORDER BY c.checked_at DESC LIMIT 1)`,
      itemTitle: sql`coalesce(${calendarItems.customerTitle}, ${calendarItems.primaryKeyword})`,
      writeStartAt: calendarItems.writeStartAt,
      version: articleVersions,
      authorName: siteAuthors.name,
      versions: sql`(SELECT count(*)::int FROM article_versions v WHERE v.article_id = ${articles.id})`,
    })
    .from(articles)
    .innerJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
    .leftJoin(articleVersions, eq(articleVersions.id, articles.currentVersionId))
    .leftJoin(
      siteAuthors,
      and(
        eq(siteAuthors.siteId, articles.siteId),
        eq(siteAuthors.wpUserId, articleVersions.authorWpUserId),
      ),
    )
    .where(eq(articles.siteId, siteId))
    .orderBy(articles.publishAt);

  const [site] = await db
    .select({ url: sites.url, homeUrlKey: sites.homeUrlKey, postsPath: sites.postsPath })
    .from(sites)
    .where(eq(sites.id, siteId));
  const pendingTopics = rows.some((r) => r.status === "failed" || r.status === "rejected_duplicate")
    ? await pendingTopicCount(db, siteId)
    : 0;
  const now = Date.now();
  const out = { review: [], preparing: [], scheduled: [], published: [] };
  for (const r of rows) {
    const ended = endedState(r, { pendingTopics, now });
    if (ended && !withEnded) continue;
    const tab = tabOf(r.status);
    const v = r.version;
    out[tab].push({
      id: r.id,
      status: r.status,
      // Failed for a technical reason, automatic recovery still to come (D92).
      delayed: r.status === "failed" && Boolean(r.recoveryDueAt),
      // Gone for good (D70, D130): what the row says instead of "failed".
      ended,
      title: v?.title ?? r.job?.suggested_title ?? r.itemTitle,
      authorName: r.authorName ?? null,
      wordCount: v?.wordCount ?? null,
      keyword: r.job?.primary_keyword ?? null,
      volume: r.job?.search_volume ?? null,
      difficulty: r.job?.keyword_difficulty ?? null,
      publishAt: r.publishAt,
      autoPublishAt: !r.requiresManualApproval && r.approvalDueAt ? r.approvalDueAt : null,
      // Instant writing (D109, D125) is ready in minutes, not by a date.
      // "first" (D125, may be batched: D135) or "write_now" (direct call).
      instant: r.instant ?? null,
      readyBy:
        !r.instant && r.writeStartAt ? new Date(r.writeStartAt.getTime() + 24 * 3600_000) : null,
      hasVersion: r.versions > 0,
      tkCount: v ? findTk(textOf(v)).length : 0,
      permalink: toPublicUrl(site, r.wpPermalink),
      indexing:
        r.status === "published"
          ? indexingState(r, r.indexOk === null ? null : { ok: r.indexOk })?.state
          : null,
    });
  }
  // Newest publications first; at most the last PUBLISHED_SHOWN.
  out.published = out.published.reverse().slice(0, PUBLISHED_SHOWN);
  return out;
}

/**
 * How a failed article ended, for its row (D130): `replaced` (another topic
 * has its date), `needsTopic` (the date is empty and topics wait for
 * approval: the customer can fill it), `duplicate`, `quality` (content
 * failure, nothing to do) or `technical`. Null while recovery is still to
 * come or when it didn't fail.
 */
export function endedState(r, { pendingTopics = 0, now = Date.now() } = {}) {
  if (r.status !== "failed" && r.status !== "rejected_duplicate") return null;
  if (r.status === "failed" && r.recoveryDueAt) return null;
  if (r.dateTaken) return "replaced";
  if (pendingTopics > 0 && r.publishAt && new Date(r.publishAt).getTime() > now) {
    return "needsTopic";
  }
  if (r.status === "rejected_duplicate") return "duplicate";
  return r.failureKind === "content" ? "quality" : "technical";
}

/** `endedState` for one article (the review screen of a failed article). */
export async function endedStateOf(article, db = getDb()) {
  if (article.status !== "failed" && article.status !== "rejected_duplicate") return null;
  const { rows } = await db.execute(sql`
    SELECT EXISTS (
      SELECT 1 FROM calendar_items o
      WHERE o.site_id = ${article.siteId} AND o.status <> 'skipped'
        AND o.scheduled_publish_at = ${article.publishAt}
    ) AS taken
  `);
  return endedState(
    { ...article, dateTaken: Boolean(rows[0]?.taken) },
    { pendingTopics: await pendingTopicCount(db, article.siteId) },
  );
}

async function latestChecks(db, versionId) {
  const rows = await db
    .select()
    .from(articleChecks)
    .where(eq(articleChecks.articleVersionId, versionId))
    .orderBy(desc(articleChecks.createdAt));
  const latest = {};
  for (const r of rows) latest[r.kind] ??= r;
  return latest;
}

/** Everything the review screen shows, or null when it isn't this site's. */
export async function getReview(siteId, articleId, db = getDb()) {
  const load = () =>
    db
      .select({ article: articles, item: calendarItems })
      .from(articles)
      // No calendar item: a post taken over from WordPress (D158).
      .leftJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
      .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)));
  let [row] = await load();
  if (!row) return null;
  // An edit made in WordPress is shown, never hidden behind an older text (D23).
  if (row.article.wpChangedAt && (await importIfChanged(row.article.id, db))) [row] = await load();
  const { article } = row;
  let version = null;
  if (article.currentVersionId) {
    [version] = await db
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, article.currentVersionId));
  }
  const [checks, image, author, queue] = await Promise.all([
    version ? latestChecks(db, version.id) : {},
    version?.featuredMediaId
      ? db
          .select({
            id: media.id,
            altText: media.altText,
            width: media.width,
            height: media.height,
            pixabayPageUrl: media.pixabayPageUrl,
          })
          .from(media)
          .where(and(eq(media.id, version.featuredMediaId), eq(media.siteId, siteId)))
          .then((r) => r[0] ?? null)
      : null,
    version?.authorWpUserId
      ? db
          .select({ name: siteAuthors.name, roleText: siteAuthors.roleText })
          .from(siteAuthors)
          .where(
            and(eq(siteAuthors.siteId, siteId), eq(siteAuthors.wpUserId, version.authorWpUserId)),
          )
          .then((r) => r[0] ?? null)
      : null,
    db
      .select({ id: articles.id })
      .from(articles)
      .where(and(eq(articles.siteId, siteId), eq(articles.status, "in_review")))
      .orderBy(articles.publishAt),
  ]);
  const tk = version ? findTk(textOf(version)) : [];
  const consent = await authorConsent(db, article, version?.id);
  // The UBG text of every placeholder, so the screen shows what readers see (M6).
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));
  const verseLookup = version ? await lookupVersion(db, version, site) : null;
  const indexing =
    article.status === "published"
      ? indexingState(article, await latestIndexCheck(article.id, db))
      : null;
  // A check due within 15 minutes: the screen refreshes until it lands.
  if (indexing?.state === "pending" && article.indexCheckDueAt) {
    indexing.soon = article.indexCheckDueAt.getTime() - Date.now() < 15 * 60 * 1000;
  }
  return {
    indexing,
    article,
    // Where readers find it: on a headless site, the public address (D137).
    publicUrl: toPublicUrl(site, article.wpPermalink),
    item: row.item,
    version,
    checks,
    image,
    author,
    tk,
    verses: verseLookup?.verses ?? new Map(),
    versesMissing: verseLookup?.missing ?? [],
    translation: verseLookup?.translation ?? "UBG",
    // The credit line readers will see under the article (only when a verse is quoted).
    credit: verseLookup?.placeholders.some((p) => p.kind === "verse")
      ? await creditLine(db, verseLookup.translation)
      : null,
    // TK notes from the writer, matched to the markers left.
    tkNotes: Array.isArray(version?.tkFlags) ? version.tkFlags : [],
    approvalBlock: approvalBlock({
      status: article.status,
      gateStatus: version?.gateStatus,
      tkCount: tk.length,
    }),
    // What blocks approving the text itself, whatever the status (an author
    // consenting to a text the customer approved earlier, D145).
    textBlock: approvalBlock({
      status: "in_review",
      gateStatus: version?.gateStatus,
      tkCount: tk.length,
    }),
    // D145: the credited author must approve this text through their link.
    consent: {
      needed: consent.needed,
      given: consent.given,
      authorName: consent.author?.name ?? null,
      refusal: consent.refusal ? { reason: consent.refusal.reason, at: consent.refusal.at } : null,
    },
    nextInQueue: queue.map((q) => q.id).filter((id) => id !== article.id),
    wpEdit: wpEditOf(version),
    // A live article whose newest text isn't in WordPress yet (step 7c).
    update:
      article.status === "published" && version && article.publishedVersionId !== version.id
        ? {
            block: updateBlock(version, { versesMissing: verseLookup.missing.length > 0 }),
            retrying: article.publishAttempts > 0,
          }
        : null,
  };
}

/**
 * The version came from WordPress (D23): when, and whether app edits that
 * never reached WordPress were set aside for it (its parent is the app's
 * text, its base what WordPress had before the edit).
 */
export function wpEditOf(version) {
  if (version?.origin !== "wordpress_import") return null;
  return {
    at: version.createdAt,
    unsent: Boolean(version.baseVersionId) && version.parentVersionId !== version.baseVersionId,
  };
}

export async function lockArticle(tx, siteId, articleId) {
  const [a] = await tx
    .select()
    .from(articles)
    .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)))
    .for("update");
  if (!a) throw new ReviewError("not_found");
  return a;
}

const audit = (tx, a, userId, action, data) =>
  tx.insert(auditLog).values({
    actorKind: "user",
    actorUserId: userId,
    customerId: a.customerId,
    siteId: a.siteId,
    action,
    data: { article: a.id, ...data },
  });

/**
 * Approve version `versionId` of a locked article (`a`, the row as locked):
 * refused when it isn't the current text (`conflict`), or the gate, the
 * status or [TK] markers block it (D74). Returns the version. Shared by the
 * customer's approval and a review link's (D108, `approvedBy: "reviewer"`).
 */
export async function approveLocked(tx, a, versionId, { approvedBy, now }) {
  if (a.currentVersionId !== versionId) throw new ReviewError("conflict");
  const [v] = await tx.select().from(articleVersions).where(eq(articleVersions.id, versionId));
  const block = approvalBlock({
    status: a.status,
    gateStatus: v?.gateStatus,
    tkCount: v ? findTk(textOf(v)).length : 0,
  });
  if (block) throw new ReviewError(block);
  await tx
    .update(articles)
    .set({
      status: "approved",
      approvedVersionId: versionId,
      approvedBy,
      // Approving means "this text": an AI version still waiting (R10) is
      // dropped, so nothing holds the publication back (D93).
      pendingAiVersionId: null,
      approvalDueAt: null,
      updatedAt: now,
    })
    .where(eq(articles.id, a.id));
  return v;
}

/**
 * Approve the version the customer was looking at. Refused if the text
 * changed since (`conflict`), the gate hasn't passed or [TK] markers are
 * left (D74). Publishing picks approved articles up at `publish_at`, or at
 * once when that has already passed (D31; the publish step, later in M5).
 */
export async function approveArticle(
  { siteId, articleId, versionId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const a = await lockArticle(tx, siteId, articleId);
    // D145: the credited author's own approval is needed, not the customer's.
    if ((await authorConsent(tx, a, versionId)).needed) throw new ReviewError("author_consent");
    const v = await approveLocked(tx, a, versionId, { approvedBy: "customer", now });
    if (a.pendingAiVersionId) {
      await audit(tx, a, userId, "article.ai_version_discarded", {
        version: a.pendingAiVersionId,
        reason: "approved",
      });
    }
    await audit(tx, a, userId, "article.approved", { version: versionId });
    await logPersonEvent(tx, {
      siteId: a.siteId,
      articleId: a.id,
      code: "article_approved",
      userId,
      params: { title: v?.title ?? (await articleTitle(tx, a)) },
      now,
    });
    return { status: "approved" };
  });
}

/**
 * Withdraw an approval until publishing starts (D69). Auto-publish sites get
 * their approval window back (publishing at `publish_at` unless they act).
 */
export async function withdrawApproval(
  { siteId, articleId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const a = await lockArticle(tx, siteId, articleId);
    if (a.status !== "approved") throw new ReviewError("status");
    await tx
      .update(articles)
      .set({
        status: "in_review",
        approvedVersionId: null,
        approvedBy: null,
        // Never a window that already ended (M5 review #9): at least 24 h.
        approvalDueAt: resumeDue({ publishAt: a.publishAt, manual: a.requiresManualApproval }, now),
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    await audit(tx, a, userId, "article.approval_withdrawn", {});
    return { status: "in_review" };
  });
}

// ---------------------------------------------------------------------------
// Customer versions (D22)

export const COPY = [
  "title",
  "slug",
  "metaTitle",
  "metaDescription",
  "excerpt",
  "authorWpUserId",
  "faq",
  "featuredMediaId",
  "wpFeaturedMediaId",
  "categoryWpTermId",
  "tagWpTermIds",
  "newCategoryName",
  "newTagNames",
  "bodyFormat",
  "bodyMarkdown",
  "bodyHtml",
  "tkFlags",
  "writerOutput",
];

/** The writer's input of the article (lint context: brief, job, research, links). */
export async function lintContext(db, article) {
  const [run] = await db
    .select({ input: articleRuns.input })
    .from(articleRuns)
    .where(
      and(
        eq(articleRuns.articleId, article.id),
        eq(articleRuns.kind, "write"),
        inArray(articleRuns.status, ["done", "running", "queued"]),
      ),
    )
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  const w = run?.input ?? {};
  return {
    brief: w.brief ?? {},
    job: w.job ?? article.job ?? {},
    research: w.research ?? {},
    internalLinkTargets: w.internal_link_targets ?? article.internalLinkTargets ?? [],
  };
}

/** A version in the writer's JSON shape, which `lintArticle` reads. */
export function lintShape(v) {
  return {
    status: "ok",
    title: v.title ?? "",
    slug: v.slug ?? "",
    meta_title: v.metaTitle ?? "",
    meta_description: v.metaDescription ?? "",
    excerpt: v.excerpt ?? "",
    body_markdown: v.bodyMarkdown ?? "",
    faq: Array.isArray(v.faq) ? v.faq : [],
    verse_refs: v.verseRefs ?? [],
    requires_manual_approval: false,
  };
}

/**
 * Save the customer's changes as a new `customer_edit` version, if
 * `baseVersionId` is still current (compare-and-set; `conflict` otherwise).
 * Lint results are stored as warnings; only broken verse placeholders block
 * (gate `blocked`). Their own approved article stays approved with the new
 * text unless the change blocks it. A published article's new version goes
 * to WordPress at once (`push`: the `queueUpdate` outcome). `alt`: a new alt
 * text of the image, saved in the same transaction (before the push).
 */
export async function saveCustomerVersion(
  { siteId, articleId, baseVersionId, changes, userId, reason = "editor", alt = null },
  { now = new Date(), db = getDb(), wakeup } = {},
) {
  return db.transaction(async (tx) => {
    const a = await lockArticle(tx, siteId, articleId);
    if (!EDITABLE.includes(a.status)) throw new ReviewError("status");
    if (a.currentVersionId !== baseVersionId) throw new ReviewError("conflict");
    const [base] = await tx
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, baseVersionId));
    const next = Object.fromEntries(COPY.map((k) => [k, base[k]]));
    Object.assign(next, changes);
    const markdown = next.bodyFormat === "markdown";
    const verseRefs = markdown
      ? [
          ...new Set(
            [...String(next.bodyMarkdown ?? "").matchAll(VERSE_RE)].map((m) => m[2].trim()),
          ),
        ]
      : base.verseRefs;
    // Badly formed placeholders, and well-formed ones UBG doesn't have (M6).
    const [site] = await tx.select().from(sites).where(eq(sites.id, a.siteId));
    const { failures: missing } = await verseFailures(tx, next, site);
    const broken = [...(markdown ? brokenVerses(next.bodyMarkdown) : []), ...missing];

    const [last] = await tx
      .select({ n: articleVersions.versionNo })
      .from(articleVersions)
      .where(eq(articleVersions.articleId, a.id))
      .orderBy(desc(articleVersions.versionNo))
      .limit(1);
    const [version] = await tx
      .insert(articleVersions)
      .values({
        ...next,
        articleId: a.id,
        versionNo: (last?.n ?? 0) + 1,
        origin: "customer_edit",
        parentVersionId: base.id,
        baseVersionId: base.id,
        createdBy: userId,
        verseRefs,
        wordCount: markdown ? countWords(next.bodyMarkdown) : base.wordCount,
        gateStatus: broken.length ? "blocked" : "passed",
        gateUpdatedAt: now,
      })
      .returning();
    const lint = markdown
      ? lintArticle(lintShape(version), await lintContext(tx, a))
      : { ok: true, failures: [], warnings: [] };
    await tx.insert(articleChecks).values({
      articleVersionId: version.id,
      kind: "lint",
      ok: lint.ok && !missing.length,
      blocking: broken.length > 0,
      failures: [...lint.failures, ...missing],
      warnings: [...lint.warnings, ...entityFindings(version)],
    });

    // D145: a text the author must consent to goes back to them after any edit.
    const keepApproval =
      a.status === "approved" && !broken.length && !(await authorConsent(tx, a, version.id)).needed;
    await tx
      .update(articles)
      .set({
        currentVersionId: version.id,
        ...(a.status === "approved"
          ? keepApproval
            ? { approvedVersionId: version.id, approvedBy: "customer" }
            : {
                status: "in_review",
                approvedVersionId: null,
                approvedBy: null,
                approvalDueAt: resumeDue(
                  { publishAt: a.publishAt, manual: a.requiresManualApproval },
                  now,
                ),
              }
          : {}),
        updatedAt: now,
      })
      .where(and(eq(articles.id, a.id), eq(articles.currentVersionId, base.id)));
    await audit(tx, a, userId, "article.customer_edit", { version: version.id, reason });
    await logPersonEvent(tx, {
      siteId: a.siteId,
      articleId: a.id,
      code: "article_edited",
      userId,
      params: { title: version.title ?? "" },
      coalesce: true,
      now,
    });
    if (alt) await tx.update(media).set({ altText: alt.text }).where(eq(media.id, alt.mediaId));
    const push =
      a.status === "published"
        ? (
            await queueUpdate(
              tx,
              { ...a, currentVersionId: version.id },
              { now, ...(wakeup ? { wakeup } : {}) },
            )
          ).outcome
        : null;
    return { version, broken, lint, push };
  });
}

/** Fill one [TK] marker in (`value`) or remove its sentence (`value` null). */
export async function resolveTkMarker(
  { siteId, articleId, baseVersionId, raw, value, userId },
  deps = {},
) {
  const db = deps.db ?? getDb();
  const [base] = await db
    .select()
    .from(articleVersions)
    .where(and(eq(articleVersions.id, baseVersionId), eq(articleVersions.articleId, articleId)));
  if (!base) throw new ReviewError("conflict");
  if (value != null && !String(value).trim()) throw new ReviewError("empty");
  const changes = resolveTk(base, raw, value);
  if (!Object.keys(changes).length) throw new ReviewError("conflict");
  return saveCustomerVersion(
    { siteId, articleId, baseVersionId, changes, userId, reason: "tk" },
    { ...deps, db },
  );
}
