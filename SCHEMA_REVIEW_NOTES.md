# Schema review notes (before SCHEMA.md)

Review of the schema outline from D14 and the M1 table list, done 2026-12-01
before `SCHEMA.md` existed. Use this as a checklist when writing `SCHEMA.md`;
the Fable 5.2 review of the finished `SCHEMA.md` still happens afterwards.

Ranked by how expensive each problem is to fix later. Facts about Better Auth
and Polar are from memory: verify them in the current docs in M1.

## A. Data lost for good if not stored from day one

1. **Article identity and versions.** The outline has "articles with one row
   per version". Use a stable `articles` row (site, calendar item,
   `wp_post_id`, status, `current_version_id`, `approved_version_id`,
   `published_version_id`) plus `article_versions` (`article_id`,
   `version_no`, `origin`: ai_draft | ai_lint_retry | ai_revision |
   customer_edit | wordpress_import, `parent_version_id`, created by, model).
   Approvals and publishes reference the exact version.
2. **Per-article lint and fact-check inputs.** `lintArticle` needs `{brief,
   job, research, internalLinkTargets}` on every editor save (D22), and
   revisions reuse `research.sources`. Store per article: `brief_version_id`,
   the frozen job JSON, the research pack, customer sources (D18, up to 10,
   URL or text, source mode), internal link targets used. Lint and fact-check
   results per version.
3. **Calendar item provenance.** `origin` (planner | customer), the planner
   job frozen as returned, `job_key` = planner `id` with `UNIQUE(site_id,
   job_key)`, planning run id, customer title kept word for word (D17),
   customer-edited flags (D24: monthly planning never touches these), notes
   (D19), topic approval state (D20).
4. **Cost ledger (`api_calls`).**
   - Attribution stored on the row: customer, site, purpose (brief, seeds,
     keyword data, plan, serp, summary, write, revision, fact check, image,
     email...), and the article / plan run / brief run it served. Never derive
     it from pg-boss jobs (pg-boss deletes old jobs).
   - Units per class (input, output, cache write, cache read, etc.), the unit
     prices applied, raw usage JSON, requested and served model.
   - One row per attempt, including failures and retries, with attempt number
     and outcome.
   - Cost as `numeric` with high precision (or integer nano-USD) plus
     currency; DataForSEO's reported cost stored as returned.
   - Batch API: one row per request (`custom_id`), priced when the result
     arrives; a `provider_batches` table.
   - Provider request IDs for reconciliation with the consoles (M7 test).
5. **Planner runs.** `plan_runs` (site, mode seeds | plan | manual, seed,
   data market, status, accepted model) and attempts with `checkPlan`
   failures. D6 "log which model passed" and the planner's `seeds_researched`
   input need it.
6. **Polar webhook events.** Table with a unique webhook ID (idempotency key)
   and the raw payload, processed by a pg-boss job. Missing from the M1 list,
   but "replay a webhook, nothing duplicates" is an M1 test. Also handle
   out-of-order events (store Polar's modified time on subscriptions).

## B. Structural

7. **`accounts` clashes with Better Auth**, which has its own `account` table
   (login methods). Name ours `customers` (or `workspaces`), `customer_id` on
   every customer table. Decide one or several users per customer. Match
   foreign key types to Better Auth's user ID type.
8. **Safety gates live in AI-generated brief JSON.** `industry.preset_flags`
   (force manual approval, verse placeholders), `publishing.approval` and
   topic approval (D20) can be flipped by an AI regeneration or a customer
   edit. Make them site columns set by the app: AI detection can switch them
   on, never off; only admin switches them off.
9. **"Customer values always win" trusts AI-written `source` labels.** Keep
   customer overrides in an app-owned record the AI never writes (e.g.
   `brief_customer_fields(site_id, json_path, value, set_by, set_at)`),
   applied last on every merge. Guidelines (D19) and authors in their own
   tables (`site_authors`, unique default author per site), rendered into the
   brief JSON when calling the skills.
10. **Verse placeholders.** Keep the editable body with `{{verse:…}}`
    placeholders separate from the rendered body (verses and credit line
    filled in at push). Otherwise WordPress round trips fail the verse lint
    ("plain-text Bible reference") and duplicate the credit line.
11. **WordPress imports are HTML (D23), versions assume Markdown.** Add a
    content format column (or both bodies) and decide how the editor opens
    an HTML version.

## C. Late constraints, with customer-facing damage meanwhile

12. **Outbox.** Unique command ID, lease and ack, ordering per site,
    superseded updates collapsed. `UNIQUE(site_id, wp_post_id)`; the plugin
    looks posts up by the app's article ID (post meta) so a lost ack never
    creates a second post. The ack returns WordPress's modified time and a
    content hash (baseline to tell our pushes from WordPress edits, D23).
    Update commands carry an expected modified time so the plugin refuses to
    overwrite a post changed in WordPress.
13. **Optimistic locking.** `base_version_id` on new versions;
    `UNIQUE(site_id, version_no)` on brief versions, `UNIQUE(article_id,
    version_no)` on article versions.
14. **Active brief vs latest draft.** `sites.active_brief_version_id` (what
    jobs read), separate from unapproved drafts.
15. **Revision quota (D8) races.** Per site per month counter or ledger with
    a database constraint; at most one revision in progress per article
    (partial unique index).
16. **Connect codes and nonces.** `connect_codes` (hash, expires in 10 min,
    `used_at`, single use) and `request_nonces` (`UNIQUE(site_id, nonce)`,
    pruned by time).
17. **Deletion and GDPR.** Anonymise customers instead of deleting; cost
    ledger foreign keys `ON DELETE RESTRICT`; never cascade-delete published
    versions. Store only needed fields for synced WordPress users.
18. **Timed transitions.** Status plus due-time columns (approval window end,
    writing start about 4 to 5 days before, publish time as `timestamptz`
    computed from site days/hour/time zone, D9) with indexes for due-work
    scans; transitions as conditional updates. Text plus CHECK instead of
    Postgres enums.
19. **Duplicate alerts and emails on retries.** One open incident per site
    and kind (partial unique index); email log unique per customer, kind and
    period.
20. **Calls that serve no customer.** `customer_id` nullable with a cost
    scope (customer | shared | internal) and a CHECK tying them together.

## D. Cheap to add later

21. Still missing:
    - synced pages and tags (planner `site_pages`, internal link targets)
    - media (Pixabay or upload, WebP file, alt text, WordPress media ID)
    - fact-check results and red flags (D7)
    - indexing checks (D10), using the real WordPress permalink and slug
    - plugin releases (D3), plugin version per site
    - keep mode after cancellation (D5), reconnect with a new secret
    - `complimentary_until` on customers (D21)
    - Polar orders (amounts, fees, currency) for margin per customer
    - Bible translations, 66 book abbreviations (D12), verses keyed by
      translation, book, chapter, verse
    - data market on keyword rows (D11), `query_key` from `checkPlan`
    - plan limits as data (D16), sites one-to-many per customer
    - publishing days, hour and time zone per site (D9)
22. Indexes for the cost dashboard, e.g. `(customer_id, occurred_at)`,
    `(site_id, occurred_at)`.
