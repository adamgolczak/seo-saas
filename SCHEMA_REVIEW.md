# SCHEMA.md review

Review of `SCHEMA.md` against `PLAN.md`, the Decisions table in
`MILESTONES.md`, `SCHEMA_REVIEW_NOTES.md` and the three skills' input and
output JSON. Problems only, ranked by how expensive they are to fix later.

## Tier 1: expensive later (data lost, or a structural rewrite)

1. **`outbox_commands` doesn't record which version it pushes.** Scenario:
   upsert for v3 is queued, the customer saves v4, then the plugin acks the
   v3 command. The ack handler can only guess, so it sets
   `published_version_id` to v4 (wrong: v4 never reaches WordPress and no
   one notices) or leaves it at v2. Fix: add `article_version_id` to the
   command. On ack, set `published_version_id` to that value. Also put the
   rendered HTML hash in the payload.

2. **WordPress imports are converted to Markdown, which loses content.**
   Gutenberg block comments, shortcodes, embeds, galleries and columns don't
   survive conversion from HTML to Markdown. Scenario: the customer adds a
   gallery in WordPress. The app imports the post, the customer fixes a typo
   in the app, and the push from Markdown deletes the gallery. That breaks
   "never overwritten" (D23). Fix: add `body_format` (`markdown` | `html`) to
   `article_versions`, as note B11 asked. Keep HTML when the content can't
   round-trip, and have the editor edit HTML (or block app edits with a
   warning) for those versions.

3. **The exact input of the writer, fact check and summary calls is never
   stored.** `brief_runs.input` and `plan_runs.input` exist, but the article
   pipeline has no equivalent. The brief that is sent is rendered at call time
   from `brief_versions.content` plus the current `sites` columns (presets,
   guidelines, authors), so `brief_version_id` doesn't recreate it. You
   can't debug a bad article, re-run a fact check on the same input, or
   resubmit an expired Batch request. Fix: add an `article_runs` table
   (`article_id`, `kind`: write | lint_retry | revision | fact_check |
   summary, `input jsonb`, `output jsonb`, `api_call_id`, `status`). Link
   versions and checks to it.

4. **Two overlapping state machines: `calendar_items.status` and
   `articles.status`.** `writing`, `in_review` and `published` exist in both
   and will drift apart (for example, an article is `unpublished` but its
   calendar item still says `published`). `status = 'proposed'` and
   `topic_approval = 'pending'` also encode the same fact twice. Fix: the
   calendar item owns only planning states (`proposed`, `scheduled`,
   `skipped`, `handed_off`), and the article owns everything after writing
   starts. Fold `proposed` into `topic_approval`.

5. **`brief_customer_fields.json_path` granularity is undefined.** If a path
   points inside an array (`services.items[2].price`,
   `tone.say_dont_say[0]`), an AI refresh that reorders or adds items applies
   the customer's value to the wrong item. That breaks "customer values
   always win". Fix: only allow paths to whole field objects (F) from a
   fixed allow-list, checked in the merge function. An array is replaced as
   a whole.

6. **Category and tags are stored by name on `article_versions`.** If a
   category is renamed in WordPress, or two categories share a name under
   different parents, the next push creates a duplicate category. That is
   the tag and category bloat the plan wants to avoid. Fix: store
   `category_wp_term_id` and `tag_wp_term_ids bigint[]`. Keep names only for
   terms that don't exist yet.

## Tier 2: customer-facing damage until fixed (cheap columns, costly incidents)

7. **The publish gate passes when check rows are missing.** `article_checks`
   only records results. If the fact-check job hasn't run yet, or failed
   with no row, there is no `blocking = true` row, so "no blocking checks"
   is true and unchecked AI output can publish. Fix: add `gate_status`
   (`pending` | `passed` | `blocked`) to `article_versions`. Publishing
   requires `passed`, and AI versions need a passing lint row and a passing
   fact-check row.

8. **`articles.requires_manual_approval` is fixed when the article enters
   review.** If the church preset switches on after that (re-onboarding, or
   admin detection), the article still auto-publishes. Fix: at publish time,
   use the article flag OR the site's current effective manual flag. The
   auto-publish `UPDATE` must check both.

9. **Auto-publish can fire during a revision.** The customer requests a
   revision on day 2 of a 3-day window. The batch is slow, `approval_due_at`
   passes, and the old version publishes. Fix: creating a revision request
   clears `approval_due_at` (or adds a `revising` status). The auto-publish
   `UPDATE` also requires that no `revision_requests` row for the article is
   `queued` or `running`.

