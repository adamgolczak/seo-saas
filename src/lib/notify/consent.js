// Author consent links (D145), run by the `notify` sweep: an article whose
// credited author must consent gets that author's review link by e-mail as
// soon as its text is ready, without anyone in the account sending it; a
// reminder (a fresh link) goes 2 days after the last send while the consent
// is still missing, at most CONSENT_MAX_SENDS sends per link. After the
// author refuses a version no reminders go; a new version after a refusal
// gets them a new link at once.
import { eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { articles } from "../../db/schema/index.js";
import { authorConsent } from "../author-consent.js";
import { sendReviewLink } from "../review-links.js";
import { logger } from "../logger.js";
import { sendJob } from "../../jobs/producer.js";

export const CONSENT_REMIND_AFTER_MS = 48 * 60 * 60 * 1000;
export const CONSENT_MAX_SENDS = 3;

/** Send or renew due consent links. Returns how many links went out. */
export async function sendConsentLinks({ db = getDb(), now = new Date(), send = sendJob } = {}) {
  const { rows } = await db.execute(sql`
    SELECT a.id, a.site_id, sa.id AS author_id, v.id AS version_id, v.created_at AS version_at,
           l.id AS link_id, l.last_sent_at, l.sent_count, l.refused_version_id
    FROM articles a
    JOIN sites s ON s.id = a.site_id AND s.archived_at IS NULL
    JOIN article_versions v ON v.id = a.current_version_id
    JOIN site_authors sa ON sa.site_id = a.site_id AND sa.wp_user_id = v.author_wp_user_id
      AND sa.consent_required AND sa.active AND sa.review_email IS NOT NULL
    LEFT JOIN review_links l ON l.article_id = a.id AND l.site_author_id = sa.id
      AND l.revoked_at IS NULL AND l.expires_at > ${now}
    WHERE a.status IN ('in_review', 'approved') AND v.gate_status = 'passed'
      AND NOT EXISTS (
        SELECT 1 FROM revision_requests r
        WHERE r.article_id = a.id AND r.status IN ('queued', 'running')
      )
  `);
  let sent = 0;
  for (const row of rows) {
    if (row.link_id) {
      const last = row.last_sent_at ? new Date(row.last_sent_at).getTime() : 0;
      if (row.refused_version_id) {
        // Refused this text: wait for a new one. A new text: tell them once.
        if (row.refused_version_id === row.version_id) continue;
        if (last >= new Date(row.version_at).getTime()) continue;
      } else {
        if (row.sent_count >= CONSENT_MAX_SENDS) continue;
        if (now.getTime() - last < CONSENT_REMIND_AFTER_MS) continue;
      }
    }
    const [article] = await db.select().from(articles).where(eq(articles.id, row.id));
    const consent = await authorConsent(db, article);
    if (!consent.needed || consent.given || consent.author?.id !== row.author_id) continue;
    try {
      await sendReviewLink(
        { siteId: row.site_id, articleId: row.id, authorId: row.author_id, system: true },
        { now, db, send },
      );
      sent += 1;
    } catch (err) {
      // e.g. the account's daily link cap; the next sweep tries again.
      logger.warn("consent link not sent", { article: row.id, code: err.code ?? err.message });
    }
  }
  return sent;
}
