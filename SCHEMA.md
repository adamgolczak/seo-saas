# Database schema

Design for milestone 1 (D14), revised after the fresh-session review in
`SCHEMA_REVIEW.md`. Covers every milestone so the hard-to-change parts are
right from the start; tables for later milestones are created in M1 too
(cheap now, a migration with data later).

References: **[A1]** etc. = `SCHEMA_REVIEW_NOTES.md`; **(R1)** etc. =
`SCHEMA_REVIEW.md`; D-numbers = Decisions table in `MILESTONES.md`.

## Conventions

- Postgres 18. Our tables live in schema `public`; pg-boss keeps its own
  schema (`pgboss`). Drizzle owns migrations (`drizzle-kit generate`, SQL
  files committed).
- Primary keys: `uuid DEFAULT uuidv7()` (built into Postgres 18,
  time-ordered). Better Auth tables keep Better Auth's default `text` IDs, so
  every foreign key to a user is `text` **[B7]**.
- Foreign keys to `auth_users` are `ON DELETE SET NULL` (who did something is
  history, not ownership), except `customer_members` (`CASCADE`) (R25).
- Times: `timestamptz` in UTC. Site-local times are computed with the
  site's `timezone` and stored as `timestamptz`.
- Status columns: `text` + `CHECK (status IN (...))`, never Postgres enums
  **[C18]**.
- Money we are paid (Polar): `integer` minor units + `currency` (`char(3)`,
  lowercase as Polar sends it).
- Money we spend (API costs): `numeric(20,10)` USD (one Haiku token is about
  $0.0000001).
- Raw provider data is kept in `jsonb` next to the columns we query.
- Deletes: nothing carrying costs, payments or published content is deleted
  by cascade; foreign keys to `customers`, `sites`, `articles` from those
  tables are `ON DELETE RESTRICT`. Customers are anonymised **[C17]**.
- "AI writes, app decides": anything that controls safety (approval,
  presets, publish gate) is an app-owned column, never read back from AI
  JSON **[B8]**.
- Tenant scoping: `customer_id` is stored on tables queried per customer
  (sites, calendar items, articles, cost ledger, billing, incidents, email
  log). Site-owned tables are scoped through `site_id`. Where a child row
  repeats its parent's `site_id`, a composite foreign key keeps them equal,
  e.g. `(calendar_item_id, site_id) → calendar_items(id, site_id)` (parents
  get `UNIQUE(id, site_id)`) (R24).
- Timed work is a status + due-time column + index; workers claim rows with
  a conditional `UPDATE ... WHERE status = 'x' AND due_at <= now() ...
  RETURNING` **[C18]**.
- New version numbers: the function that creates a version first locks the
  parent row (`SELECT ... FOR UPDATE` on the article or site), then uses
  `max + 1` (R21).
- Result handlers are idempotent: every row created from an AI result has a
  partial `UNIQUE(api_call_id)` or `UNIQUE(article_run_id)`, so processing a
  result twice creates nothing new (R20).
- Every external call is logged **before** it is made (see `api_calls`)
  (R17).

---

## 1. Auth (Better Auth, M1)

Better Auth creates and owns these tables (generated with its CLI, committed
as a Drizzle migration). Renamed with `modelName`: `user` is reserved in
Postgres, and it keeps them apart from our tables **[B7]**.

| Table | Better Auth model | Notes |
| --- | --- | --- |
| `auth_users` | `user` | `id text`, `name`, `email` (unique), `email_verified`, `image`, timestamps. Admin plugin adds `role` (`'admin'` for Adam, else `'user'`), `banned`, `ban_reason`, `ban_expires` |
| `auth_sessions` | `session` | Admin plugin adds `impersonated_by` (support: see what the customer sees) |
| `auth_accounts` | `account` | Login methods; the password hash lives here (D28) |
| `auth_verifications` | `verification` | Email verification and password reset tokens |

Admin = `auth_users.role = 'admin'`, set by a one-off script, never from the
UI.

## 2. Customers and billing (M1)

### `customers`
- `id`, `name`
- `plan_override_code → plans NULL`: only for complimentary accounts; paying
  customers get their plan from the subscription (R18)
- `polar_customer_id text UNIQUE NULL`. Our `customers.id` is sent to Polar
  as the customer's `external_id`, so webhooks map back without trusting
  email addresses
- `complimentary_until timestamptz NULL`, `complimentary_note`,
  `complimentary_set_by text → auth_users` (D21)
- `first_article_at timestamptz NULL`: when the customer's first article was
  handed off for instant writing (D125, migration 0029). Set once; the
  first-article sweep also needs the customer to have no article at all
- `locale text DEFAULT 'pl'`
- `status`: `active` | `anonymised`; `anonymised_at` **[C17]**
- `created_at`, `updated_at`

### `customer_access` (SQL view)
One place that decides access; used by the access gate, by workers before
any paid call, and by the publish and outbox workers before anything is
pushed (R16). Columns: `customer_id`, `has_access`, `reason`, `plan_code`,
`access_until`.

Access if any of:
- `complimentary_until > now()` (plan = `plan_override_code`, default
  `pro` since migration 0027, D122; was `starter`)
- a subscription with status `active`, `trialing` or `past_due` (D32: service
  continues while Polar retries a payment; the UI shows a "please update your
  card" banner)
- a `canceled` subscription with `current_period_end > now()` (paid until the
  end of the period) and not ended (`ended_at` NULL or later): a revoke ends
  access at once

No access = keep mode (D5): no new writing or publishing, the plugin keeps
outputting stored structured data. Keep mode is computed from this view,
never stored, so it can't disagree with billing (R16).

### `customer_members` (D26, D34)
- `customer_id`, `user_id text → auth_users ON DELETE CASCADE`, `role`:
  `owner` | `member`, `created_at`
- `UNIQUE(customer_id, user_id)`; partial unique one `owner` per customer
- `UNIQUE(user_id)`: a login belongs to one customer in v1 (D34), so a
  session always knows which customer it acts for. Admins see all customers
  through the admin role, not membership.
- Roles (D108): `owner` everything; `member` everything but billing,
  inviting, removing people and deleting the account. Removing a member
  deletes the row and their sessions; the login stays.
- `site_ids uuid[] NULL` (D139, migration 0032): NULL = every site, also
  ones added later (always NULL for the owner); a list = only those sites.
  Site lookups in the app go through the session's scope
  (`getCustomerSite(scope, id)`, `scopeSitesWhere`); per-site e-mails go
  only to members who see the site.

### `customer_invitations` (D108, migration 0027)
- `id`, `customer_id → customers`, `email` (lower-case), `token_hash text
  UNIQUE` (SHA-256 of the link token; the token itself is never stored),
  `invited_by → auth_users`, `expires_at` (7 days), `sent_count`,
  `last_sent_at`, `accepted_at`, `accepted_by → auth_users`, `cancelled_at`,
  `created_at`
- Open = not accepted and not cancelled; partial unique: one open invitation
  per (customer, lower(email)). A resend replaces the token (the old link
  dies) and gives 7 more days.
- Seats: owner + members + open invitations not yet expired ≤
  `plans.max_members`.
- `site_ids uuid[] NULL` (D139): the sites chosen at invitation (NULL =
  every site); copied to `customer_members.site_ids` on joining.

### `plans`
Plan limits as data (D16) **[D21]**.
- `code text PK` (`'starter'`, `'pro'`), `name`, `active`
- `articles_per_month` (8 / 12), `revisions_per_site_month` (8 / 16, D8,
  D110), `max_sites` (1 / 1)
- `max_members` (1 / 5, logins including the owner) and `review_links`
  (false / true): collaboration gating as data (D122, migration 0027)
- `instant_writing` (false / true): "Napisz teraz" (D109, migration 0029)

### `plan_products` (R18)
- `polar_product_id text PK`, `plan_code → plans`, `note`
- Several Polar products (old and new prices) can map to one plan, so a price
  change never leaves existing subscribers without a plan.

### `subscriptions`
Mirror of Polar subscriptions.
- `id`, `customer_id → customers RESTRICT`
- `polar_subscription_id text UNIQUE`, `polar_customer_id`, `polar_product_id`
  (plan via `plan_products`)
- `status`: Polar's values (API 2026-10: `incomplete`, `incomplete_expired`,
  `trialing`, `active`, `past_due`, `canceled`, `unpaid`, `paused`,
  `trial_ended`; access only from `active`, `trialing`, `past_due`, and
  `canceled` until the period ends, see `customer_access`)
