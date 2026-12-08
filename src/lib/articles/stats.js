// Article quality statistics for /admin (D70): which gate rules fail and how
// often, so the writer prompt can be improved. No article text is shown, and
// nothing here asks anyone to fix a single article: recovery is automatic.
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";

// lintArticle failure text → rule key (skills/content-writer/scripts/lint-article.mjs).
const RULES = [
  [/^em dash/, "em_dash"],
  [/^banned phrase/, "banned_phrase"],
  [/^forbidden competitor/, "forbidden_competitor"],
  [/^anchor over 3 words/, "anchor_length"],
  [/^generic anchor/, "generic_anchor"],
  [/^link not in sources/, "link_not_allowed"],
  [/^internal links:/, "internal_links"],
  [/^no link to any money page/, "money_page"],
  [/contains an H1/, "h1"],
  [/^TL;DR/, "tldr"],
  [/^reference list/, "reference_list"],
  [/tables \(max 1\)/, "tables"],
  [/^faq has/, "faq_count"],
  [/^faq question not found/, "faq_not_h2"],
  [/^H2 capsule ratio/, "capsule_ratio"],
  [/^word count/, "word_count"],
  [/^Three Kings/, "three_kings"],
  [/^meta_title/, "meta_title"],
  [/^meta_description/, "meta_description"],
  [/^slug/, "slug"],
  [/verse placeholder|Bible reference|verse not found/, "verses"],
  [/requires_manual_approval/, "manual_flag"],
];

/** The rule a gate failure belongs to, e.g. `three_kings`, `fact_no_source`. */
export function ruleOf(failure) {
  const s = String(failure ?? "");
  const fact = s.match(/^fact check (\w+)/);
  if (fact) return `fact_${fact[1]}`;
  for (const [re, key] of RULES) if (re.test(s)) return key;
  return "other";
}

/**
 * The last `days` days: how articles ended, and per rule how many checks
 * failed on it (`first`: the writer's first draft, `later`: after a retry or
 * repair) plus the mechanical fixes the app made.
 */
export async function qualityStats({ days = 30 } = {}, db = getDb()) {
  const since = sql`now() - make_interval(days => ${days})`;
  const outcomes = await db.execute(sql`
    SELECT status, count(*)::int AS n FROM articles
    WHERE created_at >= ${since} AND origin = 'app'
      AND status IN ('in_review', 'approved', 'publishing', 'published', 'failed',
                     'rejected_duplicate', 'researching', 'writing')
    GROUP BY status
  `);
  const swapped = await db.execute(sql`
    SELECT data->>'reason' AS reason, count(*)::int AS n FROM audit_log
    WHERE action = 'article.swapped_out' AND at >= ${since}
    GROUP BY 1
  `);
  const noImage = await db.execute(sql`
    SELECT data->>'reason' AS reason, count(*)::int AS n FROM audit_log
    WHERE action = 'article.no_image' AND at >= ${since}
    GROUP BY 1
  `);
  // The editor's "Zmień obraz" (step 4d): searches and picks by outcome.
  const imageRequests = await db.execute(sql`
    SELECT kind || '_' || status AS key, count(*)::int AS n FROM image_requests
    WHERE created_at >= ${since}
    GROUP BY 1
  `);
  const checks = await db.execute(sql`
    SELECT c.kind, c.failures, c.warnings, v.origin
    FROM article_checks c JOIN article_versions v ON v.id = c.article_version_id
    WHERE c.created_at >= ${since} AND v.origin IN ('ai_draft', 'ai_lint_retry')
  `);
  const rules = new Map();
  const fixes = new Map();
  for (const c of checks.rows) {
    const when = c.origin === "ai_draft" ? "first" : "later";
    for (const key of new Set((c.failures ?? []).map(ruleOf))) {
      const r = rules.get(key) ?? { rule: key, first: 0, later: 0 };
      r[when] += 1;
      rules.set(key, r);
    }
    for (const w of c.warnings ?? []) {
      const m = String(w).match(/^auto-fix (\w+)/);
      if (m) fixes.set(m[1], (fixes.get(m[1]) ?? 0) + 1);
    }
  }
  return {
    days,
    outcomes: Object.fromEntries(outcomes.rows.map((r) => [r.status, r.n])),
    swapped: Object.fromEntries(swapped.rows.map((r) => [r.reason, r.n])),
    noImage: Object.fromEntries(noImage.rows.map((r) => [r.reason, r.n])),
    imageRequests: Object.fromEntries(imageRequests.rows.map((r) => [r.key, r.n])),
    rules: [...rules.values()].sort((a, b) => b.first + b.later - (a.first + a.later)),
    fixes: Object.fromEntries(fixes),
  };
}

/**
 * Failed articles of the last `days` days, newest first (D131): site, topic,
 * why (the blocking failures of its last gate check), cost and what took its
 * date. Read-only: recovery stays automatic (D70).
 */
export async function failedArticles({ days = 30, limit = 50 } = {}, db = getDb()) {
  const { rows } = await db.execute(sql`
    SELECT a.id, a.status, a.failure_kind, a.failed_at, a.publish_at,
           s.name AS site_name, s.url AS site_url,
           coalesce(ci.customer_title, ci.job->>'suggested_title', ci.primary_keyword) AS title,
           ci.primary_keyword AS keyword,
           (SELECT c.kind FROM article_checks c
              JOIN article_versions v ON v.id = c.article_version_id
             WHERE v.article_id = a.id AND c.blocking
             ORDER BY c.created_at DESC LIMIT 1) AS check_kind,
           (SELECT c.failures FROM article_checks c
              JOIN article_versions v ON v.id = c.article_version_id
             WHERE v.article_id = a.id AND c.blocking
             ORDER BY c.created_at DESC LIMIT 1) AS failures,
           (SELECT coalesce(sum(k.cost_usd), 0) FROM api_calls k WHERE k.article_id = a.id) AS cost_usd,
           (SELECT coalesce(p.customer_title, p.job->>'suggested_title', p.primary_keyword)
              FROM audit_log l JOIN calendar_items p ON p.id = (l.data->>'written_instead')::uuid
             WHERE l.action = 'article.swapped_out' AND l.data->>'article' = a.id::text
             ORDER BY l.at DESC LIMIT 1) AS replaced_by
    FROM articles a
    JOIN sites s ON s.id = a.site_id
    LEFT JOIN calendar_items ci ON ci.id = a.calendar_item_id
    WHERE a.status IN ('failed', 'rejected_duplicate')
      AND coalesce(a.failed_at, a.updated_at) >= now() - make_interval(days => ${days})
    ORDER BY coalesce(a.failed_at, a.updated_at) DESC
    LIMIT ${limit}
  `);
  return rows.map((r) => ({
    ...r,
    failures: Array.isArray(r.failures) ? r.failures : [],
    cost_usd: Number(r.cost_usd ?? 0),
  }));
}
