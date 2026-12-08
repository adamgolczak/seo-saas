// Category management (D142): the "Kategorie" screen's commands, the
// plugin's answers, the sync's new fields, the strict switch, and a deleted
// category never coming back through an article.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { auditLog, outboxCommands, sites, wpTerms } from "@/db/schema/index.js";
import { ackCommand, leaseCommands } from "@/lib/plugin/outbox.js";
import { applySyncPage } from "@/lib/plugin/sync.js";
import { applyCheckin } from "@/lib/plugin/checkin.js";
import {
  categoriesScreen,
  categoryTree,
  categoryWarnings,
  deleteCategory,
  saveCategory,
  setOnlyOwnCategories,
  versionAtLeast,
} from "@/lib/categories.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { connectedSite, pluginEnv } from "../helpers/plugin.js";

beforeEach(resetDb);
afterAll(closeDb);

const cat = (id, name, over = {}) => ({
  taxonomy: "category",
  id,
  name,
  slug: over.slug ?? name.toLowerCase().replace(/\s+/g, "-"),
  parent: 0,
  count: 0,
  description: "",
  default: false,
  ...over,
});

const WP = [
  cat(1, "Bez kategorii", { slug: "bez-kategorii", default: true, count: 2 }),
  cat(5, "Porady", { count: 4, description: "Praktyczne porady dla klientów." }),
  cat(6, "Pompy ciepła", { slug: "pompy-ciepla", parent: 5, count: 1 }),
  cat(7, "Aktualności", { slug: "aktualnosci" }),
];

/** Connected site on plugin 0.1.4 with WP's categories synced; its first sync request acked. */
async function setup({ version = "0.1.4", categories = WP } = {}) {
  const ctx = await connectedSite();
  const db = getDb();
  await db.update(sites).set({ pluginVersion: version }).where(eq(sites.id, ctx.siteId));
  await db.delete(outboxCommands).where(eq(outboxCommands.siteId, ctx.siteId));
  await applySyncPage(ctx.siteId, {
    part: "terms",
    items: categories,
    last: true,
    all_ids: { category: categories.map((c) => c.id), post_tag: [] },
  });
  return ctx;
}

const terms = async (siteId) =>
  getDb()
    .select()
    .from(wpTerms)
    .where(and(eq(wpTerms.siteId, siteId), eq(wpTerms.taxonomy, "category")))
    .orderBy(wpTerms.wpTermId);

async function leased(siteId) {
  return (await leaseCommands(siteId, { hasAccess: true })).filter((c) =>
    c.kind.endsWith("_category"),
  );
}

describe("versionAtLeast", () => {
  it.each([
    ["0.1.4", true],
    ["0.1.10", true],
    ["0.2.0", true],
    ["1.0", true],
    ["0.1.3", false],
    ["0.0.9", false],
    [null, false],
  ])("%s → %s", (v, ok) => expect(versionAtLeast(v, "0.1.4")).toBe(ok));
});

describe("sync", () => {
  it("stores descriptions and the default category from plugin 0.1.4", async () => {
    const { siteId } = await setup();
    const rows = await terms(siteId);
    expect(rows.find((r) => r.wpTermId === 5)).toMatchObject({
      description: "Praktyczne porady dla klientów.",
      isDefault: false,
      postCount: 4,
    });
    expect(rows.find((r) => r.wpTermId === 1).isDefault).toBe(true);
  });

  it("an older plugin's sync keeps them", async () => {
    const { siteId } = await setup();
    const old = WP.map(({ description, default: d, ...rest }) => (void description, void d, rest));
    await applySyncPage(siteId, { part: "terms", items: old, last: false });
    const rows = await terms(siteId);
    expect(rows.find((r) => r.wpTermId === 5).description).toBe("Praktyczne porady dla klientów.");
    expect(rows.find((r) => r.wpTermId === 1).isDefault).toBe(true);
  });

  it("a new plugin version at check-in queues a full sync, once", async () => {
    const { siteId } = await setup({ version: "0.1.3" });
    const db = getDb();
    const env = { ...pluginEnv("https://firma.pl"), plugin_version: "0.1.4" };
    await db.transaction((tx) => applyCheckin(tx, siteId, env));
    await db.transaction((tx) => applyCheckin(tx, siteId, env));
    const cmds = await db.select().from(outboxCommands).where(eq(outboxCommands.siteId, siteId));
    expect(cmds.map((c) => [c.kind, c.payload.reason])).toEqual([
      ["sync_request", "plugin_updated"],
    ]);
  });
});

describe("tree", () => {
  it("lists children under their parent, one level", () => {
    const rows = [
      { wpTermId: 7, name: "Aktualności", parentWpTermId: null },
      { wpTermId: 6, name: "Pompy", parentWpTermId: 5 },
      { wpTermId: 5, name: "Porady", parentWpTermId: null },
    ];
    expect(categoryTree(rows).map((r) => [r.wpTermId, r.depth])).toEqual([
      [7, 0],
      [5, 0],
      [6, 1],
    ]);
  });
});

