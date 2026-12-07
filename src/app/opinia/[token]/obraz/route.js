// The featured image of the article behind an open review link (D108).
import { headers } from "next/headers";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/index.js";
import { articleVersions } from "@/db/schema/index.js";
import { findReviewLink } from "@/lib/review-links.js";
import { readSiteImage } from "@/lib/media.js";
import { clientIp, hit, REVIEW_PAGE_LIMIT } from "@/lib/rate-limit.js";

const notFound = () => new Response(null, { status: 404 });

export async function GET(_req, { params }) {
  const { token } = await params;
  if (!hit(`review-page:${clientIp(await headers())}`, REVIEW_PAGE_LIMIT)) {
    return new Response(null, { status: 429 });
  }
  const found = await findReviewLink(token);
  if (!found || found.state !== "open" || !found.article.currentVersionId) return notFound();
  const [v] = await getDb()
    .select({ mediaId: articleVersions.featuredMediaId })
    .from(articleVersions)
    .where(eq(articleVersions.id, found.article.currentVersionId));
  if (!v?.mediaId) return notFound();
  const file = await readSiteImage(found.site.id, v.mediaId);
  if (!file) return notFound();
  return new Response(file.data, {
    headers: {
      "content-type": "image/webp",
      "cache-control": "private, max-age=3600",
      "referrer-policy": "no-referrer",
      "x-robots-tag": "noindex",
    },
  });
}
