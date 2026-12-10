// Edits made in WordPress (D23). The plugin reports a person's save of one of
// our posts (outbox.js `storeChangeReports`); the edit becomes the article's
// newest version ("WordPress" in the history) before anyone edits it in the
// app. Nothing is overwritten silently:
//
// - The WordPress text becomes current; while the post is live it is also
//   the published version (it is what readers see), and it is the new
//   baseline, so later pushes from the app are accepted again.
// - An edit made in the app that hadn't reached WordPress yet is not pushed
//   over it: its pending command is dropped, the version stays in the
//   history ("Przywróć jako nową wersję" sends it on purpose) and the review
//   screen says so.
// - The body stays Markdown when it renders back to the same post
//   (wp-html.js); otherwise the HTML is kept as it is and the editor locks
//   the body (D29). Lint runs as warnings, as for the customer's own edits;
//   only broken verse placeholders block.
// - A post moved to draft, private or the bin, or deleted, in WordPress makes
//   the article `unpublished` (the app never puts it back by itself);
//   published again there → `published`.
//
// Reports are imported as they arrive, by the publish sweep if that failed,
// and before the review screen or the editor opens.
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articleChecks,
  articles,
  articleVersions,
  auditLog,
  media,
  outboxCommands,
  sites,
  wpChangeReports,
} from "../../db/schema/index.js";
import { lintArticle } from "../gates.js";
import { articleTitle, logEvent } from "../events.js";
import { logger } from "../logger.js";
import { brokenVerses, countWords, VERSE_RE } from "./markdown.js";
import { verseFailures } from "../bible/verses.js";
import { sha256 } from "./publish-html.js";
import { COPY, lintContext, lintShape } from "./review.js";
import { entityFindings, htmlText, importBody } from "./wp-html.js";
import { indexCheckSoon } from "./indexing.js";
import { reportSweepError } from "../incidents.js";

const WP_STATUSES = ["publish", "draft", "pending", "private", "future", "trash"];

/** The plugin's content hash (SEOA_Posts::content_hash) of a snapshot with `status`. */
const postHash = (p, status) =>
  sha256([p.title, p.content, p.excerpt, p.slug, status].map((x) => String(x ?? "")).join("\n"));

const audit = (tx, a, action, data) =>
  tx.insert(auditLog).values({
    actorKind: "system",
    customerId: a.customerId,
    siteId: a.siteId,
    action,
    data: { article: a.id, ...data },
  });

const ids = (v) =>
  Array.isArray(v) ? v.map(Number).filter((n) => Number.isInteger(n) && n > 0) : null;

/** The version fields a WordPress snapshot sets, on top of `base`. */
async function versionFields(tx, { article, site, base, published, p }) {
  const known = [published, base]
    .filter((v) => v?.bodyFormat === "markdown")
    .map((v) => v.bodyMarkdown);
  const body = importBody(p.content, { siteUrl: site.url, known });

  let featuredMediaId = null;
  let wpFeaturedMediaId = null;
  const wpImage = Number(p.featured_image) || 0;
  if (wpImage > 0) {
    const [m] = await tx
      .select({ id: media.id })
      .from(media)
      .where(and(eq(media.siteId, site.id), eq(media.wpMediaId, wpImage)));
    if (m) featuredMediaId = m.id;
    else wpFeaturedMediaId = wpImage;
  }

  const seo = p.seo && typeof p.seo === "object" && !Array.isArray(p.seo) ? p.seo : {};
  const seoField = (key, fallback) =>
    Object.hasOwn(seo, key) ? String(seo[key] ?? "").trim() || null : fallback;
  const cats = ids(p.categories);
  const tags = ids(p.tags);
  const author = Number(p.author) > 0 ? Number(p.author) : null;
  const title = String(p.title ?? "").trim();

  return {
    ...Object.fromEntries(COPY.map((k) => [k, base[k]])),
    ...body,
    title: title || base.title,
    slug: String(p.slug ?? "").trim() || base.slug,
    excerpt: String(p.excerpt ?? "").trim() || null,
    metaTitle: seoField("title", base.metaTitle),
    metaDescription: seoField("description", base.metaDescription),
    authorWpUserId: author ?? base.authorWpUserId,
    categoryWpTermId: cats ? (cats[0] ?? null) : base.categoryWpTermId,
    newCategoryName: cats ? null : base.newCategoryName,
    tagWpTermIds: tags ?? base.tagWpTermIds,
    newTagNames: tags ? [] : base.newTagNames,
    featuredMediaId,
    wpFeaturedMediaId,
    tkFlags: [],
  };
}

