// "Zmień obraz" in the editor (M5 step 4d): Pixabay search and pick as
// jobs with the 24 h cache, uploads, the hourly limit, and saving the pick
// and its alt text with the editor.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { apiCalls, imageRequests, media } from "@/db/schema/index.js";
import {
  HOURLY_LIMIT,
  failImageRequest,
  imageRequestStatus,
  runImageRequest,
  startImagePick,
  startImageSearch,
  uploadImage,
} from "@/lib/articles/image-change.js";
import { getEditor, saveEditor } from "@/lib/articles/editor.js";
import { closeDb, getDb, resetDb } from "../helpers/db.js";
import { reviewArticle } from "../helpers/review.js";
import { fakePixabay, pixabayHit } from "../helpers/writer.js";

beforeEach(resetDb);
afterAll(closeDb);

const db = () => getDb();

function sender() {
  const jobs = [];
  return { jobs, send: async (name, data) => jobs.push({ name, data }) };
}

async function searched(ctx, px, query = "przegląd pieca") {
  const { send, jobs } = sender();
  const args = { siteId: ctx.site.id, articleId: ctx.article.id, userId: ctx.user.id };
  const started = await startImageSearch({ ...args, query }, { send });
  if (started.status === "queued") {
    await runImageRequest(jobs[0].data.requestId, { fetchImpl: px.fetchImpl });
  }
  return { args, started, jobs };
}

describe("search", () => {
  it("runs as a job, falls back to English, then answers from the cache", async () => {
    const ctx = await reviewArticle();
    const px = await fakePixabay((q, lang) =>
      lang === "pl" ? [] : [pixabayHit(1), pixabayHit(2)],
    );
    const { args, started, jobs } = await searched(ctx, px);
    expect(started.status).toBe("queued");
    expect(jobs[0].name).toBe("image-request");
    expect(px.searches()).toHaveLength(2);

    const status = await imageRequestStatus({ siteId: ctx.site.id, requestId: started.requestId });
    expect(status).toMatchObject({ status: "done", kind: "search" });
    expect(status.hits.map((h) => h.id)).toEqual([pixabayHit(1).id, pixabayHit(2).id]);
    expect(status.hits[0].previewUrl).toMatch(/_640\.jpg$/);

    const logged = await db().select().from(apiCalls).where(eq(apiCalls.provider, "pixabay"));
    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatchObject({ customerId: ctx.site.customerId, purpose: "image" });

    // The Polish answer had no hits, so a new search queues again (cached
    // answers are reused inside the job: no new call).
    const again = await startImageSearch({ ...args, query: "przegląd pieca" }, sender());
    expect(again.status).toBe("queued");
  });

  it("answers a cached Polish search at once", async () => {
    const ctx = await reviewArticle();
    const px = await fakePixabay(() => [pixabayHit(3)]);
    const { args } = await searched(ctx, px, "kocioł");
    const { send, jobs } = sender();
    const out = await startImageSearch({ ...args, query: " kocioł " }, { send });
    expect(out).toMatchObject({ status: "done" });
    expect(out.hits).toHaveLength(1);
    expect(jobs).toHaveLength(0);
    expect(px.searches()).toHaveLength(1);
  });

  it("refuses an empty query and more than the hourly limit", async () => {
    const ctx = await reviewArticle();
    const args = { siteId: ctx.site.id, articleId: ctx.article.id, userId: ctx.user.id };
    await expect(startImageSearch({ ...args, query: "  " }, sender())).rejects.toMatchObject({
      code: "empty_query",
    });
    await db()
      .insert(imageRequests)
      .values(
        Array.from({ length: HOURLY_LIMIT }, (_, i) => ({
          siteId: ctx.site.id,
          articleId: ctx.article.id,
          kind: "search",
          query: `q${i}`,
          lang: "pl",
          queryKey: `k${i}`,
        })),
      );
    await expect(startImageSearch({ ...args, query: "nowe" }, sender())).rejects.toMatchObject({
      code: "too_many",
    });
  });

  it("marks a request failed after the last retry", async () => {
    const ctx = await reviewArticle();
    const { send, jobs } = sender();
    const args = { siteId: ctx.site.id, articleId: ctx.article.id, userId: ctx.user.id };
    await startImageSearch({ ...args, query: "piec" }, { send });
    await failImageRequest(jobs[0].data.requestId, "http_500: Pixabay search failed");
    const status = await imageRequestStatus({
      siteId: ctx.site.id,
      requestId: jobs[0].data.requestId,
    });
    expect(status).toMatchObject({ status: "failed", error: "http_500" });
  });
});

