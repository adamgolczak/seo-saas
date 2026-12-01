# Database schema

Proposal for milestone 1 (D14). Covers every milestone so the hard-to-change
parts are right from the start; tables for later milestones are created in
M1 too (cheap now, a migration with data later).

Numbers in brackets like **[A1]** point to items in `SCHEMA_REVIEW_NOTES.md`.

## Conventions

- Postgres 18. Our tables live in schema `public`; pg-boss keeps its own
  schema (`pgboss`). Drizzle owns migrations (`drizzle-kit generate`, SQL
  files committed).
- Primary keys: `uuid DEFAULT uuidv7()` (built into Postgres 18; time-ordered,
  so indexes stay compact). Better Auth tables keep Better Auth's default
  `text` IDs, so every foreign key to a user is `text` **[B7]**.
- Times: `timestamptz`, stored in UTC. Site-local times (publishing hour) are
  computed with the site's `timezone` and stored as `timestamptz`.
- Status columns: `text` with a `CHECK (status IN (...))`, never Postgres
  enums (adding a value to an enum is awkward in migrations) **[C18]**.
- Money we are paid (Polar): `integer` minor units (grosze/cents) plus
  `currency` (`char(3)`, lowercase as Polar sends it).
- Money we spend (API costs): `numeric(20,10)` in USD. One Haiku token is
  about $0.0000001, so cents or micro-dollars would round to zero.
- Raw provider data is kept in `jsonb` next to the columns we query, so
  nothing is lost if we later need a field we didn't extract.
- Deletes: nothing that carries costs, payments or published content is ever
  deleted by cascade. Foreign keys to `customers`, `sites` and `articles`
  from those tables are `ON DELETE RESTRICT`. Customers are anonymised, not
  deleted **[C17]**.
- "AI writes, app decides": anything that controls safety (approval,
  presets) is an app-owned column, never read back from AI JSON **[B8]**.
- Timed work (write start, approval window, publish time) is a status plus a
  due-time column with an index; workers pick due rows with
  `UPDATE ... WHERE status = 'x' AND due_at <= now() ... RETURNING`, so two
  workers can't both act on one row **[C18]**.

---

## 1. Auth (Better Auth, M1)

Better Auth creates and owns these tables (generated with its CLI, then
committed as a Drizzle migration). We rename them with `modelName` because
`user` is a reserved word in Postgres and to keep them apart from our tables
**[B7]**.

| Table | Better Auth model | Notes |
| --- | --- | --- |
| `auth_users` | `user` | `id text`, `name`, `email` (unique), `email_verified`, `image`, timestamps. Admin plugin adds `role` (`'admin'` for Adam, else `'user'`), `banned`, `ban_reason`, `ban_expires` |
| `auth_sessions` | `session` | Admin plugin adds `impersonated_by` (support: "see what the customer sees") |
| `auth_accounts` | `account` | Login methods (password hash lives here). Not our billing "account" |
| `auth_verifications` | `verification` | Email verification, password reset and magic-link tokens |

Admin = `auth_users.role = 'admin'`, set by a one-off script for Adam, never
from the UI.

## 2. Customers and billing (M1)

### `customers`
The paying business. Every customer-owned table has `customer_id` **[B7]**.

- `id`, `name` (business name for invoices and the UI)
- `plan_code` → `plans.code`, default `'starter'`
- `polar_customer_id text UNIQUE NULL`: set from the first webhook. Our
  `customers.id` is sent to Polar as the customer's `external_id`, so
  webhooks map back without trusting email addresses
- `complimentary_until timestamptz NULL`, `complimentary_note text`,
  `complimentary_set_by text → auth_users` (D21). Counts as active while in
  the future; costs are still logged
- `locale text DEFAULT 'pl'` (emails, UI; English later)
- `status`: `active` | `anonymised`; `anonymised_at` **[C17]**
- `created_at`, `updated_at`

**Access rule** (one SQL view `customer_access`, used by the access gate and
by workers before any paid call): access if `complimentary_until > now()`
or a subscription with status `active` or `trialing`, or `canceled` but
`cancel_at_period_end` with `current_period_end > now()` (paid until the end
of the period). Otherwise the customer's sites go to keep mode (D5).

