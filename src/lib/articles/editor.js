// The article editor (D22, D29, D73; docs/ux-plan.md 3.4): what the editor
// shows, saving the customer's changes as a new version and restoring an old
// version as a new one. Saving goes through saveCustomerVersion (review.js):
// compare-and-set on the base version, lintArticle as warnings, only broken
// verse placeholders block. Own edits never use a revision unit.
import { and, desc, eq, isNull, notLike, or } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../../db/index.js";
import {
  articleChecks,
  articles,
  articleVersions,
  authUsers,
  media,
  siteAuthors,
  wpTerms,
} from "../../db/schema/index.js";
import { EDITABLE, ReviewError, saveCustomerVersion, wpEditOf } from "./review.js";
import { ALT_MAX } from "./image.js";
import { cleanAlt, clientMedia, suggestedQuery } from "./image-change.js";
import { queueUpdate } from "./publish.js";
import { slugify } from "./slug.js";
import { importIfChanged } from "./wp-import.js";

export { slugify };

export const LIMITS = {
  title: 200,
  slug: 120,
  metaTitle: 120,
  metaDescription: 320,
  excerpt: 600,
  body: 100_000,
  faqItems: 10,
  question: 300,
  answer: 3000,
  tags: 10,
  tagName: 60,
};
const VERSIONS_SHOWN = 50;

/**
 * AI text the customer may see and restore: it passed lintArticle and the
 * fact check. AI versions that failed the gates (or whose checks never
 * finished) stay hidden and can't be restored (D70, M5 review #1). Customer
 * and WordPress versions are always shown; restoring re-checks them.
 */
export function visibleVersion(v) {
  return !v.origin.startsWith("ai_") || v.gateStatus === "passed";
}

const visibleSql = (currentVersionId) =>
  or(
    notLike(articleVersions.origin, "ai\\_%"),
    eq(articleVersions.gateStatus, "passed"),
    eq(articleVersions.id, currentVersionId),
  );

/** Who made a version, as the "Wersje" list says it. */
export const versionAuthor = (origin) =>
  origin === "customer_edit" ? "you" : origin === "wordpress_import" ? "wordpress" : "ai";

/**
 * Label of who made a version for the viewer: "Ty" for their own, the
 * person's name for a teammate's (D108), else AI / WordPress.
 * `t` is the translator for `Editor.versions.by`.
 */
export function versionByLabel(t, row, viewerId) {
  const kind = versionAuthor(row.origin);
  if (kind === "you" && row.createdBy && row.createdBy !== viewerId && row.createdByName) {
    return row.createdByName;
  }
  return t(kind);
}

const line = (max) =>
  z
    .string()
    .max(max)
    .transform((s) => s.replace(/\s+/g, " ").trim());
const optional = (max) =>
  z
    .string()
    .max(max)
    .transform((s) => s.trim() || null)
    .nullable();
const termId = z.number().int().positive();

export const editorFields = z
  .object({
    title: line(LIMITS.title).pipe(z.string().min(1, "empty_title")),
    slug: z.string().max(LIMITS.slug * 2),
    metaTitle: optional(LIMITS.metaTitle),
    metaDescription: optional(LIMITS.metaDescription),
    excerpt: optional(LIMITS.excerpt),
    // Every field is optional: the editor sends only what changed. An unedited
    // body is never re-saved, so it can't drift through the Markdown round trip.
    bodyMarkdown: z.string().max(LIMITS.body).optional(),
    faq: z
      .array(
        z.object({
          question: line(LIMITS.question),
          answer: z
            .string()
            .max(LIMITS.answer)
            .transform((s) => s.trim()),
        }),
      )
      .max(LIMITS.faqItems),
    categoryWpTermId: termId.nullable(),
    newCategoryName: optional(LIMITS.tagName),
    tagWpTermIds: z.array(termId).max(LIMITS.tags),
    newTagNames: z.array(line(LIMITS.tagName)).max(LIMITS.tags),
    authorWpUserId: termId.nullable(),
    // Featured image (step 4d): a stored image of this article, and the alt
    // text of the image the version will show (kept on the `media` row).
    featuredMediaId: z.uuid(),
    imageAlt: z.string().max(ALT_MAX * 2),
  })
  .partial();

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The site's categories, tags and authors the editor can pick from. */
export async function editorOptions(siteId, db = getDb()) {
  const [terms, authors] = await Promise.all([
    db
      .select({ taxonomy: wpTerms.taxonomy, id: wpTerms.wpTermId, name: wpTerms.name })
      .from(wpTerms)
      .where(and(eq(wpTerms.siteId, siteId), isNull(wpTerms.removedAt)))
      .orderBy(wpTerms.name),
    db
      .select({ id: siteAuthors.wpUserId, name: siteAuthors.name, roleText: siteAuthors.roleText })
      .from(siteAuthors)
      .where(
        and(
          eq(siteAuthors.siteId, siteId),
          eq(siteAuthors.active, true),
          eq(siteAuthors.wpState, "ok"),
        ),
      )
      .orderBy(desc(siteAuthors.isDefault), siteAuthors.name),
  ]);
  return {
    categories: terms
      .filter((t) => t.taxonomy === "category")
      .map(({ id, name }) => ({ id, name })),
    tags: terms.filter((t) => t.taxonomy === "post_tag").map(({ id, name }) => ({ id, name })),
    authors: authors.filter((a) => a.id != null),
  };
}