- `amount`, `currency`, `current_period_start`, `current_period_end`,
  `cancel_at_period_end`, `canceled_at`, `started_at`, `ends_at`, `ended_at`,
  `past_due_at`
- `polar_modified_at`: out-of-order guard **[A6]**; an event only updates
  the row if `polar_modified_at IS NULL OR polar_modified_at <= $new`
- `raw jsonb`, `created_at`, `updated_at`; index `(customer_id, status)`
- Duplicate guard (R27): checkout is only offered when the customer has no
  subscription with access; if a webhook still brings a second live
  subscription, an `incidents` row `duplicate_subscription` alerts Adam.

### `polar_orders`
Each payment, for margin per customer **[D21]**.
- `polar_order_id text UNIQUE`, `customer_id`, `subscription_id NULL`
- `status`, `billing_reason`, `currency`, `subtotal_amount`,
  `discount_amount`, `net_amount`, `tax_amount`, `total_amount`,
  `refunded_amount`, `platform_fee_amount NULL` (from Polar if exposed;
  otherwise filled in M7)
- `paid_at`, `polar_modified_at`, `raw jsonb`

### `polar_webhook_events` [A6]
- `id`, `webhook_id text UNIQUE` (Standard Webhooks `webhook-id`; Polar's
  docs: dedupe on this, never on `data.id`)
- `customer_id NULL`, `event_type`, `object_id`, `payload jsonb`
- `received_at`, `processed_at`, `failed_at`, `attempts`, `last_error`

Flow (R13): verify the signature; in **one transaction** insert the event
(`ON CONFLICT (webhook_id) DO NOTHING`) and create the pg-boss job (pg-boss
supports creating jobs inside an existing transaction, with a Drizzle
adapter); return 202. On conflict with `processed_at IS NULL`, enqueue again
(singleton key = `webhook_id`). A sweeper re-enqueues unprocessed rows older
than 10 minutes. The job applies the event with the `polar_modified_at`
guard.

### `fx_rates` (R27)
- `rate_date date`, `base char(3)`, `quote char(3)`, `rate numeric(18,8)`,
  `source`; `PRIMARY KEY (rate_date, base, quote)`
- Margin per customer = PLN revenue vs USD costs. Source chosen in M7 (docs
  checked then).

## 3. Sites and the WordPress connection (M2)

### `sites`
- `id`, `customer_id → customers RESTRICT`, `UNIQUE(id, customer_id)`
- `url` (entered by the customer), `home_url_key text NULL`: normalised home
  URL from the plugin at connect time (lower-case host without `www.`, plus
  path, no trailing slash), so `firma.pl` and `firma.pl/blog` are different
  sites (R14)
- Partial unique `(home_url_key) WHERE connection_status = 'connected' AND
  archived_at IS NULL`. Adding a site claims nothing; only a successful
  plugin connect sets the key. A connect is no proof of owning the
  WordPress (the code passes through whoever confirms), so a key held by a
  non-archived row of **another customer** (any connection status) refuses
  the connect with `url_taken` and leaves that row untouched; Adam checks
  who owns the site and archives the old row in `/admin` (D43). The same
  customer's other non-archived rows with the key are archived by the
  connect (duplicates; their data stays). The plugin's pulls must come from
  the address of `home_url_key`, or the app answers `site_moved` (staging
  copies). IP-address site URLs are refused in production.