### `customer_members`
Links logins to a customer (D26).

- `customer_id`, `user_id text → auth_users`, `role`: `owner` | `member`
- `UNIQUE(customer_id, user_id)`; partial unique: one `owner` per customer
- V1 UI: one owner per customer, no invitations yet.

### `plans`
Plan limits as data, not code (D16) **[D21]**.

- `code text PK` (`'starter'`), `name`, `active`
- `articles_per_month` (8), `revisions_per_site_month` (8, D8), `max_sites` (1)
- `polar_product_id text UNIQUE`, `price_amount` (10000), `currency` (`pln`)

### `subscriptions`
Mirror of Polar subscriptions, one row per Polar subscription.

- `id`, `customer_id → customers RESTRICT`, `plan_code`
- `polar_subscription_id text UNIQUE`, `polar_customer_id`, `polar_product_id`
- `status`: Polar's values (`incomplete`, `incomplete_expired`, `trialing`,
  `active`, `past_due`, `canceled`, `unpaid`; list re-checked against the API
  docs when building)
- `amount`, `currency`, `current_period_start`, `current_period_end`,
  `cancel_at_period_end`, `canceled_at`, `started_at`, `ends_at`, `ended_at`
- `polar_modified_at timestamptz`: **out-of-order guard [A6]**. An event only
  updates the row if its `modified_at` is newer:
  `UPDATE ... WHERE polar_modified_at IS NULL OR polar_modified_at <= $new`
- `raw jsonb` (latest object), `created_at`, `updated_at`
- Index `(customer_id, status)`

### `polar_orders`
Each payment, for margin per customer (revenue minus `api_calls`) **[D21]**.