10. **AI results can overwrite newer customer or WordPress edits.**
    `revision_requests` has no `base_version_id`. A revision started from v3
    finishes after the customer saved v4 or a WordPress import created v4.
    The AI's v5 becomes current and the edit is silently lost. The same
    happens with the lint retry. Fix: add `base_version_id` to
    `revision_requests` (and to AI versions). Move
    `articles.current_version_id` only with a compare-and-set
    (`... WHERE current_version_id = $base`). Otherwise keep the AI version
    as a non-current draft and tell the customer.

11. **`expected_wp_modified_gmt` goes stale when it is set at enqueue.** Two
    pushes in a row: the second command has the modified time from before
    the first push. When the first ack changes WordPress's modified time, the
    plugin refuses the second push as "changed in WordPress". Fix: fill in
    the expected modified time and hash when the plugin leases the command,
    from the latest ack, not when the command is created.

12. **Outbox collapsing and lease expiry.**
    - The partial unique `(article_id, kind) WHERE status = 'pending'` lets
      a pending `upsert_post` and a later `unpublish_post` sit side by side,
      and an upsert queued after an unpublish republishes the post. Fix:
      make it unique on `(article_id) WHERE status = 'pending'` for post
      commands, so the newest desired state supersedes any kind.
    - When a lease expires, moving the row back to `pending` breaks the
      partial unique if a newer command is pending. Fix: leave expired rows
      as `leased` and pick up `pending OR (leased AND lease_expires_at <
      now())`. Mark them `superseded` if a newer command exists.

13. **The Polar webhook insert and the job enqueue are not atomic.** The
    process can crash after `INSERT ... ON CONFLICT DO NOTHING` and before
    the enqueue. Polar's retry then hits the unique key, gets 202, and the
    event is never applied: the customer paid but has no access. Fix: send
    the pg-boss job in the same transaction as the insert. If not possible,
    re-enqueue on conflict when `processed_at IS NULL` and run a sweeper over
    unprocessed rows.

14. **`sites.host` partial unique blocks legitimate sites and allows
    squatting.**
    - Anyone can create a site row for someone else's domain before
      connecting. That blocks the real owner.
    - Two WordPress installs on one host (`firma.pl` and `firma.pl/blog`,
      or multisite subdirectories) can't both be added.
    - A returning customer with a new account is blocked by their own old
      `keep_mode` site.

    Fix: key on the normalised `home_url` (host plus path) taken from the
    plugin at connect time. Make it unique only for connected,
    non-archived sites. A successful plugin connect proves control and
    archives or transfers the old row.

15. **`calendar_items.job_key` = planner `id` collides with old items.**
    `checkPlan` only checks ids against the `queue` input. If skipped or
    failed items aren't in `queue`, the planner can reuse an old id, and the
    insert hits `UNIQUE(site_id, job_key)`. The item is then silently
    dropped (`ON CONFLICT DO NOTHING`) or the run fails. Fix: use an
    app-generated `job_key`, and keep the planner's id as `planner_item_id`
    (or send every historical id to the planner).

16. **Gaps in the timed state machine.**
    - Nothing ties the approval window to the writing lead time. With
      `auto_after_days = 7` and a 4 to 5 day lead time, `approval_due_at` is
      later than `publish_at`, and it's undefined which one wins. Fix: work
      out `write_start_at` from `publish_at - auto_after_days - batch
      margin`, or limit `auto_after_days` with a CHECK.
    - A topic still `pending` at `write_start_at` has no rule (wait, skip,
      or move to the next free slot). A manual-approval article approved
      after its slot also has no rule.
    - Keep mode: the access check runs only "before any paid call".
      Publishing isn't a paid call, so already-approved articles keep
      publishing after cancellation (D5 says no new posts). Fix: the publish
      and outbox workers also check `customer_access`. Work out keep mode
      from the access view instead of storing it in `sites.status`, where it
      can disagree with the subscription.

17. **`api_calls` is written after the call.** If the worker dies
    mid-request (deploy, OOM), the provider still charges, but no row
    exists. Fix: insert the row with `outcome = 'pending'` before every call
    (not only for Batch requests) and update it afterwards. A sweeper flags
    old pending rows for reconciliation. Add `expired` and `canceled` to
    `outcome` for Batch results.

18. **The plan exists in two places, and plans map 1:1 to products.**
    `customers.plan_code` and the subscription's `polar_product_id` can
    disagree after an upgrade made in Polar. With `plans.polar_product_id
    UNIQUE`, a price change (a new Polar product or price) leaves existing
    subscribers mapped to no plan. Fix: work out the plan from the active
    subscription via a `plan_products(polar_product_id → plan_code)` table.
    Keep `customers.plan_code` only as an override for complimentary
    accounts.

## Tier 3: cheap to fix any time