- `http_auth_user`, `http_auth_ciphertext bytea`, `http_auth_key_id` (D139,
  migration 0032): the site's .htaccess login; the password AES-256-GCM
  encrypted with `SITE_SECRET_KEYS`. Sent as Basic auth only to the site's
  own hosts (public and WordPress's), never shown again.
- `name`, `language` (`pl`)
- `status`: `onboarding` | `active` | `paused` | `archived` (keep mode is
  computed from `customer_access`, R16)
- `connection_status`: `pending` | `connected` | `stale` | `disconnected`
- `last_checkin_at`, `plugin_version`, `wp_version`, `php_version`,
  `seo_plugin` (`yoast` | `rank_math` | `none`)
- `active_brief_version_id → brief_versions NULL` **[C14]**
- **Presets, app-owned [B8]:** `industry_code`, booleans
  `preset_force_manual_approval`, `preset_verse_placeholders`,
  `preset_doctrinal_check`, `preset_no_medical_advice`,
  `preset_no_individual_advice`, `preset_allergen_caution`,
  `preset_local_seo`, and `bible_translation_code → bible_translations NULL`.
  AI detection can only switch a flag on; only an admin switches it off (one
  function writes them; every change goes to `audit_log`). When a skill is
  called, these columns are rendered into `brief.industry.preset_flags`,
  overriding the AI's values, so `lintArticle` and the writer see the app's
  values.
- **Approval:** `approval_mode` (`auto_after_days` | `always_manual`),
  `auto_after_days smallint DEFAULT 3 CHECK (auto_after_days BETWEEN 1 AND 7)`,
  `topic_approval_required boolean` (D20). Effective manual approval =
  `always_manual`; effective topic approval = the setting (D140). The
  approval preset (`preset_force_manual_approval`) only sets both on when
  it is detected and marks them "Zalecane" in Ustawienia; the customer may
  change them (migration 0033 stored the old forced values as settings).
- **Categories:** `only_own_categories boolean DEFAULT false`
  ("Tylko moje kategorie", D142): the AI never adds a category.
- **Review links (D122, migration 0028):** `review_link_mode` (`authors`
  default: only the article's credited author gets a link | `anyone`: also
  any person the customer names).
- **Schedule (D9):** `publish_days smallint[] DEFAULT '{2,4}'` with `CHECK
  (cardinality(publish_days) >= 1 AND publish_days <@ '{1,2,3,4,5,6,7}')`
  (R27), `publish_time time DEFAULT '09:00'`, `timezone text DEFAULT
  'Europe/Warsaw'`
- `guidelines text NULL`, `guidelines_updated_at`, `guidelines_updated_by`
  (D19, customer-only) **[B9]**
- `planner_settings jsonb` (`max_new_items`, `min_volume`, `max_kd`;
  defaults 4, 20, 35)
- `created_at`, `updated_at`, `archived_at`
- `max_sites` is enforced in the create-site function after locking the
  customer row, so two quick creations can't both pass (R27).

### `site_credentials`
- `id`, `site_id → sites`, `secret_version int`, `secret_ciphertext bytea`
  (AES-256-GCM), `enc_key_id text` (which app key encrypted it, so
  `SITE_SECRET_KEY` can be rotated) (R27)
- `created_at`, `revoked_at`; partial unique `(site_id) WHERE revoked_at IS
  NULL`. Reconnect (D5) creates a new version and revokes the old one.

### `connect_codes` [C16]
- `id`, `code_hash bytea UNIQUE` (SHA-256; the code is never stored),
  `customer_id`, `site_id`, `created_by text → auth_users`, `site_url`
- `expires_at` (created + 10 min), `used_at NULL`, `plugin_install_id NULL`
  (random ID the plugin generates once and sends with the exchange)
- Exchange: `UPDATE ... SET used_at = now(), plugin_install_id = $2 WHERE
  code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING ...`.
  If the response is lost, the same plugin may retry before `expires_at` with
  the same `plugin_install_id` and gets the same credentials; anyone else
  gets an error (R27).

### `request_nonces` [C16]
- `site_id`, `nonce`, `direction` (`plugin_to_app` | `app_to_plugin`),
  `received_at`; `PRIMARY KEY (site_id, nonce)`; pruned by a cron job after
  the timestamp window plus margin.

### Synced WordPress data
Only fields we use; no email addresses **[C17]**.
- `wp_users`: `site_id`, `wp_user_id bigint`, `display_name`, `roles text[]`,
  `bio`, `profile_url`, `removed_at`; `UNIQUE(site_id, wp_user_id)`
- `wp_terms`: `site_id`, `taxonomy` (`category` | `post_tag`), `wp_term_id`,
  `name`, `slug`, `parent_wp_term_id`, `post_count`, `removed_at`;
  `UNIQUE(site_id, taxonomy, wp_term_id)`. Categories also `description`
  (plugin 0.1.4+, NULL before) and `is_default boolean` (WordPress's
  `default_category`) (D142, migration 0034)
- `wp_posts` (posts and pages) **[D21]**: `site_id`, `wp_post_id`,
  `post_type` (`post` | `page`), `wp_status`, `title`, `permalink`, `slug`,
  `author_wp_user_id NULL` (plugin 0.1.2+), `modified_gmt`, `content_hash`,
  `last_synced_at`; `UNIQUE(site_id,
  wp_post_id)`. Which posts are ours: join `articles` on `(site_id,
  wp_post_id)`; the link is stored only on `articles` (R24). Feeds the
  planner's `site_pages`, `internal_link_targets`,
  `topics.already_covered` and the duplicate check.

### `site_authors` [B9]
App-owned; the brief's `authors` array is rendered from it.
- `id`, `site_id`, `wp_user_id NULL` (→ `wp_users (site_id, wp_user_id)`;
  NULL while the app is creating the WordPress account, D47)
- `wp_state`: `ok` | `creating` | `failed` (`ok` exactly when linked),
  `wp_error NULL` (plugin error code); only linked authors can be default
- `name`, `role_text`, `expertise text[]`, `style_notes`
- `expertise_source`, `style_source`: `ai` | `customer` (AI only fills
  fields still at `ai`)
- `is_default`; partial unique `(site_id) WHERE is_default`
- `active`; `UNIQUE(site_id, wp_user_id)`
- `review_email NULL` (where the author's review link goes; typed by the
  customer, never synced from WordPress, C17), `review_can_approve boolean
  DEFAULT false` ("Może akceptować", read when a link is used) (D108,
  migration 0028)

### `plugin_releases` (D3) [D21]
- `version text PK`, `zip_path`, `sha256`, `min_wp`, `min_php`,
  `changelog`, `released_at`, `is_current` (partial unique: one current)

## 4. Site brief (M3)

### `brief_runs`
One AI run of `site-brief-builder`.
- `id`, `site_id`, `request` (`full` | `field:<path>`), `status` (`queued` |
  `crawling` | `running` | `done` | `failed`)
- `crawl jsonb` (pages read, technical findings, skipped URLs; field runs
  reuse the latest full run's crawl), `input jsonb` (exactly what was
  sent), `output jsonb` (raw), `model`, `api_call_id`, `error`,
  `requested_by → auth_users NULL`, `created_at`, `finished_at`
- `updated_at` (last progress: every status change bumps it), `swept_at
  NULL` (the stuck-run sweep re-queued it once; M5, `docs/ux-plan.md` §4)
- Partial unique `(site_id) WHERE status IN ('queued','crawling','running')`:
  one run at a time per site; a second request joins the running one (M3)

### `brief_versions` [C13, C14]
- `id`, `site_id`, `version_no`, `UNIQUE(site_id, version_no)`
- `origin`: `ai_full` | `ai_field` | `customer_edit`
- `brief_run_id NULL` (partial unique), `parent_version_id NULL`
- `content jsonb`: the merged brief (AI output, then `brief_customer_fields`
  applied last)
- `status`: `draft` | `approved` | `superseded`
- `created_by`, `created_at`, `approved_at`, `approved_by`
- Approving sets `sites.active_brief_version_id`; drafts never affect jobs.

### `brief_customer_fields` [B9]
What the customer typed, in a record the AI never writes.
- `site_id`, `json_path`, `value jsonb`, `set_by`, `set_at`;
  `UNIQUE(site_id, json_path)`
- `json_path` may only name a whole field object (F) from a fixed allow-list
  in code (e.g. `tone.address_form`, `services.items`); never a path inside an
  array. Arrays are replaced as a whole (R5).
- Customer saves are per field: the save writes these rows and re-merges
  them onto the latest version, so a background AI run finishing first never
  rejects what the customer typed (R22). Two customers editing the same field
  at once: last save wins (field-level, shown in `audit_log`).

## 5. Keyword planning and calendar (M4)

### `plan_runs` [A5]
- `id`, `site_id`, `mode` (`seeds` | `plan` | `manual`), `seed NULL`,
  `calendar_item_id NULL` (manual mode)
- `brief_version_id`, `data_market jsonb` (D11), `dfs_location_code`,
  `dfs_language_code`, `input jsonb`
- `status`: `queued` | `fetching_data` | `planning` | `ok` | `no_fit` |
  `wrong_market` | `failed_check` | `failed`. `no_fit` (D57): the plan
  passed the gate but planned nothing because the data fitted nothing on the
  site; counted only against the empty-run caps in `src/lib/limits.js`
- `accepted_attempt_id NULL`, `error`, `created_at`, `finished_at`
- `updated_at`, `swept_at NULL`: as in `brief_runs` (M5)
- `reason` (`initial` | `daily` | `after_seeds` | `after_plan` |
  `after_no_fit` | `refill` |
  `settings` | `manual` | ...), `requested_by → auth_users NULL` (M4)
- Partial unique `(site_id) WHERE mode <> 'manual' AND status IN
  ('queued','fetching_data','planning')`: one seeds/plan run at a time per
  site; manual runs (one per customer title) may run alongside (M4)

### `plan_limit_resets` (D58)
- `id`, `site_id`, `reset_by → auth_users NULL`, `reason NOT NULL`,
  `created_at`; index `(site_id, created_at)`
- Admin "Resetuj limit": every planning cap of the site (plan, empty, seeds
  runs, own titles) counts only runs created after the newest reset. Also
  written to `audit_log` (`site.plan_limits_reset`)

### `plan_attempts`
- `id`, `plan_run_id`, `attempt_no`, `UNIQUE(plan_run_id, attempt_no)`
- `model` (D6), `output jsonb`, `check_ok`, `check_failures jsonb`,
  `check_warnings jsonb`, `api_call_id` (partial unique), `created_at`

### `seeds`
- `site_id`, `seed`, `query_key`, `query_key_version`, `last_researched_at`,
  `last_plan_run_id`; `UNIQUE(site_id, query_key)`

### `keyword_clusters`
- `id`, `site_id`, `name`, `pillar_keyword`, `pillar_query_key`;
  `UNIQUE(site_id, pillar_query_key)`

### `keywords` (keyword bank)
- `id`, `site_id`, `cluster_id NULL`, `keyword`, `query_key`,
  `query_key_version smallint` (bumped if `queryKey()` changes; stored keys
  are then recomputed in a migration) (R27), `variants text[]`
- `UNIQUE(site_id, query_key)`
- `data_country`, `data_language` (D11), `search_volume NULL`,
  `ai_search_volume NULL`, `keyword_difficulty NULL`, `cpc numeric(10,2)
  NULL`, `competition`, `dfs_intent` (NULL stays NULL, shown as "brak danych")
- `intent`, `role`, `priority`, `covered_by_url`, `skip_reason`
- `first_plan_run_id`, `last_plan_run_id`, `data_fetched_at`

### `calendar_items` [A3]
One planned slot. Owns **planning** states only; everything after writing
starts belongs to the article (R4).
- `id` (also sent to the writer as `job.id`), `site_id`, `customer_id`,
  `UNIQUE(id, site_id)`
- `origin`: `planner` | `customer` (D17)
- `planner_item_id NULL` (the planner's `id`, kept for reference, not unique;
  the app's `id` is the key, so a reused planner id can't collide) (R15)
- `plan_run_id NULL`, `planner_job jsonb NULL` (frozen as returned), `job
  jsonb` (what the writer will get)
- `primary_keyword`, `primary_query_key`, `cluster_id NULL`
- `customer_title NULL` (word for word, D17), `customer_keyword NULL`,
  `notes NULL` (D19)
- `customer_edited_at NULL`: monthly planning never modifies items with
  `origin = 'customer'` or this set (D24)
- `source_mode`: `mixed` | `only_mine` (D18)
- `topic_approval`: `not_required` | `pending` | `approved` | `rejected`,
  `topic_approved_by`, `topic_approved_at` (D20; customer titles start
  `approved`). "Proposed" in the UI = `pending`.
- `status`: `scheduled` | `reserve` | `skipped` | `handed_off` (an article
  exists; the UI shows the article's status from then on). `reserve` (M4) =
  a planned topic without a date: a plan run's jobs beyond the free slots in
  the ~5-week horizon wait there and fill slots that free up (oldest first)
- `skip_reason` (`skipped` | `swapped` | `rejected` | `write_failed`) (M4,
  D50). `write_failed` (M5, D70): the article failed the gates after
  recovery; the item stays with its article, the next approved topic takes
  the date and a copy of the topic goes to reserve with a `write_failed`
  warning and `job.write_failures` counted (a second failure drops it)
- `scheduled_publish_at NULL`, `write_start_at NULL`: set on `scheduled` and
  `handed_off`, NULL on `reserve`; a skipped item keeps its old date (for
  "Przywróć") or none (`calendar_items_dates_check`)
- `warnings jsonb` (codes + params shown to the customer: clashes, gate
  warnings on own titles, planner notes, `plan_failed`) (M4, D17)
- **Lead time (D33):** `write_start_at = scheduled_publish_at −
  auto_after_days − 1 day` (the day covers the Batch API's up-to-24h
  turnaround); on manual-approval sites `auto_after_days` is read as the
  default 3. The customer always gets the full approval window.
- **Topic not approved at `write_start_at` (D30):** the worker swaps it with
  the next approved, scheduled item of the same site further ahead (the two
  items exchange `scheduled_publish_at` and `write_start_at`) and writes that
  one. If none exists, the slot stays empty and the customer gets a reminder.
- Exclusion constraint, deferrable (so a swap works in one transaction)
  (R19): `EXCLUDE USING btree (site_id WITH =, scheduled_publish_at WITH =)
  WHERE (status <> 'skipped') DEFERRABLE INITIALLY DEFERRED`
- Same for anti-cannibalisation among planner items: `EXCLUDE ... (site_id
  WITH =, primary_query_key WITH =) WHERE (origin = 'planner' AND status <>
  'skipped') DEFERRABLE`. Customer titles that clash only get a warning (D17).
- Indexes `(status, write_start_at)`, `(site_id, scheduled_publish_at)`

### `money_page_phrases` (M5 step 6b)
- `id`, `site_id`, `keyword`, `query_key`, `search_volume NULL` (from the
  run's keyword data), `money_page` (a URL on the site's own host), `note`
  (planner's short Polish note), `plan_run_id`, `created_at`, `updated_at`
- `UNIQUE(site_id, query_key)`: the planner's `money_page_opportunities`
  from every accepted plan; the newest plan wins. Shown as "Frazy dla
  Twoich stron" and on Mapa tematów

### `serp_snapshots` (D64)
- `id`, `site_id`, `query_key`, `keyword`, `location_code`, `language_code`,
  `top jsonb` (organic top 10: position, url, domain, title; URLs resolved
  with `resolve_goto_urls`), `paa jsonb`, `fetched_at`
- `UNIQUE(site_id, query_key, location_code, language_code)`: one purchase
  per query and market. The same-intent check reuses a snapshot however old;
  the writer's research (M5) decides whether it needs a fresh one. Cost is in
  `api_calls` (purpose `serp`, with the plan run)

### `customer_sources` (D18) [A2]
- `id`, `calendar_item_id`, `position smallint CHECK (position BETWEEN 1 AND
  10)`, `UNIQUE(calendar_item_id, position)`
- `kind` (`url` | `text`), `url`, `text`, `title`, `created_at`

### `customer_materials` (D78, D79, D88 to D91)
"Artykuł z Twoich materiałów": the customer's material and the topics
suggested from it.
- `id`, `site_id`, `customer_id` (composite FK to `sites`), `created_by`
  (user, `SET NULL`), `created_at`, `updated_at`
- `text` (notes or a transcript, 300 to 60 000 characters, pasted or from a
  .txt / .docx file), `notes NULL` (for the writer, also the item's `notes`)
- `links jsonb` (`[{url, description}]`, at most 3, on the site's own domain
  or a subdomain; they go first in the writer's `internal_link_targets`)
- `source_mode` (`mixed` | `only_mine`, copied to the calendar item),
  `wanted_date NULL` ("YYYY-MM-DD", the default date at the pick)
- `status`: `suggesting` | `ready` | `failed` | `used` | `discarded`
  (`used` ⇔ `calendar_item_id` set, `customer_materials_used_check`)
- `suggestions jsonb NULL`: the planner's 3 topics (`mode: "material"`),
  each with `search_volume`, `keyword_difficulty` and `research` (the
  DataForSEO data bought for its phrase, stored as soon as it arrives so a
  job retry never buys it twice; the manual planner reuses it for the
  picked phrase)
- `planner jsonb NULL` (`api_call_id`, `retries` for "Spróbuj ponownie",
  at most 2), `pick jsonb NULL` (`index` or null for an own title, `title`,
  `keyword`, `angle`, `target_word_count`), `error NULL`
- `calendar_item_id NULL UNIQUE`: the customer item the pick created (one
  material, one article). The writer, research and fact check find the
  material through it. Costs: `api_calls` purpose `material_topics` (Haiku)
  and `keyword_data` / `serp` (DataForSEO), by customer and site

## 6. Articles (M5)

### `articles` [A1, A2]
- `id`, `site_id`, `customer_id`, `calendar_item_id UNIQUE`, composite FK
  `(calendar_item_id, site_id)`; `UNIQUE(id, site_id)`
- **Frozen inputs** (lint and fact check re-run on every save; revisions
  reuse research): `brief_version_id`, `job jsonb`, `research_pack_id`,
  `internal_link_targets jsonb`
- `current_version_id`, `approved_version_id`, `published_version_id`
- `pending_ai_version_id NULL`: an AI result that arrived after a newer
  customer or WordPress edit; shown to the customer to apply or discard,
  never made current silently (R10)
- `status`: `researching` | `writing` | `needs_review` | `in_review` |
  `revising` | `approved` | `publishing` | `published` | `unpublished` |
  `rejected_duplicate` | `failed`
- `requires_manual_approval boolean` (the site's setting at review time,
  raised when the customer switches to manual, never lowered; the writer's
  own flag only mirrors the preset and no longer counts, D140). At publish
  time the worker also checks the site's **current** manual setting (R8).
- `approved_by NULL`: `customer` | `reviewer` (a review link recipient with
  "Może akceptować", D108, migration 0028; counts as a person's approval on
  manual sites too) | `system` (the end of the approval window,
  the [TK] repair). A site that turns manual sends `system` approvals back
  to review, and publishing refuses them on a manual site (M5 review #6,
  migration `0023_approval_and_late`).
- `approval_due_at NULL`: auto-publish time. Cleared when a revision starts
  (status `revising`) and set again when it finishes. The auto-publish
  `UPDATE` also requires no `queued`/`running` revision request and
  `customer_access.has_access` (R9, R16).
- `publish_at` (from the calendar item). **Late manual approval (D31):** if
  the customer approves after `publish_at`, the article publishes right away.
- `instant text NULL` (`first` | `write_now`, D109, D125, migration 0029):
  handed off before its write start and written with the regular Messages
  API, never the Batch API (fixes too). `publish_at` doesn't change
- WordPress: `wp_post_id NULL`, `wp_permalink`, `wp_slug`,
  `wp_modified_gmt` and `wp_content_hash` (from the latest ack; the baseline
  for detecting WordPress edits, D23), `wp_changed_at NULL`
- Indexing check (D10, step 7d, migration `0019_indexing`):
  `index_check_due_at NULL` (next check; set 10 min after a publish or
  update ack), `index_check_attempts smallint` (failed checks in a row),
  `index_reported_ok boolean NULL` (last result told to the customer)
- Failure and automatic recovery (D92, migration `0022_article_recovery`):
  `failure_kind NULL` (`outage` | `permanent` | `stuck` | `content`),
  `failed_at NULL`, `recovery_attempts smallint` (automatic retries made),
  `recovery_due_at NULL` (when recovery looks again: 1 h, 6 h, 24 h, then
  the topic swaps out; null = nothing more happens)
- Partial unique `(site_id, wp_post_id) WHERE wp_post_id IS NOT NULL` **[C12]**
- Indexes `(status, approval_due_at)`, `(status, publish_at)`, partial
  `(index_check_due_at) WHERE index_check_due_at IS NOT NULL`, partial
  `(recovery_due_at) WHERE recovery_due_at IS NOT NULL`

### `article_runs` (R3)
The exact input and output of every AI call in the pipeline.
- `id`, `article_id`, `kind`: `summary` | `write` | `lint_retry` |
  `revision` | `fact_check`
- `base_version_id NULL` (the version a revision, retry or fact check
  started from), `revision_request_id NULL`
- `input jsonb` (exactly what was sent, including the rendered brief),
  `output jsonb` (raw), `model`, `api_call_id`, `status` (`queued` |
  `running` | `done` | `failed`), `error`, `created_at`, `finished_at`
- Expired Batch requests are resubmitted from `input`.
- `input` by kind (M5): `summary` and `write`: the skill input itself;
  `lint_retry`: `{ mode: retry | repair, cause: lint | fact_check,
  failures, previous_text, writer_input }` (D70); `fact_check`: the
  fact-checker input. A batch request's `custom_id` is `ar-<run id>`.

### `article_versions` [A1, B10, B11, C13]
- `id`, `article_id`, `version_no`, `UNIQUE(article_id, version_no)`
- `origin`: `ai_draft` | `ai_lint_retry` | `ai_revision` | `customer_edit` |
  `wordpress_import`
- `parent_version_id NULL`, `base_version_id NULL` (editor saves: refused if
  not equal to `articles.current_version_id`), `created_by NULL`,
  `article_run_id NULL` (partial unique), `revision_request_id NULL`
- Moving `articles.current_version_id` is always a compare-and-set:
  `UPDATE articles SET current_version_id = $new WHERE id = $a AND
  current_version_id = $base`. If it fails for an AI result, the version goes
  to `pending_ai_version_id` instead (R10).
- Fields: `title`, `slug`, `meta_title`, `meta_description`, `excerpt`,
  `author_wp_user_id`, `faq jsonb`, `featured_media_id → media NULL`,
  `wp_featured_media_id NULL` (an image the customer set in WordPress that
  isn't one of ours; pushes leave it there, M5 step 7c)
- Terms by WordPress ID (R6): `category_wp_term_id NULL`, `tag_wp_term_ids
  bigint[]`, plus `new_category_name NULL`, `new_tag_names text[]` for terms
  to create on push (the ack returns their IDs)
- **Body (D29, R2):** `body_format`: `markdown` | `html`
  - `markdown`: `body_markdown` (editable, keeps `{{verse:…}}`
    placeholders; what lint and the editor use)
  - `html`: `body_html` exactly as WordPress had it. Used when a WordPress
    edit can't round-trip through Markdown (blocks, galleries, shortcodes,
    embeds): the import converts HTML → Markdown → HTML and keeps Markdown
    only if nothing is lost. For `html` versions the app editor locks the
    body ("edit the text in WordPress") and still edits title, SEO fields,
    slug, category, tags, author, image and FAQ. Pushes send the HTML
    unchanged.
  - Verses and the credit line are rendered with markers (`data-verse="…"`,
    a marked credit paragraph), so an import turns them back into
    placeholders and drops the credit line instead of duplicating it **[B10]**
- `rendered_html NULL`, `rendered_hash NULL`: set when pushed
- AI extras: `writer_output jsonb`, `self_review jsonb`, `tk_flags jsonb`,
  `verse_refs text[]`, `word_count`
- **Publish gate (R7):** `gate_status`: `pending` | `passed` | `blocked`,
  `gate_updated_at`. Starts `pending`. AI versions pass only with a passing
  `lint` row **and** a passing `fact_check` row; customer and WordPress
  versions pass unless verse placeholders are broken (D22). Publishing
  requires `passed`; a missing check means `pending`, never a pass.
- `created_at`

### `article_checks` [A2]
- `id`, `article_version_id`, `kind` (`lint` | `fact_check`)
- `ok`, `blocking`, `failures jsonb`, `warnings jsonb`, `article_run_id NULL`
  (partial unique with `kind`), `created_at`

### `research_packs`
- `id`, `article_id`, `source_mode`, `serp_notes`, `sources jsonb` (exactly
  what the writer got), `serp_raw jsonb`, `created_at`
- `serp_raw` (M5): `{ top, pages, source_meta, rejected, dropped }`: the
  organic top 10 used, every page sent to the summarizer with its text (the
  fact check reads the same text), per source its page, origin,
  publication and year, the summarizer's rejected pages, and the facts or
  sources the app dropped (quote not on the page, no facts, over 8)

### `revision_requests` and `revision_quota` (D8) [C15]
- `revision_requests`: `id`, `article_id`, `site_id` (composite FK),
  `requested_by`, `request_text`, `base_version_id` (R10), `status`
  (`queued` | `running` | `done` | `failed` | `cancelled`), `period_month
  date` (site time zone), `result_version_id NULL`, `swept_at NULL` (the
  stuck sweep queued it once more, M5 review #3), `created_at`,
  `finished_at`. Partial unique `(article_id) WHERE status IN
  ('queued','running')`.
- `revision_quota`: `site_id`, `period_month`, `used`, `allowed`, `PRIMARY
  KEY (site_id, period_month)`, `CHECK (used <= allowed)`. Request insert and
  `used = used + 1` in one transaction; a failed revision gives the unit back.

### `review_links` and `review_comments` (D108, D124, migration 0028)
- `review_links`: `id`, `article_id`, `site_id` (composite FK to articles),
  `customer_id`, `site_author_id NULL → site_authors` (the credited author;
  NULL for anyone else named in "Każdy" mode), `name`, `email NULL` (NULL:
  the customer copies the link), `can_approve` (for non-authors; an
  author's comes from `site_authors.review_can_approve`), `recipient_key`
  (`a:<author id>` | `e:<email>` | `n:<lower(name)>`), `token_hash UNIQUE`
  (SHA-256; the token is shown once), `created_by`, `expires_at` (14 days),
  `sent_count`, `last_sent_at`, `last_viewed_at`, `approved_at`,
  `approved_version_id`, `revoked_at`, `revoked_by`, `created_at`.
  Partial unique `(article_id, recipient_key) WHERE revoked_at IS NULL`: one
  link per person and article; sending again replaces the token. Open =
  not revoked, not expired, article in `in_review` | `approved` |
  `revising`, customer with access on a plan with `review_links`. At most 5
  open per article.
- `review_comments`: `id`, `link_id`, `article_id`, `version_id` (the
  version read), `body` (≤ 2000), `created_at`, `handled_at`, `handled_by`,
  `handled_kind` (`revision` | `done`), `revision_request_id NULL`.
  One-way: the recipient sees their own comments and whether each was
  handled; 30 per link per 24 h.

### `media` [D21]
- `id`, `site_id`, `article_id NULL`, `source` (`pixabay` | `upload`)
- `pixabay_id`, `pixabay_page_url`, `source_url`, `original_mime`
- `storage_path` (WebP), `file_name`, `alt_text`, `width`, `height`,
  `bytes`, `sha256`
- `wp_media_id NULL`, `wp_url NULL`; partial unique `(site_id, wp_media_id)`

### `image_searches` (M5)
- `id`, `query_key` (unique: sha256 of the search parameters, never the
  key), `params jsonb`, `hits jsonb` (id, pageURL, tags, largeImageURL,
  webformatURL, size, user), `total_hits`, `fetched_at`
- Pixabay asks for searches to be cached 24 hours; older rows are refreshed
  by the next identical search. Shared by all sites (no customer data).

### `image_requests` (M5 step 4d)
- `id`, `site_id`, `article_id`, `kind` (search | pick), `query`, `lang`,
  `query_key` (the `image_searches` row), `pixabay_id` (pick), `status`
  (queued | done | failed), `error`, `media_id` (pick result),
  `created_by`, `created_at`, `finished_at`
- The editor's "Zmień obraz": each search or pick is a job; the editor polls
  the row. Also the per-site hourly limit and the admin's failure count.

### `indexing_checks` (D10) [D21]
- `id`, `article_id`, `url` (real permalink), `checked_at`, `http_status`,
  `has_noindex`, `canonical_url`, `canonical_ok`, `in_sitemap`,
  `sitemap_url`, `ok`, `details jsonb`
- One row per check (step 7d). `canonical_ok` is true when the page has
  no canonical; `in_sitemap` NULL means the sitemap was too large to read
  in full (not a problem). `details`: `problems` (codes shown to the
  customer), `noindexSource` (meta | header), `sitemapsRead`, `error`,
  `redirect`

## 7. Plugin commands (outbox) and WordPress edits (M2, M5) [C12]

### `outbox_commands`
- `id uuid` = command ID the plugin acks (idempotent ack)
- `site_id`, `seq bigint GENERATED ALWAYS AS IDENTITY`
- `article_id NULL`, `article_version_id NULL` (R1): the exact version
  pushed. On ack, `published_version_id` = this value; never "the current
  version".
- `kind`: `upsert_post` | `unpublish_post` | `upload_media` |
  `sync_request` | `upsert_author` | `upsert_category` | `delete_category`; `payload jsonb` (includes `rendered_hash`)
- `status`: `pending` | `leased` | `acked` | `failed` | `superseded`
- Collapsing (R12): partial unique `(article_id) WHERE status = 'pending'
  AND article_id IS NOT NULL`. A new post command for an article marks any
  pending one `superseded` in the same transaction, whatever its kind, so
  only the newest desired state (publish or unpublish) is sent.
- Leases (R12): expired leases stay `leased`. The plugin's pull picks
  `status = 'pending' OR (status = 'leased' AND lease_expires_at < now())`,
  by `seq`, and marks a re-picked command `superseded` if a newer one for
  the same article exists.
- `expected_wp_modified_gmt NULL`, `expected_content_hash NULL`: filled
  **when the plugin leases the command**, from the article's latest ack, not
  at enqueue (R11). The plugin refuses an update if the post changed in
  WordPress since then, and reports the change instead (D23).
- `lease_expires_at`, `lease_count`, `acked_at`, `ack_result jsonb` (post
  ID, modified time, content hash, permalink, created term IDs), `error`,
  `created_at`
- The plugin stores our `article_id` in post meta and looks posts up by it,
  so a lost ack never creates a second post.
- Index `(site_id, status, seq)`

### `wp_change_reports` (D23)
- `id`, `site_id`, `wp_post_id`, `article_id NULL`, `modified_gmt`,
  `content_hash`, `payload jsonb`
- `received_at`, `processed_at`, `result_version_id NULL`, `ignored_reason
  NULL`
- `UNIQUE(site_id, wp_post_id, modified_gmt, content_hash)` (R26)
- Echo filter (R26): a report whose `content_hash` matches the state we
  last pushed (the article's `wp_content_hash`; for test posts the latest
  ack) is our own push, recorded with `ignored_reason = 'own_push'`. An
  older push doesn't count: a post restored from the bin can match it.
- Import (M5 step 7c): the newest unprocessed report of an article becomes a
  `wordpress_import` version (`result_version_id`); older ones get
  `ignored_reason = 'superseded'`, ones that bring nothing new `stale` or
  `same`.

## 8. Cost ledger [A4, C20, D22]

### `api_calls`
One row per attempt of every external call. Attribution is stored on the
row, never derived from pg-boss.

- **Written before the call (R17):** the row is inserted with `outcome =
  'pending'`, then updated with the result. A sweeper marks pending rows
  older than 1 hour as `unknown` for reconciliation with the consoles.
- `id`, `occurred_at`, `finished_at`, `priced_at`
- `provider` (`anthropic` | `dataforseo` | `pixabay` | `resend` | `polar` |
  `wordpress` | `other`), `operation`
- `purpose`: `brief` | `seeds` | `keyword_data` | `plan` | `serp` |
  `page_fetch` | `summary` | `write` | `lint_retry` | `revision` |
  `fact_check` | `image` | `email` | `billing` | `other`
- `cost_scope`: `customer` | `shared` | `internal`; `CHECK ((cost_scope =
  'customer') = (customer_id IS NOT NULL))`
- `customer_id NULL`, `site_id NULL`, `article_id NULL`, `plan_run_id NULL`,
  `brief_run_id NULL`, `calendar_item_id NULL` (all `RESTRICT`)
- `attempt_no`, `outcome` (`pending` | `ok` | `error` | `timeout` |
  `expired` | `canceled` | `unknown`), `http_status`, `error`, `latency_ms`,
  `pgboss_job_id` (info only)
- `model_requested`, `model_served`
- `units jsonb`, `unit_prices jsonb` (from `price_book`), `usage_raw jsonb`
- `cost_usd numeric(20,10)`, `provider_reported_cost numeric(20,10) NULL`
- `provider_request_id`
- `provider_batch_id → provider_batches NULL`, `batch_custom_id NULL`;
  `UNIQUE(provider_batch_id, batch_custom_id)`. Batch rows are priced when
  the result arrives.
- Indexes `(customer_id, occurred_at)`, `(site_id, occurred_at)`,
  `(provider, occurred_at)`, `(provider_request_id)`, partial `(outcome)
  WHERE outcome IN ('pending','unknown')`

Free calls (Pixabay, WordPress) are logged with `cost_usd = 0`. DataForSEO
answers with what it charged: those rows have no `units`, and `cost_usd` is
copied from `provider_reported_cost` (M4).

### `provider_batches`
- `id`, `provider`, `provider_batch_id text UNIQUE`, `status`,
  `request_count`, `created_at`, `ended_at`, `raw jsonb`

### `price_book`
Prices entered by hand from the providers' docs; never hard-coded.
- `provider`, `item`, `unit`, `usd_per_unit numeric(20,12)`, `valid_from`,
  `source_url`; `PRIMARY KEY (provider, item, unit, valid_from)`

## 9. Operations (M7) [C19]

- `incidents`: `id`, `customer_id NULL`, `site_id NULL`, `kind`
  (`site_offline` | `publish_failed` | `webhook_failed` |
  `duplicate_subscription` | ...), `status` (`open` | `resolved`),
  `opened_at`, `resolved_at`, `last_alerted_at`, `details jsonb`. Unique
  index `NULLS NOT DISTINCT (customer_id, site_id, kind) WHERE status =
  'open'` (R23).
- `email_log`: `id`, `customer_id`, `user_id NULL`, `kind`, `period_key`,
  `status` (`pending` | `sent` | `failed`), `provider_message_id`,
  `created_at`, `sent_at`. `UNIQUE NULLS NOT DISTINCT (customer_id, user_id,
  kind, period_key)` (R23). Inserted as `pending` before sending; its `id` is
  passed to Resend as an idempotency key if Resend's docs support one
  (checked when building). No email addresses stored.
- `audit_log`: `id`, `at`, `actor_kind` (`user` | `admin` | `system` |
  `ai` | `reviewer`: a review link recipient, `data.link`, migration 0028),
  `actor_user_id NULL`, `customer_id NULL`, `site_id NULL`, `action`,
  `data jsonb`
- `site_events` ("Dziennik pracy", D67): `id`, `site_id`, `at`, `code`,
  `params jsonb`, `article_id NULL`, `calendar_item_id NULL`,
  `notified_at NULL` (migration 0024, D111: set by the `notify` sweep once
  it has looked at the event and queued any e-mail; partial index on `at
  WHERE notified_at IS NULL`; rows from before 0024 backfilled). Code
  `material_ready` added in migration 0026 (F3, D120); `article_approved`,
  `article_edited`, `revision_requested` in 0027 (D108 "who did what":
  `params.by` = the person's name then, `byId` = login; not e-mailed);
  `review_sent` (a person, not e-mailed), `review_comment` (e-mailed at
  most once per link and hour) and `review_approved` (e-mailed) in 0028
  (D108: `params.by` = the recipient's name, `linkId`)
- `slow_notices` (migration 0024, D112): `id`, `site_id`, `kind` (`brief` |
  `plan` | `manual` | `material`), `ref_id` (brief run, manual plan run,
  material, or the site for a planning chain), `noticed_at`, `closed_at
  NULL`, `outcome NULL` (`ok` | `failed` | `none` | `silent`). Unique
  `(kind, ref_id) WHERE closed_at IS NULL`.
- Incident kinds in use (M7 minimum): `site_offline`, `publish_failed`
  (closed by a later successful publish to the site once no article waits
  for a retry, or by the admin), `webhook_failed`, `unknown_product`,
  `duplicate_subscription`, `sweep_error` (D101, D115: `details.count`,
  `step`, `error`, `first_error`; alerted from the 3rd error).
- `email_log` for a team invitation (`kind` `team_invite`): `user_id` NULL,
  key `<invitation id>:<sent_count>`; the address is read from the
  invitation when sending, never stored here.
- `email_log` keys for notifications: `event:<site_event id>`,
  `review_reminder:<article>:<event>`, `review_due:<article>:<date>`,
  `publish_stuck:<article>:<version>`, `slow:<notice id>`,
  `incidents:<time>`, `failed_jobs:<time>` (admin rows: `customer_id`
  NULL, a shared cost).

## 10. Bible text (M6) [D21]

- `bible_translations`: `code text PK` (`UBG`), `name`, `language`,
  `licence`, `credit_line`, `source_url`, `source_sha256`, `loaded_at`
- `bible_books`: `translation_code`, `osis_code`, `position`, `name_pl`,
  `abbrev_pl`, `abbrev_source` (`ubg` | `standard`), `checked_at` (D12);
  `PRIMARY KEY (translation_code, osis_code)`
- `bible_verses`: `translation_code`, `osis_book`, `chapter`, `verse`,
  `text` (unchanged); `PRIMARY KEY (translation_code, osis_book, chapter,
  verse)`
- Loaded by `ensureBible` (`src/lib/bible/load.js`) at worker start and by
  `npm run bible:load`, from the committed `data/bible/polubg_vpl.zip`
  (sha256 pinned, D102). Reference data: tests keep it across `resetDb`.
  `sites.bible_translation_code` stays NULL; NULL means UBG.

## 11. Progress reporting (D165, D166, D167)

- `rank_snapshots`: `site_id`, `customer_id`, `kind` (`baseline` |
  `regular`), `status` (`pending` | `done` | `failed`), `target` (domain),
  `location_code`, `language_code`, `total_count`, `top3`, `top10`,
  `top30`, `metrics` (Labs `metrics`), `items` (jsonb, up to 300 rows
  `{ keyword, queryKey, position, url, volume }`), `error`, `finished_at`.
  DataForSEO Labs `ranked_keywords`, at the start and once a month from
  the 25th, only on sites without Search Console (D168); 100 rows
- `rank_checks`: one weekly SERP check of a site (not scheduled since
  D168, kept for a possible local-position option): `kind`, `status`
  (`posting` → `queued` → `done` | `failed`), `target`, `location_code`
  (SERP: city for local sites), `language_code`, `depth` (30),
  `phrase_count`, `posted_at`, `finished_at`, `error`
- `rank_positions`: one phrase of a check: `check_id` (cascade), `site_id`,
  `keyword`, `query_key`, `source` (`topic` | `money_page`),
  `search_volume`, `task_id` (DataForSEO, unique), `status` (`queued` |
  `done` | `failed`), `position` (NULL = outside the depth), `url`,
  `collected_at`; `UNIQUE (check_id, query_key)`
- `app_settings`: `key text PK`, `value jsonb`, `updated_at`,
  `updated_by`. Switches set in `/admin`; a missing row = the code's
  default. `rank_tracking` (default false) turns measuring on (D167)
- Written by `src/lib/ranks/tracking.js`, read by `src/lib/ranks/results.js`.
  Costs land in `api_calls` with purpose `rank_tracking`

---

## Deletion and GDPR [C17]

- Deletion request: anonymise. `customers.name` → "Usunięty klient",
  `auth_users` deleted (sessions, accounts and memberships cascade; other
  references become NULL), `wp_users` bios cleared. `api_calls`,
  `polar_orders` and published versions stay (accounting).
- Never cascade from `customers`, `sites` or `articles` into versions,
  orders or the cost ledger.

## How the review notes are covered

| Note | Where |
| --- | --- |
| A1 versions | `articles`, `article_versions` |
| A2 frozen lint inputs | `articles` frozen inputs, `article_runs`, `research_packs`, `customer_sources`, `article_checks` |
| A3 calendar provenance | `calendar_items` |
| A4 cost ledger | `api_calls` (logged before the call), `provider_batches`, `price_book` |
| A5 planner runs | `plan_runs`, `plan_attempts`, `seeds` |
| A6 Polar webhooks | `polar_webhook_events` (insert + enqueue in one transaction, sweeper), `subscriptions.polar_modified_at` |
| B7 naming, users | `customers`, `customer_members`, `auth_*`, tenant scoping convention |
| B8 safety gates | preset and approval columns on `sites`, `gate_status`, publish-time checks |
| B9 customer values win | `brief_customer_fields` (whole fields only), `site_authors`, `sites.guidelines` |
| B10 verse placeholders | `body_markdown` vs `rendered_html`, render markers |
| B11 HTML imports | `body_format`, `body_html`, round-trip check (D29) |
| C12 outbox | `outbox_commands` (version ID, collapse across kinds, lease-time expected values) |
| C13 optimistic locking | `base_version_id`, compare-and-set, `UNIQUE(..., version_no)` |
| C14 active brief | `sites.active_brief_version_id` |
| C15 revision quota | `revision_quota` + `CHECK`, partial unique on requests |
| C16 connect codes, nonces | `connect_codes` (+ install ID retry), `request_nonces` |
| C17 GDPR | section above, FK delete rules |
| C18 timed transitions | due-time columns, D30, D31, D33, indexes, `CHECK` statuses |
| C19 duplicate alerts | `incidents` (`NULLS NOT DISTINCT`), `email_log` |
| C20 shared calls | `api_calls.cost_scope` + `CHECK` |
| D21 missing items | `wp_posts`, `wp_terms`, `media`, `article_checks`, `indexing_checks`, `plugin_releases`, computed keep mode, `complimentary_until`, `polar_orders`, `fx_rates`, Bible tables, `keywords.data_*`, `plans`, `plan_products`, schedule columns |
| D22 dashboard indexes | `api_calls` indexes |

## Review findings (`SCHEMA_REVIEW.md`) and where they are fixed

All 27 accepted (2026-12-02). R1, R11, R12: `outbox_commands`. R2: D29,
`body_format`. R3: `article_runs`. R4: `calendar_items.status`. R5, R22:
`brief_customer_fields`. R6: term IDs on versions. R7: `gate_status`. R8, R9:
`articles` publish-time checks. R10: compare-and-set,
`pending_ai_version_id`. R13: webhook flow. R14: `home_url_key`. R15:
`planner_item_id`. R16: D30, D31, D33, computed keep mode. R17: `api_calls`
before the call. R18: `plan_products`. R19: deferrable exclusion
constraints. R20, R21: conventions. R23: `incidents`, `email_log`. R24:
tenant scoping convention, single post link. R25: FK delete rules. R26:
`wp_change_reports`. R27: `fx_rates`, `enc_key_id`, `query_key_version`,
`publish_days` CHECK, D32, `max_sites` lock, duplicate subscription guard,
connect retry, D34.