/** Store the WordPress state as the article's newest version (with its checks). */
async function insertImport(tx, { article, site, p, now }) {
  const [base] = await tx
    .select()
    .from(articleVersions)
    .where(eq(articleVersions.id, article.currentVersionId));
  if (!base) return null;
  const [published] =
    article.publishedVersionId && article.publishedVersionId !== base.id
      ? await tx
          .select()
          .from(articleVersions)
          .where(eq(articleVersions.id, article.publishedVersionId))
      : [base];
  const next = await versionFields(tx, { article, site, base, published, p });
  const markdown = next.bodyFormat === "markdown";
  // Badly formed placeholders, and well-formed ones UBG doesn't have (M6).
  const { failures: missing } = await verseFailures(tx, next, site);
  const broken = [...(markdown ? brokenVerses(next.bodyMarkdown) : []), ...missing];
  const [last] = await tx
    .select({ n: articleVersions.versionNo })
    .from(articleVersions)
    .where(eq(articleVersions.articleId, article.id))
    .orderBy(desc(articleVersions.versionNo))
    .limit(1);
  const [version] = await tx
    .insert(articleVersions)
    .values({
      ...next,
      articleId: article.id,
      versionNo: (last?.n ?? 0) + 1,
      origin: "wordpress_import",
      // parent: what the app had; base: what WordPress had before the edit.
      parentVersionId: base.id,
      baseVersionId: article.publishedVersionId ?? null,
      createdBy: null,
      verseRefs: markdown
        ? [...new Set([...String(next.bodyMarkdown).matchAll(VERSE_RE)].map((m) => m[2].trim()))]
        : (base.verseRefs ?? []),
      wordCount: countWords(markdown ? next.bodyMarkdown : htmlText(next.bodyHtml)),
      gateStatus: broken.length ? "blocked" : "passed",
      gateUpdatedAt: now,
    })
    .returning();
  const lint = markdown
    ? lintArticle(lintShape(version), await lintContext(tx, article))
    : { ok: true, failures: [], warnings: [] };
  await tx.insert(articleChecks).values({
    articleVersionId: version.id,
    kind: "lint",
    ok: lint.ok && !missing.length,
    blocking: broken.length > 0,
    failures: [...lint.failures, ...missing],
    warnings: [...lint.warnings, ...entityFindings(version)],
  });
  return version;
}

/**
 * The first version of a post taken over from WordPress (D158): the post as
 * WordPress has it, origin `wordpress_import`, with its lint as warnings
 * (D22) and broken verse placeholders blocking, as for any WordPress edit.
 */
export async function insertAdoptedVersion(tx, { article, site, p, now = new Date() }) {
  const next = await versionFields(tx, { article, site, base: {}, published: null, p });
  if (!next.title) next.title = String(p.slug ?? "") || "Bez tytułu";
  const markdown = next.bodyFormat === "markdown";
  const { failures: missing } = await verseFailures(tx, next, site);
  const broken = [...(markdown ? brokenVerses(next.bodyMarkdown) : []), ...missing];
  const [version] = await tx
    .insert(articleVersions)
    .values({
      ...next,
      articleId: article.id,
      versionNo: 1,
      origin: "wordpress_import",
      createdBy: null,
      verseRefs: markdown
        ? [...new Set([...String(next.bodyMarkdown).matchAll(VERSE_RE)].map((m) => m[2].trim()))]
        : [],
      wordCount: countWords(markdown ? next.bodyMarkdown : htmlText(next.bodyHtml)),
      gateStatus: broken.length ? "blocked" : "passed",
      gateUpdatedAt: now,
    })
    .returning();
  const lint = markdown
    ? lintArticle(lintShape(version), await lintContext(tx, article))
    : { ok: true, failures: [], warnings: [] };
  await tx.insert(articleChecks).values({
    articleVersionId: version.id,
    kind: "lint",
    ok: lint.ok && !missing.length,
    blocking: broken.length > 0,
    failures: [...lint.failures, ...missing],
    warnings: [...lint.warnings, ...entityFindings(version)],
  });
  return version;
}

/**
 * Import the newest unprocessed WordPress report of one article. Returns
 * `{ outcome }`: `none`, `stale` / `same` (nothing new), or `imported` with
 * `versionId` (null when only the post's status changed).
 */