describe("saving a category", () => {
  it("queues upsert_category with a slug, then stores WordPress's answer", async () => {
    const { siteId, user } = await setup();
    const out = await saveCategory({
      siteId,
      userId: user.id,
      name: "  Instalacje   gazowe ",
      description: "Wszystko o gazie.",
      parent: 0,
    });
    expect(out).toMatchObject({ queued: true, warnings: [] });
    const [cmd] = await leased(siteId);
    expect(cmd.kind).toBe("upsert_category");
    expect(cmd.payload).toMatchObject({
      name: "Instalacje gazowe",
      slug: "instalacje-gazowe",
      description: "Wszystko o gazie.",
      parent: 0,
    });
    expect(cmd.payload.wp_term_id).toBeUndefined();
    expect(cmd.payload.ref).toMatch(/^[0-9a-f-]{36}$/);

    // Not in the list until WordPress answers; shown as being created.
    let screen = await categoriesScreen(siteId);
    expect(screen.categories.map((c) => c.wpTermId)).not.toContain(9);
    expect(screen.pending).toMatchObject([{ kind: "upsert_category", name: "Instalacje gazowe" }]);

    const term = cat(9, "Instalacje gazowe", {
      slug: "instalacje-gazowe",
      description: "Wszystko o gazie.",
    });
    expect(
      await ackCommand(siteId, {
        command_id: cmd.id,
        ok: true,
        result: { term, categories: [...WP, term] },
      }),
    ).toEqual({ status: "acked" });
    screen = await categoriesScreen(siteId);
    expect(screen.pending).toEqual([]);
    expect(screen.categories.find((c) => c.wpTermId === 9)).toMatchObject({
      name: "Instalacje gazowe",
      description: "Wszystko o gazie.",
      depth: 0,
    });
    const [audit] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "category.create_requested"));
    expect(audit.data).toMatchObject({ name: "Instalacje gazowe", slug: "instalacje-gazowe" });
  });

  it("edits rename, re-slug and re-parent an existing category", async () => {
    const { siteId } = await setup();
    const out = await saveCategory({
      siteId,
      wpTermId: 7,
      name: "Nowości",
      slug: "Nowości firmy",
      description: "",
      parent: 5,
    });
    expect(out.slugChanged).toBe(true);
    const [cmd] = await leased(siteId);
    expect(cmd.payload).toMatchObject({
      wp_term_id: 7,
      name: "Nowości",
      slug: "nowosci-firmy",
      parent: 5,
    });
  });

  it("nothing changed → nothing queued", async () => {
    const { siteId } = await setup();
    const out = await saveCategory({
      siteId,
      wpTermId: 5,
      name: "Porady",
      slug: "porady",
      description: "Praktyczne porady dla klientów.",
      parent: 0,
    });
    expect(out.queued).toBe(false);
    expect(await leased(siteId)).toEqual([]);
  });

  it.each([
    [{ name: "porady" }, "name_taken"],
    [{ name: "Porady 2", slug: "aktualnosci" }, "slug_taken"],
    [{ name: "Głęboka", parent: 6 }, "bad_parent"],
    [{ name: "Brak rodzica", parent: 999 }, "bad_parent"],
    [{ name: "" }, "bad_name"],
    [{ name: "x".repeat(61) }, "bad_name"],
  ])("refuses %o (%s)", async (input, code) => {
    const { siteId } = await setup();
    await expect(saveCategory({ siteId, parent: 0, ...input })).rejects.toMatchObject({ code });
    expect(await leased(siteId)).toEqual([]);
  });

  it("a category with subcategories stays top level", async () => {
    const { siteId } = await setup();
    await expect(
      saveCategory({ siteId, wpTermId: 5, name: "Porady", parent: 7 }),
    ).rejects.toMatchObject({ code: "has_children" });
  });

  it("an older plugin gets plugin_old, not a command", async () => {
    const { siteId } = await setup({ version: "0.1.3" });
    await expect(saveCategory({ siteId, name: "Nowa" })).rejects.toMatchObject({
      code: "plugin_old",
    });
    await expect(deleteCategory({ siteId, wpTermId: 7 })).rejects.toMatchObject({
      code: "plugin_old",
    });
  });

  it("the customer's text is linted as warnings only", async () => {
    const { siteId } = await setup();
    const out = await saveCategory({
      siteId,
      name: "Porady — praktyczne",
      description: "Bez tekstu — z pauzą.",
    });
    expect(out.queued).toBe(true);
    expect(out.warnings).toEqual([
      "em dash in body: 1 (must be 0)",
      "em dash in category_tags: 1 (must be 0)",
    ]);
    expect(
      categoryWarnings(
        { name: "Rabaty", description: "Lepiej niż w GazTech." },
        { brand: { competitor_names_forbidden: ["GazTech"], banned_phrases: ["rabaty"] } },
      ),
    ).toEqual(['banned phrase: "rabaty"', 'forbidden competitor named: "GazTech"']);
  });

  it("a refused change shows as failed until a later change for it", async () => {
    const { siteId } = await setup();
    await saveCategory({ siteId, wpTermId: 7, name: "Porady2", slug: "porady-x" });
    const [cmd] = await leased(siteId);
    await ackCommand(siteId, {
      command_id: cmd.id,
      ok: false,
      error: { code: "duplicate_term_slug", message: "in use", retryable: false },
    });
    let screen = await categoriesScreen(siteId);
    expect(screen.failed).toMatchObject([
      { kind: "upsert_category", wpTermId: 7, error: "duplicate_term_slug" },
    ]);
    // Our copy of the categories is out of date: fetch them again.
    const syncs = await getDb()
      .select()
      .from(outboxCommands)
      .where(and(eq(outboxCommands.siteId, siteId), eq(outboxCommands.kind, "sync_request")));
    expect(syncs.map((c) => c.payload.reason)).toEqual(["category_failed"]);
    await saveCategory({ siteId, wpTermId: 7, name: "Porady2", slug: "porady-y" });
    screen = await categoriesScreen(siteId);
    expect(screen.failed).toEqual([]);
    expect(screen.pending).toHaveLength(1);
  });

  it("a failed create stops showing once the category exists (added in wp-admin)", async () => {
    const { siteId } = await setup();
    await saveCategory({ siteId, name: "Kominki" });
    const [cmd] = await leased(siteId);
    await ackCommand(siteId, {
      command_id: cmd.id,
      ok: false,
      error: { code: "term_exists", retryable: false },
    });
    expect((await categoriesScreen(siteId)).failed).toHaveLength(1);
    await applySyncPage(siteId, {
      part: "terms",
      items: [...WP, cat(11, "Kominki")],
      last: true,
      all_ids: { category: [...WP.map((c) => c.id), 11], post_tag: [] },
    });
    expect((await categoriesScreen(siteId)).failed).toEqual([]);
  });

  it("an unreadable answer fails the command", async () => {
    const { siteId } = await setup();
    await saveCategory({ siteId, name: "Nowa" });
    const [cmd] = await leased(siteId);
    expect(
      await ackCommand(siteId, { command_id: cmd.id, ok: true, result: { term: null } }),
    ).toEqual({ status: "failed" });
  });
});

