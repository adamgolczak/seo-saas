// Category management (D142): customers add, edit and delete WordPress
// categories in the app's "Kategorie" screen. Every change is a plugin
// command (outbox, like authors in D47): `upsert_category` and
// `delete_category`. `wp_terms` changes only from the plugin's answer, which
// lists every category, so post counts and moved subcategories are current.
// Names and descriptions are the customer's own text: lint gives warnings
// only (D22).
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { auditLog, outboxCommands, sites, wpTerms } from "../db/schema/index.js";
import { lintArticle } from "./gates.js";
import { slugify } from "./articles/slug.js";
import { enqueueCommand } from "./plugin/outbox.js";
import { CATEGORY_KINDS as KINDS } from "./plugin/category-ack.js";
import { requestWakeup } from "./plugin/nudge.js";
import { renderBrief } from "./brief/runs.js";

/** First plugin release with the category commands. */
export const CATEGORY_PLUGIN_VERSION = "0.1.4";
export const NAME_MAX = 60;
export const DESCRIPTION_MAX = 1000;
/** Failed changes are shown this long, unless a later change replaced them. */
const FAILED_SHOWN_HOURS = 72;

export class CategoryError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** "0.1.10" >= "0.1.4"; unknown versions are old. */
export function versionAtLeast(version, min) {
  if (!version) return false;
  const a = String(version).split(/[.-]/).map(Number);
  const b = String(min).split(".").map(Number);
  for (let i = 0; i < b.length; i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    if (x !== b[i]) return x > b[i];
  }
  return true;
}

export const categoriesSupported = (site) =>
  versionAtLeast(site?.pluginVersion, CATEGORY_PLUGIN_VERSION);

const connected = (site) =>
  site.connectionStatus === "connected" || site.connectionStatus === "stale";

const clean = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

/**
 * Lint of the customer's category text, as warnings: the rules that apply
 * to a short public text (em dashes, banned phrases, forbidden competitors).
 * The checks themselves are lintArticle's, unchanged.
 */
export function categoryWarnings({ name, description }, brief = {}) {
  const lint = lintArticle(
    {
      status: "ok",
      title: "",
      meta_title: "",
      meta_description: "",
      excerpt: "",
      body_markdown: String(description ?? ""),
      faq: [],
      category: String(name ?? ""),
      tags: [],
    },
    { brief: brief ?? {} },
  );
  return lint.failures.filter((f) => /^(em dash|banned phrase|forbidden competitor)/.test(f));
}

/** The site's live categories (wp_terms), parents first, then by name. */
export async function siteCategories(siteId, db = getDb()) {
  const rows = await db
    .select()
    .from(wpTerms)
    .where(
      and(eq(wpTerms.siteId, siteId), eq(wpTerms.taxonomy, "category"), isNull(wpTerms.removedAt)),
    )
    .orderBy(wpTerms.name);
  return rows;
}

/** Top-level categories first, each followed by its children (one level). */
export function categoryTree(rows) {
  const ids = new Set(rows.map((r) => r.wpTermId));
  const top = rows.filter((r) => !r.parentWpTermId || !ids.has(r.parentWpTermId));
  return top.flatMap((t) => [
    { ...t, depth: 0 },
    ...rows.filter((r) => r.parentWpTermId === t.wpTermId).map((r) => ({ ...r, depth: 1 })),
  ]);
}

/**
 * Everything the screen needs: categories (tree order), changes still on
 * their way to WordPress, and failed changes not replaced by a later one.
 */
export async function categoriesScreen(siteId, db = getDb()) {
  const [rows, commands] = await Promise.all([
    siteCategories(siteId, db),
    db
      .select()
      .from(outboxCommands)
      .where(and(eq(outboxCommands.siteId, siteId), inArray(outboxCommands.kind, KINDS)))
      .orderBy(desc(outboxCommands.seq))
      .limit(50),
  ]);
  const target = (c) =>
    c.payload?.wp_term_id ? `id:${c.payload.wp_term_id}` : `name:${clean(c.payload?.name)}`;
  const pending = commands.filter((c) => ["pending", "leased"].includes(c.status)).reverse();
  const since = Date.now() - FAILED_SHOWN_HOURS * 3600_000;
  const failed = [];
  const seen = new Set();
  for (const c of commands) {
    const key = target(c);
    if (seen.has(key)) continue;
    seen.add(key);
    // A failed create whose category exists by now (e.g. it was already in
    // WordPress) is no longer news.
    const exists = !c.payload?.wp_term_id && rows.some((r) => same(r.name, c.payload?.name));
    if (c.status === "failed" && c.createdAt.getTime() >= since && !exists) failed.push(c);
  }
  const byId = new Map(rows.map((r) => [r.wpTermId, r]));
  const view = (c) => ({
    id: c.id,
    kind: c.kind,
    wpTermId: c.payload?.wp_term_id ?? null,
    name: c.payload?.name ?? byId.get(c.payload?.wp_term_id)?.name ?? null,
    error: c.error ? String(c.error).split(":")[0] : null,
  });
  return {
    categories: categoryTree(rows),
    pending: pending.map(view),
    failed: failed.map(view),
  };
}

const inputSchema = z.object({
  wpTermId: z.number().int().positive().nullish(),
  name: z.string().transform(clean).pipe(z.string().min(1).max(NAME_MAX)),
  slug: z
    .string()
    .nullish()
    .transform((s) => (s ? slugify(s) : "")),
  description: z
    .string()
    .nullish()
    .transform((s) => String(s ?? "").trim())
    .pipe(z.string().max(DESCRIPTION_MAX)),
  parent: z.number().int().nonnegative().nullish(),
});