export async function importWpChanges(articleId, { db = getDb(), now = new Date() } = {}) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    if (!a) return { outcome: "none" };
    const reports = await tx
      .select()
      .from(wpChangeReports)
      .where(
        and(
          eq(wpChangeReports.articleId, a.id),
          isNull(wpChangeReports.processedAt),
          isNull(wpChangeReports.ignoredReason),
        ),
      )
      .orderBy(asc(wpChangeReports.modifiedGmt), asc(wpChangeReports.receivedAt));
    if (!reports.length) return { outcome: "none" };
    const done = (id, set = {}) =>
      tx
        .update(wpChangeReports)
        .set({ processedAt: now, ...set })
        .where(eq(wpChangeReports.id, id));
    // A copy of our post ("Duplicate post" plugins copy its meta, our ref
    // too) is not the article.
    const mine = reports.filter((r) => !a.wpPostId || r.wpPostId === a.wpPostId);
    for (const r of reports)
      if (!mine.includes(r)) await done(r.id, { ignoredReason: "other_post" });
    if (!mine.length) return { outcome: "other_post" };
    const latest = mine.at(-1);
    // Each report is a full snapshot: only the newest one counts.
    for (const r of mine.slice(0, -1)) await done(r.id, { ignoredReason: "superseded" });
    if (a.wpModifiedGmt && latest.modifiedGmt < a.wpModifiedGmt) {
      await done(latest.id, { ignoredReason: "stale" });
      return { outcome: "stale" };
    }
    if (latest.contentHash === a.wpContentHash) {
      await done(latest.id, { ignoredReason: "same" });
      return { outcome: "same" };
    }

    const p = latest.payload ?? {};
    const wpStatus = String(p.status ?? "");
    const deleted = wpStatus === "deleted";
    const live = wpStatus === "publish";
    // Only the status changed (draft, bin, published again): no new version.
    const statusOnly =
      deleted ||
      (Boolean(a.wpContentHash) && WP_STATUSES.some((s) => postHash(p, s) === a.wpContentHash));
    const [site] = await tx.select().from(sites).where(eq(sites.id, a.siteId));
    const version =
      statusOnly || !a.currentVersionId
        ? null
        : await insertImport(tx, { article: a, site, p, now });

    // A push written before this edit must not overwrite it (D23): pending
    // ones, and leased ones too, which would go out again with the new
    // baseline when their lease ends (M5 review #7).
    await tx
      .update(outboxCommands)
      .set({ status: "superseded" })
      .where(
        and(
          eq(outboxCommands.articleId, a.id),
          inArray(outboxCommands.status, ["pending", "leased"]),
          inArray(outboxCommands.kind, ["upsert_post", "unpublish_post"]),
        ),
      );

    const set = {
      wpPostId: deleted ? null : Number(p.wp_post_id) || a.wpPostId,
      wpPermalink: deleted ? null : (p.permalink ?? a.wpPermalink),
      wpSlug: deleted ? null : (p.slug ?? a.wpSlug),
      wpModifiedGmt: deleted ? null : latest.modifiedGmt,
      wpContentHash: deleted ? null : latest.contentHash,
      updatedAt: now,
    };
    if (version) set.currentVersionId = version.id;
    // A revision only runs before the first publication; it ends on its own.
    const moveStatus = a.status !== "revising";
    if (moveStatus) {
      Object.assign(set, {
        status: live ? "published" : "unpublished",
        approvalDueAt: null,
        publishRetryAt: null,
        publishAttempts: 0,
      });
      if (live && version) set.publishedVersionId = version.id;
      // Indexing check (D10): again when the post goes live or moves.
      if (live && (a.status !== "published" || set.wpPermalink !== a.wpPermalink)) {
        Object.assign(set, indexCheckSoon(now));
      } else if (!live) {
        set.indexCheckDueAt = null;
      }
    }
    await tx.update(articles).set(set).where(eq(articles.id, a.id));
    await done(latest.id, { resultVersionId: version?.id ?? null });

    const unsent = a.status === "published" && a.currentVersionId !== a.publishedVersionId;
    await audit(tx, a, "article.wp_imported", {
      report: latest.id,
      version: version?.id ?? null,
      wp_status: wpStatus,
      unsent,
    });
    const title = await articleTitle(tx, {
      ...a,
      currentVersionId: set.currentVersionId ?? a.currentVersionId,
    });
    const event = (code, params) =>
      logEvent(tx, { siteId: a.siteId, code, articleId: a.id, params, at: now });
    if (version) await event("article_wp_edited", { title, unsent });
    if (moveStatus) {
      const wasLive = a.status === "published";
      if (wasLive && !live) await event("article_wp_status", { title, live: false });
      else if (!wasLive && live && a.status === "unpublished") {
        await event("article_wp_status", { title, live: true });
      } else if (!wasLive && live) {
        await event("article_published", { title, url: set.wpPermalink ?? null });
      }
    }
    return { outcome: "imported", versionId: version?.id ?? null };
  });
}

/** Import an article's waiting reports, if any (before the review or editor opens). */
export async function importIfChanged(articleId, db = getDb()) {
  const [r] = await db
    .select({ id: wpChangeReports.id })
    .from(wpChangeReports)
    .where(
      and(
        eq(wpChangeReports.articleId, articleId),
        isNull(wpChangeReports.processedAt),
        isNull(wpChangeReports.ignoredReason),
      ),
    )
    .limit(1);
  if (!r) return false;
  return (await importWpChanges(articleId, { db })).outcome === "imported";
}

/** Every article with a waiting report (the publish sweep's fallback). */
export async function importPendingReports({ db = getDb(), now = new Date() } = {}) {
  const rows = await db
    .selectDistinct({ articleId: wpChangeReports.articleId })
    .from(wpChangeReports)
    .where(
      and(
        isNotNull(wpChangeReports.articleId),
        isNull(wpChangeReports.processedAt),
        isNull(wpChangeReports.ignoredReason),
      ),
    )
    .limit(100);
  let imported = 0;
  for (const { articleId } of rows) {
    try {
      const { outcome } = await importWpChanges(articleId, { db, now });
      if (outcome === "imported") imported += 1;
    } catch (err) {
      logger.error("wp import failed", { articleId, err: err.message });
      await reportSweepError("wp_import", { articleId, err }, db);
    }
  }
  return imported;
}