describe("deleting a category", () => {
  it("queues delete_category; the answer removes it and moves counts and children", async () => {
    const { siteId, user } = await setup();
    await deleteCategory({ siteId, wpTermId: 5, userId: user.id });
    const [cmd] = await leased(siteId);
    expect(cmd).toMatchObject({ kind: "delete_category", payload: { wp_term_id: 5 } });
    expect((await categoriesScreen(siteId)).pending).toMatchObject([
      { kind: "delete_category", wpTermId: 5, name: "Porady" },
    ]);

    // WordPress: posts went to the default category, the child is top level.
    const after = [
      cat(1, "Bez kategorii", { slug: "bez-kategorii", default: true, count: 5 }),
      cat(6, "Pompy ciepła", { slug: "pompy-ciepla", parent: 0, count: 1 }),
      cat(7, "Aktualności", { slug: "aktualnosci" }),
    ];
    await ackCommand(siteId, {
      command_id: cmd.id,
      ok: true,
      result: { deleted: 5, categories: after },
    });
    const rows = await terms(siteId);
    expect(rows.find((r) => r.wpTermId === 5).removedAt).not.toBeNull();
    expect(rows.find((r) => r.wpTermId === 6).parentWpTermId).toBeNull();
    expect(rows.find((r) => r.wpTermId === 1).postCount).toBe(5);
    expect((await categoriesScreen(siteId)).categories.map((c) => c.wpTermId)).toEqual([7, 1, 6]);
  });

  it("refuses the default category", async () => {
    const { siteId } = await setup();
    await expect(deleteCategory({ siteId, wpTermId: 1 })).rejects.toMatchObject({
      code: "default_category",
    });
    await expect(deleteCategory({ siteId, wpTermId: 404 })).rejects.toMatchObject({
      code: "no_category",
    });
  });
});

describe("Tylko moje kategorie", () => {
  it("is off by default and saved with an audit entry", async () => {
    const { siteId, user } = await setup();
    const site = async () =>
      (await getDb().select().from(sites).where(eq(sites.id, siteId)))[0].onlyOwnCategories;
    expect(await site()).toBe(false);
    await setOnlyOwnCategories({ siteId, value: true, userId: user.id });
    expect(await site()).toBe(true);
    const [a] = await getDb()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "site.only_own_categories"));
    expect(a.data).toEqual({ value: true });
  });
});