async function lockSite(tx, siteId) {
  const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
  if (!site || site.archivedAt) throw new CategoryError("no_site");
  if (!connected(site)) throw new CategoryError("connectFirst");
  if (!categoriesSupported(site)) throw new CategoryError("plugin_old");
  return site;
}

/**
 * Add a category (`wpTermId` empty) or change one: name, slug, description,
 * parent (0 = top level; one level of nesting). Queued for the plugin; the
 * list shows it once WordPress answers. Returns `{ warnings, slugChanged }`.
 */
export async function saveCategory({ siteId, userId = null, ...input }, db = getDb()) {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    throw new CategoryError(field === "name" ? "bad_name" : "invalid_value");
  }
  const v = parsed.data;
  const parent = v.parent || 0;
  const out = await db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const rows = await siteCategories(siteId, tx);
    const self = v.wpTermId ? rows.find((r) => r.wpTermId === v.wpTermId) : null;
    if (v.wpTermId && !self) throw new CategoryError("no_category");
    const slug = v.slug || (self ? self.slug : slugify(v.name));
    if (!slug) throw new CategoryError("bad_slug");

    if (parent) {
      const up = rows.find((r) => r.wpTermId === parent);
      if (!up || up.parentWpTermId || parent === v.wpTermId) throw new CategoryError("bad_parent");
      if (self && rows.some((r) => r.parentWpTermId === self.wpTermId)) {
        throw new CategoryError("has_children");
      }
    }
    const others = rows.filter((r) => r.wpTermId !== v.wpTermId);
    if (others.some((r) => same(r.name, v.name) && (r.parentWpTermId || 0) === parent)) {
      throw new CategoryError("name_taken");
    }
    if (others.some((r) => r.slug === slug)) throw new CategoryError("slug_taken");

    if (
      self &&
      self.name === v.name &&
      self.slug === slug &&
      (self.description ?? "") === v.description &&
      (self.parentWpTermId || 0) === parent
    ) {
      return { site, queued: false, slugChanged: false };
    }
    await enqueueCommand(tx, {
      siteId,
      kind: "upsert_category",
      payload: {
        ref: randomUUID(),
        ...(self ? { wp_term_id: self.wpTermId } : {}),
        name: v.name,
        slug,
        description: v.description,
        parent,
      },
    });
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: self ? "category.update_requested" : "category.create_requested",
      data: {
        wp_term_id: self?.wpTermId ?? null,
        name: v.name,
        slug,
        parent,
        ...(self && self.slug !== slug ? { old_slug: self.slug } : {}),
      },
    });
    return { site, queued: true, slugChanged: Boolean(self && self.slug !== slug) };
  });
  if (out.queued) await requestWakeup(siteId, "category");
  const brief = await renderBrief(siteId, {}, db).catch(() => null);
  return {
    queued: out.queued,
    slugChanged: out.slugChanged,
    warnings: categoryWarnings(v, brief),
  };
}

/**
 * Delete a category. WordPress moves its posts that have no other category
 * to the default one and lifts its subcategories to the top level; the
 * default category itself can't be deleted.
 */
export async function deleteCategory({ siteId, wpTermId, userId = null }, db = getDb()) {
  await db.transaction(async (tx) => {
    const site = await lockSite(tx, siteId);
    const [row] = await tx
      .select()
      .from(wpTerms)
      .where(
        and(
          eq(wpTerms.siteId, siteId),
          eq(wpTerms.taxonomy, "category"),
          eq(wpTerms.wpTermId, Number(wpTermId)),
          isNull(wpTerms.removedAt),
        ),
      );
    if (!row) throw new CategoryError("no_category");
    if (row.isDefault) throw new CategoryError("default_category");
    await enqueueCommand(tx, {
      siteId,
      kind: "delete_category",
      payload: { ref: randomUUID(), wp_term_id: row.wpTermId, name: row.name },
    });
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "category.delete_requested",
      data: { wp_term_id: row.wpTermId, name: row.name, posts: row.postCount ?? 0 },
    });
  });
  await requestWakeup(siteId, "category");
}

/** The site's default category (where a deleted category's posts go). */
export async function defaultCategory(siteId, db = getDb()) {
  const [row] = await db
    .select()
    .from(wpTerms)
    .where(
      and(
        eq(wpTerms.siteId, siteId),
        eq(wpTerms.taxonomy, "category"),
        eq(wpTerms.isDefault, true),
        isNull(wpTerms.removedAt),
      ),
    );
  return row ?? null;
}

/** Ustawienia → "Tylko moje kategorie" (D142). */
export async function setOnlyOwnCategories({ siteId, value, userId = null }, db = getDb()) {
  await db.transaction(async (tx) => {
    const [site] = await tx
      .update(sites)
      .set({ onlyOwnCategories: Boolean(value), updatedAt: new Date() })
      .where(eq(sites.id, siteId))
      .returning({ customerId: sites.customerId });
    if (!site) throw new CategoryError("no_site");
    await tx.insert(auditLog).values({
      actorKind: userId ? "user" : "system",
      actorUserId: userId,
      customerId: site.customerId,
      siteId,
      action: "site.only_own_categories",
      data: { value: Boolean(value) },
    });
  });
}
