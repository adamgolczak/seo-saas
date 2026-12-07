// Churn signals for /admin (PLAN.md "Operations"): customers who may be
// about to leave, so Adam can look before they do. Only facts the app
// already has; each signal is a code with numbers, the text is in
// messages → Admin.churn.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";

const DAY = 24 * 60 * 60 * 1000;

export const CHURN_RULES = Object.freeze({
  inactiveDays: 14, // no login for this long
  onboardingDays: 3, // account this old without a connected site or profile
  reviewWaitDays: 7, // article waiting for the customer this long
  skippedTopics: 3, // topics skipped or rejected in 30 days
  complimentaryEndsDays: 7,
});

/** Signals for one customer row (see listChurnRows). Pure. */
export function churnSignals(r, now = new Date()) {
  const out = [];
  const daysSince = (d) => Math.floor((now - new Date(d)) / DAY);
  const age = daysSince(r.created_at);
  if (r.cancel_at_period_end) out.push({ code: "cancelling" });
  if (r.past_due) out.push({ code: "pastDue" });
  if (!r.has_access) out.push({ code: "noAccess" });
  if (r.complimentary_until) {
    const left = Math.ceil((new Date(r.complimentary_until) - now) / DAY);
    if (left >= 0 && left <= CHURN_RULES.complimentaryEndsDays && !r.has_subscription)
      out.push({ code: "complimentaryEnding", days: left });
  }
  // Last session activity; expired sessions may be gone, so "none" on an
  // older account counts as inactive too (days unknown).
  if (
    r.last_seen_at
      ? daysSince(r.last_seen_at) >= CHURN_RULES.inactiveDays
      : age >= CHURN_RULES.inactiveDays
  )
    out.push({ code: "inactive", days: r.last_seen_at ? daysSince(r.last_seen_at) : null });
  if (age >= CHURN_RULES.onboardingDays) {
    if (r.sites === 0) out.push({ code: "noSite" });
    else if (r.sites_with_profile < r.sites) out.push({ code: "noProfile" });
  }
  if (r.sites_offline > 0) out.push({ code: "siteOffline", count: r.sites_offline });
  if (r.review_waiting > 0) out.push({ code: "reviewWaiting", count: r.review_waiting });
  if (r.skipped_30d >= CHURN_RULES.skippedTopics)
    out.push({ code: "manySkipped", count: r.skipped_30d });
  if (
    r.revisions_allowed > 0 &&
    r.revisions_used >= 3 &&
    r.revisions_used / r.revisions_allowed >= 0.75
  )
    out.push({ code: "manyRevisions", used: r.revisions_used, allowed: r.revisions_allowed });
  return out;
}

/** The facts churnSignals() reads, one row per active customer. */
export async function listChurnRows(db = getDb()) {
  const { rows } = await db.execute(sql`
    SELECT c.id, c.name, c.created_at, c.complimentary_until, u.email AS owner_email,
           a.has_access, a.past_due,
           EXISTS (SELECT 1 FROM subscriptions s WHERE s.customer_id = c.id
                     AND s.status IN ('active', 'trialing') AND s.cancel_at_period_end)
             AS cancel_at_period_end,
           EXISTS (SELECT 1 FROM subscriptions s WHERE s.customer_id = c.id
                     AND s.status IN ('active', 'trialing')) AS has_subscription,
           (SELECT max(se.updated_at) FROM auth_sessions se
              JOIN customer_members cm ON cm.user_id = se.user_id
             WHERE cm.customer_id = c.id) AS last_seen_at,
           (SELECT count(*)::int FROM sites s WHERE s.customer_id = c.id AND s.archived_at IS NULL)
             AS sites,
           (SELECT count(*)::int FROM sites s WHERE s.customer_id = c.id AND s.archived_at IS NULL
               AND s.active_brief_version_id IS NOT NULL) AS sites_with_profile,
           (SELECT count(*)::int FROM sites s WHERE s.customer_id = c.id AND s.archived_at IS NULL
               AND s.connection_status IN ('stale', 'disconnected')) AS sites_offline,
           (SELECT count(*)::int FROM articles ar
             WHERE ar.customer_id = c.id AND ar.status = 'in_review'
               AND coalesce((SELECT max(e.at) FROM site_events e WHERE e.article_id = ar.id
                               AND e.code IN ('article_ready', 'revision_done')), ar.updated_at)
                   < now() - make_interval(days => ${CHURN_RULES.reviewWaitDays})) AS review_waiting,
           (SELECT count(*)::int FROM calendar_items ci
             WHERE ci.customer_id = c.id AND ci.status = 'skipped'
               AND ci.skip_reason IN ('skipped', 'rejected')
               AND ci.updated_at > now() - interval '30 days') AS skipped_30d,
           (SELECT coalesce(sum(q.used), 0)::int FROM revision_quota q JOIN sites s ON s.id = q.site_id
             WHERE s.customer_id = c.id
               AND q.period_month = date_trunc('month', now() AT TIME ZONE s.timezone)::date)
             AS revisions_used,
           (SELECT coalesce(sum(q.allowed), 0)::int FROM revision_quota q JOIN sites s ON s.id = q.site_id
             WHERE s.customer_id = c.id
               AND q.period_month = date_trunc('month', now() AT TIME ZONE s.timezone)::date)
             AS revisions_allowed
    FROM customers c
    JOIN customer_access a ON a.customer_id = c.id
    LEFT JOIN customer_members m ON m.customer_id = c.id AND m.role = 'owner'
    LEFT JOIN auth_users u ON u.id = m.user_id
    WHERE c.status = 'active'
  `);
  return rows;
}

/** Customers with at least one signal, most signals first. */
export async function churnReport({ now = new Date() } = {}, db = getDb()) {
  const rows = await listChurnRows(db);
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      ownerEmail: r.owner_email,
      signals: churnSignals(r, now),
    }))
    .filter((r) => r.signals.length)
    .sort((a, b) => b.signals.length - a.signals.length || a.name.localeCompare(b.name));
}
