// Admin test post (M2): proves the whole publish path before the article
// pipeline exists: author, category, tags, featured image (WebP), SEO meta
// for Yoast / Rank Math and JSON-LD. One test post per site (ref "test:<site>").
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { createTranslator } from "next-intl";
import { getDb } from "../../db/index.js";
import { auditLog, outboxCommands, wpUsers } from "../../db/schema/index.js";
import { buildPostSchema } from "../jsonld.js";
import { storeImage } from "../media.js";
import messages from "../../../messages/pl.json" with { type: "json" };
import { enqueueCommand } from "./outbox.js";
import { requestWakeup } from "./nudge.js";

const t = createTranslator({ locale: "pl", messages, namespace: "TestPost" });

export const testRef = (siteId) => `test:${siteId}`;

const escapeXml = (s) =>
  String(s).replace(
    /[<>&"']/g,
    (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c],
  );

function testImageSvg(label) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
      <rect width="100%" height="100%" fill="#1f5f55"/>
      <circle cx="1040" cy="120" r="220" fill="#2f8f7f"/>
      <text x="80" y="330" font-size="64" font-family="sans-serif" fill="#ffffff">${escapeXml(label)}</text>
    </svg>`,
  );
}

async function pickAuthor(db, siteId) {
  const users = await db
    .select()
    .from(wpUsers)
    .where(and(eq(wpUsers.siteId, siteId), isNull(wpUsers.removedAt)))
    .orderBy(asc(wpUsers.wpUserId));
  const rank = (u) =>
    u.roles.includes("author")
      ? 0
      : u.roles.includes("editor")
        ? 1
        : u.roles.includes("administrator")
          ? 2
          : 3;
  return users.sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

async function lastTestPayload(db, siteId) {
  const [row] = await db
    .select({ payload: outboxCommands.payload })
    .from(outboxCommands)
    .where(
      and(
        eq(outboxCommands.siteId, siteId),
        eq(outboxCommands.kind, "upsert_post"),
        sql`${outboxCommands.payload}->>'ref' = ${testRef(siteId)}`,
      ),
    )
    .orderBy(desc(outboxCommands.seq))
    .limit(1);
  return row?.payload ?? null;
}

/** Build the upsert payload. `updated` changes title and body (update test). */
export async function buildTestPostPayload(site, { updated = false } = {}, db = getDb()) {
  const author = await pickAuthor(db, site.id);
  // Reuse the image already sent (the plugin finds it by media ID), so
  // repeated tests don't fill the media library.
  const previous = await lastTestPayload(db, site.id);
  let mediaId = previous?.featured_image?.media_id;
  let image = previous?.featured_image ?? null;
  if (!mediaId) {
    const row = await storeImage(
      testImageSvg(t("imageLabel")),
      { siteId: site.id, source: "upload", fileName: t("imageFileName"), altText: t("imageAlt") },
      db,
    );
    mediaId = row.id;
    image = {
      media_id: row.id,
      sha256: row.sha256,
      file_name: row.fileName,
      alt: row.altText,
      title: t("imageAlt"),
      mime: "image/webp",
    };
  }
  const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
  const title = updated ? t("titleUpdated", { stamp }) : t("title");
  const description = t("metaDescription");
  const faq = [
    { question: t("faq1q"), answer: t("faq1a") },
    { question: t("faq2q"), answer: t("faq2a") },
  ];
  const paragraphs = [
    `<p>${t("intro")}</p>`,
    `<h2>${t("h2a")}</h2>`,
    `<p>${t("pA")}</p>`,
    `<ul><li>${t("li1")}</li><li>${t("li2")}</li><li>${t("li3")}</li></ul>`,
    `<h2>${t("h2b")}</h2>`,
    `<p>${t("pB")}</p>`,
    ...(updated ? [`<p><strong>${t("updatedNote", { stamp })}</strong></p>`] : []),
    `<h2>${t("faqHeading")}</h2>`,
    ...faq.flatMap((f) => [`<h3>${f.question}</h3>`, `<p>${f.answer}</p>`]),
  ];
  return {
    ref: testRef(site.id),
    post: {
      title,
      slug: t("slug"),
      content: paragraphs.join("\n"),
      excerpt: t("excerpt"),
      status: "publish",
      author: author?.wpUserId ?? null,
    },
    terms: {
      category: { name: t("category"), slug: t("categorySlug") },
      tags: [
        { name: t("tag1"), slug: t("tag1Slug") },
        { name: t("tag2"), slug: t("tag2Slug") },
      ],
    },
    featured_image: image,
    seo: { title: t("seoTitle"), description, focus_keyword: t("focusKeyword") },
    schema: buildPostSchema({
      post: { title, description, language: "pl-PL", keywords: [t("focusKeyword")] },
      author: author
        ? { name: author.displayName, jobTitle: t("authorJob"), knowsAbout: [t("authorKnows")] }
        : null,
      faq,
    }),
  };
}

/**
 * Queue a test post command and nudge the site.
 * `action`: "publish" | "update" | "unpublish".
 */
export async function queueTestPost({ site, action, adminUserId }, db = getDb()) {
  const payload =
    action === "unpublish"
      ? { ref: testRef(site.id) }
      : await buildTestPostPayload(site, { updated: action === "update" }, db);
  const kind = action === "unpublish" ? "unpublish_post" : "upsert_post";
  const cmd = await db.transaction(async (tx) => {
    const row = await enqueueCommand(tx, { siteId: site.id, kind, payload });
    await tx.insert(auditLog).values({
      actorKind: "admin",
      actorUserId: adminUserId,
      customerId: site.customerId,
      siteId: site.id,
      action: `site.test_post_${action}`,
      data: { command_id: row.id },
    });
    return row;
  });
  await requestWakeup(site.id, "test_post");
  return cmd;
}