- `polar_order_id text UNIQUE`, `customer_id`, `subscription_id NULL`
- `status`, `billing_reason`, `currency`, `subtotal_amount`,
  `discount_amount`, `net_amount`, `tax_amount`, `total_amount`,
  `refunded_amount`, `platform_fee_amount NULL` (if Polar exposes it on the
  order; otherwise filled in M7 from Polar's transactions data)
- `paid_at`, `polar_modified_at`, `raw jsonb`

### `polar_webhook_events`
Idempotency and audit for webhooks **[A6]**.

- `id`, `webhook_id text UNIQUE` (Standard Webhooks `webhook-id` header;
  Polar's docs say dedupe on this, never on `data.id`)
- `event_type`, `object_id` (the `data.id`), `payload jsonb`
- `received_at`, `processed_at`, `failed_at`, `attempts`, `last_error`

Flow: the route verifies the signature, `INSERT ... ON CONFLICT (webhook_id)
DO NOTHING`, enqueues a pg-boss job (singleton key = `webhook_id`), returns
202. The job applies the event with the `polar_modified_at` guard. A replayed
webhook hits the unique key and changes nothing.

## 3. Sites and the WordPress connection (M2)

### `sites`
- `id`, `customer_id → customers RESTRICT`
- `url`, `host text` (normalised, lower case, no `www.`), partial unique
  `(host) WHERE status <> 'archived'`: one live site per domain across all
  customers
- `name`, `language` (`pl`)
- `status`: `onboarding` | `active` | `paused` | `keep_mode` | `archived`
  (`keep_mode` = D5 after cancellation)
- `connection_status`: `pending` | `connected` | `stale` | `disconnected`
- `last_checkin_at`, `plugin_version`, `wp_version`, `php_version`,
  `seo_plugin` (`yoast` | `rank_math` | `none`)
- `active_brief_version_id → brief_versions NULL`: the brief jobs read
  **[C14]**
- **Presets, app-owned [B8]:** `industry_code`, and booleans
  `preset_force_manual_approval`, `preset_verse_placeholders`,
  `preset_doctrinal_check`, `preset_no_medical_advice`,
  `preset_no_individual_advice`, `preset_allergen_caution`,
  `preset_local_seo`, plus `bible_translation_code → bible_translations NULL`.
  AI detection can only switch a flag **on**; only an admin action can switch
  it off (enforced in the one function that writes them, every change logged
  in `audit_log`). When a skill is called, these columns are rendered into
  `brief.industry.preset_flags`, overriding whatever the AI wrote, so
  `lintArticle` and the writer see the app's values.
- **Approval:** `approval_mode` (`auto_after_days` | `always_manual`),
  `auto_after_days smallint DEFAULT 3`, `topic_approval_required boolean`
  (D20). Effective values are computed: manual if `approval_mode =
  'always_manual'` or `preset_force_manual_approval`; topic approval if the
  setting or a preset requires it.
- **Schedule (D9):** `publish_days smallint[] DEFAULT '{2,4}'` (ISO weekday,
  Tue + Thu), `publish_time time DEFAULT '09:00'`, `timezone text DEFAULT
  'Europe/Warsaw'`
- `guidelines text NULL`, `guidelines_updated_at`, `guidelines_updated_by`
  (D19, customer-only, never AI-filled; rendered into the brief JSON for the
  skills) **[B9]**
- `planner_settings jsonb` (`max_new_items`, `min_volume`, `max_kd`;
  defaults 4, 20, 35)
- `created_at`, `updated_at`, `archived_at`

### `site_credentials`
- `id`, `site_id → sites`, `secret_version int`, `secret_ciphertext bytea`
  (HMAC secret encrypted with AES-256-GCM, key from env
  `SITE_SECRET_KEY`; HMAC needs the plain secret, so it can't be hashed)
- `created_at`, `revoked_at`
- Partial unique `(site_id) WHERE revoked_at IS NULL`: one live secret per
  site. Reconnect (D5) creates a new version and revokes the old one.

### `connect_codes` [C16]
- `id`, `code_hash bytea UNIQUE` (SHA-256 of the one-time code; the code
  itself is never stored), `customer_id`, `site_id`, `created_by text →
  auth_users`, `site_url`
- `expires_at` (created + 10 min), `used_at NULL`
- Exchange: `UPDATE ... SET used_at = now() WHERE code_hash = $1 AND used_at
  IS NULL AND expires_at > now() RETURNING ...` (single use, race-free)

### `request_nonces` [C16]
- `site_id`, `nonce text`, `direction` (`plugin_to_app` | `app_to_plugin`),
  `received_at`
- `PRIMARY KEY (site_id, nonce)`; a pg-boss cron job deletes rows older than
  the timestamp window (plus margin)

### Synced WordPress data
Only the fields we use; no email addresses of WordPress users **[C17]**.

- `wp_users`: `site_id`, `wp_user_id bigint`, `display_name`, `roles
  text[]`, `bio`, `profile_url`, `removed_at`; `UNIQUE(site_id, wp_user_id)`
- `wp_terms`: `site_id`, `taxonomy` (`category` | `post_tag`),
  `wp_term_id`, `name`, `slug`, `parent_wp_term_id`, `post_count`;
  `UNIQUE(site_id, taxonomy, wp_term_id)`
- `wp_posts`: posts **and pages** **[D21]**: `site_id`, `wp_post_id`,
  `post_type` (`post` | `page`), `wp_status`, `title`, `permalink`, `slug`,
  `modified_gmt`, `content_hash`, `article_id → articles NULL` (if it's ours),
  `last_synced_at`; `UNIQUE(site_id, wp_post_id)`. Feeds the planner's
  `site_pages`, the writer's `internal_link_targets`,
  `topics.already_covered` and the duplicate check.

### `site_authors` [B9]
App-owned author settings (customer edits win; the brief's `authors` array
is rendered from this table).

- `id`, `site_id`, `wp_user_id` (→ `wp_users` on `(site_id, wp_user_id)`)
- `name`, `role_text`, `expertise text[]`, `style_notes`
- `expertise_source`, `style_source`: `ai` | `customer` (AI suggestions
  only fill fields still at `ai`)
- `is_default boolean`; partial unique `(site_id) WHERE is_default`
- `active boolean`; `UNIQUE(site_id, wp_user_id)`

### `plugin_releases` (D3) [D21]
- `version text PK`, `zip_path`, `sha256`, `min_wp`, `min_php`,
  `changelog`, `released_at`, `is_current boolean` (partial unique: one current)

## 4. Site brief (M3)

### `brief_runs`
One AI run of `site-brief-builder`.

- `id`, `site_id`, `request` (`full` | `field:<path>`), `status`
  (`queued` | `crawling` | `running` | `done` | `failed`)
- `input jsonb` (crawled pages, `wp_users`, existing brief, answers: exactly
  what was sent), `output jsonb` (raw AI JSON), `model`, `error`
- `created_at`, `finished_at`

### `brief_versions` [C13, C14]
- `id`, `site_id`, `version_no int`, `UNIQUE(site_id, version_no)`
- `origin`: `ai_full` | `ai_field` | `customer_edit`
- `brief_run_id NULL`, `base_version_id NULL` (optimistic locking: a save
  based on an older version is refused, the customer reloads)
- `content jsonb`: the **merged** brief (AI output with
  `brief_customer_fields` applied last)
- `status`: `draft` | `approved` | `superseded`
- `created_by text NULL`, `created_at`, `approved_at`, `approved_by`
- Approving a version sets `sites.active_brief_version_id`. Drafts never
  affect running jobs.

### `brief_customer_fields` [B9]
What the customer typed, in a record the AI never writes.

- `site_id`, `json_path text` (e.g. `tone.address_form`), `value jsonb`,
  `set_by text`, `set_at`
- `UNIQUE(site_id, json_path)`; clearing a field deletes the row (the
  history stays in `brief_versions` and `audit_log`)
- The merge function (pure JS, tested) applies these last on every merge and
  writes them with `source: "customer"`, whatever the AI returned.

## 5. Keyword planning and calendar (M4)

### `plan_runs` [A5]
- `id`, `site_id`, `mode` (`seeds` | `plan` | `manual`), `seed text NULL`,
  `calendar_item_id NULL` (manual mode)
- `brief_version_id`, `data_market jsonb` (`{country, language}` sent to
  the planner, D11), `dfs_location_code`, `dfs_language_code`
- `input jsonb` (the full input JSON, including keyword data)
- `status`: `queued` | `fetching_data` | `planning` | `ok` | `wrong_market`
  | `failed_check` | `failed`
- `accepted_attempt_id NULL`, `created_at`, `finished_at`

### `plan_attempts`
- `id`, `plan_run_id`, `attempt_no`, `UNIQUE(plan_run_id, attempt_no)`
- `model` (D6: log which model passed), `output jsonb`, `check_ok`,
  `check_failures jsonb`, `check_warnings jsonb`, `api_call_id`, `created_at`

### `seeds`
- `site_id`, `seed`, `query_key`, `last_researched_at`, `last_plan_run_id`
- `UNIQUE(site_id, query_key)`. Feeds `seeds_researched`.

### `keyword_clusters`
- `id`, `site_id`, `name`, `pillar_keyword`, `pillar_query_key`
- `UNIQUE(site_id, pillar_query_key)`

### `keywords` (keyword bank)
- `id`, `site_id`, `cluster_id NULL`, `keyword`, `query_key` (from
  `checkPlan`'s exported `queryKey()`), `variants text[]`
- `UNIQUE(site_id, query_key)`: the dedup rule
- `data_country`, `data_language` (D11), `search_volume int NULL`,
  `ai_search_volume int NULL`, `keyword_difficulty smallint NULL`,
  `cpc numeric(10,2) NULL`, `competition`, `dfs_intent` (NULL stays NULL,
  shown as "brak danych", never 0)
- `intent`, `role`, `priority smallint`, `covered_by_url`, `skip_reason`
- `first_plan_run_id`, `last_plan_run_id`, `data_fetched_at`

### `calendar_items` [A3, C18]
One planned article slot.

- `id`, `site_id`, `customer_id`
- `origin`: `planner` | `customer` (D17)
- `job_key text` = planner `id` (or generated slug for customer titles);
  `UNIQUE(site_id, job_key)`
- `plan_run_id NULL`, `planner_job jsonb NULL` (frozen as the planner
  returned it), `job jsonb` (the job the writer will get; equals
  `planner_job` until the customer edits it)
- `primary_keyword`, `primary_query_key`, `cluster_id NULL`
- `customer_title text NULL` (kept word for word, D17),
  `customer_keyword text NULL`, `notes text NULL` (D19)
- `customer_edited_at NULL`: set on any customer change. Monthly planning
  never modifies items where `origin = 'customer'` or this is set (D24)
- `source_mode`: `mixed` | `only_mine` (D18)
- `topic_approval`: `not_required` | `pending` | `approved` | `rejected`,
  `topic_approved_by`, `topic_approved_at` (D20; customer titles start
  `approved`)
- `status`: `proposed` | `scheduled` | `writing` | `in_review` | `published`
  | `skipped` | `failed`
- `scheduled_publish_at timestamptz`, `write_start_at timestamptz`
  (publish time minus the lead time, about 4 to 5 days, D24). Once writing
  starts (`status = 'writing'`) the item is locked; changes go through the
  editor or a revision.
- Partial unique `(site_id, scheduled_publish_at) WHERE status NOT IN
  ('skipped','failed')`: no double-booked slot
- Partial unique `(site_id, primary_query_key) WHERE origin = 'planner' AND
  status NOT IN ('skipped','failed')`: the planner can't cannibalise itself.
  Customer titles that clash only get a warning (D17), so they're excluded.
- Indexes `(status, write_start_at)`, `(site_id, scheduled_publish_at)`

### `customer_sources` (D18) [A2]
- `id`, `calendar_item_id`, `position smallint` (1..10, `CHECK`),
  `UNIQUE(calendar_item_id, position)` (so at most 10)
- `kind` (`url` | `text`), `url`, `text`, `title`, `created_at`

## 6. Articles (M5)

### `articles` [A1, A2]
Stable identity of one article; content lives in versions.

- `id`, `site_id`, `customer_id`, `calendar_item_id UNIQUE`
- **Frozen inputs** (so lint and fact check can re-run on every editor save
  and revisions reuse research): `brief_version_id`, `job jsonb`,
  `research_pack_id`, `internal_link_targets jsonb`
- `current_version_id`, `approved_version_id`, `published_version_id` (all
  → `article_versions`, NULL until set)
- `status`: `researching` | `writing` | `needs_review` | `in_review` |
  `approved` | `publishing` | `published` | `unpublished` |
  `rejected_duplicate` | `failed`
- `requires_manual_approval boolean` (site preset OR writer output OR site
  setting; computed when the article enters review, never lowered later)
- `approval_due_at NULL` (auto-publish time; NULL when manual) and
  `publish_at` (from the calendar item)
- WordPress side: `wp_post_id bigint NULL`, `wp_permalink`, `wp_slug`,
  `wp_modified_gmt` and `wp_content_hash` (baseline from the last ack, to tell
  our pushes from edits made in WordPress, D23), `wp_changed_at NULL`
  (a WordPress edit is waiting to be imported)
- Partial unique `(site_id, wp_post_id) WHERE wp_post_id IS NOT NULL`
  **[C12]**
- Indexes `(status, approval_due_at)`, `(status, publish_at)`

### `article_versions` [A1, B10, B11, C13]
- `id`, `article_id`, `version_no`, `UNIQUE(article_id, version_no)`
- `origin`: `ai_draft` | `ai_lint_retry` | `ai_revision` | `customer_edit` |
  `wordpress_import`
- `parent_version_id NULL` (what it was made from), `base_version_id NULL`
  (optimistic lock for editor saves), `created_by text NULL`, `model NULL`,
  `api_call_id NULL`, `revision_request_id NULL`
- Fields the editor and plugin use: `title`, `slug`, `meta_title`,
  `meta_description`, `excerpt`, `category`, `tags text[]`,
  `author_wp_user_id`, `faq jsonb`, `featured_media_id → media NULL`
- **Body:** `body_markdown` (editable, keeps `{{verse:…}}` placeholders,
  what lint and the editor use) and `body_html_source NULL` (only for
  `wordpress_import`: the HTML exactly as WordPress had it). Import converts
  HTML to Markdown for the editor. Verses and the credit line are rendered
  with markers (`data-verse="John.3.16"` and a marked credit paragraph), so
  import turns them back into placeholders and drops the credit line instead
  of duplicating it **[B10, B11]**.
- `rendered_html NULL`: HTML with verses and credit line filled in, set when
  the version is pushed (deterministic, from `body_markdown`)
- AI extras: `writer_output jsonb` (the full JSON as returned),
  `self_review jsonb`, `tk_flags jsonb`, `verse_refs text[]`, `word_count`
- `created_at`

### `article_checks` [A2]
Lint and fact-check results per version.

- `id`, `article_version_id`, `kind` (`lint` | `fact_check`)
- `ok boolean`, `blocking boolean` (AI versions: lint failures and fact-check
  red flags block; customer edits: only broken verse placeholders block, D22)
- `failures jsonb`, `warnings jsonb`, `api_call_id NULL`, `created_at`

### `research_packs`
- `id`, `article_id`, `source_mode`, `serp_notes text`, `sources jsonb`
  (`[{id, url, title, summary, key_facts}]`, exactly what the writer got),
  `serp_raw jsonb`, `created_at`. Revisions reuse the article's pack.

### `revision_requests` and `revision_quota` (D8) [C15]
- `revision_requests`: `id`, `article_id`, `site_id`, `requested_by`,
  `request_text`, `status` (`queued` | `running` | `done` | `failed` |
  `cancelled`), `period_month date` (first day of the month in the site's
  time zone), `result_version_id NULL`, `created_at`, `finished_at`.
  Partial unique `(article_id) WHERE status IN ('queued','running')`: one
  revision in progress per article.
- `revision_quota`: `site_id`, `period_month`, `used int`, `allowed int`,
  `PRIMARY KEY (site_id, period_month)`, `CHECK (used <= allowed)`. The
  request insert and `used = used + 1` happen in one transaction, so two
  clicks can't exceed the quota. A failed revision gives the unit back.

### `media` [D21]
- `id`, `site_id`, `article_id NULL`, `source` (`pixabay` | `upload`)
- `pixabay_id`, `pixabay_page_url`, `source_url`, `original_mime`
- `storage_path` (WebP on disk), `file_name` (descriptive), `alt_text`,
  `width`, `height`, `bytes`, `sha256`
- `wp_media_id NULL`, `wp_url NULL`, partial unique `(site_id, wp_media_id)`

### `indexing_checks` (D10) [D21]
- `id`, `article_id`, `url` (the real permalink from WordPress), `checked_at`
- `http_status`, `has_noindex`, `canonical_url`, `canonical_ok`,
  `in_sitemap`, `sitemap_url`, `ok`, `details jsonb`

## 7. Plugin commands (outbox) and WordPress edits (M2, M5) [C12]

### `outbox_commands`
What the plugin pulls.

- `id uuid` = command ID the plugin acks (idempotent ack)
- `site_id`, `seq bigint GENERATED ALWAYS AS IDENTITY` (ordering; the plugin
  gets a site's pending commands by `seq`)
- `article_id NULL`, `kind` (`upsert_post` | `unpublish_post` |
  `upload_media` | `sync_request` | ...), `payload jsonb`
- `expected_wp_modified_gmt NULL`: the plugin refuses an update if the post
  changed in WordPress since our last ack, and reports the change instead
  (D23)
- `status`: `pending` | `leased` | `acked` | `failed` | `superseded`
- `lease_expires_at`, `lease_count`, `acked_at`, `ack_result jsonb` (post ID,
  modified time, content hash, permalink), `error`, `created_at`
- Partial unique `(article_id, kind) WHERE status = 'pending'`: a newer
  update replaces a still-pending one (the old row becomes `superseded`), so
  the plugin never applies stale content.
- The plugin stores our `article_id` in post meta and looks posts up by it,
  so a lost ack can never create a second post.
- Index `(site_id, status, seq)`

### `wp_change_reports` (D23)
- `id`, `site_id`, `wp_post_id`, `article_id NULL`, `modified_gmt`,
  `content_hash`, `payload jsonb` (title, HTML, meta as WordPress has them)
- `received_at`, `processed_at`, `result_version_id NULL`
- `UNIQUE(site_id, wp_post_id, modified_gmt)` (the plugin may report twice)

## 8. Cost ledger (M1 helper, used by everything) [A4, C20, D22]

### `api_calls`
One row per attempt of every external call, including failures and retries.
Attribution is stored on the row, never derived from pg-boss (it deletes old
jobs).

- `id`, `occurred_at`, `priced_at`
- `provider` (`anthropic` | `dataforseo` | `pixabay` | `resend` | `polar` |
  `wordpress` | `other`), `operation` (e.g. `messages`,
  `keywords_for_keywords`, `serp_organic`)
- `purpose`: `brief` | `seeds` | `keyword_data` | `plan` | `serp` |
  `page_fetch` | `summary` | `write` | `lint_retry` | `revision` |
  `fact_check` | `image` | `email` | `billing` | `other`
- `cost_scope`: `customer` | `shared` | `internal`;
  `CHECK ((cost_scope = 'customer') = (customer_id IS NOT NULL))`
- `customer_id NULL`, `site_id NULL`, `article_id NULL`, `plan_run_id NULL`,
  `brief_run_id NULL`, `calendar_item_id NULL` (all `ON DELETE RESTRICT`)
- `attempt_no`, `outcome` (`ok` | `error` | `timeout` | `pending`),
  `http_status`, `error`, `latency_ms`, `pgboss_job_id text` (info only)
- `model_requested`, `model_served`
- `units jsonb` (per class: `input_tokens`, `output_tokens`,
  `cache_creation_input_tokens`, `cache_read_input_tokens`, `tasks`, ...),
  `unit_prices jsonb` (the prices applied, from `price_book`), `usage_raw jsonb`
- `cost_usd numeric(20,10)`, `provider_reported_cost numeric(20,10) NULL`
  (DataForSEO returns its own cost; stored as returned)
- `provider_request_id` (reconciliation with the consoles, M7)
- `provider_batch_id → provider_batches NULL`, `batch_custom_id NULL`;
  `UNIQUE(provider_batch_id, batch_custom_id)`. Batch rows start `pending`
  with no cost and are priced when the result arrives.
- Indexes `(customer_id, occurred_at)`, `(site_id, occurred_at)`,
  `(provider, occurred_at)`, `(provider_request_id)`

Free calls (Pixabay, WordPress) are logged with `cost_usd = 0` so the
dashboard shows volume too.

### `provider_batches`
- `id`, `provider`, `provider_batch_id text UNIQUE`, `status`,
  `request_count`, `created_at`, `ended_at`, `raw jsonb`

### `price_book`
Prices come from the providers' docs, entered by hand; never hard-coded.

- `provider`, `item` (model ID or endpoint), `unit` (`input_token`,
  `output_token`, `batch_input_token`, `task`, ...), `usd_per_unit
  numeric(20,12)`, `valid_from`, `source_url`
- `PRIMARY KEY (provider, item, unit, valid_from)`

## 9. Operations (M7) [C19]

- `incidents`: `id`, `customer_id`, `site_id NULL`, `kind`
  (`site_offline` | `publish_failed` | `webhook_failed` | ...), `status`
  (`open` | `resolved`), `opened_at`, `resolved_at`, `last_alerted_at`,
  `details jsonb`. Partial unique `(site_id, kind) WHERE status = 'open'`:
  retries can't open a second incident or send a second alert.
- `email_log`: `id`, `customer_id`, `user_id NULL`, `kind`, `period_key`
  (e.g. `2027-01` or the incident ID), `provider_message_id`, `status`,
  `sent_at`. `UNIQUE(customer_id, kind, period_key)`. No email addresses
  stored here.
- `audit_log`: `id`, `at`, `actor_kind` (`user` | `admin` | `system` |
  `ai`), `actor_user_id NULL`, `customer_id NULL`, `site_id NULL`, `action`,
  `data jsonb`. Preset changes, complimentary switch, approvals, brief edits.

## 10. Bible text (M6) [D21]

- `bible_translations`: `code text PK` (`UBG`), `name`, `language`,
  `licence`, `credit_line`, `source_url`, `source_sha256`, `loaded_at`
- `bible_books`: `translation_code`, `osis_code`, `position`, `name_pl`,
  `abbrev_pl`, `abbrev_source` (`ubg` | `standard`), `checked_at` (D12: you
  check the 66 rows); `PRIMARY KEY (translation_code, osis_code)`
- `bible_verses`: `translation_code`, `osis_book`, `chapter`, `verse`,
  `text` (unchanged from the download); `PRIMARY KEY (translation_code,
  osis_book, chapter, verse)`

---

## Deletion and GDPR [C17]

- Account deletion request: anonymise. `customers.name` → "Usunięty klient",
  `auth_users` email and name scrubbed (or the user deleted; sessions and
  accounts cascade), `wp_users` bios cleared, site URLs kept only where
  needed for invoices. `api_calls`, `polar_orders` and published versions stay
  (accounting).
- Never cascade from `customers`, `sites` or `articles` into versions,
  orders or the cost ledger.

## How the review notes are covered

| Note | Where |
| --- | --- |
| A1 versions | `articles`, `article_versions` |
| A2 frozen lint inputs | `articles` frozen inputs, `research_packs`, `customer_sources`, `article_checks` |
| A3 calendar provenance | `calendar_items` |
| A4 cost ledger | `api_calls`, `provider_batches`, `price_book` |
| A5 planner runs | `plan_runs`, `plan_attempts`, `seeds` |
| A6 Polar webhooks | `polar_webhook_events`, `subscriptions.polar_modified_at` |
| B7 naming, users | `customers`, `customer_members`, `auth_*` renamed, text user IDs |
| B8 safety gates | preset and approval columns on `sites` |
| B9 customer values win | `brief_customer_fields`, `site_authors`, `sites.guidelines` |
| B10 verse placeholders | `body_markdown` vs `rendered_html`, render markers |
| B11 HTML imports | `body_html_source`, conversion on import |
| C12 outbox | `outbox_commands`, `articles.wp_*` baseline, partial unique on post ID |
| C13 optimistic locking | `base_version_id`, `UNIQUE(..., version_no)` |
| C14 active brief | `sites.active_brief_version_id` |
| C15 revision quota | `revision_quota` with `CHECK`, partial unique on requests |
| C16 connect codes, nonces | `connect_codes`, `request_nonces` |
| C17 GDPR | section above, `RESTRICT` foreign keys |
| C18 timed transitions | due-time columns, indexes, `CHECK` statuses |
| C19 duplicate alerts | `incidents`, `email_log` partial / unique keys |
| C20 shared calls | `api_calls.cost_scope` + `CHECK` |
| D21 missing items | `wp_posts` (pages), `wp_terms`, `media`, `article_checks`, `indexing_checks`, `plugin_releases`, `keep_mode`, `complimentary_until`, `polar_orders`, Bible tables, `keywords.data_*`, `plans`, schedule columns |
| D22 dashboard indexes | `api_calls` indexes |

## Decided questions (D26 to D28 in `MILESTONES.md`, chose A for all three)

- **Q1. One login or several per customer?**
  A: `customer_members` table, one owner in v1, invitations later
  (recommended: a business owner can add their marketer without a schema
  change). B: `customers.user_id`, strictly one login.
- **Q2. Subscription per customer or per site?**
  A: per customer, with `plans.max_sites = 1` for Starter (recommended:
  matches Polar's one-subscription-per-customer model; multi-site plans later
  only change limits). B: one subscription per site.
- **Q3. Login method.**
  A: email + password, email verification and password reset (recommended:
  works even when an email arrives late; Better Auth supports it built in).
  B: magic link only (no passwords, but every login depends on email
  delivery). Magic link can be added to A later as a second option.