/**
 * Everything the editor screen needs, or null when the article isn't this
 * site's. `versionId` opens an older version read-only.
 */
export async function getEditor(siteId, articleId, { versionId = null, db = getDb() } = {}) {
  const load = () =>
    db
      .select()
      .from(articles)
      .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)));
  let [article] = await load();
  if (!article?.currentVersionId) return null;
  // Edits made in WordPress first, so nobody edits an older text (D23).
  if (article.wpChangedAt && (await importIfChanged(article.id, db))) [article] = await load();
  const [versions, options] = await Promise.all([
    db
      .select({
        id: articleVersions.id,
        versionNo: articleVersions.versionNo,
        origin: articleVersions.origin,
        createdAt: articleVersions.createdAt,
        gateStatus: articleVersions.gateStatus,
        // Who made a customer version (D108: names when several people work).
        createdBy: articleVersions.createdBy,
        createdByName: authUsers.name,
      })
      .from(articleVersions)
      .leftJoin(authUsers, eq(authUsers.id, articleVersions.createdBy))
      .where(and(eq(articleVersions.articleId, article.id), visibleSql(article.currentVersionId)))
      .orderBy(desc(articleVersions.versionNo))
      .limit(VERSIONS_SHOWN),
    editorOptions(siteId, db),
  ]);
  const shownId =
    versionId && versionId !== article.currentVersionId ? versionId : article.currentVersionId;
  let [version] = await db
    .select()
    .from(articleVersions)
    .where(and(eq(articleVersions.id, shownId), eq(articleVersions.articleId, article.id)));
  // A hidden AI version opens the current one instead (D70).
  if (version && version.id !== article.currentVersionId && !visibleVersion(version)) {
    [version] = await db
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, article.currentVersionId));
  }
  if (!version) return null;
  const [lint] = await db
    .select()
    .from(articleChecks)
    .where(and(eq(articleChecks.articleVersionId, version.id), eq(articleChecks.kind, "lint")))
    .orderBy(desc(articleChecks.createdAt))
    .limit(1);
  const [imageRow] = version.featuredMediaId
    ? await db
        .select()
        .from(media)
        .where(and(eq(media.id, version.featuredMediaId), eq(media.siteId, siteId)))
    : [];
  return {
    article,
    version,
    current: version.id === article.currentVersionId,
    // The article takes customer versions (a restore too).
    canEdit: EDITABLE.includes(article.status),
    editable: EDITABLE.includes(article.status) && version.id === article.currentVersionId,
    lint: lint ?? null,
    image: imageRow ? clientMedia(siteId, imageRow) : null,
    // The featured image was set in WordPress and isn't one of ours (D23).
    wpImage: !imageRow && Boolean(version.wpFeaturedMediaId),
    wpEdit: wpEditOf(version),
    imageQuery: suggestedQuery(article, version),
    versions,
    options,
  };
}

