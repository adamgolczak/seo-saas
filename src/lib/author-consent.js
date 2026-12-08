// Author consent (D145): an author with "Wymaga zgody autora na publikację"
// (`site_authors.consent_required`) must approve, through their own review
// link, every text credited to them before it publishes. The customer can't
// approve for them; they can only credit another author (editor). Applies
// while the plan has review links (Pro); without them nobody could consent.
import { and, desc, eq } from "drizzle-orm";
import { articleVersions, reviewComments, reviewLinks, siteAuthors } from "../db/schema/index.js";
import { planLimits } from "./limits.js";

/**
 * For `article` (an `articles` row) and one of its versions (default the
 * current one): `{ needed, given, refusal, author }`. `author` is the
 * credited `site_authors` row (or null); `given`: that author approved
 * exactly this version through their link; `refusal`: they said no to it
 * (`{ at, reason, commentId }`), else null.
 */
export async function authorConsent(db, article, versionId = article?.currentVersionId) {
  const none = { needed: false, given: false, refusal: null, author: null };
  if (!article || !versionId) return none;
  const [row] = await db
    .select({ author: siteAuthors })
    .from(articleVersions)
    .innerJoin(
      siteAuthors,
      and(
        eq(siteAuthors.siteId, article.siteId),
        eq(siteAuthors.wpUserId, articleVersions.authorWpUserId),
      ),
    )
    .where(eq(articleVersions.id, versionId));
  const author = row?.author ?? null;
  if (!author?.consentRequired) return { ...none, author };
  const { reviewLinks: allowed } = await planLimits(article.customerId, db);
  if (!allowed) return { ...none, author };
  const links = await db
    .select()
    .from(reviewLinks)
    .where(and(eq(reviewLinks.articleId, article.id), eq(reviewLinks.siteAuthorId, author.id)));
  const given = links.some((l) => l.approvedVersionId === versionId);
  const refused = given ? null : links.find((l) => l.refusedVersionId === versionId);
  let refusal = null;
  if (refused) {
    const [c] = await db
      .select({ id: reviewComments.id, body: reviewComments.body })
      .from(reviewComments)
      .where(and(eq(reviewComments.linkId, refused.id), eq(reviewComments.refusal, true)))
      .orderBy(desc(reviewComments.createdAt))
      .limit(1);
    refusal = { at: refused.refusedAt, reason: c?.body ?? "", commentId: c?.id ?? null };
  }
  return { needed: true, given, refusal, author };
}
