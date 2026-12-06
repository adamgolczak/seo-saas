// The article editor against the database: saving only what changed,
// conflicts that keep both versions, the WordPress HTML lock (D29) and
// restoring an old version as the newest.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { articles, articleVersions, auditLog, wpTerms } from "@/db/schema/index.js";
import { getEditor, restoreVersion, saveEditor } from "@/lib/articles/editor.js";
import { saveCustomerVersion } from "@/lib/articles/review.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();
const reload = async (table, id) => (await db().select().from(table).where(eq(table.id, id)))[0];

async function withTerms(siteId) {
  await db()
    .insert(wpTerms)
    .values([
      { siteId, taxonomy: "category", wpTermId: 5, name: "Serwis", slug: "serwis" },
      { siteId, taxonomy: "post_tag", wpTermId: 8, name: "Gaz", slug: "gaz" },
      {
        siteId,
        taxonomy: "post_tag",
        wpTermId: 9,
        name: "Stary",
        slug: "stary",
        removedAt: new Date(),
      },
    ]);
}

describe("saveEditor", () => {
  it("saves the changed fields as a customer version with lint as warnings", async () => {
    const { site, user, article, version } = await reviewArticle();
    await withTerms(site.id);
    const body = `${version.bodyMarkdown}\n\nDodane zdanie od klienta.`;
    const out = await saveEditor({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      fields: {
        title: "  Przegląd pieca   krok po kroku ",
        metaDescription: "Za krótki opis.",
        bodyMarkdown: body,
        categoryWpTermId: 5,
        newTagNames: ["gaz", "Kominy"],
      },
      userId: user.id,
    });
    expect(out.version).toMatchObject({
      origin: "customer_edit",
      versionNo: 2,
      title: "Przegląd pieca krok po kroku",
      slug: version.slug,
      metaTitle: version.metaTitle,
      metaDescription: "Za krótki opis.",
      bodyMarkdown: body,
      categoryWpTermId: 5,
      newCategoryName: null,
      tagWpTermIds: [8],
      newTagNames: ["Kominy"],
      gateStatus: "passed",
    });
    expect(out.lint.failures.some((f) => f.startsWith("meta_description length"))).toBe(true);
    expect((await reload(articles, article.id)).currentVersionId).toBe(out.version.id);
    const [entry] = await db()
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "article.customer_edit"));
    expect(entry.data).toMatchObject({ reason: "editor", version: out.version.id });
  });

  it("does nothing when nothing changed, and refuses a removed tag", async () => {
    const { site, user, article, version } = await reviewArticle();
    await withTerms(site.id);
    const args = {
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      userId: user.id,
    };
    const same = await saveEditor({ ...args, fields: { title: version.title } });
    expect(same).toMatchObject({ unchanged: true });
    await expect(saveEditor({ ...args, fields: { tagWpTermIds: [9] } })).rejects.toMatchObject({
      code: "bad_term",
    });
    await expect(saveEditor({ ...args, fields: { title: "   " } })).rejects.toMatchObject({
      code: "empty_title",
    });
  });

  it("a conflict names the newer version; retrying on it keeps that version's other changes", async () => {
    const { site, user, article, version } = await reviewArticle();
    const args = { siteId: site.id, articleId: article.id, userId: user.id };
    // Something else saved a new title meanwhile (here: a [TK] fill-in elsewhere).
    const { version: other } = await saveCustomerVersion({
      ...args,
      baseVersionId: version.id,
      changes: { title: "Tytuł z innej karty" },
    });
    const fields = { metaTitle: "Nowy meta tytuł" };
    const err = await saveEditor({ ...args, baseVersionId: version.id, fields }).catch((e) => e);
    expect(err).toMatchObject({ code: "conflict", currentVersionId: other.id });

    const { version: v3 } = await saveEditor({ ...args, baseVersionId: other.id, fields });
    expect(v3).toMatchObject({ title: "Tytuł z innej karty", metaTitle: "Nowy meta tytuł" });
  });

  it("keeps a WordPress HTML body locked but saves the other fields (D29)", async () => {
    const { site, user, article, version } = await reviewArticle();
    await db()
      .update(articleVersions)
      .set({ bodyFormat: "html", bodyHtml: "<p>Galeria</p>" })
      .where(eq(articleVersions.id, version.id));
    const { version: v2 } = await saveEditor({
      siteId: site.id,
      articleId: article.id,
      baseVersionId: version.id,
      fields: { bodyMarkdown: "Nadpisane", slug: "Nowy adres" },
      userId: user.id,
    });
    expect(v2).toMatchObject({
      bodyFormat: "html",
      bodyHtml: "<p>Galeria</p>",
      slug: "nowy-adres",
    });
  });
});