/**
 * The columns that change. `fields` holds only what the customer changed in
 * the editor (so after a conflict their changes go on top of the newer
 * version without undoing it). Terms and authors they picked must be the
 * site's; the body is ignored when the version is WordPress HTML (D29:
 * edited in WordPress only).
 */
export function editorChanges(base, fields, options) {
  const has = (k) => Object.hasOwn(fields, k) && fields[k] !== undefined;
  const next = {};
  if (has("title")) next.title = fields.title;
  if (has("slug")) next.slug = slugify(fields.slug) || slugify(next.title ?? base.title);
  for (const k of [
    "metaTitle",
    "metaDescription",
    "excerpt",
    "authorWpUserId",
    "featuredMediaId",
  ]) {
    if (has(k)) next[k] = fields[k];
  }
  // A picked image replaces one set in WordPress (D23).
  if (has("featuredMediaId") && fields.featuredMediaId) next.wpFeaturedMediaId = null;
  if (has("faq")) {
    next.faq = fields.faq.filter((q) => q.question || q.answer);
    if (next.faq.some((q) => !q.question || !q.answer)) throw new ReviewError("faq_incomplete");
  }
  if (
    has("authorWpUserId") &&
    fields.authorWpUserId != null &&
    fields.authorWpUserId !== base.authorWpUserId &&
    !options.authors.some((a) => a.id === fields.authorWpUserId)
  ) {
    throw new ReviewError("bad_author");
  }
  if (has("categoryWpTermId") || has("newCategoryName")) {
    const id = has("categoryWpTermId") ? fields.categoryWpTermId : base.categoryWpTermId;
    if (
      has("categoryWpTermId") &&
      id != null &&
      id !== base.categoryWpTermId &&
      !options.categories.some((c) => c.id === id)
    ) {
      throw new ReviewError("bad_term");
    }
    const name =
      id == null ? (has("newCategoryName") ? fields.newCategoryName : base.newCategoryName) : null;
    // A typed name of an existing category picks it (no duplicate on publish).
    const match =
      name && options.categories.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());
    next.categoryWpTermId = match ? match.id : id;
    next.newCategoryName = match ? null : (name?.trim() ?? null) || null;
  }
  if (has("tagWpTermIds") || has("newTagNames")) {
    const known = new Set([...options.tags.map((t) => t.id), ...(base.tagWpTermIds ?? [])]);
    const byName = new Map(options.tags.map((t) => [t.name.toLowerCase(), t.id]));
    const ids = has("tagWpTermIds") ? [...fields.tagWpTermIds] : [...(base.tagWpTermIds ?? [])];
    if (ids.some((id) => !known.has(id))) throw new ReviewError("bad_term");
    const names = [];
    // A typed tag that exists in WordPress becomes that tag.
    for (const name of has("newTagNames") ? fields.newTagNames : (base.newTagNames ?? [])) {
      if (!name) continue;
      const id = byName.get(name.toLowerCase());
      if (id != null) ids.includes(id) || ids.push(id);
      else if (!names.some((n) => n.toLowerCase() === name.toLowerCase())) names.push(name);
    }
    next.tagWpTermIds = ids.slice(0, LIMITS.tags);
    next.newTagNames = names.slice(0, Math.max(0, LIMITS.tags - next.tagWpTermIds.length));
  }
  if (base.bodyFormat === "markdown" && has("bodyMarkdown")) {
    const body = fields.bodyMarkdown.replace(/\n{3,}/g, "\n\n").trim();
    if (!body) throw new ReviewError("empty_body");
    next.bodyMarkdown = body;
  }
  return Object.fromEntries(Object.entries(next).filter(([k, v]) => !same(v, base[k])));
}

/**
 * Save the editor as a new `customer_edit` version. `{ unchanged: true }`
 * when nothing differs from the base; ReviewError `conflict` (with
 * `currentVersionId`) when someone or something saved in between.
 */