describe("pick and save", () => {
  it("downloads the pick with the current alt text; the editor saves it", async () => {
    const ctx = await reviewArticle();
    const px = await fakePixabay(() => [pixabayHit(1), pixabayHit(2)]);
    const { args, started } = await searched(ctx, px);
    const pickArgs = { ...args, searchRequestId: started.requestId, pixabayId: pixabayHit(2).id };

    const { send, jobs } = sender();
    const queued = await startImagePick(pickArgs, { send });
    expect(queued.status).toBe("queued");
    await runImageRequest(jobs[0].data.requestId, { fetchImpl: px.fetchImpl });
    const done = await imageRequestStatus({ siteId: ctx.site.id, requestId: queued.requestId });
    expect(done.media).toMatchObject({ altText: "Piec gazowy", width: 1400 });
    expect(px.calls.some((u) => u.includes("l2_1280"))).toBe(true);

    // The same photo again: the stored file, no new download.
    const again = await startImagePick(pickArgs, sender());
    expect(again).toMatchObject({ status: "done", media: { id: done.media.id } });

    // Not on the article until the editor saves it.
    expect((await getEditor(ctx.site.id, ctx.article.id)).image).toBeNull();
    const out = await saveEditor({
      ...args,
      baseVersionId: ctx.version.id,
      fields: { featuredMediaId: done.media.id, imageAlt: "  Serwisant   przy piecu " },
    });
    expect(out.version.featuredMediaId).toBe(done.media.id);
    const editor = await getEditor(ctx.site.id, ctx.article.id);
    expect(editor.image).toMatchObject({ id: done.media.id, altText: "Serwisant przy piecu" });

    // Alt text alone: no new version.
    const alt = await saveEditor({
      ...args,
      baseVersionId: out.version.id,
      fields: { imageAlt: "Kocioł gazowy w kotłowni" },
    });
    expect(alt).toMatchObject({ altOnly: true, version: { id: out.version.id } });
    const [m] = await db().select().from(media).where(eq(media.id, done.media.id));
    expect(m.altText).toBe("Kocioł gazowy w kotłowni");
    await expect(
      saveEditor({ ...args, baseVersionId: out.version.id, fields: { imageAlt: " " } }),
    ).rejects.toMatchObject({ code: "empty_alt" });
  });

  it("refuses another article's image", async () => {
    const one = await reviewArticle();
    const other = await reviewArticle();
    const png = await sharp({
      create: { width: 800, height: 500, channels: 3, background: "#336699" },
    })
      .png()
      .toBuffer();
    const theirs = await uploadImage({
      siteId: other.site.id,
      articleId: other.article.id,
      data: png,
    });
    await expect(
      saveEditor({
        siteId: one.site.id,
        articleId: one.article.id,
        baseVersionId: one.version.id,
        userId: one.user.id,
        fields: { featuredMediaId: theirs.id },
      }),
    ).rejects.toMatchObject({ code: "bad_image" });
  });
});

describe("upload", () => {
  it("stores a real photo as WebP and refuses other files", async () => {
    const ctx = await reviewArticle();
    const args = { siteId: ctx.site.id, articleId: ctx.article.id };
    const png = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: "#aa3300" },
    })
      .png()
      .toBuffer();
    const out = await uploadImage({ ...args, data: png });
    expect(out).toMatchObject({ altText: "Piec gazowy", width: 1600, height: 800 });
    const [m] = await db().select().from(media).where(eq(media.id, out.id));
    expect(m).toMatchObject({ source: "upload", originalMime: "image/png" });
    expect(m.fileName).toBe("piec-gazowy.webp");

    await expect(uploadImage({ ...args, data: Buffer.from("not an image") })).rejects.toMatchObject(
      { code: "bad_image" },
    );
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
    await expect(uploadImage({ ...args, data: svg })).rejects.toMatchObject({ code: "bad_image" });
    await expect(
      uploadImage({ ...args, data: Buffer.alloc(10 * 1024 * 1024 + 1) }),
    ).rejects.toMatchObject({ code: "too_large" });
  });
});