19. **A calendar swap is blocked.** Partial unique indexes can't be
    `DEFERRABLE`, so swapping two items' `scheduled_publish_at` in one
    transaction fails on the first `UPDATE`. Fix: use a deferrable exclusion
    constraint with the same `WHERE`, or set one item to NULL during the
    swap.

20. **Result handlers can run twice.** If a Batch result poll or a pg-boss
    retry processes the same result twice, it creates two `ai_draft`
    versions or two plan attempts. Fix: add a partial `UNIQUE(api_call_id)`
    on `article_versions`, `plan_attempts` and `article_checks`.

21. **`version_no` race.** A customer save, a WordPress import and an AI
    result at the same moment compute the same `max + 1`, and one of them
    errors. Fix: lock the article (or brief) row, or keep a
    `next_version_no` counter on it.

22. **The brief optimistic lock refuses customer saves after background AI
    runs.** A finished AI run creates a newer version, so the customer's
    save is refused and what they typed is lost. Fix: customer saves write
    `brief_customer_fields` (per field, no conflict) and re-merge onto the
    latest version. Use the base-version check only between two customer
    saves.

23. **Alert and email dedupe holes.**
    - `incidents` partial unique `(site_id, kind)`: incidents without a site
      (`webhook_failed`) have `site_id` NULL, and NULLs never conflict, so
      duplicates get through. Fix: `UNIQUE NULLS NOT DISTINCT (customer_id,
      site_id, kind) WHERE status = 'open'`, and allow `customer_id` NULL
      for unmatched webhooks.
    - `email_log UNIQUE(customer_id, kind, period_key)` blocks the second
      recipient once members exist (D26). Add `user_id` to the key. Insert
      as `pending` before sending, and use the row ID as Resend's idempotency
      key if its docs support one.

24. **Tenant consistency.**
    - Denormalised `customer_id` and `site_id` columns (`articles`,
      `calendar_items`, `revision_requests`) can disagree with their parent.
      Fix: composite FKs such as `(calendar_item_id, site_id) →
      calendar_items(id, site_id)`.
    - The doc says every customer table has `customer_id` (B7), but
      `brief_versions`, `keywords`, `article_versions`, `media` and
      `outbox_commands` don't. Either add it or correct the claim and always
      scope through `sites`.
    - `wp_posts.article_id` and `articles.wp_post_id` store the same link in
      both directions. Keep one.

25. **User deletion is blocked.** `created_by`, `requested_by`,
    `approved_by`, `complimentary_set_by`, `connect_codes.created_by` and
    `audit_log.actor_user_id` reference `auth_users`. Deleting a user (an
    option in the GDPR section) fails under RESTRICT. Fix: `ON DELETE SET
    NULL` on these, `CASCADE` only on `customer_members`.

26. **`wp_change_reports` duplicates and echoes.**
    - `UNIQUE(site_id, wp_post_id, modified_gmt)` drops a second edit
      within the same second. Add `content_hash` to the key.
    - A report of our own push that arrives before its ack is imported as a
      fake `wordpress_import`. Fix: compare against the hash of in-flight
      commands too.

27. **Small gaps.**
    - No exchange-rate table for margin per customer (revenue in PLN, costs
      in USD).
    - `site_credentials` has no `enc_key_id` for rotating `SITE_SECRET_KEY`.
    - No `query_key` version: a change to `queryKey()` silently breaks
      dedup on stored keys.
    - No `CHECK` that `publish_days` is non-empty and within 1 to 7.
    - `past_due` cuts access immediately during Polar's payment retries;
      decide on a grace period.
    - `max_sites` is enforced only by a count, so two concurrent site
      creations can pass it: lock the customer row.
    - Double-clicking checkout can create two active subscriptions. Guard at
      checkout and alert on a second one.
    - `connect_codes` are single use, so a lost exchange response means
      starting the connection again. Consider an idempotent retry keyed by a
      plugin install ID.
    - A user can belong to several customers, but nothing records which
      customer a session acts for. Use `UNIQUE(user_id)` in v1 or add an
      active customer to the session.

## Coverage of `SCHEMA_REVIEW_NOTES.md`

Every item has a matching table or column. These are only partly covered:

- **A4** (one row per attempt): attempts that crash before logging are lost
  (item 17).
- **A6** (Polar webhooks): idempotent, but events can be lost between the
  insert and the enqueue (item 13).
- **B7** (`customer_id` on every customer table): not on many site-owned
  tables (item 24).
- **B11** (content format column): not added; conversion to Markdown loses
  content instead (item 2).
- **C12** (outbox): no version reference, a stale expected modified time,
  and collapsing only within one kind (items 1, 11, 12).
- **C19** (one open incident per site and kind): fails for incidents
  without a site (item 23).

The rest (A1 to A3, A5, B8 to B10, C13 to C18, C20, D21, D22) are covered.