export async function saveEditor({ siteId, articleId, baseVersionId, fields, userId }, deps = {}) {
  const db = deps.db ?? getDb();
  const parsed = editorFields.safeParse(fields);
  if (!parsed.success) {
    const code = parsed.error.issues.find((i) => i.message === "empty_title")
      ? "empty_title"
      : "bad_request";
    throw new ReviewError(code);
  }
  const [row] = await db
    .select({ article: articles, base: articleVersions })
    .from(articles)
    .innerJoin(articleVersions, eq(articleVersions.id, baseVersionId))
    .where(
      and(
        eq(articles.id, articleId),
        eq(articles.siteId, siteId),
        eq(articleVersions.articleId, articleId),
      ),
    );
  if (!row) throw new ReviewError("not_found");
  if (row.article.currentVersionId !== baseVersionId) {
    throw new ReviewError("conflict", { currentVersionId: row.article.currentVersionId });
  }
  const { imageAlt, ...fieldsRest } = parsed.data;
  const changes = editorChanges(row.base, fieldsRest, await editorOptions(siteId, db));
  if (changes.featuredMediaId) await ownImage(db, siteId, articleId, changes.featuredMediaId);
  const alt = await altChange(db, changes.featuredMediaId ?? row.base.featuredMediaId, imageAlt);
  if (!Object.keys(changes).length) {
    if (!alt) return { unchanged: true, version: row.base };
    const push = await saveAlt(db, articleId, alt, deps);
    return { version: row.base, altOnly: true, push };
  }
  try {
    return await saveCustomerVersion(
      { siteId, articleId, baseVersionId, changes, userId, reason: "editor", alt },
      { ...deps, db },
    );
  } catch (err) {
    if (err instanceof ReviewError && err.code === "conflict") {
      const [a] = await db
        .select({ id: articles.currentVersionId })
        .from(articles)
        .where(eq(articles.id, articleId));
      err.currentVersionId = a?.id ?? null;
    }
    throw err;
  }
}

/** A picked or uploaded image must be this article's own. */
async function ownImage(db, siteId, articleId, mediaId) {
  const [m] = await db
    .select({ id: media.id })
    .from(media)
    .where(and(eq(media.id, mediaId), eq(media.siteId, siteId), eq(media.articleId, articleId)));
  if (!m) throw new ReviewError("bad_image");
}

/**
 * The alt text to store, or null when it doesn't change. Required while the
 * article has an image (image SEO, docs/ux-plan.md 3.4).
 */
async function altChange(db, mediaId, imageAlt) {
  if (imageAlt === undefined || !mediaId) return null;
  const text = cleanAlt(imageAlt);
  if (!text) throw new ReviewError("empty_alt");
  const [m] = await db.select({ altText: media.altText }).from(media).where(eq(media.id, mediaId));
  return m && m.altText !== text ? { mediaId, text } : null;
}

/**
 * Alt text lives on the image, not the version. A published article pushes
 * it at once (the plugin writes it onto the attachment, step 7c); otherwise
 * it goes with the first push. Returns the push outcome or null.
 */
function saveAlt(db, articleId, { mediaId, text }, { now = new Date(), wakeup } = {}) {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, articleId)).for("update");
    await tx.update(media).set({ altText: text }).where(eq(media.id, mediaId));
    if (a?.status !== "published") return null;
    return (await queueUpdate(tx, a, { now, ...(wakeup ? { wakeup } : {}) })).outcome;
  });
}

/** Columns a restore copies from the old version (the rest come from the base). */
const RESTORED = [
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
];

/** "Przywróć jako nową wersję": an old version's text saved as the newest. */
export async function restoreVersion(
  { siteId, articleId, baseVersionId, versionId, userId },
  deps = {},
) {
  const db = deps.db ?? getDb();
  const [old] = await db
    .select()
    .from(articleVersions)
    .innerJoin(articles, eq(articles.id, articleVersions.articleId))
    .where(
      and(
        eq(articleVersions.id, versionId),
        eq(articleVersions.articleId, articleId),
        eq(articles.siteId, siteId),
      ),
    );
  if (!old) throw new ReviewError("not_found");
  const v = old.article_versions;
  // The server action takes any version id: AI text that failed the gates
  // never becomes a customer version (CLAUDE.md, D22, M5 review #1).
  if (!visibleVersion(v)) throw new ReviewError("not_restorable");
  const changes = Object.fromEntries(RESTORED.map((k) => [k, v[k]]));
  return saveCustomerVersion(
    { siteId, articleId, baseVersionId, changes, userId, reason: "restore" },
    { ...deps, db },
  );
}