describe("history", () => {
  it("lists versions and restores an old one as the newest", async () => {
    const { site, user, article, version } = await reviewArticle();
    const args = { siteId: site.id, articleId: article.id, userId: user.id };
    const { version: v2 } = await saveEditor({
      ...args,
      baseVersionId: version.id,
      fields: { title: "Zmieniony", bodyMarkdown: "Krótki tekst." },
    });

    const editor = await getEditor(site.id, article.id);
    expect(editor).toMatchObject({ current: true, editable: true });
    expect(editor.versions.map((v) => [v.versionNo, v.origin])).toEqual([
      [2, "customer_edit"],
      [1, "ai_draft"],
    ]);
    const old = await getEditor(site.id, article.id, { versionId: version.id });
    expect(old).toMatchObject({ current: false, editable: false });
    expect(old.version.id).toBe(version.id);

    const { version: v3 } = await restoreVersion({
      ...args,
      baseVersionId: v2.id,
      versionId: version.id,
    });
    expect(v3).toMatchObject({
      versionNo: 3,
      origin: "customer_edit",
      parentVersionId: v2.id,
      title: version.title,
      bodyMarkdown: version.bodyMarkdown,
    });
    await expect(
      restoreVersion({ ...args, baseVersionId: v2.id, versionId: version.id }),
    ).rejects.toMatchObject({ code: "conflict" });
  });

  it("hides AI versions that failed the gates and refuses to restore them (M5 review #1)", async () => {
    const { site, user, article, version } = await reviewArticle();
    const args = { siteId: site.id, articleId: article.id, userId: user.id };
    // v1 failed lint (blocked), v2 is the passed retry; a pending AI version too.
    await db()
      .update(articleVersions)
      .set({ gateStatus: "blocked" })
      .where(eq(articleVersions.id, version.id));
    const [v2] = await db()
      .insert(articleVersions)
      .values({
        articleId: article.id,
        versionNo: 2,
        origin: "ai_lint_retry",
        title: "Poprawiony",
        bodyMarkdown: "Tekst po poprawce.",
        gateStatus: "passed",
      })
      .returning();
    const [v3] = await db()
      .insert(articleVersions)
      .values({
        articleId: article.id,
        versionNo: 3,
        origin: "ai_revision",
        title: "Niesprawdzony",
        bodyMarkdown: "Tekst bez fact checku.",
        gateStatus: "pending",
      })
      .returning();
    await db().update(articles).set({ currentVersionId: v2.id }).where(eq(articles.id, article.id));

    const editor = await getEditor(site.id, article.id);
    expect(editor.versions.map((v) => v.versionNo)).toEqual([2]);
    for (const hidden of [version, v3]) {
      const opened = await getEditor(site.id, article.id, { versionId: hidden.id });
      expect(opened).toMatchObject({ current: true });
      expect(opened.version.id).toBe(v2.id);
      await expect(
        restoreVersion({ ...args, baseVersionId: v2.id, versionId: hidden.id }),
      ).rejects.toMatchObject({ code: "not_restorable" });
    }
    expect((await reload(articles, article.id)).currentVersionId).toBe(v2.id);
  });
});
