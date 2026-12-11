# Milestones

Build tracker for `KICKOFF_PROMPT.md`. One milestone at a time: at the end of
each, the agent stops, summarises what was built and what to test, and waits
for the go-ahead. Tick boxes as work lands; record decisions in the
"Decisions" table so they don't get re-asked.

Status: `todo` · `in progress` · `waiting for test` · `done`

| # | Milestone | Status | Build effort | Claude API models the app needs |
| --- | --- | --- | --- | --- |
| 0 | Setup | done | high | none |
| 1 | Data model, accounts, Polar billing | waiting for test (Polar sandbox test postponed) | high | none |
| 2 | WordPress plugin and connect flow | waiting for test (re-test A–D postponed to before launch, 2026-12-04) | xhigh | none |
| 3 | Onboarding (site brief) | waiting for test (authors test 5b postponed to before launch, 2026-12-04) | high | Haiku 5.5 |
| 4 | Keyword planning and calendar | waiting for test | high | Haiku 5.5 or Sonnet 5.5 (decision D6) |
| 5 | Article pipeline | waiting for test (built; review done in `M5_REVIEW.md`, fixes after the polish pass, see "Road to manual testers") | xhigh | Sonnet 5.5 (writer), Haiku 5.5 (summaries, fact check), Batch API |
| 6 | Presets (verses, church) | waiting for test (built 2026-12-06, D102 to D106) | high | none new |
| 7 | Operations | in progress (tester minimum built 2026-12-07, D111 to D115; admin costs, Limity and churn signals built 2026-12-07, D117; monthly e-mail still to do) | high | none new |

## Coding agent: model and effort

- Build and review on Claude Opus 5.5. Fable 5.2 is not used: it needs
  usage credits, which this account doesn't have.
- Set effort with `/effort` before each milestone, as in the table above.
  Use medium for small fixes, copy changes and renames.
- At the end of milestones 2 and 5, the agent suggests a review of that
  milestone's design and code in a fresh Opus 5.5 session after `/clear`
  (or `/code-review`). These are
  where bugs cost the most: security in the plugin protocol, and AI output
  reaching customer sites in the article pipeline.
- In milestone 1, after `SCHEMA.md` is written and before migrations, the
  agent suggests a review of `SCHEMA.md` alone in a fresh Opus 5.5 session
  (one short document, so cheap; the schema is the hardest thing to change
  later).

Model IDs and prices must be re-checked in the official Anthropic docs at the
start of milestones 3 and 5 (rule in `CLAUDE.md`). Last check 2026-12-04
(platform.claude.com pricing page): `claude-haiku-5-5` $0.10 / $0.50 per MTok
in/out for prompts up to 100K tokens, **$0.50 / $2.50 above 100K** (whole
request), cache write 5 min $0.125, cache read $0.01; `claude-sonnet-5-5`
$2 / $10 per MTok; Batch API at 50% off. SDK `@anthropic-ai/sdk` 1.17.0.

---

## 0. Setup

- [x] `git init`, `.gitignore`
- [x] Next.js app (JavaScript, App Router): Next 16.4, React 19.3, `src/` layout
- [x] Postgres in Docker Compose for local dev (`postgres:18-alpine`, port 5432)
- [x] `npm run dev` / `npm run worker` start Docker (Colima, CLI only, no
      Docker Desktop) and Postgres automatically if they aren't running
      (`scripts/ensure-db.mjs`; skip with `SKIP_ENSURE_DB=1`)
- [x] pg-boss worker as its own process (`npm run worker`), not inside API routes
- [x] Env handling: validated config module (`src/lib/config.js`, zod), `.env.example`
- [x] i18n layer with Polish messages (no hard-coded UI text): next-intl, `messages/pl.json`
- [x] ESLint, Prettier, test runner (Vitest)
- [x] Tailwind CSS 4 (D25)
- [x] Skills loader: reads `SKILL.md` + `references/*.md` from disk, no paraphrasing
- [x] `lintArticle` and `checkPlan` imported from `skills/`, with a smoke test each

**You test:** `docker compose up`, `npm run dev` shows a Polish placeholder
page, `npm run worker` starts and logs a test job, `npm test` passes.

Notes (M0, tooling choices made by the agent; change if you disagree):

- Node 26 LTS (`.nvmrc`, installed with nvm). Node 23 is end-of-life and
  current Vitest/ESLint don't support it. Run `nvm use` in the project folder.
- Dev server on port **3100** (`APP_URL=http://localhost:3100`), because 3000
  is used by another local project.
- Skills loader wraps each reference in `<file path="references/x.md">…</file>`
  after `SKILL.md`, because `SKILL.md` refers to them by path. Content unchanged
  (test compares byte for byte).
- Queues live in `src/jobs/queues.js` with retry policy per queue; the worker
  creates them at start. Test queue: `system-ping`.
- Logger: one JSON line per event (`src/lib/logger.js`), no dependency.
- Tailwind CSS 4 (D25): `postcss.config.mjs`, tokens in `@theme` in
  `src/app/globals.css`, Prettier sorts classes (`prettier-plugin-tailwindcss`).
- `agentRules: false` in `next.config.mjs`: otherwise `next dev` writes its
  own block into `AGENTS.md` on every start.
- `npm install` warns that `@parcel/watcher` and `@swc/core` install scripts
  didn't run. They belong to next-intl's optional message extractor, which we
  don't use; build and tests work without them.

## 1. Data model, accounts, Polar billing

Needs: `SCHEMA.md` reviewed (D14). Uses Resend (D1), Drizzle (D2), Better Auth (D13).

- [x] `SCHEMA.md` written (tables, key columns, reasons). Cover every item
      in `SCHEMA_REVIEW_NOTES.md` (early review of the outline)
- [x] Answer Q1 to Q3 at the end of `SCHEMA.md` (D26 to D28)
- [x] Fresh-session review of `SCHEMA.md` (Opus 5.5 sub-agent, findings in
      `SCHEMA_REVIEW.md`, all 27 accepted and fixed in `SCHEMA.md`; D29 to D34)
- [x] Migrations for the full schema (accounts, users, subscriptions, sites,
      briefs, keyword bank, jobs, articles, outbox, `api_calls` cost ledger, verses).
      Drizzle schema in `src/db/schema/`, SQL in `drizzle/` (0000 generated,
      0001 hand-written: deferrable EXCLUDEs, open-incident index,
      `customer_access` view, starter plan). DB tests in `tests/db/`
- [x] Auth: sign up, log in, log out, password reset (Better Auth, email
      verification required; emails via the `email-send` job, written to the
      worker log when `RESEND_API_KEY` is empty)
- [x] Admin role for Adam (`npm run make-admin -- <email>`)
- [x] Polar sandbox: one product at 100 zł/month (check PLN support in docs), checkout
      (code done: `/app/billing`, SDK API 2026-10; needs your sandbox product and
      keys, see "Polar setup" below)
- [x] Polar webhooks: verified signature, idempotent, update subscription status
      (`/api/webhooks/polar` → `polar-webhook` job; out-of-order guard, revoke,
      duplicate and unknown-product incidents; tests in `tests/db/polar-webhooks.test.js`)
- [x] Access gate: features need an active subscription (`requireAccess()` in
      `src/lib/session.js`, backed by the `customer_access` view; paid features
      from M2 on call it)
- [x] Admin "complimentary until <date>" switch on accounts (D21), counts as active, costs still logged (`/admin`)
- [x] Cost logging helper used by every external call (`api_calls`): `withApiCall()` in
      `src/lib/costs.js`; prices come from `price_book` (no row = unpriced, NULL)

Notes (M1):

- DB commands: `npm run db:generate` after a schema change (then add
  hand-written SQL with `npx drizzle-kit generate --custom --name=...`),
  `npm run db:migrate` to apply (also runs before `dev` and `worker`).
  Tests create and migrate a fresh `seo_test` database on every run.
- `npm audit` reports a moderate esbuild advisory through drizzle-kit
  0.31.11 (dev-only, about esbuild's dev server, which we don't run). Recheck
  when drizzle-kit 1.0 is stable.

- Drizzle can't express the deferrable `EXCLUDE` constraints on
  `calendar_items`; add them as hand-written SQL in a migration.

- Docs checked 2026-12-02: Polar supports PLN (set the organization's default
  payment currency to PLN; a price in the default currency is required).
  Polar webhooks follow Standard Webhooks; dedupe on the `webhook-id` header,
  never on `data.id`. Better Auth uses text IDs by default; the admin plugin
  adds `role`, `banned`, `ban_reason`, `ban_expires` to users and
  `impersonated_by` to sessions.

Polar setup (sandbox, for testing M1):

1. Create a sandbox organization at sandbox.polar.sh; set its default
   payment currency to PLN.
2. Create a product: recurring monthly, 100 zł. Copy its ID to
   `POLAR_PRODUCT_ID` in `.env`.
3. Create an organization access token (Settings > Developers) → `POLAR_ACCESS_TOKEN`.
   Keep `POLAR_SERVER=sandbox`.
4. Webhooks to your machine: install the Polar CLI (`curl -fsSL
   https://polar.sh/install.sh | bash`), log in to the sandbox, run
   `polar webhook listen http://localhost:3100/api/webhooks/polar` and put the
   secret it prints in `POLAR_WEBHOOK_SECRET`. On the VPS, add a webhook
   endpoint in Polar instead (same path) and use its secret.
5. Restart `npm run dev` and `npm run worker` (the worker maps the product to
   the Starter plan on start).

Checkout and customer-portal links call Polar directly in the request
(logged in `api_calls`), not through a pg-boss job (D35).

**You test:** create an account, pay in the Polar sandbox, see status turn
active; cancel in sandbox, see it update; replay a webhook, nothing duplicates;
mark a second account complimentary and see it get access without paying.

M1 test steps (built 2026-12-02). On 2026-12-02 Adam postponed the Polar
sandbox test (steps 1, 5 to 7) and started M2; do them before launch, then
set M1 to `done`. Until then, use "Bezpłatny do <date>" (step 8) on your own
account to get past the access gate in M2.

1. Do "Polar setup" above (sandbox org in PLN, 100 zł/month product, access
   token, `polar webhook listen ...`, values in `.env`).
2. Start the app: `npm run dev`, and `npm run worker` in a second terminal.
3. Sign up at http://localhost:3100/signup. Without `RESEND_API_KEY` the
   confirmation email is printed in the worker output (`email (dev, not
   sent)`, with the link). Open the link.
4. Make yourself admin: `npm run make-admin -- <your email>`, then log in
   again. `/admin` appears in the header.
5. Pay: `/app/billing` → "Wykup subskrypcję" → pay in the Polar sandbox
   (test card) → back in the app the status turns active.
6. Cancel in the Polar portal ("Zarządzaj subskrypcją i fakturami"): access
   stays until the period ends, the dashboard says so.
7. Replay a webhook from Polar: nothing duplicates (one row in
   `subscriptions`, one in `polar_webhook_events` per webhook id).
8. Sign up a second account, set "Bezpłatny do <date>" in `/admin`: it gets
   access without paying.
9. Also try: wrong password, password reset ("Nie pamiętasz hasła?"),
   logout, `/admin` as a normal user (shows 404).

## 2. WordPress plugin and connect flow

Decided: D3 (self-hosted zip), D4 (merge into Yoast/Rank Math), D5 (keep
mode), D15 (pull + wake-up nudge).

- [x] Thin PHP plugin: settings page with "Połącz" button, dashboard widget
      (`wordpress-plugin/seo-articles/`, PHP 7.4+, Polish via `.po` → `.mo` + `.l10n.php`)
- [x] Connect flow: redirect to app, one-time code (10 min), server-to-server exchange for site ID + secret
      (plus PKCE, D39; `/app/connect`, `src/lib/plugin/connect.js`)
- [x] HMAC-SHA256 request signing both ways, timestamp window, nonce replay protection
      (answers signed too, D39; `docs/plugin-protocol.md`)
- [x] Plugin polling via WP-Cron, plus app wake-up (`wp-cron.php` hit, signed ping)
      (`wp-wakeup` job; SSRF guard; quiet sites nudged after 30 min, `stale` + incident after 6 h)
- [x] Site sync: users, posts, categories, tags (on connect, daily, "Synchronizuj teraz")
- [x] Publish a test post: author, category, tags, featured image (WebP), Yoast/Rank Math meta, JSON-LD
      (admin-only tools on the site page, D40)
- [x] Update and unpublish existing posts from the app
- [x] Plugin reports posts changed in WordPress (modified date + content) (D23)
      (pushes over a WordPress edit are refused with `changed_in_wp`, D41)
- [x] Disconnect / reconnect (both sides; reconnect = new key version)
- [x] Plugin updates served by the app (D3): public update check (`Update URI`), `plugin_releases`,
      `npm run plugin:build`
- [x] Local test WordPress in Docker Compose (D37) with a WP-CLI script for Yoast / Rank Math
- [x] Tests: request signing (valid, tampered body, old timestamp, replayed nonce), plus PHP/JS
      signature match, connect, outbox, sync, D23 baselines
- [x] Suggest a fresh-session review (`/clear`, Opus 5.5): connect flow, HMAC signing, nonce replay
      protection, polling, handling of sites that stop checking in
      (done 2026-12-02, findings in `M2_REVIEW.md`)

Review fixes (`M2_REVIEW.md`, effort xhigh). **All must be done before M3
starts.** Each item's fix and tests are spelled out in `M2_REVIEW.md`:

- [x] 1. Connect takeover: refuse a URL that another customer's site row
      holds (`url_taken`, D43), Polish message in the app and the plugin,
      `/admin` "Archive site" action, tests; update `SCHEMA.md` and
      `docs/plugin-protocol.md`
      (exchange + confirm page/action; advisory lock per URL; `/admin` →
      "Strony" table with "Archiwizuj"; `archiveSite` in `src/lib/sites.js`)
- [x] 2. Staging copies: app answers `site_moved` when the pulling site's
      `home_url` differs (no check-in, no lease); plugin stores its
      `home_url` at connect and stops pulling with a notice when it changes
      (also: `disconnect` from another address is refused, so a staging
      copy's "Rozłącz" can't disconnect the live site; 0.1.0 connections
      store `home_url` after the first accepted pull)
- [x] 3. Private-address check: `net.BlockList` (catches `[::ffff:7f00:1]`),
      refuse IP-address site URLs in production, only call `admin-ajax.php` /
      `wp-cron.php` paths (also blocks `::/96`, IPv4-compatible `::7f00:1`)
- [x] 4. Lost ack: plugin stores command ID + hash on the post and re-acks a
      repeated command instead of refusing it as `changed_in_wp`
      (`_seoa_cmd_id`, `_seoa_cmd_hash`, `_seoa_cmd_result`; the optional
      resend of failed acks was not built: the re-ack after the lease
      expires is enough)
- [x] 5. Resolve open `site_offline` incidents on reconnect, disconnect and
      archive
- [x] `npm test` passes (163 tests); plugin 0.1.1 copied into the test
      WordPress (`npm run wp:sync`); WP-CLI run against the running app
      passed: lost ack re-acked with the same result and no change report,
      a real edit still refused; pull from a fake staging address refused
      locally, and by the app's signed `site_moved` when no `home_url` was
      stored; settings page shows the Polish texts (2026-12-02)
- [ ] You: re-run M2 test steps 4, 7 and 9, plus the second-account check
      ("M2 re-test after the review fixes" below)
- [ ] Set M2 to `done`

**You test:** install the zip on a test WordPress (with Yoast, then Rank
Math), connect, see synced data in the app, publish the test post and check
it in WordPress and in Google's Rich Results Test.

Notes (M2):

- Protocol: `docs/plugin-protocol.md`. Verified WordPress / Yoast / Rank Math
  facts: `docs/wordpress-api-notes.md` (re-check on major versions).
- New env: `SITE_SECRET_KEYS` (required in production; a dev key was added
  to your `.env`), `STORAGE_DIR` (default `./storage`, git-ignored),
  `ALLOW_PRIVATE_SITE_URLS` (default on outside production).
- Migration 0003: `connect_codes.code_challenge`, `credential_id`;
  `sites.wp_endpoints`, `last_wakeup_at`, `last_synced_at`.
- New dependency: `sharp` (WebP). Plugin zip and translations are built in
  Node (no `zip`, gettext or WP-CLI needed on the VPS).
- Release a plugin version: bump `Version:` and `SEOA_VERSION` in
  `seo-articles.php`, then `npm run plugin:build -- --changelog "..."`.
  `APP_URL` at build time is baked into the zip, so build on the VPS (or with
  the production `APP_URL`).
- Test WordPress: Colima shares only the home folder, and this project is on
  the external SSD, so the plugin is copied into the container
  (`npm run wp:sync` after plugin changes), not bind-mounted. WP-CLI runs
  with `DISABLE_WP_CRON` (its cron spawn can't reach the web server and left
  a 60 s cron lock).
- Rank Math prints nothing on the front end until its account step is
  skipped or done; `wp:setup -- rankmath` sets `rank_math_registration_skip`.
  Real customers have done this already.
- End-to-end run on 2026-12-02 (WordPress 7.1.5, Yoast 28.9, Rank Math
  1.0.283, no SEO plugin): connect, sync, publish, update, refusal after a
  WordPress edit, update after the report, unpublish, app-side disconnect
  (plugin saw the signed `key_revoked`), reconnect (key v2), update check,
  dashboard widget. Bugs found and fixed on the way: GMT parsing of ack
  times, DNS guard with Node's Happy Eyeballs lookup and socket reuse,
  wake-up ping not moving a later pull forward, edit reports moving the
  baseline for commands written before the edit.
- For M5: article status changes on ack (`published` / `unpublished`) and
  importing `wp_change_reports` as `wordpress_import` versions are still to
  build; the ack already sets `wp_*` fields and `published_version_id`.
  (Done in M5 steps 7a and 7c.)
- For M7: alerts for `site_offline` and `publish_failed` incidents.
- Review fixes (2026-12-02, `M2_REVIEW.md`): plugin is now 0.1.1 (the zip
  in `storage/plugin/` is still 0.1.0; build a new one on the VPS before
  step 10). IP-address site URLs (like `http://192.168.1.237:8080`) only
  work because `ALLOW_PRIVATE_SITE_URLS` is on outside production; a real
  staging site needs a domain. Known gap (decide before launch): a site
  that really moves to a new domain gets a new site row when reconnected
  (1-site limit on Starter); the plugin says "połącz ponownie".
- Testing from other devices on the LAN: set `APP_URL=http://<LAN IP>:3100`
  and `WP_URL=http://<LAN IP>:8080` in `.env`, then `npm run wp:up` (the
  test WordPress takes both from `.env`). `next.config.mjs` allows
  `192.168.*.*` as dev origins. Changing `WP_URL` makes the app see a new
  site (old row stays until archived; the plugin pauses with "Adres tej
  strony różni się od połączonego" until you click "Połącz ponownie") and Yoast needs
  `npm run wp -- yoast index --reindex --skip-confirmation`.

M2 test steps (built 2026-12-02, waiting for your test). Tick each box as
it passes; write anything that fails under "Test findings" below, then set M2
to `done` when all pass:

- [x] 1. Restart the app so it picks up the new code and env: `npm run dev` and
      `npm run worker` (stop the worker you had running, it predates M2).
- [x] 2. `npm run wp:setup -- yoast` (WordPress at http://localhost:8080, login
      admin / admin, Polish, two authors, sample posts, our plugin, Yoast).
- [x] 3. In the app, give your account access (`/admin` → "Bezpłatny do") and make
      it admin (`npm run make-admin -- <email>`) for the test-post tools.
- [x] 4. WordPress → Ustawienia → Artykuły SEO → "Połącz" → confirm in the app →
      back in WordPress it says "Połączono".
- [x] 5. App → Strony → the site: connected, versions, authors, categories, tags
      and recent posts appear within a few seconds.
- [x] 6. "Opublikuj testowy wpis" → the post appears in WordPress with author,
      category "Test wtyczki", two tags, a WebP image with alt text, Yoast title
      and description, and FAQ in the JSON-LD (view source, or paste the page
      HTML into https://search.google.com/test/rich-results → "Kod"; the tool
      can't reach localhost).
- [x] 7. Edit the post's title in WordPress, then "Zaktualizuj testowy wpis": the
      app shows `changed_in_wp` and WordPress keeps your title. Click it again:
      now it updates. "Cofnij publikację" makes it a draft.
- [x] 8. `npm run wp:setup -- rankmath`, then "Opublikuj testowy wpis" again and
      check the Rank Math title, description and FAQ. Optionally
      `npm run wp:setup -- none` for the plugin's own output.
- [x] 9. Disconnect in the app ("Rozłącz stronę") → WordPress shows "Rozłączono w
      aplikacji" after its next check (or "Sprawdź teraz"); connect again.
- [ ] 10. Optional: install `storage/plugin/seo-articles-0.1.0.zip` on a real
      staging site (needs the app reachable from it, so a VPS or a tunnel).

Note: the agent's end-to-end run left a test login
`e2e-m2@example.test` (admin, free access) with `localhost:8080` connected.
Since D43 another account can no longer connect `localhost:8080` while that
row exists: archive it in `/admin` → "Strony" → "Archiwizuj" (re-test step
D below), and delete the login if you like.

M2 re-test after the review fixes (2026-12-02). On 2026-12-04 Adam postponed this
re-test and started M3; do it before launch, then set M2 to `done`. The test WordPress already
runs plugin 0.1.1 (`npm run wp:sync` was run); restart `npm run dev` and
`npm run worker` if they were started before the fixes.

- [ ] A. Steps 4, 7 and 9 above again (connect, `changed_in_wp` after a
      WordPress edit, disconnect and reconnect). Settings → Artykuły SEO
      should show "Połączono" as before, with no address notice.
- [ ] B. Second account: in a private window, sign up with another e-mail
      (the verification link is in the `npm run worker` output, no Resend
      key locally), give it access in `/admin` → "Bezpłatny do". In
      WordPress (logged in as admin in the same private window) click
      "Rozłącz", then "Połącz": the app says "Ta strona jest połączona z
      innym kontem. Skontaktuj się z nami." with "Wróć do WordPressa", and
      WordPress then shows "Ta strona jest połączona z innym kontem w
      aplikacji. Skontaktuj się z nami." In your normal window, click
      "Połącz" again: it connects to your existing site (next key version).
- [ ] C. `/admin` → "Strony" lists every site with its account and status.
- [ ] D. Archive the agent's `localhost:8080` row ("Archiwizuj", confirm):
      it leaves the list.

Test findings (M2):

- 2026-12-02: steps 1 to 9 passed (Yoast, then Rank Math; reconnect reused
  the site row with key v2); step 10 (real staging site) not done yet, do it
  once the app runs on the VPS, Adam testing over the LAN
  (app http://192.168.1.237:3100, WordPress http://192.168.1.237:8080 via
  `WP_URL` in `.env`). After changing the WordPress address, Yoast kept the
  old localhost URLs in its schema until `npm run wp -- yoast index --reindex
  --skip-confirmation` (Yoast's own cache, not our plugin).

## 3. Onboarding

Decided: D19. Needs: M2 review fixes (done 2026-12-02; Adam postponed his re-test A–D to
before launch on 2026-12-04); Anthropic docs check (Haiku 5.5); your OK on the
prompt edits for the guidelines field (shown as a diff before saving).

Anthropic key: a dev service-account key is in `.env` (`ANTHROPIC_API_KEY`,
service account `seo-saas`), it expires 2027-01-03. Create a separate production
key before launch. Adam is on a budget: keep a $5/month workspace spend limit
and estimate costs before each milestone (M3 estimate: about $0.01 per brief
on Haiku 5.5, around $1 in total).

- [x] Crawl homepage, service, about, contact pages and posts (up to ~15)
      (D44; `src/lib/crawl/`; pages from homepage links, synced posts and the
      sitemap; text capped at 110K characters ≈ 30–40K tokens)
- [x] `site-brief-builder` job (Haiku), cost logged (`brief-crawl` →
      `brief-generate` jobs, `src/lib/brief/runs.js`, `src/lib/ai/claude.js`)
- [x] Review screen: highlights low-confidence and inferred fields, shows the questions
      (`/app/sites/[id]/brief`)
- [x] Save brief as a new version; customer edits set `source: "customer"`
- [x] Deterministic merge after every AI run: customer values always win
      (`src/lib/brief/merge.js`)
- [x] Regenerate one field (`field:<path>`)
- [x] Authors screen: expertise, style notes, default author (`/app/sites/[id]/authors`)
- [x] Optional site-wide guidelines field ("what we want / don't want"), customer-only (D19)
- [x] Tests: brief merging (customer values always win) (`tests/brief-merge.test.js`,
      `tests/db/brief-runs.test.js`, `tests/crawl.test.js`, `tests/brief-i18n.test.js`)
- [x] Prompt edit approved (D46): one `guidelines` row in `brief-schema.md`
- [x] Post authors in the sync (plugin 0.1.2) and each user's post titles in
      the brief input; no role filter in the app (custom roles allowed)
- [x] New authors created in WordPress from the app (D47): `upsert_author`
      command, optional e-mail (placeholder `@autor.invalid`), customer-typed
      bio written to WordPress (`tests/db/author-accounts.test.js`)

**You test:** onboard 2 or 3 of your client sites, check the brief is
accurate, edit fields, regenerate, confirm your edits survive.

Notes (M3):

- Flow: the plugin's first full sync (posts part, `last`) starts onboarding
  once per site (`maybeStartOnboarding`); "Utwórz profil firmy" on the site
  page does the same. `brief-crawl` reads the site, `brief-generate` calls
  Haiku 5.5 (effort `medium`, streaming), normalises the reply against the
  field registry (`src/lib/brief/fields.js`, also the edit allow-list),
  applies `brief_customer_fields` last, renders guidelines and preset flags,
  and stores a `draft` version. "Zatwierdź profil" makes it active (sets
  `sites.active_brief_version_id`, approval mode and days, `onboarding` →
  `active`). Customer edits on an approved brief stay approved; new AI runs
  are drafts until approved. Regenerating a field the customer set removes
  their value first (they asked for it; logged in `audit_log`).
- Only the app writes `source: "customer"`; the model's own "customer"
  labels become "inferred". The model's remarks about the sitemap and
  structured data are dropped: the crawl checks those itself
  (`no_schema`, `sitemap_missing`, `sitemap_html`, `home_noindex`).
- Presets: AI detection only switches flags on (industry code also implies
  its flags); `bible_translation_code` stays NULL until UBG is loaded in M6.
- Authors come from the plugin's user sync (everyone with `edit_posts`, any
  role name, incl. custom roles like WooCommerce's shop manager), never from
  author pages. Since plugin 0.1.2 the post sync also sends `post_author`
  (`wp_posts.author_wp_user_id`, migration 0005), and the brief builder gets
  each user's 10 newest post titles (`wp_users[].posts` in the input JSON;
  prompt files unchanged) to infer expertise. An older plugin's sync keeps
  stored authors. AI fills expertise and style only while still AI-owned;
  authors the model names that aren't synced users are dropped.
- Migration 0004: `brief_runs.crawl`, `requested_by`, one active run per
  site; Haiku 5.5 rows in `price_book` (normal and `:long` > 100K prompt).
- New dependencies: `@anthropic-ai/sdk` 1.17.0, `node-html-parser` 9.0.7.
  `ANTHROPIC_API_KEY` is now in the config schema (required in production).
- Agent's real run on 2026-12-04 (test WordPress, 8 pages): 10,978 input +
  6,063 output tokens (1,855 thinking), $0.0041, 24 s. Page fetches are
  logged at $0. Agent left a test login `e2e-m3@example.test` (admin, free
  access) with a test site "E2E M3 test"; delete it if you like.

M3 test steps (built 2026-12-04, waiting for your test):

- [x] 1. Restart `npm run worker` and `npm run dev` (done by the agent on
      2026-12-04: both run detached, logs in `storage/logs/dev.log` and
      `storage/logs/worker.log`, e.g. `tail -f storage/logs/worker.log` for
      sign-up links; stop them with `pkill -f "seo-saas/node_modules/.bin/next dev"`
      and `pkill -f src/worker/index.js`). The test WordPress runs plugin
      0.1.2 and a sync after the restart stored the post authors.
- [x] 2. Your connected test site: site page → "Utwórz profil firmy" (it
      had its first sync before M3, so it doesn't start by itself). Within
      about a minute "Otwórz profil firmy" shows the draft: coloured fields,
      questions at the top, technical notes at the bottom.
- [x] 3. Edit a few fields (a text, a list, a choice, "Usługi"), check the
      field says "Twoja wersja" and its question disappears. "Zatwierdź profil".
- [x] 4. "Odczytaj stronę ponownie", wait, and check your edits are unchanged.
      "Uzupełnij ponownie (AI)" on one field: only that field changes.
- [x] 5. Write guidelines ("Wytyczne"), save. Authors page: edit expertise,
      set the default author.
- [ ] 5b. (Postponed to before launch, 2026-12-04.) Authors page → "Dodaj nowego autora": name, expertise, a short
      bio, no e-mail. Within a minute it shows as a normal author (WordPress
      → Użytkownicy: role Autor, e-mail `…@autor.invalid`, bio filled in).
      Edit the bio in the app and check it changes in WordPress. Try an
      e-mail that already has a WordPress account: the author shows the
      "ten e-mail ma już konto" error and can be removed.
- [x] 6. (2026-12-04: lifehousepoznan.pl, 2 runs, approved.) Real client sites: `/app/sites` → "Dodaj stronę bez wtyczki
      (administrator)" → enter the URL. Read the brief: accurate? Polish
      questions sensible? Any wrong guess marked "pewne"? (No authors without
      the plugin.) Each run costs about $0.005–0.01; see `/admin` later (M7)
      or the `api_calls` table.
- [ ] 7. Optional: a fresh connect (e.g. after "Archiwizuj" in `/admin` and
      reconnecting) starts onboarding by itself after the first sync.

Test findings (M3):

- 2026-12-04: Adam tested steps 2–6 (test WordPress and lifehousepoznan.pl),
  no issues found. Step 5b (new authors from the app) postponed to before
  launch, like the M2 re-test A–D; step 7 not run.

## 4. Keyword planning

Decided: D6 (Haiku, Sonnet fallback), D9 (Tue + Thu 9:00, editable), D11
(`data_market` sent by app), D17, D20, D48 to D52. DataForSEO docs checked
2026-12-04; planner prompt edits approved (D48).

- [x] Map `brief.search` to DataForSEO location and language codes
      (`src/lib/dataforseo/market.js`: Poland 2616 / `pl` for Labs; city SERP
      codes from a bundled table of 973 Polish cities for local businesses)
- [x] DataForSEO jobs: keyword ideas (with volume, CPC, competition,
      difficulty and intent in the same rows), SERP + People Also Ask, AI
      keyword data behind `DATAFORSEO_AI_VOLUME` (off, D49). Separate
      difficulty / intent / Google Ads volume calls aren't needed (D49)
- [x] `keyword-planner` seeds mode, then plan mode per seed (`plan-seeds`,
      `plan-run` jobs, `src/lib/planning/runs.js`)
- [x] `checkPlan` gate (fail: one retry on Sonnet 5.5 with failures appended,
      then `failed_check`, nothing reaches the calendar; an unparseable
      reply counts as a failed attempt)
- [x] Keyword bank with dedup on `queryKey` (`/app/sites/[id]/keywords`)
- [x] Content calendar: reorder, skip, swap; kept ~5 weeks ahead
      (`/app/sites/[id]/calendar`, daily top-up 05:15 Warsaw, D50, D52)
- [x] Add your own title (optional keyword, notes, date) → planner `manual`
      mode keeps the title word for word, `checkPlan` runs, clash warning (D17)
- [x] Topic approval: AI topics stay "proposed" until approved on preset
      sites (church, health, legal); optional setting for others (D20)
- [x] Replanning: any item not yet being written can be edited, swapped,
      moved or skipped. Monthly planning only fills free slots and never
      changes items the customer added or edited (D24)
- [x] Tests: plan gate integration, scheduling (`tests/db/planning.test.js`,
      `tests/db/calendar.test.js`, `tests/schedule.test.js`,
      `tests/db/dataforseo.test.js`; 244 tests pass)

**You test:** run planning on a real site, check the keywords make sense for
the business and location, reorder and skip calendar items, add your own
title and check it stays unchanged, approve a proposed topic on a church site.

Notes (M4):

- Flow: approving a brief queues `plan-topup` (also daily, after every run,
  and after skip / swap / settings changes). Top-up fills free slots in the
  ~5-week horizon from reserve; if slots stay free it starts a `plan` run for
  a seed not researched in 30 days, or a `seeds` run when none is left. A
  plan run stores its DataForSEO data in `plan_runs.input` before the AI
  step, so a job retry never buys the data twice. Jobs beyond the free slots
  go to `reserve`. The seed is marked researched whatever the outcome.
- Caps (D52): 2 plan runs per site per day, 8 per 30 days, 1 seeds run per
  day, 10 own titles per day. A site needs an approved brief and customer
  access; the daily run skips sites that aren't connected (admin-only test
  sites plan when started by hand: "Uzupełnij kalendarz teraz").
- Writing lead time (D33): first usable slot is publish date − approval
  window − 1 day, at least an hour ahead. Customers pick any date for their
  own title, at the site's hour.
- Migration 0007: `calendar_items.status` gains `reserve`, dates nullable
  (check constraint), `skip_reason`, `warnings`; `plan_runs.reason`,
  `requested_by`, one active run per site; Sonnet 5.5 rows in `price_book`.
  DataForSEO calls are priced from the `cost` each answer reports.
- New env: `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` (required in
  production), `DATAFORSEO_BASE_URL` (sandbox: `https://sandbox.dataforseo.com`,
  free dummy data), `DATAFORSEO_AI_VOLUME` (0).
- AI search volume: Poland / Polish supported (checked 2026-12-04, free
  locations call); switched off to save cost (D49). Turning it on adds about
  $0.02 per seed.
- Agent's runs on 2026-12-04 (test site "E2E M3 test", owner
  `e2e-m3@example.test`, password reset to `e2e-m4-Test-Pass-2026`):
  sandbox data → seeds (6) → plan (Haiku planned nothing from the English
  dummy data and said so) → plan (`wrong_market`) → daily cap; $0.0045 in
  Haiku. Then one own title on the live API: 50 keywords + SERP $0.020,
  Haiku $0.004; title kept, real Polish PAA questions and volumes. Six
  sample topics were placed on that site by a script (no AI) to check the UI.
- Real Haiku plan calls used ~11K input / ~0.8–1.6K output tokens (about
  $0.002 each), less than estimated.
- For M5:
  - ~~The SERP organic URLs come back as `google.com/goto?url=…` redirect
    links~~ Fixed 2026-12-06 (D64): `resolve_goto_urls: true`. A few may
    still come back unresolved; the writer must skip those, and
    `serp_snapshots` holds the planner's SERPs for reuse.
  - Several real keywords have difficulty `0`. This may be genuine for
    low-competition Polish phrases; watch it.
  - Writing must use `calendar_items.job` (`job.id` = item id,
    `suggested_title` = the customer's title when set) and add
    `calendar_items.notes` as `job.notes` (D19).
  - The D30 swap (topic not approved at `write_start_at`) and the reminder
    are part of the write scheduler.
  - When the approval window changes (approval mode or days in the brief),
    recompute `write_start_at` of editable items (`reslot()` does it for day
    changes). Done in step 5c: Ustawienia's `saveApprovalSettings` reslots.
  - Own sources (D18): `customer_sources` UI; `source_mode` is stored but
    not shown yet.
  - Own titles whose manual plan failed have `job = NULL`: never write them
    (the calendar offers "Przygotuj ponownie").

M4 test steps (built 2026-12-04, waiting for your test). DataForSEO calls
here are real and cost money: about $0.03 per seed, $0.02 per own title.

- [ ] 1. In the DataForSEO panel (https://app.dataforseo.com/), set a daily
      spend limit (e.g. $1). The account already answers API calls.
- [ ] 2. Restart `npm run worker` and `npm run dev` (the agent restarted
      them on 2026-12-04; skip if still running).
- [ ] 3. Real site: open lifehousepoznan.pl (brief approved) →
      "Kalendarz artykułów" → "Uzupełnij kalendarz teraz". Within 1–2
      minutes topics appear (it's a church site, so they say "Do
      akceptacji"). Check: Polish, about the church's real topics, Poznań
      where it makes sense. "Bank słów kluczowych" shows the researched
      phrases with volumes ("brak danych" where missing).
- [ ] 4. "Akceptuję temat" on one, "Odrzuć temat" on another (a topic from
      reserve takes its date, or the next planning does).
- [ ] 5. "Wyżej" / "Niżej", "Pomiń" (later topics move up a date), "Inny
      temat" (same date, other topic), then "Przywróć" in "Pominięte".
- [ ] 6. "Edytuj" a topic: change the title, add notes; it shows "Zmieniony
      przez Ciebie".
- [ ] 7. "Dodaj własny temat" with a title, optional phrase and date. Within
      a minute: same title word for word, phrase stats filled in, a warning
      if it clashes with a planned topic or existing post.
- [ ] 8. "Dni i godzina publikacji": e.g. Mon + Wed 8:00, save; editable
      topics move to the new days in the same order.
- [ ] 9. Optional: your test WordPress site (after its brief is approved)
      plans without "Do akceptacji" unless you tick "Chcę akceptować
      tematy…".

Test findings (M4):

- 2026-12-06, lifehousepoznan.pl (church): calendar stayed empty. Not a
  crash: seeds run + 2 plan runs all `ok`, 0 items, then the daily cap (2 plan
  runs) stopped further runs. Cause: brief `topics.in_scope` mirrored the
  site's subpages (Baby Room, LifeGrupy, chrzest, Szkoła Liderów), so all 8
  seeds were local "X Poznań" phrases. DataForSEO `keyword_ideas` returned
  unrelated matches (Catholic parishes, other denominations; for "pierwsza
  wizyta w kościele Poznań" 98 of 100 were "okulista poznań" etc.) and Haiku
  rightly skipped them all (9 keywords in the bank, all `skip`). The
  planner's note ("data doesn't fit, try other seeds") isn't shown to the
  customer in plain words. Remaining 6 seeds are the same kind.
  Fix before M5 (D57):
  - [x] `keyword-planner` seeds mode: for the `church` preset, mostly
        nationwide faith / Bible questions without a city ("jak się modlić",
        "jak zacząć czytać Biblię", "co Biblia mówi o lęku", "chrzest
        dorosłych"), at most 1 to 2 local seeds. Prompt edit shown to user first
        (approved 2026-12-06: at most 2 place seeds for church; seeds written
        as searches, never page or programme names; `seeds_researched[].result`
        = `planned` | `no_fit` | `failed` so a failing kind isn't repeated)
  - [x] `site-brief-builder`: `topics.in_scope` = questions people search that
        the business can credibly answer, not a list of its pages; existing
        subpages go to `already_covered` and fitting ones to `money_pages`;
        church preset defaults to Bible and faith. Prompt edit shown first
        (approved 2026-12-06; also step 9 `proposed_guidelines`)
  - [x] AI-proposed guidelines (D57): draft shown on the brief screen, only
        used after the customer clicks to accept or edits it. Stored as
        `proposed_guidelines` in the brief version; `stripDrafts()` removes
        it from every skill input (planner, `existing_brief`, and the writer
        in M5 via `renderBrief`). "Wstaw propozycję do pola" only fills the
        box; nothing is used until "Zapisz". Hidden once the saved
        guidelines contain it
  - [x] Empty plan run (0 items because the data doesn't fit): status
        `no_fit`, plain Polish notice in the calendar ("…sprawdzamy kolejne
        tematy" or, when stopped for today, "jutro spróbujemy innych"), the
        top-up tries the next seed at once, not counted against the plan-run
        caps; own caps 4 per day / 12 per 30 days (about $0.03 each)
  - [x] Check DataForSEO docs for a phrase-containing keyword endpoint for
        narrow seeds: `keyword_suggestions/live` (D59)
  - [x] Admin "Resetuj limit" per site in `/admin` (D58): stores who, when
        and why (`plan_limit_resets` + `audit_log`); cap counting starts
        after the reset; plan_runs and costs stay untouched; customers never
        see it
  - [x] All limits in one file: `src/lib/limits.js` (`LIMITS` for the app
        caps, `planLimits()` reads articles, revisions and sites from the
        `plans` table, `PLAN_DEFAULTS` = the starter seed as fallback)
  - [ ] Re-plan lifehousepoznan.pl after the fixes: the 6 unused seeds were
        deleted 2026-12-06 (the 2 researched ones stay, so seeds mode sees
        them as `no_fit`). Waiting for your test below (brief refresh +
        approval + planning cost money, so you start them)

  Agent's notes (2026-12-06):
  - Migration 0008: `plan_runs.status` gains `no_fit`, table
    `plan_limit_resets`. No new env vars.
  - The two plan runs of 2026-12-05 stay `ok` (history unchanged); seeds
    mode reports them as `no_fit` (ok with nothing placed). They still count
    against today's cap until 2026-12-06 ~00:48 UTC, or use "Resetuj limit".
  - The current lifehouse brief predates the new prompt: `in_scope` still
    lists Baby Room, LifeGrupy, Szkoła Liderów. A full refresh ("Odczytaj stronę
    ponownie") rebuilds it and adds `proposed_guidelines`; your saved
    guidelines and any field you edited are kept (customer values win).

  - Brief re-read 2026-12-06 (v6): only 2 of 13 `in_scope` were Bible /
    faith, the rest were ministry pages phrased as questions. With your OK
    added a church rule (at least 9 of 13 about Bible / faith; questions a
    church page answers go to `already_covered`; no "(lokalne)" labels or
    venue directions). Re-read by the agent (v7, $0.014): 11 of 13 Bible /
    faith, good `proposed_guidelines`. Two AI errors left: a nonsense
    `say_dont_say` pair inferred from doctrine, and a CTA link (Spotkania
    Hej!) not matching the customer's CTA text ("dołącz do nas w niedzielę",
    saved from your account 2026-12-04 in the M3 test). With your OK added
    to `brief-schema.md`: `say_dont_say` only real substitution pairs from
    the site or the customer (else empty + question), and the three goal
    fields must agree (a customer `cta_text` decides the page). Re-read v8
    ($0.015): `say_dont_say` empty with a question, CTA → Spotkania
    niedzielne with a concrete outcome, 12 of 13 topics Bible / faith.
    For you: re-add your line about the Catholic church to the guidelines,
    then approve.

  - 2026-12-06 planning result on lifehousepoznan.pl: 5 topics, 4 from the
    seed "jak się modlić" back to back (12-10 → 12-22), then the daily cap.
    Fixed in code (D61, no AI cost). Your review of the topics: "Jak modlić
    się do Ducha Świętego?" doesn't fit (search intent is mostly Catholic
    novenas / litanies; NT pattern is prayer to the Father, through Jesus, in
    the Spirit): you reject it. Open, not built:
    - "jak się modlić" + "jak się modlić wieczorem" are near-duplicates
      (cannibalisation); `checkPlan` doesn't catch it. Ask before changing
      the planner prompt or the gate.
    - Bank has "jak modlić się za wstawiennictwem" (Catholic sense:
      intercession of saints) as `support`. Suggested fix: a line in the
      site's guidelines ("Modlimy się do Ojca przez Jezusa w Duchu Świętym.
      Nie piszemy o modlitwach do świętych, za wstawiennictwem świętych,
      nowennach ani litaniach."). Writer must not use it.
    - "Jak się modlić wieczorem: prosta modlitwa na koniec dnia": you
      reject it too (near-duplicate, and the title promises a set prayer
      text; the church prays in its own words). Evening prayer can be a
      section of "Jak się modlić?" via that topic's notes.
    - Seasonal topics (Christmas on 12-24): the planner doesn't know the
      calendar. Idea for later.

  M4 fix test steps (2026-12-06). Costs: brief refresh about $0.01 (Haiku),
  planning about $0.03 per seed, at most about $0.20 a day for this site.

  - [x] 1. Restart `npm run worker` and `npm run dev` (new prompts are read
        at worker start; migration 0008 is already applied locally). Done by
        the agent 2026-12-06; logs in `storage/logs/`.
  - [ ] 2. lifehousepoznan.pl → "Profil firmy" → "Odczytaj stronę
        ponownie". When it finishes: "Tematy, o których możemy pisać" lists
        faith / Bible questions (at most 2 with Poznań), the ministries are
        under "Tematy już opisane na stronie", and "Wytyczne" shows "Nasza
        propozycja…". Click "Wstaw propozycję do pola", edit if you like,
        "Zapisz" (your existing line about the Catholic church must stay).
        "Zatwierdź profil".
  - [ ] 3. `/admin` → "Strony" → lifehousepoznan.pl → reason, "Resetuj
        limit". Check "Ostatni reset" appears.
  - [ ] 4. Calendar → "Uzupełnij kalendarz teraz". Expect a seeds run (new,
        mostly nationwide faith seeds), then plan runs. Topics appear "Do
        akceptacji". If a seed fits nothing, the calendar says so in plain
        Polish and moves on by itself (admin box shows `no_fit`).
  - [ ] 5. "Bank słów kluczowych": phrases related to the seeds (no
        "okulista poznań"-type rows).

## 5. Article pipeline

Decided: D7 (new skills, reviewed by user first), D8 (8 per month, pooled),
D10 (basic indexing check), D18, D19, D53 (summarizer base), D54 (fact-checker
base), D55 (citations feature, later), D56 (UX plan first). Needs: Anthropic (incl. Batch API)
and Pixabay docs check.

- [x] Before building (D56): UX plan for the review queue and article editor
      with the `impeccable` skill;
      a small `DESIGN.md` (colours, type, spacing, components). User reviews
      before the screens are built. Written 2026-12-06: `docs/ux-plan.md`,
      `DESIGN.md`, `PRODUCT.md` (sketches in `.impeccable/mocks/pro/`, not in
      git). Approved by Adam 2026-12-06; editor library: Tiptap 3 (D73)
- [x] Shell and design system (D65, D66): tokens in `globals.css`, Geist,
      top bar with avatar menu, grouped icon sidebar and plan usage, shared
      components; restyle existing screens (`docs/ux-plan.md` sections 2
      and 7). Built 2026-12-06, waiting for your test (steps below). ⌘K
      search comes with the end-of-M5 work (D68), not in the shell

  Agent's notes on the shell (2026-12-06):
  - Files: `src/components/shell/` (layout, top bar, sidebar, avatar menu,
    phone drawer, nav config), `src/lib/shell.js` (sites, plan name, this
    month's usage per site, articles waiting), shared pieces and class
    strings in `src/components/ui.js` (`ui.*`, `Button`, `Panel`,
    `PageHeader`, `Pill`, `KdBadge`, `ProgressSteps`, `PageSkeleton`).
    New dependency: `lucide-react` 1.88.0 (icons, ISC licence).
  - Sidebar items for screens not built yet (Artykuły, Mapa tematów,
    Dziennik pracy, Ustawienia) show greyed with "wkrótce"; flip `soon` in
    `src/components/shell/nav.js` when each route exists.
  - New page `/app/sites/[id]/connection` ("Połączenie z WordPress"): the
    connection details, sync and disconnect, data read from WordPress, the
    plugin how-to (when not connected) and the admin test post moved here
    from the site page. The site page is now a short "Przegląd" until the
    dashboard (D68). `/app/connect` stays the plugin's handshake page.
  - Plan usage counts this month's articles per site (publish date in the
    site's time zone, failed/duplicate not counted) and `revision_quota`.
    Assumes `articles_per_month` is per site; with 1 site per plan that's
    the same thing.
  - "Pomoc i kontakt" (D71, added 2026-12-06): opens an e-mail to
    `SUPPORT_EMAIL` (new env var, in `.env.example`); hidden while it is
    empty. Test: set it in `.env`, restart `npm run dev`, open the avatar
    menu.
  - Polish number format groups only from 10 000; tables pass
    `useGrouping: "always"` so volumes read "2 900" as in `DESIGN.md`.
  - No dark mode: `dark:` classes never apply (custom variant in
    `globals.css`) and were removed from the screens.
  - No behaviour changed; lint, 273 tests and `next build` pass.

  Shell test steps (no API costs):

  - [ ] 1. Open the app (http://192.168.1.237:3100, the `APP_URL`; plain
        localhost fails Better Auth's origin check). Dark top bar, white
        sidebar with groups Treści / SEO / Twoja strona, plan box at the
        bottom ("Plan Starter · grudzień", meter, "0 z 8 artykułów · 0 z 8
        poprawek").
  - [ ] 2. Click through Przegląd, Kalendarz, Słowa kluczowe, Profil firmy,
        Autorzy, Połączenie z WordPress: active item highlighted, every
        screen works as before (approve topics, reorder, edit, save the
        profile).
  - [ ] 3. Avatar menu (top right): name and e-mail, Moje konto, Płatności
        i plan with the plan tag, Panel administratora (admin only),
        Wyloguj. Esc and clicking outside close it.
  - [ ] 4. As admin with several sites: the site chip in the top bar is a
        dropdown; switching keeps you on the same screen (e.g. Kalendarz).
  - [ ] 5. Phone (or a window under 1024px): menu button opens the sidebar
        as a drawer; tapping an item closes it. Buttons are at least 40px
        tall under 640px.
  - [ ] 6. Polish letters render in Geist (ą ę ł ń ó ś ź ż), numbers read
        "2 900" in Słowa kluczowe and Kalendarz.
- [ ] Articles list (tabs, status mapping) and review screen (desktop rail,
      phone layout with foldable checks, inline approve / revision)
- [ ] Topic page "Dlaczego ten temat": reasons built from stored data (no
      AI), top 10 from `serp_snapshots`, PAA, phrases, notes and sources
- [x] Ustawienia page (publish days and hour, approval mode, topic approval;
      built step 5c)
- [x] End of M5 (D68): dashboard "Przegląd", Mapa tematów, Dziennik pracy
      (`site_events` table, D67), keyword scatter (`dataviz` skill), ⌘K search
  - [x] 6a Dziennik pracy: `site_events` table, events from the jobs, page
  - [x] 6b Mapa tematów + stored money-page phrases
  - [x] 6c Przegląd dashboard + keyword scatter (also on Słowa kluczowe)
  - [x] 6d ⌘K search
  - [x] Later with publishing: events `article_published` (with the
        indexing check) and connection problems (new codes need a migration:
        `site_events_code_check`). Done in 7a and 7d (`article_index_ok`,
        `article_index_problem`)
- [x] Store the planner's `money_page_opportunities` (today only in
      `plan_attempts.output`) for "Frazy dla Twoich stron" (step 6b)
- [x] Together with the UX plan (asked 2026-12-06): nobody waits forever,
      no manual refresh needed. Found in M4 code:
      - Calendar: "Uzupełnij kalendarz teraz" only queues a top-up job; the
        page re-renders before a `plan_runs` row exists, sees nothing active
        and stops auto-refreshing. Same gap between the seeds run and the
        next plan run. Fix: treat a queued `plan-topup` job (or a run
        finished in the last ~30 s with a follow-up queued) as "working"
      - Brief, calendar, own titles: no "stuck" state. A run with no
        progress for ~5 min shows a calm "Trwa to dłużej niż zwykle, damy
        znać" instead of "pracujemy…" forever; the 10-minute `maintenance`
        job marks runs stuck for ~15 min as failed (retry once, then visible
        to the admin as an error)
      - Progress shown as steps ("czytamy stronę → piszemy profil →
        gotowe"; "wybieramy tematy → sprawdzamy wyszukiwania → planujemy")
        in the UX plan's loading pattern, used by every M5 screen (article
        generation takes minutes, Batch API up to hours: say when to expect
        it and that we email when it's ready)
      - Polling with `router.refresh()` stays (no WebSocket in v1); stop
        polling when the tab is hidden
  Agent's notes on the waiting pattern (2026-12-06):
  - One poller, `src/components/app/live-refresh.js` (`LiveRefresh`),
    replaces `AutoRefresh` on Przegląd, Profil firmy, Kalendarz and
    Autorzy: every 5 s, paused while the tab is hidden, keeps going 30 s
    after the work stops (covers the gap between one job and the next),
    gives up after 30 min without a pause.
  - The calendar counts a queued `plan-topup` job as working
    (`queuedTopUpSince()` in `src/jobs/live.js`, pg-boss `findJobs`), so
    "Uzupełnij kalendarz teraz" no longer stops refreshing before the run
    exists.
  - Named steps (`src/lib/progress.js`, `WorkProgress` and `ProgressSteps`
    in `ui.js`, texts in `Progress.*`): brief "Czytamy stronę → Piszemy
    profil → Gotowe", planning "Wybieramy tematy → Sprawdzamy wyszukiwania →
    Planujemy", own title "Sprawdzamy frazę → Planujemy" (inside the
    calendar item, replaces the "Przygotowujemy…" badge). The box also says
    the customer can close the page.
  - New columns `brief_runs` / `plan_runs`: `updated_at` (last progress)
    and `swept_at`. Migration `0010_run_progress` (old rows backfilled from
    `finished_at` / `created_at`).
  - No progress for 5 min → "Trwa to dłużej niż zwykle, damy znać" (amber).
  - `maintenance` step `stuckRuns` (`src/jobs/stuck-runs.js`): a run with
    no progress for 15 min and no live pg-boss job (waiting, retrying or
    running) is queued once more on the queue of its step; stuck again →
    `failed` with error "stuck: no progress for 15 minutes after one retry"
    (the admin sees it on the brief page and in the calendar attempts).
    Runs whose job is still waiting or retrying are left to pg-boss, so a
    stopped worker shows "taking longer", not a failure. A retry costs at
    most one more Haiku call (about $0.01); a plan run reuses its stored
    DataForSEO data.
  - "damy znać" is a promise: the e-mail for finished work comes with the
    pipeline e-mails (ux-plan section 5). The article steps (Batch, ~2 h
    slow limit) and the revision and publish steps come with those screens.

  Waiting test steps (no API costs unless you start a run):

  - [ ] 1. Kalendarz: click "Uzupełnij kalendarz teraz". A box with steps
        appears at once and the page updates on its own until the new
        topics show (no manual refresh). Cost: one plan run, about $0.03
        (DataForSEO + Haiku), only if a slot is free.
  - [ ] 2. Profil firmy: "Odczytaj stronę ponownie" (about $0.01, Haiku).
        Steps go Czytamy stronę → Piszemy profil, then the new draft shows
        by itself.
  - [ ] 3. While a run works, switch to another tab for a minute and come
        back: the page updates right away.
  - [ ] 4. Own title: add one in Kalendarz; the item shows "Sprawdzamy
        frazę → Planujemy" and then its data, without a refresh.
  - [ ] 5. Optional, stuck run: stop the worker, start a profile refresh,
        wait 5 min: the line turns amber ("Trwa to dłużej niż zwykle").
        Start the worker again: the run continues and finishes.
- [x] Calendar reorder by drag and drop (asked 2026-12-06, built step 5b): drag a topic
      onto another date; topics in between shift by one slot. "Wyżej" /
      "Niżej" stay as the keyboard and screen-reader fallback (and on
      touch, if dragging is awkward there). Only editable items can be
      dragged or be dropped on (D24); everything moved counts as moved by
      the customer (`customerEditedAt`), so D61 spreading never moves it
      back. Design it in the UX plan; one server action that sets the new
      order in one transaction
- [x] SERP research and page fetching (built 2026-12-06, runs only with
      `ARTICLE_PIPELINE=1`)
- [x] Source summaries (Haiku) into the research pack (built 2026-12-06;
      the new prompt waits for your review, below)
- [x] Your review of the two new prompts (D7): `skills/source-summarizer/`
      and `skills/fact-checker/`. Approved 2026-12-07 (D118), with one fix:
      the fact checker's output format now lists the church red-flag codes
      `misquoted_scripture` and `doctrine` (SKILL.md had them, the format
      didn't)

  Agent's notes on the pipeline, step 1 (2026-12-06):
  - Docs re-checked for M5 (Anthropic, 2026-12-06): `claude-sonnet-5-5`
    $2 / $10 per MTok, `claude-haiku-5-5` $0.10 / $0.50 (up to 100K-token
    prompts), Batch API half price (Sonnet $1 / $5, Haiku $0.05 / $0.25),
    batches finish within 24 h (most within 1 h), results kept 29 days,
    `custom_id` 1 to 64 characters `[a-zA-Z0-9_-]`, expired requests are
    not billed, `fallbacks` is not allowed in a batch request.
  - New prompts, written from D53 and D54, for your review:
    - `skills/source-summarizer/` (SKILL.md, `references/source-rules.md`,
      `references/output-format.md`): one Haiku call per article reads all
      fetched pages, writes `serp_notes` (what the top results cover, gaps,
      format), keeps at most 8 citable sources (customer sources always
      first), rejects the rest with a reason (competitor, vendor blog,
      undated listicle, forum, outdated, …). Every key fact carries the exact
      quote from the page.
    - `skills/fact-checker/` (SKILL.md, `references/claims.md`,
      `references/output-format.md`): splits the article into single
      claims (RAGAS faithfulness), judges each only against the writer's
      sources or the brief, checks that every link supports the exact claim
      it is on (DeepEval citation faithfulness). Red flags: `no_source`,
      `contradicts_source`, `wrong_link`, `business_mismatch`; style issues
      are notes only. Not called by the code yet (comes after the writer).
    - Credits: `cite-me` (NicoSKOOL/content-revival, MIT, same holder as
      `NOTICE-ai-ranking-LICENSE`) in `skills/README.md`;
      `skills/fact-checker/NOTICE-apache-2.0` keeps the Apache-2.0 licence
      with both projects' copyright lines. `CLAUDE.md` lists the five skills.
  - Handoff (`src/lib/articles/handoff.js`, `maintenance` step `handOff`,
    every 10 min): a scheduled item whose `write_start_at` came becomes an
    article (`researching`, frozen `brief_version_id` and job with the
    customer's notes, manual flag from the site), the item turns
    `handed_off` and `article-research` is queued, in one transaction.
    Only for active sites of customers with access, after a brief is
    approved; an own title still waiting for its data lookup waits.
    D30: an unapproved topic swaps dates with the next approved planner
    topic (never a customer-added, moved or edited one) and that one is
    written; with none it goes back to reserve. The reminder e-mail comes
    with the pipeline e-mails.
  - Switch `ARTICLE_PIPELINE` (default 0, in `.env.example`): with 0 no
    item is handed off, so nothing is bought.
  - Research (`src/lib/articles/research.js`, `pages.js`, queue
    `article-research`, 3 retries): SERP from `serp_snapshots` when under
    30 days old, otherwise bought fresh ($0.002); up to 8 top results read
    (not the customer's own site, Google redirects, social, video,
    marketplaces, forbidden competitors) plus up to 3 official pages they
    link to (gov.pl, edu, europa.eu, …, most linked first); customer
    sources first (URLs read, pasted text as is); "only my sources" reads
    nothing else. Private addresses always refused, redirects to any public
    host (max 4), every fetch logged in `api_calls` (`page_fetch`, cost 0),
    text capped at 12K characters a page, 20K a customer source, 140K in
    all (~40K tokens, far below Haiku's 100K price step).
  - The app keeps a key fact only when its quote is on the fetched page
    (quotes, dashes and spaces folded), uses the fetched URL never the
    model's copy, and drops research sources left without facts. The pack
    (`research_packs`) holds exactly what the writer gets; `serp_raw` keeps
    the pages and what was dropped (`SCHEMA.md`). Article moves to
    `writing`; the writer job is the next step.
  - A retry reuses the stored pages (the summary run holds its input
    before the AI call). After the last retry the article is `failed`
    (admin view comes with the articles screens).
  - Cost per article, estimated: SERP $0 to $0.002, Haiku summary about
    $0.005 to $0.01 (up to ~40K tokens in, ~4K out). With the writer in
    Batch (~$0.06 to $0.08) and the fact check (~$0.005) an article should
    stay near $0.10.
- [x] Your own sources per article (D18): URLs or pasted text, up to 10;
      "my sources + research" by default, "only my sources" option (topic
      page, step 5a)
- [x] Per-article notes passed to the writer in `job.notes` (D19)
- [x] `content-writer` (Sonnet), via Batch API for scheduled articles (built
      2026-12-06, behind `ARTICLE_PIPELINE`)
- [x] Writer gets the prompt presets too (`presets: promptPresetsFor(site)`,
      D62): church articles grounded in Scripture, vocabulary, prayer in your
      own words, calm comparisons, healing / mental-health care. Moved from
      M6 so the lifehouse test articles already follow it
- [x] `lintArticle` gate: one retry with failures appended, then `needs_review`
      → D70 recovery (code fixes, one targeted repair, then topic swap; admin
      failure statistics per rule)
- [x] Fact-check pass (Haiku); red flags block publishing (built 2026-12-06;
      red flags → D72 recovery)

  Agent's notes on the pipeline, step 2 (2026-12-06):
  - Docs re-checked (Anthropic pricing and batch pages, SDK 1.17.0 types):
    Sonnet 5.5 batch $1 / $5 per MTok; batches up to 100,000 requests or
    256 MB; results when all are done or after 24 h; result types
    succeeded / errored (`error.error.type`) / canceled / expired. The pages
    list no batch price for cache writes or reads, so the writer uses no
    prompt caching for now (it would save under $0.01 an article).
    Migration `0011_batch_prices` adds the `:batch` rows to `price_book`.
  - `src/lib/ai/batch.js`: one batch per request (`custom_id` =
    `ar-<run id>`), its `api_calls` row written before the submit and priced
    when the result arrives; the `batch-poll` job (every 5 min) collects
    ended batches. Status polls aren't logged (free, no customer). The
    1-hour sweep of pending `api_calls` now waits 30 h for batch rows.
  - `src/lib/articles/writer.js` (queues `article-write`,
    `article-fact-check`): research queues the writer. Batch while the
    customer still gets the full approval window plus 12 h after it,
    otherwise a direct call (D33). The writer gets the frozen brief version,
    the job with your notes, the research pack, up to 15 of the site's own
    pages most related to the topic (frozen on the article) and the church
    preset for church sites. Effort high for the first draft, medium for
    fixes.
  - Gate: the app first fixes what needs no judgement (`fixes.js`: em dashes
    → " – ", an H1 in the body, links to URLs the writer wasn't given and
    generic anchors are unlinked, words kept), then `lintArticle` decides.
    Agent's call: the code fixes run before the first lint, not only after
    the retry as D70 lists them, so an em dash alone never costs a retry.
    Every reply becomes a version with its lint row (`article_checks`); the
    app's fixes are listed in the lint row's warnings.
  - D70 recovery: at most two more Sonnet calls per article. Lint failed →
    full retry with the failures; then a targeted repair ("smallest
    changes, keep the rest word for word"). A reply that isn't JSON counts
    as a lint failure. Still failing, or a refusal / cut-off reply → swap
    out: the article ends `failed`, its calendar item is skipped
    (`write_failed`), the next approved planner topic (never one you added,
    moved or edited) takes the date and is handed off within 10 minutes,
    and the topic goes back to reserve with a `write_failed` warning (a
    second failure drops it; a duplicate rejection never goes back). An
    outage (expired batches three times, a 400, a missing API key, a job's
    last retry) fails the article without moving topics, so one outage
    can't run through the whole calendar.
  - Fact check (Haiku, medium effort): gets the version, the sources with
    their page text, the business parts of the brief and the link targets.
    No red flags → gate `passed`, article `in_review`, version current,
    auto-publish time = publish date (manual sites: none; the writer can
    raise the manual flag, never lower it). Red flags → see D72.
  - `/admin` "Jakość artykułów": last 30 days, how articles ended, why
    topics were swapped, failures per rule (first draft vs after a fix) and
    the app's automatic fixes. No article text, nothing to fix by hand.
  - New text the writer sees, for your review (D7): the repair instruction
    (`REPAIR_INSTRUCTION` in `writer.js`) and the bad-JSON failure line.
  - Cost per article, estimated: first draft in Batch about $0.06 to $0.08
    (about 20K tokens in, 8K to 12K out with thinking), fact check about
    $0.005; each fix adds about $0.05 in Batch or $0.10 direct. Worst case
    (draft + retry + repair + three fact checks) about $0.25. Nothing has
    run against the real API yet.
  - Not yet: e-mail when an article is ready (with the pipeline e-mails),
    Pixabay image and JSON-LD (done, see below), articles screens.

Agent's notes on the pipeline, step 3: image and schema (2026-12-06):
  - Pixabay docs checked 2026-12-06 (pixabay.com/api/docs): key in the
    query string, `lang=pl` supported, 100 requests a minute per key,
    searches must be cached 24 hours (new table `image_searches`), images
    must be downloaded, never hotlinked. Licence summary: free commercial
    use, no attribution needed; no recognisable brands for goods and
    services, no misleading use of people (the writer already prefers
    objects and scenes over faces).
  - Order: lint → fact check → image (own job `article-image`) →
    `in_review`. The image runs once, on the version that passed both
    gates, and refuses to run otherwise.
  - Search: the writer's `image.pixabay_query`, then shorter (down to two
    words), then the primary keyword in Polish; at most 4 searches. Landscape
    photos at least 1200 px wide, safe search on, most popular first. The
    first photo not used on this site yet wins; if all were used, a repeat
    beats no image. Downloaded at 1280 px (largeImageURL; the bigger sizes
    need approved full API access), stored as WebP by `media.js`. The file
    name comes from the alt text ("serwisant-przy-piecu.webp"), or the slug.
  - An image never holds an article back: nothing found, a missing key or a
    Pixabay outage after 3 retries → the article goes to review without one,
    and /admin "Jakość artykułów" counts it ("Bez zdjęcia", audit
    `article.no_image`). The customer can pick one in the editor (later step).
  - Cost: free; both calls (search, download) are in `api_calls` at $0,
    and a cached search makes no call.
  - New env var `PIXABAY_API_KEY` (required in production). You add it to
    `.env`: free key at https://pixabay.com/api/docs/ while logged in.
- [x] Pixabay image: download, convert to WebP, descriptive file name and alt text
- [x] JSON-LD built from the article's `faq` (Article, FAQPage, Person):
      `articleSchema()` in `src/lib/jsonld.js`; the publish step (auto-publish,
      below) calls it when it builds the post, so editor changes reach it
- [ ] Review queue: approve, request revision (quota)
  - [x] Articles list `/app/sites/[id]/articles` (tabs Do akceptacji, W
        przygotowaniu, Zaplanowane, Opublikowane; keyword data from the frozen
        job; progress steps while writing; polls every 30 s while work runs)
  - [x] Review screen `/app/sites/[id]/articles/[articleId]`: the article as
        it will read (image through an owner-only route, title, author, body,
        FAQ), rail with Publikacja, Słowo kluczowe, Kontrola jakości, W Google
  - [x] Approve with a 10 s "Cofnij", then the next article in the queue;
        "Wycofaj akceptację" until publishing starts (D69). Approving a
        version that changed meanwhile is refused (`conflict`)
  - [x] `[TK: …]` markers block approval (D74): fill in or remove the
        sentence from the rail; every copy changes (FAQ, excerpt)
  - [x] Request revision (quota, `revising` progress, R10 pending AI version)
  - [x] "Dlaczego ten temat" in the rail (links to the topic page, step 5a)
- [x] Article editor (D22): title, body (visual editor over Markdown), SEO
      title, meta description, slug, excerpt, category, tags, author, FAQ;
      saves a new version; doesn't use revision quota; history with restore
  - [x] Featured image: other Pixabay pick or upload, alt text (step 4d)
  - [x] After publishing: editing pushes the update (with the publish step),
        including a changed alt text of an image already in WordPress (step 7c)
- [x] Editor checks: `lintArticle` on every save shown as warnings; only
      broken verse placeholders block publishing
- [x] Edits made in WordPress are imported as the latest version before the
      app editor opens; never overwrite them silently (D23, step 7c)
- [x] Auto-publish after the approval window; manual-only sites never auto-publish
      (step 7a)
- [x] Publish at the chosen hour + random 0–30 min, never earlier, and say so
      under "Dni i godzina publikacji" (D60). The sentence is on Ustawienia
      (step 5c); the random minute is step 7a
- [x] Step 7, publishing, in parts:
  - [x] 7a Publish job: due articles → `upsert_post`, ack → published,
        failed push → automatic retries, events (article published, site
        offline / back online)
  - [x] 7b D74: auto-publish date with `[TK]` markers left → automatic
        Sonnet repair, then publish (manual sites wait); fallback D75
  - [x] 7c After publishing: editing pushes the update (incl. a changed alt
        text of an image already in WordPress; plugin `ensure_media` reuses
        the attachment and must update its alt); D23 import of WordPress
        edits before the editor opens
  - [x] 7d Indexing check (D10) after publishing (built 2026-12-06, D77)
- [x] Sitemap / indexing check after publishing (step 7d)
- [x] Tests: lint gate integration (`tests/article-writer.test.js`,
      `tests/db/article-writer.test.js`)
- [x] Suggest a fresh-session review (`/clear`, Opus 5.5): article state machine (approval window,
      lint retry, Batch API delays, revisions, auto-publish)

Agent's notes on step 4a, list and review (2026-12-06):
- `src/lib/articles/markdown.js` (pure): preview renderer on `marked`
  17.0.6, the parser Tiptap uses (D73). Raw HTML is shown as text and only
  http(s), mailto and relative links stay links. Also `findTk` and
  `resolveTk` (D74), `brokenVerses` (OSIS shape check; the real verse lookup
  comes with M6) and `countWords`.
- `src/lib/articles/review.js`: `listSiteArticles`, `getReview`,
  `approveArticle`, `withdrawApproval`, and `saveCustomerVersion` (the
  editor will use it too). A customer version copies the base, runs
  `lintArticle` (stored as non-blocking), and only broken verse placeholders
  block it (gate `blocked`). Saving is compare-and-set on the base version.
  Editing an approved article keeps the approval on the new version unless
  the edit blocks it. Editing works only in `in_review` and `approved`; after
  publishing comes with the publish step, which pushes the update.
- Still to do in the publish step (D74): an auto-publish article with
  `[TK]` markers left gets an automatic Sonnet repair, then publishes.
  Manual sites wait.
- Not checked in a browser yet: no article exists in the dev database while
  `ARTICLE_PIPELINE=0`.

Agent's notes on step 4b, revision requests (2026-12-06):
- `src/lib/articles/revision.js`: `requestRevision` takes a unit of
  `revision_quota` (month in the site's time zone, `allowed` from the plan)
  in the same transaction as the request, moves the article to `revising`
  and clears `approval_due_at`. Allowed from `in_review` and `approved` (the
  approval ends). New queue `article-revise`: one direct Sonnet call
  (content-writer, effort medium, `revision: {previous_article,
  customer_request}` on top of the frozen write input), about $0.12. Then
  the same gates as a new article: fixes, `lintArticle`, fact check
  (`checkFacts` in writer.js, shared). The photo stays.
- A failing revision gets one targeted repair, then fails: the unit goes
  back, the text stays and the customer sees a calm note. The same happens
  after the job's last retry (`failRevision`).
- After a revision, auto-publish resumes at `publish_at`, but never less
  than 24 h from the end of the revision, so the customer can read the new
  text (`resumeDue`). Say if you want a different rule.
- R10: the customer can edit (or fill `[TK]`) while the AI works. If the
  text changed since the request, the AI version waits in
  `pending_ai_version_id`: banner with "Porównaj" (shows the AI version
  read-only), "Zastosuj wersję AI" and "Odrzuć". A new request drops a
  waiting AI version.
- The writer's `revision_note` (a request it could only partly follow) is
  shown above the article.
- Still to do with the publish step: the auto-publish `UPDATE` must also
  require no `queued`/`running` revision request (R9). With the pipeline
  e-mails: "Poprawki gotowe". The progress text doesn't promise an e-mail
  until then.

Agent's notes on step 4c, the editor (2026-12-06):
- `/app/sites/[id]/articles/[articleId]/edit`, opened by "Popraw sam".
  Tiptap 3 (D73) with `@tiptap/extension-table` 3.35.1 added (official, MIT)
  because the writer may use one table. Schema in
  `src/lib/articles/editor-schema.js`; verse placeholders and `[TK]` are
  inline atom chips (moved or deleted, not typed into).
- Round trip: the writer's Markdown comes back byte for byte; tables,
  `__bold__` and escapes come back in a form that renders the same. An
  unedited body is never re-saved (the editor sends only changed fields).
- `src/lib/articles/editor.js`: `saveEditor` (only changed fields, terms
  and authors checked against the site, slug normalised), `restoreVersion`
  ("Przywróć jako nową wersję"), `getEditor`. A conflict keeps the
  customer's changes on screen; "Zapisz moje zmiany na nowej wersji" puts
  only their changed fields on top of the newer version.
- Lint findings are shown in Polish (`src/lib/articles/lint-messages.js`
  maps the English findings to `Editor.lint.*`; unknown ones show raw).
- WordPress HTML bodies (D29) show read-only with the lock notice; the
  other fields still save. D23 (import WordPress edits before opening)
  moves to the publish step: nothing is published yet.
- Checked in a browser with a temporary page (removed): typing, toolbar,
  chips, link check, unsaved marker. Not yet with a real article and login.
- Next, step 4d: change the featured image (Pixabay search as a job, or
  upload) and edit its alt text. Done, see below.

Agent's notes on step 4d, featured image (2026-12-06):
- Editor panel "Obraz" (`src/components/app/image-field.js`): the image,
  its alt text (required while there is an image, max 125, counter) and
  "Zmień zdjęcie": Pixabay search or "Wgraj własne zdjęcie". A pick only
  changes the form ("Zapisz artykuł, aby użyć tego zdjęcia"); "Zapisz"
  saves `featuredMediaId` as a new version. Alt text alone saves on the
  `media` row without a new version ("Zapisano opis zdjęcia").
- Search and pick are jobs on the new queue `image-request` (2 retries,
  short delays, worker polls every 1 s) with a row in the new table
  `image_requests` (migration `0013_image_requests`); the editor polls it
  every 1.5 s for up to a minute. A cached Polish answer (24 h,
  `image_searches`) comes back at once. Queries are Polish (lang "pl",
  first value = primary keyword); no hits → the job tries English.
- Pixabay rules (docs read again 2026-12-06): result thumbnails use the
  640 px URL for the search only, with the credit "Zdjęcia z serwisu
  Pixabay"; a pick is downloaded (1280 px) and stored as WebP, never
  hotlinked. Every call is logged in `api_calls` (purpose `image`, cost 0).
- Uploads: no external call, so no job. JPEG, PNG, WebP, AVIF or GIF up to
  10 MB (checked by sharp; SVG refused), stored as WebP max 1600 px. Server
  actions now accept 11 MB (`experimental.serverActions.bodySizeLimit`).
- Limit: 60 searches, picks and uploads per site an hour (`too_many`).
- /admin quality box counts editor image requests by kind and outcome.
- Picked or uploaded images that were never saved stay as files (small).
  A cleanup can come with the publish step's media handling.
- Alt text lives on the image: an image already copied to WordPress needs
  its new alt text pushed by the publish step (noted there).
- Not checked in a browser: there is no article in the dev database yet.
- Next, step 5: topic page ("Dlaczego ten temat"), calendar drag and drop,
  Ustawienia.

Agent's notes on step 5a, topic page (2026-12-06):
- `/app/sites/[id]/calendar/[itemId]`, opened from each calendar title and
  from "Dlaczego ten temat" in the review rail. Header with origin, group
  (filar), writing start and the item actions (Edytuj, Inny temat,
  Akceptuję / Odrzuć temat); metrics strip; reasons; phrases; Google top
  10 with tags; PAA; notes and own sources. No external call.
- `src/lib/planning/topic.js`: reasons only when the data says so (max 5):
  difficulty under 30; forums and blogs at least half of the top 10 with
  at most 2 portals; demand (primary, and the group sum when it is
  bigger); fits the profile (the plan run's seed, or a stem match against
  `topics.in_scope`); no clash (a SERP snapshot exists and no
  `same_intent` / `serp_covered` warning); pages to link to (money pages
  first, then pages on the topic, worded "może prowadzić", because the
  writer picks the links). Result tags: forum (forum / wątek / quora /
  reddit in domain or path), portal (a list in code, `PORTALS`), blog
  ("blog" in the domain or a /blog path); otherwise none.
- Own sources (D18): up to 10 links or pasted texts (50 to 20 000 chars),
  only while the topic is editable; "Tylko moje źródła" needs at least one
  source and turns back to mixed when the last one is removed. The
  research step already reads them.
- Checked on the dev database topics (read only): reasons look right; the
  dev topics have no SERP snapshots (planned before D64), so the top 10
  shows "Sprawdzimy wyniki Google, zanim zaczniemy pisać". Not opened in a
  browser (needs your login).
- Next, step 5b: calendar drag and drop.

Agent's notes on step 5b, calendar drag and drop (2026-12-06):
- `@dnd-kit/react` and `@dnd-kit/dom` 0.5.3 (the current packages; the old
  `@dnd-kit/core` / `sortable` are legacy). Drag by the grip handle on the
  left of each scheduled topic; locked topics (writing started, D24) have
  no handle and can't be dropped on. Keyboard: Space or Enter on the
  handle, arrows, Space or Enter to drop, Escape to cancel; Polish
  screen-reader announcements. "Wyżej" / "Niżej" stay on every item.
- `reorderItem` in `calendar.js`: one transaction, site row locked; the
  topic takes the target's slot and the topics in between shift one slot
  (the slots themselves don't change). Any locked topic in the range
  rejects the move ("locked"). Every topic whose date changed gets
  `customerEditedAt` (D61), like "Wyżej" / "Niżej" already did.
- Not opened in a browser (needs your login).
- Next, step 5c: Ustawienia (publish days and hour, approval mode, topic
  approval move off the calendar; a link stays there).

Agent's notes on step 5c, Ustawienia (2026-12-06):
- New page `/app/sites/[id]/settings` (sidebar item no longer "wkrótce"),
  two forms: "Dni i godzina publikacji" (moved from the calendar, with the
  D60 sentence "między 9:00 a 9:30…") and "Akceptacja" (articles: automatic
  after 1–7 days or always wait; topics: approve before writing). Sites
  with an approval preset only see the "w Twojej branży…" line. The
  calendar keeps a "Dni i godzina publikacji" link in its header.
- `saveApprovalSettings` in `calendar.js`, one transaction: a changed
  window reslots the topics not being written (new write starts, D33);
  topic approval on → AI topics wait, off → the waiting ones are freed
  (same for the days form); switching to manual sets
  `requires_manual_approval` and clears `approval_due_at` on articles in
  review, so nothing waiting auto-publishes; switching back to automatic
  never lowers it (R8), it applies to articles written from then on.
- Ustawienia owns approval mode and days once the profile is approved:
  the values are saved as the customer's brief fields too, `activate()`
  copies them from the profile only on the first approval, and Profil
  firmy hides the two fields after that (a line links to Ustawienia;
  saving them there is refused). Before: a later profile approval could
  silently change the mode, and never moved write starts.
- Not opened in a browser (needs your login). Tests: `tests/db/settings.test.js`.
- Next, step 6: dashboard, Mapa tematów, Dziennik pracy, keyword chart,
  ⌘K search (D68).

Agent's notes on step 6a, Dziennik pracy (2026-12-06):
- Step 6 is split: 6a Dziennik pracy, 6b Mapa tematów (+ money-page
  phrases), 6c Przegląd + keyword chart, 6d ⌘K search.
- New table `site_events` (migration 0014): site, time, `code` (checked
  list in `SITE_EVENT_CODES`), `params` jsonb, optional article / calendar
  item. `logEvent(tx, …)` in `src/lib/events.js` runs inside the
  transaction that makes the change, so a rolled-back or retried job
  writes it once.
- Events written today: profile ready (full runs only), planning done /
  nothing new / failed (with the planner's counts and up to 5 examples of
  dropped topics: same intent as a live article, site already in top 10,
  already planned; skipped keywords counted), own title checked, D30 swap
  or back to reserve, article ready for review (with the auto-publish
  date), topic swapped out after failed checks (D70), revision done /
  failed. No costs or limits (D58).
- Page `/app/sites/[id]/activity` (sidebar item no longer "wkrótce"):
  grouped by day in the site's time zone, each entry links to its article,
  topic or the profile; 50 per page with "Starsze wpisy". Texts in
  `Activity.events`, built by `src/lib/activity-text.js` (tested for every
  code). `ActivityList` is ready for the dashboard's last 5.
- Older runs have no events (the table starts empty; no backfill).
- Not opened in a browser (needs your login).
- Next, step 6b: Mapa tematów and storing `money_page_opportunities`.

Agent's notes on step 6b, Mapa tematów (2026-12-06):
- New table `money_page_phrases` (migration 0015): every accepted plan
  (plan and manual mode) upserts its `money_page_opportunities` per query;
  the volume comes from the run's fetched data, the page is kept only when
  it is on the site's own host (www ignored). `moneyPageRows()` in
  `runs.js`. Older plans are not backfilled: phrases appear after the next
  planning.
- `src/lib/planning/topic-map.js`: `getTopicMap(siteId)` → clusters
  (biggest demand first, then "Pozostałe frazy" without a cluster) with
  pillar and its volume, total volume (skipped phrases not counted), all
  phrases, topics with a customer stage (`topicState`: published,
  approved, review, writing, planned, reserve, unpublished; skipped items
  left out) and the money page: the page the planner named for one of the
  cluster's phrases, else the brief's money page sharing word stems with
  the cluster (none when nothing matches). A gap = a `primary` phrase, not
  skipped or covered, with no live topic. The dashboard (6c) reuses it.
- Page `/app/sites/[id]/topics` (sidebar item no longer "wkrótce"): filter
  Wszystkie / Z lukami, each cluster a panel (topics link to the topic
  page, phrase table with tags główna / w planie / bez tematu), then
  "Frazy dla Twoich stron". Texts in `TopicMap`.
- Not opened in a browser (needs your login).
- Next, step 6c: Przegląd dashboard + keyword scatter (`dataviz` skill).

Agent's notes on step 6c, Przegląd and keyword chart (2026-12-06):
- `/app/sites/[id]` is the dashboard (ux-plan §3.1): status strip (waiting
  for you → Artykuły "Do akceptacji", next publication → its topic page,
  published this month of the plan, "Tematy pokrywają X wyszukiwań / mies."
  with a tooltip saying it is demand, not traffic, AI revisions this month
  from the shell data), short Mapa tematów (up to 6 clusters, one segment
  and one chip per topic coloured by stage, legend, "Planujemy" for empty
  clusters, the planning progress row while it runs), the scatter, last 5
  Dziennik pracy entries, top 5 "Frazy dla Twoich stron" and the "Wkrótce"
  box for rankings. Texts in `Overview` and `KeywordChart`.
- Until the site is set up (no approved profile, or no keywords and no
  topics yet) a three-step checklist replaces the panels: connect, profile
  (start button, progress, draft notice), first plan (progress while
  planning runs). The old site page's profile and calendar boxes live on
  in it.
- Numbers in `src/lib/overview.js` (stored data only). Covered volume =
  bank volumes of the primary + writer's secondary phrases of live topics
  (scheduled or handed off; failed, duplicate and withdrawn articles left
  out), each phrase once, skipped phrases not counted.
- Scatter (`dataviz`, emphasis form): difficulty 0–100 on x (gridlines at
  the band edges 30 and 60), volume on a log y snapped to powers of ten;
  our phrases teal and larger, the rest grey; the "łatwe i popularne"
  corner = difficulty under 30 and at least the median volume of the
  plotted phrases (said in the note under the chart); at most 4 labels
  (our biggest), placed without overlapping dots or each other, else left
  to the tooltip. Hover = nearest point within 24 px; keyboard: focus the
  chart, arrows walk the phrases left to right, Esc closes. Pure helpers in
  `src/lib/keyword-chart.js`, drawing in `keyword-scatter.js` (client).
  Rendered and checked in a browser with sample data (labels, tooltip,
  keyboard), not inside the app (needs your login).
- Colours validated with the skill's script: the accent teal is too close
  to the published green for segments, so "in progress / scheduled" is now
  light teal `#5AAEB6` (DESIGN.md updated, tokens `status-upcoming`,
  `chart-muted`).
- Słowa kluczowe: one filter row (rola, intencja, w planie / poza planem;
  `next/form`, applies on change) above the chart and table, both scoped
  by it; sortable Wyszukiwania, Trudność and CPC (links, `aria-sort`);
  a "w planie" tag; skipped phrases filter as role "pominięta". The
  Priorytet column is gone (the default order is still by priority).
- CPC is in USD (DataForSEO docs: `cpc` is USD), shown as "CPC (USD)".
  Fixed the topic page too, which formatted it as zł.
- Next, step 6d: ⌘K search.

Agent's notes on step 6d, ⌘K search (2026-12-06):
- ⌘K / Ctrl K, or the "Szukaj" button in the top bar, opens a command
  list (native `<dialog>`: Esc and focus handling for free; ARIA
  combobox + listbox, arrows / Enter / Esc, Ctrl Home / End).
- One server action `searchAction(siteId, q)`
  (`src/app/app/sites/search-actions.js`): checks the site is the
  customer's, then `searchSite` (`src/lib/search.js`) runs three ILIKE
  queries on that site's rows, top 8 each: articles (current version
  title, else the topic's; failed / duplicate / unpublished hidden),
  open topics (scheduled or reserve, by title or phrase) and bank phrases.
  Rows starting with the query first, then publish date / volume.
- Every word must appear, in any order, ignoring case and Polish
  diacritics ("przeglad" finds "Przegląd"): `translate(lower(…))` in SQL,
  `foldText` in JS (`src/lib/search-query.js`). LIKE wildcards are escaped.
  No index: a site has hundreds of rows at most.
- Panel pages are matched in the browser (no request); an empty query
  lists them all. Typing waits 180 ms and drops answers to older queries.
- A phrase result opens Słowa kluczowe with `?q=`: the bank got a "Fraza"
  text filter in its filter row (same matching), which also scopes the
  chart.
- Placement: top bar, not the sidebar top as DESIGN.md said, so it also
  works on phones (DESIGN.md updated). Not in the admin shell.
- Checked in a browser with sample data (desktop and 390px). Not opened
  on the real app (needs your login). Tests: `tests/search-query.test.js`,
  `tests/db/search.test.js`, `tests/overview.test.js`.
- Step 6 (D68) is done. Next in M5: publishing (see the open boxes above).

Agent's notes on step 7a, the publish job (2026-12-06):
- `src/lib/articles/publish.js`. New queue `article-publish`, every minute
  (database work only; the plugin's pull is the external call). Off while
  `ARTICLE_PIPELINE=0`, like the rest of the pipeline.
- When: `approved` at `publish_at` + the article's minute (0–30, derived
  from a sha256 of its ID, so it is stable without a column; D60), at once
  when approved after that (D31). `in_review` on an auto-publish site: at
  the later of that minute and `approval_due_at` (a revision can push it
  out, `resumeDue`); the system approves the current version (audit
  `article.auto_approved`). Manual sites never auto-publish; the site's
  setting is checked live, not only the article's frozen flag.
- Blocks (re-checked in the publishing transaction, `publishBlock`): gate
  not passed, `[TK]` left (repair is 7b), verse placeholders (M6 fills them;
  until then such an article waits), a revision queued or running or an AI
  version waiting (R9, R10), site not active or not `connected` / `stale`,
  customer without access (D5).
- The transaction moves the article to `publishing` (the editor, revisions
  and "Wycofaj akceptację" stop there), stores the HTML on the version
  (`rendered_html`, `rendered_hash`), queues `upsert_post` and the nudge.
  WordPress gets no date: the real publish time (D60).
- Post HTML: `src/lib/articles/publish-html.js`, same `marked` setup as the
  preview (raw HTML escaped, unsafe links and images dropped); other sites'
  links open in a new tab with `rel="noopener"`, no `nofollow`. WordPress
  HTML bodies (D29) go out unchanged. Payload: title, slug, excerpt,
  author, category / tags (known term IDs with name and slug, or new
  names), featured image (sha256 checked by the plugin), SEO title /
  description / focus keyword (Yoast, Rank Math, or ours), JSON-LD from
  `articleSchema()` with the site author's details.
- Ack with status `publish` → `published` (+ `published_version_id`,
  permalink) and a "Dziennik pracy" entry. A command that fails for good
  → back to `approved`, retried after 30 min, 2 h, 6 h, then daily, with
  no end (the admin has the `publish_failed` incident; the customer's log
  says once that it is delayed and that nothing is needed from them).
  Migration `0016_publish`: `articles.publish_attempts`,
  `publish_retry_at`, four event codes.
- Connection events: a site going `stale` writes `site_offline` ("nic nie
  publikujemy… nadrobimy zaległe publikacje"); the check-in that ends it
  writes `site_online`. Overdue articles then publish at once.
- Tests: `tests/db/article-publish.test.js` (timing, D31, manual sites,
  every block, ack, failure and retry), `tests/publish-html.test.js`.
- Not tried against the local WordPress yet: the payload has the shape of
  the M2 test post (which you tested), plus term IDs and article images.
- Next, step 7b: the `[TK]` repair at the auto-publish date.

Agent's notes on step 7b, [TK] repair (2026-12-06):
- `src/lib/articles/tk-repair.js`. When the publish sweep finds `[TK]`
  markers on an auto-publish site (never on manual sites, D74), it starts
  a revision request of the new kind `tk_repair` (no requester, no quota;
  migration `0017_tk_repair`). It runs the normal revision path (Sonnet
  in revision mode, about $0.12, fixes, `lintArticle`, fact check, one
  targeted repair) with a fixed instruction: write around each missing
  fact, never invent it.
- Passed with no markers left → the system approves the new version and
  the next sweep (within a minute) publishes it. "Dziennik pracy":
  "Uzupełniliśmy „…” przed publikacją".
- D75 fallback (repair failed, or markers still left): the app removes
  every sentence holding a marker (`resolveTk`, the code behind the
  customer's "usuń zdanie"), runs `lintArticle` and approves it if it
  passes (new `ai_revision` version, no fact check needed: only sentences
  went). Otherwise the article waits in "Do akceptacji" with no approval
  window and an entry asking the customer to fill the gaps in; approving
  then publishes at once (D31). One repair per article.
- If the customer edits while the repair runs, their text stands and the
  article goes back to review (it publishes when due, if no markers are
  left).
- Review screen: while repairing it says "Uzupełniamy tekst przed
  publikacją" (never shows the internal instruction as "Twoja prośba");
  when it ends waiting, a notice asks to fill in and approve.
- Tests: `tests/db/article-tk-repair.test.js`.
- Next, step 7c: pushing edits after publishing, alt text of an image
  already in WordPress, and the D23 import of WordPress edits. Done, below.

Agent's notes on step 7c, after publishing (2026-12-06, D76):
- Editing a published article: it stays `published` (and editable). Saving
  in the editor, "Przywróć jako nową wersję", or a new alt text alone
  queues an `upsert_post` at once (`queueUpdate` in `publish.js`); the ack
  moves `published_version_id` and writes "Zaktualizowaliśmy „…” na Twojej
  stronie". The review screen says "Wysyłamy Twoje zmiany na stronę" until
  then. A version with a broken verse placeholder (or `[TK]`, or verses
  before M6) is saved but not sent; the old text stays on the site and the
  screen says why. A failed update retries by itself (30 min, 2 h, 6 h,
  daily; admin incident as before). The command waits in the outbox while
  the site doesn't pull or the customer has no access.
- Alt text: the payload's `featured_image.update_alt` is true only when the
  alt changed in the app since the last accepted push; plugin 0.1.3 then
  writes it onto the attachment it already has. An alt edited in the
  WordPress media library stays otherwise.
- D23 import (`src/lib/articles/wp-import.js`): each report is imported
  when the pull stores it (the publish sweep and opening the review or
  editor retry a failed one). The WordPress state becomes the newest
  version (`wordpress_import`, "WordPress" in the history), current, and
  published while live; it is the new baseline for pushes. An app edit not
  yet in WordPress is not pushed over it: its command is superseded, the
  version stays in the history, and the review screen and the log say so
  ("Przywróć jako nową wersję" sends it on purpose). Banner: "Ten artykuł
  zmieniono w WordPressie [data]. Pokazujemy tę wersję."
- Body (D29, `src/lib/articles/wp-html.js`): the HTML is converted to
  Markdown and kept as Markdown only if it renders back to the same post
  (canonical compare). Our own text, small edits, the block editor's core
  text blocks (paragraph, heading, list, quote, table, separator, code) and
  classic-editor text without `<p>` round-trip. Images, galleries, embeds,
  other blocks, shortcodes, `<!--more-->`, styles, alignment classes and
  anchors keep the HTML untouched and lock the body in the editor. Note:
  after an app push, core blocks come back as one "Classic" block in
  WordPress (same text).
- Status follows WordPress: draft, private, bin or deleted → `unpublished`
  ("zdjęto ze strony w WordPressie"; the app never puts it back);
  published again → `published`. A status change alone makes no version.
- A featured image set in WordPress that isn't one of ours is kept as
  `article_versions.wp_featured_media_id` (migration `0018_wp_edits`):
  pushes leave WordPress's image alone; the editor and review say so, and
  picking a new image replaces it.
- WordPress HTML shown in the panel (review, editor, old versions) is now
  cleaned (`previewHtml`: fixed tags, safe links only, no scripts, styles,
  frames or images). Before this it was printed raw.
- Fixed on the way (R26 echo filter): a report counted as our own push when
  it matched any earlier ack, so a post restored from the bin, or an edit
  undone in WordPress, was ignored. Now it must match the state we last
  pushed (the article's baseline; test posts: the latest ack).
- A first push refused with `changed_in_wp` (its ack was lost and someone
  edited the post) waits for the import instead of counting as a failure.
- A copy of our post made in WordPress ("Duplicate post" plugins copy our
  ref) is ignored: only reports from the article's own post ID count.
- Plugin 0.1.3 (`update_alt`). The local test WordPress gets it with
  `npm run wp:sync`; build a new zip (`npm run plugin:build`) on the VPS
  before step 10.
- Tests: `tests/wp-html.test.js`, `tests/db/article-wp-edits.test.js`.
  Not tried against the local WordPress yet.

Agent's notes on step 7d, indexing check (2026-12-06):
- `src/lib/articles/indexing.js`. Four checks from the outside, like a
  crawler: page answers 200 (a redirect to another page is a problem; http
  → https, www or a trailing slash are not), no noindex (meta `robots` /
  `googlebot` or `X-Robots-Tag`, `none` counts; Google's robots meta docs
  read 2026-12-06), the canonical names the post (a missing one is fine,
  per Google), and the post is in the sitemap: robots.txt `Sitemap:`
  lines, then `/wp-sitemap.xml` (core; off while "Proś wyszukiwarki o
  nieindeksowanie witryny" is on), `/sitemap_index.xml` (Yoast, Rank
  Math), `/sitemap.xml`. Post sub-sitemaps are read newest first, at most
  10 sitemap requests per check; a sitemap too big to read in full counts
  as unknown, not a problem.
- It does not ask Google whether the page is indexed (Search Console,
  after M7). The customer reads "Gotowy do indeksowania", never
  "zaindeksowany".
- When (D77): 10 min after every publish or update ack (and when
  WordPress publishes the post again or changes its address); the
  `article-index-check` sweep runs every 5 min (5 articles a run, claimed
  with a 30 min lease). A failure is checked again after 1 h, 6 h and
  24 h, then stops. The customer is told after two failures in a row and
  again whenever the result changes (Dziennik pracy event + review rail +
  list). "Sprawdź ponownie" (at most every 2 min) runs it at once and
  reports a failure straight away.
- Requests go through the crawler's guarded fetch (`fetchSiteUrl` now also
  returns headers and takes `meta.operation`): `api_calls` rows with
  provider `wordpress`, purpose `page_fetch`, operation `indexing.get`,
  cost 0, per customer and article.
- Screens: review rail "W Google" shows the result, the problems in plain
  Polish with what to change in WordPress, and the button; Artykuły →
  Opublikowane shows "Gotowy dla Google" / "Sprawdzamy…" / "Google może
  go nie znaleźć" under the status.
- Migration `0019_indexing` (3 columns on `articles`, 2 event codes).
- Tried against the local WordPress (Yoast): passes (robots.txt →
  `sitemap_index.xml` → `post-sitemap.xml`); with "Proś wyszukiwarki o
  nieindeksowanie witryny" on it reports noindex (Yoast keeps its sitemap).
  Setting restored.
- Tests: `tests/indexing.test.js`, `tests/db/article-indexing.test.js`.
- Not done (later): admin view of indexing problems across sites (M7
  dashboard); robots.txt `Disallow` isn't checked (not in D10).

Step 7d test steps (no API costs; restart `npm run worker` first so the
new sweep runs):
- [ ] 1. Publish an article on the test WordPress (or edit a published one
      and save). About 10–15 minutes later its review screen, "W Google",
      says "Gotowy do indeksowania…", Artykuły → Opublikowane shows "Gotowy
      dla Google", and Dziennik pracy has "„…” jest gotowy do indeksowania".
- [ ] 2. In WordPress, Ustawienia → Czytanie, turn on "Proś wyszukiwarki o
      nieindeksowanie witryny". On the review screen click "Sprawdź
      ponownie" (or "Sprawdź teraz"): within ~5 minutes it shows the
      noindex problem and Dziennik pracy has "Google może nie znaleźć …".
- [ ] 3. Turn the setting off again, wait 2 minutes, "Sprawdź ponownie":
      back to "Gotowy do indeksowania", with a new Dziennik entry.

Next: M5 is built. Fresh-session review of the article pipeline (see the
last box above), then your test steps of M5, then M6.

**You test:** generate articles for a test site, read them for Polish
quality, request a revision, let one auto-publish, check the post, image and
schema in WordPress; write one article from your own sources only and check
it cites nothing else; edit a published article in the app and see it update
in WordPress; edit it in WordPress, reopen in the app and see that version.

## Road to manual testers (planned 2026-12-06)

Where we are: M0 to M5 are built (510 tests pass). Nothing has run end to
end on a real site yet: `ARTICLE_PIPELINE` is still 0, the M5 review
(`M5_REVIEW.md`) found 14 problems (1 critical), and many of your test
steps from M2 to M5 are open. Church sites can't publish before M6 (verse
placeholders block publishing by design). There is no deploy step in any
milestone yet. Testers need a hosted app, not 192.168.1.237.

Rough distance: about 6 to 8 build sessions plus your test rounds. Testers
can use complimentary accounts (D21), so the Polar test can stay postponed.

Order (each step = one session, then you test). Your call 2026-12-06:
polish and the new requests first, then the M5 review fixes. Until the
fixes land, `ARTICLE_PIPELINE` stays 0, so step 2 can be built but its
articles are only tested after step 3.

1. [x] UI polish pass (B below) and keyword data / topic map check (A
       below). Use the `impeccable` skill. Effort high. Built 2026-12-06
       (D82 to D87); your test steps are in "Step 1: you test" under B;
       two A boxes are yours (numbers check, fresh start test)
2. [x] "Artykuł z Twoich materiałów" (C below, D78, D79). Prompt edits
       approved 2026-12-06. Built 2026-12-06 (D88 to D91); your test steps
       are in "Step 2: you test" under C. Articles are only written after
       step 3 (`ARTICLE_PIPELINE` stays 0); the topic suggestions work now
3. [x] M5 review fixes. The 4 questions at the end of `M5_REVIEW.md` are
       answered (D92 to D95, 2026-12-06). Built 2026-12-06: all 14 findings
       (D96 to D101, status per finding in `M5_REVIEW.md`, migrations 0022
       and 0023, 563 tests pass, `next build` passes). The
       `lint-article.mjs` change (#11) was approved and applied. Your
       checks are in "Step 3: you test" below. Effort xhigh
4. [ ] Your M5 tests: review the two new prompts (D7), set
       `ARTICLE_PIPELINE=1`, write articles on the non-church test site,
       read them for Polish quality, run the open test steps above, and
       one article from your own material. Started 2026-12-07: D7 approved
       (D118); `ARTICLE_PIPELINE=1` in `.env`; on E2E M3 test, "serwis
       pompy ciepła" (publish 15.12) and "pompa ciepła czy gaz" (17.12)
       had their write start moved to 2026-12-07 02:08 so they're written
       now (Batch). "montaż pompy ciepła" and lifehouse "jak się modlić"
       were left late on purpose (check #5). E2E M3 test isn't connected
       to WordPress yet (the local plugin is on the "192.168.1.237:8080"
       site), so publishing needs a reconnect. Watch in `/admin` →
       Jakość: `fact_no_source` and `business_mismatch` rates (the fact
       checker may be strict on technical heat-pump claims)
5. [x] M6 presets. Built 2026-12-06 (D102 to D106), UBG downloaded with
       your OK; your test steps are under "6. Presets". Effort high
6. [x] Minimum of M7 for testers: e-mails (ready for review, published,
       failed; "damy znać" is a promise already shown), connection and
       publishing alerts, failed-jobs view in `/admin`. The cost dashboard
       can wait (costs are already logged). Effort high. Built 2026-12-07
       (D111 to D115, migration 0024, 626 tests pass, `next build`
       passes); your checks are in "Step 6: you test" below
7. [ ] Deploy (new, details to decide): VPS, domain with HTTPS,
       `next start` + worker as services, Postgres backups, plugin zip and
       updates served from the real `APP_URL`, env vars, error logging.
       Effort high. Adam 2026-12-09: postponed, the app stays on the dev
       Mac behind podbijseo.pl for now and Adam deploys it himself later;
       when it happens, Docker Compose (app, worker, Postgres 18, proxy);
       VPS host and backup target still to plan
8. [x] Before outside testers: short privacy notice and terms for the beta
       (real people's data goes to Anthropic and DataForSEO), list of
       sub-processors. The lawyer review stays before paid launch. Built
       2026-12-07 (D116, migration 0025, 644 tests pass, `next build`
       passes); your checks are in "Step 8: you test" below
9. [ ] Postponed tests: M2 A–D, M3 5b (authors), M4 steps, shell steps
10. [x] Design review fixes (D below; impeccable critique 2026-12-07,
       23/40). All P1 and P2 findings, verse chips first, F18 and F3 built
       properly (Adam's call 2026-12-07). 3 sessions, effort high. All
       three built 2026-12-07 (D119 to D121); your checks are under each
       session in D below; the P3 list waits until after testers
11. [x] Collaboration (D108, D122), moved before testers by your call
       2026-12-07, so testers (complimentary Pro) can try it. Two
       sessions, effort high: (a) team members, (b) review link. Plan
       limits only as data (`plans` flags); Polar side of D110 stays later.
       Details under "Planned features" → "Collaboration". Session (a)
       built 2026-12-07 (D123, migration 0027, 670 tests pass, `next
       build` passes); your checks are in "Step 11a: you test" there.
       Session (b) built 2026-12-07 (D126, migration 0028, 689 tests
       pass, `next build` passes); your checks are in "Step 11b: you
       test". Next: instant writing (D109, D125) in a new session
12. [x] Instant writing (D109, D125), before testers. Built 2026-12-07
       (D127, migration 0029, 699 tests pass, `next build` passes); your
       checks are in "Instant writing: you test" under "Planned features"
13. [x] Headless WordPress (D137), before testers. Own session, effort
       high. Basic version built 2026-12-07 (D138, migration 0031, 734
       tests pass, `next build` passes): joining an existing site at
       connect, two addresses, the public one editable in Ustawienia, the
       daily check (noindex on `wp.…`, SEO tags on the public page). Your
       checks are in "Step 13: you test" below. Left for later: the
       optional article URL pattern (`/blog/{slug}`) and an e-mail for
       headless problems (only Dziennik pracy and Ustawienia for now).
       First real test: Adam's headless site lifehouse.com.pl (Adam + one
       tester). Remind Adam: install Yoast on its WordPress and have the
       frontend render `yoast_head_json` from `/wp-json/wp/v2/posts`
       (title, description, canonical and og:url with the public domain,
       JSON-LD); check Yoast's current REST docs first

14. [x] Per-site access for team members and the site password
       (.htaccess) (D139), asked 2026-12-08 for lifehouse.com.pl. Built
       2026-12-08 (migration 0032, 745 tests pass, `next build` passes);
       your checks are in "Step 14: you test" below

15. [x] Approval presets as defaults (D140): Akceptacja shown for every
       industry, "(Zalecane)" by industry, churches default to manual but
       may go automatic. Built 2026-12-08 (migration 0033); your checks
       are in "Step 15: you test" below

16. [x] Optional HTTP Basic Auth in front of the whole app
       (`SITE_BASIC_AUTH="login:password"`, `src/lib/basic-auth.js`, in
       `src/proxy.js`, matcher now every path), for a test instance on a
       public address (tunnel). `/api/plugin/*` and `/api/webhooks/*` stay
       open (they sign their own requests). `allowedDevOrigins` also takes
       the `APP_URL` host. Built 2026-12-08, tests in
       `tests/basic-auth.test.js`. Note: review links (D126) also ask for
       the login while it's on. Adam 2026-12-10: keep it on while
       podbijseo.pl serves `next dev` through the tunnel; take it off on
       the VPS (`next start`), and add a `SITE_NOINDEX` switch then
       (`X-Robots-Tag: noindex` plus `robots.txt` Disallow) until launch

17. [ ] NEXT, top priority (Adam 2026-12-09): progress reporting (D165),
       "Wyniki" tab. Plan under "Planned features" → "Progress reporting".
       Two sessions, effort high:
       (a) [x] DataForSEO baseline at purchase, weekly position checks, the
           "Wyniki" tab and the Przegląd numbers with that data (works
           without the customer doing anything). Built 2026-12-09 (D166,
           D167, migrations 0038 and 0039), then cut down the same day by
           D168: Search Console is the main source, DataForSEO only the
           baseline and a monthly snapshot (for the e-mail) on sites
           without it, no weekly checks. Your checks are in "Step 17a: you
           test" under "Progress reporting". The /admin switch is OFF
       (b) [x] "Połącz z Google": OAuth, Search Console property, verification
           through the plugin, history import, Połączenia → Google card,
           clicks and impressions in Wyniki and the monthly e-mail
           (built 2026-12-09, see "Step 17b")
       (c) [x] D173 to D175: phrases near the first page in the planner,
           28-day tiles, Google dot in the sidebar (built 2026-12-09, see
           "Step 17c"; your checks are in "Step 17c: you test")
       Start the Google Cloud project and OAuth verification now (Adam),
       so (b) isn't blocked by Google's review
18. [x] Analityka for the whole site, not only our articles (Adam
       2026-12-10, D181). Podsumowanie, Źródła ruchu, Czytelnicy,
       Zaangażowanie and Konwersje work as soon as GA4 is connected; after
       the first publication a "Cała strona / Nasze artykuły" switch.
       Artykuły and the article page stay ours only. Built 2026-12-10
       (migration 0046); your checks are in "Step 18: you test" under
       "Analityka for the whole site"
19. [ ] NEXT: Second polish pass (Adam 2026-12-10): every screen built or
       changed since J (Analityka, Połączenia, Wyniki, K screens). One
       session, effort high; list and Claude's first notes under "Second
       polish pass" below. Not a lettered step: "M" would read as a
       milestone (M1 to M7)

**Step 13: you test** (restart `npm run dev` and the worker: migration
0031). Nothing here costs money. Easiest on lifehouse.com.pl, or locally:
any second host name for the Docker WordPress works as "WordPress address"
(e.g. its LAN IP) next to a public address you type.

- [ ] Connect a WordPress whose address matches none of your sites (e.g.
      the plugin on `wp.lifehouse.com.pl` while `lifehouse.com.pl` is your
      site): the connect screen asks "Z którą stroną połączyć ten
      WordPress?", the subdomain match is first and preselected, "Dodaj
      jako nową stronę" is greyed out when the plan is full. Connect: no
      new site appears, the chosen one is connected
- [ ] Ustawienia → "Adres strony i WordPressa": both addresses shown, the
      public one editable, WordPress's read-only. On a normal site it sits
      folded under "WordPress pod innym adresem (headless)". Try another
      customer's address (refused) and your other site's (refused)
- [ ] Within ~10 minutes of connecting (or "Sprawdź teraz") the check
      result shows. With `wp.…` open to Google: the amber "Google może
      zaindeksować adres WordPressa" line and a Dziennik pracy entry. Add
      noindex (or a redirect) on `wp.…`, "Sprawdź teraz": the line goes,
      Dziennik says "Adresy strony są w porządku"
- [ ] A public page without meta description / JSON-LD, or with canonical
      still on `wp.…`, shows the matching line
- [ ] After an article is published: Artykuły and the article screen link
      to the public address; Dziennik "Opublikowaliśmy" too; the indexing
      check ("W Google") reads the public page and its sitemap, never
      `wp.…`. Internal links in new articles point to the public domain

**Step 14: you test** (per-site access and the site password, D139;
migration 0032 is in the dev database, the app and worker were restarted
2026-12-08 after it, so just reload). Nothing here costs money except a
profile run (about $0.01).

- [ ] Moje konto → Zespół → invite: "Dostęp do stron" with "Wszystkie
      strony, także dodane później" / "Tylko wybrane strony" + ticks. Invite
      a second address to one site only; the invitation row says "Strony:
      …" and the e-mail lists only that site
- [ ] Join from that link (private window): the site switcher, "Strony"
      and every page show only that site; opening another site's URL by
      hand gives "not found"
- [ ] As the owner: "Zmień strony" on the member → "Wszystkie strony" →
      "Zapisz strony"; the member (reload) sees every site again
- [ ] Ustawienia of lifehouse.com.pl → "Hasło do strony": login
      `lifehouse`, password as you set it → "Zapisz". The panel shows
      "Zapisany login: lifehouse" and the amber Google note. If the profile
      run had failed with "Strona jest chroniona hasłem …", it starts again
      by itself; it now reads the site. A member sees the login only, no
      form
- [ ] On a headless site: "Sprawdź teraz" in "Adres strony i WordPressa"
      reads both addresses with the password (no "nie odpowiada")
- [ ] "Usuń hasło" (asks to confirm): the panel is empty again

**Step 15: you test** (approval presets as defaults, D140; migration 0033
applied, just reload).

- [ ] lifehousepoznan.pl (church) → Ustawienia → Akceptacja: the full form,
      "Zawsze czekaj na moją akceptację (Zalecane)" selected, topic approval
      ticked with "(Zalecane)"
- [ ] Pick "Publikuj automatycznie … po": the amber church warning shows;
      "Zapisz" works. A non-church site shows "(Zalecane)" on automatic
      publishing and no warning
- [ ] Optional with `ARTICLE_PIPELINE=1`: on the church site set to
      automatic, a new article lands in "Do akceptacji" with a publish
      countdown instead of waiting for you. Switch back to manual after

**Step 3: you test** (most of it only shows with `ARTICLE_PIPELINE=1`, so
together with step 4; restart `npm run dev` and the worker first, they
apply migrations 0022 and 0023):

- [ ] Editor → Wersje: an AI version that failed the checks isn't listed,
      and opening its old link shows the current version (#1)
- [ ] With `ARTICLE_PIPELINE=1`: the 2 topics in the dev database whose
      write start passed long ago are moved to the next free dates, not
      written at once; Dziennik pracy says "Przesunęliśmy … na nowy termin"
      (#5, D94)
- [ ] Stop the worker while an article is being written (Artykuły shows
      "Piszemy"), start it again: within about 25 minutes the article is
      picked up again by itself (#3, D96)
- [ ] Optional, to see recovery: set a wrong `ANTHROPIC_API_KEY`, let one
      article fail (Artykuły: "Opóźniony, ponawiamy", Dziennik pracy:
      "Przygotowanie … się opóźnia"), put the right key back: about an hour
      later it continues by itself (#2, D92)
- [ ] Ask for a revision, edit the text yourself while it runs, then
      approve your text: it goes to Zaplanowane and the "wersja AI" banner
      is gone (#4, D93)
- [ ] `/admin` lint statistics after the first articles: how often "faq
      answer not found word for word" fails (each costs one fix call,
      about $0.10). If it's frequent, the writer prompt needs a nudge or
      the rule becomes a warning (#11, D95)

**Step 6: you test** (restart the worker first: it applies migration 0024
and starts the new `notify` job, every minute). Without `RESEND_API_KEY`
each e-mail is printed in the worker output as `email (dev, not sent)`
with its subject, link and full text. To get real e-mails, set
`RESEND_API_KEY` and `EMAIL_FROM` (a domain verified in Resend; Resend's
`onboarding@resend.dev` sender only delivers to your own Resend login
address). Nothing here calls Anthropic or DataForSEO.

- [ ] Disconnect test: stop the local WordPress (`docker compose stop
      wordpress`) and wait 6 h, or shorten it: with WordPress stopped, in
      psql set `last_checkin_at = now() - interval '7 hours'` on the site
      and wait for the next `maintenance` run (every 10 min). You get "Twoja strona
      przestała się z nami łączyć" (customer) and, as admin, "Problem do
      sprawdzenia". `/admin` → Problemy lists the `site_offline` incident.
      Start WordPress again: "Twoja strona znów się z nami łączy", and the
      incident closes by itself
- [ ] `/admin` → Problemy: "Zamknij" on an incident asks to confirm, then
      shows "Zamknięty"; "Nieudane zadania" is empty or lists real failures
      with their error
- [ ] Read the Polish of the new e-mails in the worker output as they come
      (texts in `messages/pl.json` → `Emails`). Articles ("Nowy artykuł",
      "Artykuł czeka na Twoją akceptację", "Opublikowaliśmy", "Poprawki
      gotowe") only come with `ARTICLE_PIPELINE=1`, so together with step 4
- [ ] Church site with `ARTICLE_PIPELINE=1`: leave an article in "Do
      akceptacji" for 2 days → "Przypomnienie: … czeka na Twoją
      akceptację"; on its planned date from 08:00 → "Dziś mija planowana
      data publikacji". Shortcut: move the `article_ready` entry back in
      psql (`UPDATE site_events SET at = at - interval '2 days' WHERE
      code = 'article_ready' AND article_id = '…'`)
- [ ] "Damy znać": while a profile field or own title is being checked,
      stop the worker for 6 minutes, then start it: when the run ends you
      get "Zaktualizowaliśmy profil firmy" / "Sprawdziliśmy frazę dla …"

Agent's notes on step 6, e-mails and alerts (2026-12-07):
- `notify` queue (`src/jobs/handlers/notify.js`, every minute, steps
  isolated like `maintenance`). Each e-mail: an `email_log` row (the
  outbox, unique key = idempotency) and the `email-send` job created in
  the same transaction; `email-send` got generic templates (`EMAIL_KINDS`,
  `renderEmail` with greeting, body, detail, list items, one button,
  footer) and a Resend tag `kind` per e-mail (Resend docs checked
  2026-12-07: `tags`, idempotency key as 2nd argument, 10 requests/s).
- Customer e-mails come from "Dziennik pracy" (`src/lib/notify/events.js`,
  `site_events.notified_at`). Only to customers with access, never for
  archived sites, never for events older than 3 days (after an outage).
- Reminders and "Nie możemy opublikować" (`reminders.js`), slow runs
  (`slow.js`, table `slow_notices`), admin alerts (`admin.js`), incidents
  and failed jobs (`src/lib/incidents.js`, `pgboss.job` read directly:
  `findJobs()` can't filter by state).
- Fixes found on the way: a second "WordPress didn't publish" while a
  `publish_failed` incident was open broke the whole ack transaction
  (unique open incident); now ignored like the outbox does. `publish_failed`
  incidents were never closed; now a later successful publish to the site
  closes it once no article there waits for a retry (D115).
- D101 follow-up done: the per-item catches in handoff, recovery, publish,
  WordPress import, batch poll and the `maintenance` / `notify` steps
  count into a `sweep_error` incident (`reportSweepError`), alerted from
  the 3rd error.
- `RETURNING old.*` in the incident alert needs Postgres 18 (like
  `uuidv7()`); the VPS must run 18 too (step 7).
- Not built (later): cost dashboard, admin "Limity" view (D58), monthly
  e-mail, an e-mail switch in settings (D114), manual retry of a failed
  job from `/admin` (automatic recovery covers articles, runs and
  publishing; a manual retry could run a paid step twice).
- For step 7 (deploy): set `RESEND_API_KEY` and `EMAIL_FROM` on the VPS
  with a verified sending domain; D1 says check Resend's EU options for
  GDPR when creating it.

**Step 8: you test** (terms, privacy policy, admin panel; restart
`npm run dev` once so the new env vars are read). Nothing here costs money.

- [ ] Read `/regulamin` and `/prywatnosc` in full (texts in
      `messages/pl.json` → `Legal`). Facts about the providers were checked
      on their official pages 2026-12-07 (see the agent's notes below)
- [ ] Set `LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `LEGAL_NIP`, `LEGAL_EMAIL`
      in `.env`: the "[do uzupełnienia]" markers are replaced and the
      warning at the top of `/admin` lists only `LEGAL_HOSTING` (step 7)
- [ ] Log in with your own account: you land on "Regulamin i prywatność"
      once (accounts from before today), accept, and come back to the page
      you opened. Open a plugin connect link while not accepted: after
      accepting you're back on the connect page
- [ ] Sign up a new account: without the checkbox the browser stops you;
      with it the account is made and never sees the screen above
- [ ] `/admin`: section links at the top; "Sygnały odejścia" lists test
      accounts with no site or profile; "Koszty" shows this month (← / →
      for other months) and matches the Anthropic and DataForSEO consoles
      for the same month; "Limity" shows every cap per site, a full one in
      red with when it frees up, "Resetuj limit" moved here from "Strony"

Agent's notes on step 8 (2026-12-07):
- Provider facts checked on official pages 2026-12-07: Anthropic's
  contracting entity for EEA customers is Anthropic Ireland, Limited; data
  is stored in the US (no EU storage on the first-party API); SCCs in the
  DPA, which is part of the Commercial Terms; no training on API data;
  deleted within 30 days by default. DataForSEO OÜ, Tallinn (Estonia), DPA
  part of its terms; its own processors include US clouds and a Ukrainian
  IT contractor. Resend (Plus Five Five, Inc.): data stored in the US even
  with the eu-west-1 sending region; EU-U.S. DPF + SCCs, DPA automatic.
  Polar Software, Inc.: merchant of record; its documents disagree on
  whether it is our processor or an independent party (the policy only
  calls it the seller and lists it); ask the lawyer, or legal@polar.sh.
  Pixabay (Canva Germany GmbH) gets only search words, so it isn't listed.
- For the lawyer review (before paid launch): Polar's role; Anthropic's
  DPF status is unconfirmed, so the policy relies on SCCs only; church
  sites may reveal religious beliefs (Art. 9 GDPR), the terms only ask
  customers not to send special data beyond what's already public on
  their site; liability cap; "przedsiębiorca na prawach konsumenta" line.
- Promises the deploy must keep (step 7): backups deleted within 30 days
  (the policy says account data is gone from backups within 30 days); the
  VPS in the EEA (the hosting row says so); set `LEGAL_HOSTING`.
- Not built: self-service account deletion. The terms say "write to us",
  so deletion is by hand for now (rare in a beta). Add a "Usuń konto"
  button before paid launch.
- New version of either text: bump `LEGAL_VERSION` in `src/lib/legal.js`;
  everyone sees the acceptance screen once more.

### A. Keyword data and topic map

Seen on lifehousepoznan.pl (2026-12-06): pillars "Podstawy modlitwy",
"Łaska Boża", "Biblia", "Psalmy", and prayer basics a second time under
another pillar, next to "modlitwa za kogoś" and "codzienna modlitwa".

- [x] Same phrase under two pillars (Adam: the pillars are distinct, the
      prayer-basics keywords show up again under a second pillar). The
      bank is unique per `query_key` and the newest run sets its cluster
      (`applyPlan` in `src/lib/planning/runs.js`), so these are likely near
      duplicates with different keys ("jak się modlić" / "jak modlić się"),
      or topics of two runs aimed at one phrase. First look at the real rows
      (read only). Fix: the planner sees the existing clusters with their
      keywords and puts new phrases into a matching one (prompt edit shown
      to you first); the app merges phrases with the same stems into one
      cluster and keeps one topic per intent (D64)
      Found (read only, 2026-12-06): no duplicate phrases. The second plan
      run made a second "modlitwa podstawy" and "Duch Święty i dary"
      cluster (other pillar query, same name) and the app ignored the
      planner's `attach_to_existing: "modlitwa podstawy"`. Fixed (D82):
      `applyPlan` joins a cluster by `attach_to_existing` or by name;
      migration 0020 merged the duplicates (lifehouse: 15 → 13 clusters,
      "modlitwa podstawy" now holds 17 phrases); the planner sees each bank
      phrase's cluster (prompt edit approved)
- [ ] Check the keyword numbers: take 10 phrases from Słowa kluczowe and
      compare volume and difficulty with the DataForSEO panel (same
      location and language) and one outside tool. Confirm volumes are
      for Poland, not Poznań. Write down how far they differ. Code check
      done: keyword data uses location 2616 (Poland, `market.js`); only
      SERPs use the city. The comparison itself is yours
- [x] Show where each number comes from (tooltip: "DataForSEO, Polska,
      średnia miesięczna z 12 miesięcy", wording checked against the docs)
      so SEO people can trust or question it. Done (D85): "i" next to
      volume, difficulty and CPC in Słowa kluczowe and on the topic page.
      The docs don't say "12 months" for `search_volume` (only "average
      monthly"), so the text says "szacowana średnia miesięczna"
- [ ] Fresh start test: a second real site from zero (connect → profile
      → planning) to see the first plan without old data mixed in. Cost:
      about $0.10–0.20 for the first day (Haiku profile ~$0.01, two plan
      runs with keyword data and SERP checks ~$0.05 each)
- [x] Admin "Zacznij planowanie od nowa" for a site: unwritten planner
      topics and the keyword bank go to an archive (kept, not deleted),
      customer titles stay; logged like the limit reset (D58). Done (D83):
      `/admin` → Strony → "Limit planowania" column

### B. UI polish pass

- [x] Wide screens: `Page` caps content at `max-w-5xl` / `max-w-3xl`
      (`src/components/ui.js:127`). Tables, calendar, keyword bank, topic
      map and `/admin` use the full width (with a sensible cap, e.g.
      1600px); forms keep a readable line length but use two columns on
      wide screens
- [x] Company profile split into pages, with a sub-menu under "Profil
      firmy" in the sidebar:
      - "Przegląd profilu": every section with a status dot, all open AI
        questions in one list (each links to its field), guidelines, the
        approve button
      - Section pages: Firma (business, services, brand), Rynek (location,
        search market, competitors), Klienci (audience), Ton i styl (tone),
        Tematy (topics, experience)
      - No "Więcej szczegółów" fold: secondary fields are shown under the
        main ones, indented in a lighter "Szczegóły" group
- [x] Status dots (sidebar sub-menu, overview, each field): green =
      confirmed, amber = to check (low confidence, open question,
      conflict), grey = empty. Computed from the data the screen already
      uses (`needsReview`, questions, empty main fields)
- [x] Field cards instead of the current pills: one status dot and a
      short state ("Do sprawdzenia"), the source as quiet text under the
      label ("ze strony", "wpisane przez Ciebie", "propozycja AI"), the
      question shown inside the card, edit in place
- [x] Same review of pills elsewhere (calendar, articles list)
- [x] Connections split into pages the same way as the profile (D81):
      "Połączenia" in the sidebar with a sub-menu and dots
      - "Przegląd połączeń": one card per connector with its dot, state
        and last check-in; room for more connectors later (PrestaShop,
        Google Search Console after M7)
      - "WordPress": today's `/app/sites/[id]/connection` page (details,
        sync, disconnect, data read, plugin how-to, admin test post),
        moved under the new route; old URL redirects
      - Dots from `sites.connection_status`: green = `connected`, amber =
        `stale`, grey = `pending` (never connected), red = `disconnected`
      - Only the screens and routes now. A connector layer in the data
        model (one table of connections per site) waits until a second
        connector is actually built; today the plugin fields live on
        `sites`

Built 2026-12-06 (D84 to D87). Notes for later: the article review and
editor pages keep their width (`max-w-6xl`); Dziennik pracy, Autorzy,
Ustawienia and Płatności stay narrow (reading and short forms).

**Step 1: you test** (log in, open a site):

- [ ] Profil firmy: the sidebar opens a sub-menu (Przegląd profilu, Firma,
      Rynek, Klienci, Ton i styl, Tematy) with dots. The overview lists the
      parts with counts, all AI questions ("Odpowiedz" jumps to the field
      and tints it), guidelines and, on a draft, "Zatwierdź profil"
- [ ] A section page: each field shows a dot, "Gotowe" / "Do sprawdzenia" /
      "Do uzupełnienia", the source ("ze strony", "wpisane przez Ciebie",
      "propozycja AI"), the question inside the card. Edit a field, save,
      see its dot and the sidebar dot change. "Szczegóły" fields sit under
      the main ones, no fold. "Dalej: …" walks through the pages
- [ ] On a wide screen (≥1280px): label left, value right; on the phone
      one column
- [ ] Połączenia: overview card (dot, state, last check-in) → WordPress
      page as before. The old address `/connection` lands on the new one
- [ ] Wide screen: Przegląd, Artykuły, Kalendarz, Słowa kluczowe, Mapa
      tematów and `/admin` use the width (up to 1600px); in Kalendarz the
      buttons sit right of each topic; states are a dot and a word
- [ ] Słowa kluczowe: the "i" next to Wyszukiwania/mies., Trudność and CPC
      opens on hover, keyboard focus and tap
- [ ] Mapa tematów on lifehouse: one "modlitwa podstawy" pillar
- [ ] `/admin` → "Zacznij planowanie od nowa" with a reason (try it on
      the E2E test site first): the calendar loses unwritten planner
      topics, own titles stay, Słowa kluczowe is empty, and a new plan
      starts within minutes (costs as one normal planning run)

### C. Article from your own material ("Artykuł z Twoich materiałów")

What exists today (D17, D18, D19): an own title with notes, up to 10 own
sources (pasted text 50 to 20 000 characters) and "Tylko moje źródła".
That already gets close, but:

- a sermon transcript is often longer than 20 000 characters;
- the source summarizer shortens it to facts and loses the preacher's
  line of thought, illustrations and voice;
- the writer starts from a keyword, not from the material;
- links: the writer may only link to URLs in sources or the brief, so "link
  the sermon video" has no field of its own;
- the customer has to invent the title and keyword themselves.

Proposed flow (D78 to D80):

1. Customer: "Dodaj artykuł z materiałów". A field for notes (sermon
   notes, a pasted transcript, a talk outline; also a .txt / .docx
   upload) and "Linki do umieszczenia w artykule": pages on their own site
   to link to (URL + short description, e.g. the page that shows the sermon
   video, the series page). Generic wording, no "YouTube" in the names.
   Optional date
2. App: Haiku reads the notes and suggests 3 topics, each with a main
   phrase; one small DataForSEO lookup per phrase (as D51, about $0.02);
   the customer sees volume and difficulty and picks one (or types their
   own title)
3. Writer: a new "from material" mode. The notes are the main source and
   the article follows their points, examples and tone; research only
   fills gaps (or none, "tylko mój materiał"). Every given link must
   appear as an internal link; `lintArticle` accepts them as allowed
   links. Verses go through M6 placeholders, never quoted from the notes
   as typed
4. It takes one date in the calendar and counts as 1 of the 8 articles
   (D78). Church sites: manual approval as always
5. Limits to set when building: notes up to about 60 000 characters (a
   long sermon transcript), at most 10 links

Built 2026-12-06 (D88 to D91):

- [x] Prompt edits (approved): `content-writer` gets `material` and a
      "Material mode" section plus a `material` self-review check;
      `keyword-planner` gets `mode: "material"` (3 topics: phrase, title,
      angle, word count 600–1800, clash) and `manual.target_word_count`.
      Source summarizer and fact checker unchanged (the fact checker gets
      the material as a source without a URL, which it already supports)
- [x] `customer_materials` table (migration 0021, `SCHEMA.md` §5), api_calls
      purpose `material_topics`, job `material-topics` (Haiku, then
      DataForSEO per phrase, each step stored so retries never pay twice)
- [x] "Dodaj artykuł z materiałów" (Kalendarz → new panel →
      `/calendar/material`): text 300 to 60 000 characters, .txt / .docx
      upload (mammoth 1.13.1, 2 MB) that fills the field for checking,
      notes, up to 3 links on the site's own domain, date, "Tylko mój
      materiał" with a warning about missing citations (your request)
- [x] Pick page: 3 topics with volume, difficulty, word count, angle and
      clash, or an own title; date; "Spróbuj ponownie" (2 max) and "Usuń
      materiał". The pick goes on the calendar as an own topic ("Z Twoich
      materiałów") and runs the manual planner with the bought data
- [x] Writer gets the material; its links go first in the internal link
      targets; app check after `lintArticle`: each material link exactly once
      (blocking for drafts and fixes → D70 recovery; not for revisions).
      "Tylko mój materiał" may run with no outside pages
- [x] Topic page shows the material and its links. Limit: 5 materials a
      day per site (`LIMITS.materialsPerDay`)
- [x] Tests: `tests/material.test.js` (links, file reading, planner reply,
      pick, data reuse, lint integration with material links),
      `tests/db/material.test.js` (create, suggest with a failed try,
      retry cap, pick once, manual planner reuse, writer retry on a missing
      link, fact check input). 539 tests pass; `next build` passes
- Not built (later if needed): editing the material or its links after the
  pick (today: skip the topic and add the material again)

**Step 2: you test** (on the non-church test site, worker running; costs
about $0.08 per material):

- [ ] Kalendarz → "Artykuł z Twoich materiałów" → "Dodaj artykuł z
      materiałów": paste a sermon transcript or notes (or load a .docx),
      add one link to a page on the site, try a link to another site (error)
- [ ] Tick "Tylko mój materiał": the amber warning appears; untick it
- [ ] "Zaproponuj tematy": progress (Czytamy materiał → Sprawdzamy
      wyszukiwania), then 3 topics in about 1–2 minutes. Judge: are the
      phrases real searches, not the sermon's title? Are the titles good?
- [ ] Pick one: it appears in Kalendarz as "Z Twoich materiałów", the
      phrase check finishes without new DataForSEO calls (see `/admin`
      costs: only the 3 lookups from the suggestion step)
- [ ] Topic page: "Twój materiał" panel with the links and the full text
- [ ] After step 3 (step 4): write one article from material and read it:
      does it follow the material's points and tone, is the link in it once


### D. Design review fixes (planned 2026-12-07)

Impeccable critique of the screens built after the polish pass (material
flow, verse chips, consent and legal pages, slow and offline notices):
23/40. Adam's calls 2026-12-07: fix all P1 and P2 (36 of 53), verse chips
first, build F18 (verse input) and F3 ("topics ready" e-mail) properly; the
17 P3 items wait until after testers. Not seen live: the app pages (the
`e2e-m3` login hasn't accepted `/zgody`; logging in on localhost fails
because `APP_URL` is `192.168.1.237:3100`), verse chips and the notices
(read from source). Use the `impeccable` skill for each session.

Session 1, verse chips (church): built 2026-12-07 (D119), effort high.
New `src/components/app/verse-chips.js`; 648 tests pass, `next build`
passes. Checked live on a throwaway article (desktop 1440 and phone 390,
no console errors), test data removed afterwards.

- [x] F17 (P1) Editor chip label shows the OSIS code ("John.3.16",
      `src/lib/articles/editor-schema.js:47-56`): Tiptap node view with
      `formatRefPl(parseRef(ref))` (`src/lib/bible/refs.js:51`), kind
      (cytat / odnośnik), ✓ when the UBG lookup passed, `aria-label`
      (done with hidden words inside the chip instead of `aria-label`,
      which screen readers skip on a plain span)
- [x] F18 (P1) A broken verse can't be fixed: click a chip or a "Werset"
      toolbar button (church sites) → inline field taking Polish input
      ("J 3,16"), parsed to OSIS, checked against UBG. Fix `Editor.broken`,
      `Editor.lint.verseMissing`, `plainVerse` copy to match
- [x] F19 (P2) Broken chip differs by colour only (`globals.css:131-136`):
      "!" icon, dashed `bad` border, hidden "błędny odnośnik"
- [x] F20 (P2) Save message shows raw `{{verse:…}}`
      (`src/lib/articles/markdown.js:213-220`): readable ref and "Pokaż w
      tekście" (scroll and ring the chip, like `tk-focus`)
- [x] F21 (P2) Editor hides the verse text: show it in a popover on
      focus or tap
- [x] F16 (P2) `Material.form.versesHint`: name the translation (UBG)

**Session 1: you test** (`npm run dev` picks it up; on a church site with
an article in review, open "Edytuj"):

- [ ] a. Chips read "J 3,16 cytat ✓" / "Rz 8,28-30 odnośnik ✓"; a broken
      one has "!" and a dashed red border
- [ ] b. Click (or tap on the phone) a chip: a card shows the verse text
      and "Sprawdzony w UBG"; "Zmień" opens the field. Arrow keys onto a
      chip and Enter do the same; Escape goes back to the text
- [ ] c. Type "Jana 99:1" → error in Polish, chip unchanged; type
      "1 Kor 13,4-7" → chip changes, card shows the new text
- [ ] d. Select a reference you typed as plain text, click "Werset" in the
      toolbar: the field is pre-filled, "Sprawdź i wstaw" replaces it with
      a chip
- [ ] e. Save with a broken chip: the message names it ("Jan 3:16x", not
      `{{verse:…}}`); "Pokaż w tekście" scrolls to it with the field open
- [ ] f. Read the new Polish copy (`Editor.verse.*`, `Editor.broken`,
      `Editor.chipsHintVerses`, `Editor.lint.verse`, `verseMissing`,
      `plainVerse`, `Material.form.versesHint`)

Session 2, material form and consent: built 2026-12-07 (D120), effort
high. 651 tests pass, `next build` passes. Seen live: sign-up and the
legal pages at 1440 and 390. Not seen live (no login here): the material
form, the material page and `/zgody`; they are in your steps below.

- [x] F1 (P1) `material-forms.js`: React 19 `<form action>` resets
      uncontrolled fields (notes, links, date) after an error: controlled
      state or re-seed from the action result. Verify live first
- [x] F2 (P1) Submit errors show next to the button, not the field: map
      codes to fields, `aria-invalid` / `aria-describedby`, focus the first
- [x] F3 (P1) "Możesz zamknąć tę stronę" but no message when topics are
      ready on time (only slow runs e-mail, `src/lib/notify/slow.js`): new
      "Tematy z Twojego materiału są gotowe" e-mail when a material becomes
      `ready` (not when the slow e-mail already went), amber count on
      Kalendarz for materials waiting for a topic
- [x] F4 (P1) Failed state puts the retry `<form>` inside `Notice`'s `<p>`
      (`[materialId]/page.js:70-76`, `src/components/ui.js:94`): `Notice`
      renders a `<div>`
- [x] F5 (P2) Link inputs labelled by placeholder only: visible labels,
      pre-fill `https://{site host}/`
- [x] F6 (P2) Loading a file overwrites typed text: Zastąp / Dopisz /
      Anuluj
- [x] F7 (P2) No visible focus on "Wczytaj z pliku": `focus-within` outline
- [x] F8 (P2) `onlyMineWarning`: two sentences, rest into `onlyMineHint`;
      no "zostaw pole puste" for a checkbox
- [x] F9 (P2) "Dodaj do kalendarza" disabled with no reason: enable and
      show `errors.choose`, or preselect the first suggestion
- [x] F10 (P2) Same title on every material page: sub-line with date and
      a text snippet, state in words
- [x] F15 (P2) Say what happens to the material (not published, used only
      for the article, can be deleted, link to privacy policy)
- [x] F25 (P1) "[do uzupełnienia]" can reach production: fail start-up in
      production when a `LEGAL_*` value is missing, `acceptLegalAction`
      refuses while markers exist
- [x] F26 (P2) `/zgody`: 3–4 plain bullets above the checkbox (AI writes,
      you review; nothing to pay in the beta; providers incl. USA; leave any
      time). New legal copy: Adam reviews
- [x] F27 (P2) English browser bubble on the required checkbox:
      `noValidate`, Polish inline error (`Legal.accept.required`)
- [x] F28 (P2) 13px checkbox with links inside its label (also
      `signup-form.js:47`): 20px box, 44px row, links outside the label
- [x] F30 (P2) No way out of `/zgody`: "Wyloguj" and a contact line
- [x] F31 (P2) Sub-processor table cut off on phones
      (`legal-document.js:62-85`): stacked rows below 640px
- [x] F32 (P2) Legal pages 14px and ~110-char lines (`(legal)/layout.js:9`):
      `text-base`, `max-w-[68ch]`

**Session 2: you test** (`npm run dev`, then `npm run worker` for the
e-mail; on any site with an approved profile):

- [ ] a. "Dodaj artykuł z materiałów": type 100 characters, a link row
      with an address but no description, a date; press "Zaproponuj
      tematy". Nothing you typed is gone; the errors sit under the text
      field and the link description (red border), and the cursor jumps to
      the text field. Typing in a field clears its error
- [ ] b. Link rows: each has visible labels "Adres strony" / "Co jest na
      tej stronie" and starts with `https://your-site/`; a row left as it
      is doesn't block sending
- [ ] c. Type some text, then "Wczytaj z pliku": you're asked "Zastąp /
      Dopisz na końcu / Anuluj"; with the field empty the file loads
      straight in. Tab to "Wczytaj z pliku": it gets a focus ring
- [ ] d. Tick "Tylko mój materiał": the note is two sentences, the hint
      under the box says the rest. Read the new line about what happens
      to the material (under the counter)
- [ ] e. Send a real material and leave the page: when the topics are
      ready (under 5 min) you get "Tematy z Twojego materiału są gotowe"
      (in the worker log without RESEND_API_KEY), "Kalendarz" in the
      sidebar shows an amber 1, Dziennik pracy has the entry
- [ ] f. Material page: under the title, the date, the first words and
      the state in words; the first topic is already picked, so "Dodaj do
      kalendarza" works at once. "Usuń materiał" erases its text
- [ ] g. `/zgody` (e.g. the `e2e-m3` login, or bump `LEGAL_VERSION`
      locally): four plain points above the box, pressing "Akceptuję"
      without ticking shows the Polish error under the box (no browser
      bubble), "Wyloguj się" works, the contact line shows when
      `LEGAL_EMAIL` or `SUPPORT_EMAIL` is set
- [ ] h. Read the new legal copy (`Legal.accept.points`, `read`,
      `notReady`, `notNow`, `contact`) and `Material.form.privacy`: these
      are new claims, your call before testers see them
- [ ] i. Phone (390px): `/prywatnosc` shows the providers as cards

Session 3, slow and offline notices: built 2026-12-07 (D121), effort
high. 657 tests pass, `next build` passes. Seen live (production build on
port 3200, e2e-m3 login): the overview, Dziennik pracy and WordPress page
with the E2E M3 site set to "nie łączy się", then "rozłączona", at 1440
and 390; test entries, the site state and the `/zgody` acceptance were
put back afterwards. Not seen live: the slow progress line (needs a run
stuck for 5 minutes); it is in your steps below.

- [x] F37 (P2) Slow state uses amber (`ui.js:288-298`): muted text,
      static light-teal segment, clock icon
- [x] F38 (P2) Current step segment vanishes in the slow state (~1.1:1):
      keep `bg-accent/35`
- [x] F39 (P2) `Progress.slow`: say how ("Napiszemy e-mail, gdy
      skończymy, możesz zamknąć stronę"). Daily and admin planning send no
      e-mail (D112), so they get `Progress.slowQuiet` without the promise
- [x] F41 (P2) One state, many names (stale: "przestała się łączyć" /
      "nie łączy się od kilku godzin" / "brak kontaktu" / "brak kontaktu z
      wtyczką"; disconnected likewise): one label and one headline per state
- [x] F42 (P2) `Sites.staleNotice` drops "wstrzymaliśmy publikacje,
      nadrobimy": reassurance, what to check, inline button
- [x] F43 (P2) Disconnected is red in `connection-badge.js:4`, amber on
      the overview: pick one (red everywhere)
- [x] F44 (P2) Problem events look routine in `activity-list.js:70-81`:
      dot per event code, pin an open `site_offline` at the top
- [x] F45 (P2) `Activity.events.site_offline.detail`: add what to check
- [x] F46 (P2) Activity rows don't look tappable: chevron, 44px row

**Session 3: you test** (restart `npm run dev` first: during the build
the running dev server didn't pick up the new `latestEvent` export in
`src/lib/events.js` and showed "latestEvent is not a function"):

- [ ] a. On a site that has stopped checking in (or set one to `stale` in
      the database): Przegląd shows the amber "Twoja strona przestała się
      z nami łączyć" box with the last check-in time, what to check and
      "Szczegóły połączenia"; Połączenie z WordPress shows the same box
      with "Otwórz wtyczki w WordPressie" (opens `/wp-admin/plugins.php` of
      that site in a new tab)
- [ ] b. Rozłączona site: the box is red, like the dot in the top bar and
      the "rozłączona" badge; the button opens Ustawienia → Artykuły SEO in
      WordPress
- [ ] c. The state reads the same everywhere: "połączona", "nie łączy
      się", "rozłączona", "czeka na połączenie" (top bar, sidebar dot,
      page sub-lines, sites list, admin)
- [ ] d. Dziennik pracy: each entry has a dot (green done, amber needs
      you or your site, red our failure, grey routine); entries that open
      a screen have a chevron and a hover; while the site doesn't check
      in, "Trwa nadal" pins the offline entry at the top (also in the
      last 5 on Przegląd)
- [ ] e. Slow run (a profile, topics or material taking over 5 min, e.g.
      stop the worker for a while): the step line stays teal and muted
      with a clock, not amber, and says we'll e-mail; daily planning's
      slow line says "Praca trwa dalej" without the e-mail
- [ ] f. Read the new copy: `Sites.connectionNotice.*`, `Sites.status`,
      `Shell.nav.connectionDot`, `Sites.neverCheckedIn`, `Progress.slow`,
      `Progress.slowQuiet`, `Activity.ongoing`,
      `Activity.events.site_offline.detail`

Later (P3, after testers): F11 number grouping on the material form, F12
"Jak to działa" order on phones, F13 inline confirm instead of
`window.confirm`, F14 date asked twice, F22 OSIS in verse tooltip, F23
credit line in "Porównaj" and old versions, F24 keyboard move for chips,
F29 "zapoznałem(-am)", F33 legal table of contents and links, F34 "Wróć"
on legal pages, F35 footer landmark name, F36 "Nowe dokumenty" change line
and skeleton, F40 polling stops after 30 min, F47 uppercase day headings,
F48 pills in the sites list, F49 `{brand}` in copy, F50 specific
INVALID_ORIGIN message, F51 `text-wrap: pretty`, F52 article title
28px/600 vs 30px/700, F53 add 13px to the `DESIGN.md` type scale.

### F. Failed article with nothing to take its date (planned 2026-12-07)

Found 2026-12-07: lifehouse's first article ("jak się modlić", instant
`first`) failed the fact check twice ($0.77; 3 other first articles that
day passed, $0.22–0.44). No approved topic could take 10 Dec (the other 4
wait for topic approval), so the date stayed empty while the list said
"Nie udało się, zajmujemy się tym" and nothing was being done; `/admin`
showed only counts (D70). Root cause of the failure: all research sources
were Catholic (Deon.pl, Omnes) for a non-Catholic church, the writer
generalised them to "many traditions". D130–D132.

- [x] 1. Vacant date (D130): swap-out with no partner while pending topics
      exist → event param `slot`, amber row in Artykuły with a link to the
      calendar, e-mail `slot_needs_topic`; approving a pending planner
      topic moves the earliest movable one into the vacant date and writes
      it at once. Muted wording when replaced or when nothing can fill it
      (built 2026-12-07: `vacantDate` / `pendingTopicCount` in
      `handoff.js`, `approveTopic` returns `{ filled }` and the action hands
      it off at once, `endedState` in `review.js` for the list and the
      failed article page; 2 tests in `article-writer.test.js`. The
      lifehouse article failed before this, so it got no e-mail, but its row
      now asks for a topic)
- [x] 2. `/admin` Jakość: failed articles of the last 30 days (D131)
      (`failedArticles` in `stats.js`)
- [x] 3. Investigate source choice for church sites (D132). Findings:
      research uses the plain-keyword SERP (`research.js:165-172`,
      `pages.js:87-105`); for "jak się modlić" all 8 results were Catholic,
      so the pack was too. The summarizer gets no tradition
      (`research.js:196-216`, no `presets` at :254). lifehouse's approved
      brief (v8) has `statement_of_faith` but no `tradition` /
      `charismatic` although it says "Kościół Zielonoświątkowy", so
      `churchInputs` gives `unknown`. Options: (A, code only) a second SERP
      with a qualifier for evangelical sites (~1 extra DataForSEO call per
      church article) plus a code `serp_notes` line when every source is
      Catholic; (B, prompt change, needs Adam's OK) give the summarizer the
      doctrine and a source rule. Data fix: set tradition on lifehouse's
      brief and find why the brief builder missed it
- [x] 4. D132 option A (Adam's call 2026-12-07): second SERP with a
      qualifier for evangelical church sites, merged into the candidates;
      code `serp_notes` line "attribute, don't generalise" when every kept
      source is Catholic. No prompt files change (built 2026-12-07:
      `src/lib/articles/church-sources.js`, qualifier "ewangeliczny",
      wired in `research.js`; costs one more DataForSEO SERP per article of
      an evangelical church, stored and reused for 30 days like the first.
      The qualifier is a first guess: check the next lifehouse packs in
      `research_packs.serp_raw` and change `EVANGELICAL_QUALIFIER` if the
      results are poor)
- [x] 5. lifehouse brief: set `tradition: evangelical`, `charismatic: true`
      (no AI call) and find why the brief builder missed it (done
      2026-12-07 through `saveCustomerField`, brief v9 approved and active.
      Cause: v8 was built 2026-12-06 01:46, the tradition rule reached the
      builder prompt at 22:45 the same day (commit 379efe3); lifehouse is
      the only church site, so nothing else to fix)

### G. Fact check and token costs (planned 2026-12-07)

Data on 2026-12-07 (4 articles): the fact check blocked 7 of 10 drafts, 32
red flags (20 `no_source`, 10 `business_mismatch`, 2 `wrong_link`), mostly
hedged general statements ("cena zależy od zakresu prac") and generic
process steps the brief doesn't describe. Repairs (8, Sonnet, whole
article rewritten) cost $0.77, as much as all first drafts. First drafts
spend about 70% of output tokens on thinking (effort high). D133, D134.

- [x] 1. Fact checker blocks high-stakes claims only (D133): prompt diff in
      `skills/fact-checker/SKILL.md` and `references/claims.md`, approved
      by Adam 2026-12-07. Hand estimate on the 32 old flags: about 11 still
      block (laws, warranty effects, frequencies without a source, the
      wrong link)
- [x] 2. Repairs as edits (D134): the repair returns sentence replacements,
      the app applies them and re-runs lint and the fact check (built
      2026-12-07: `src/lib/articles/edits.js` with `EDIT_INSTRUCTION`, used
      for every `repair` whose previous reply was a whole article; the first
      lint retry stays a full rewrite (D70); a whole-article reply still
      works; applied/skipped edits are lint warnings on the version. Watch
      the next repairs' `api_calls.usage_raw` output tokens to confirm the
      saving)
- [x] 3. First draft at effort medium (D159, Adam's call 2026-12-09, no
      paid test first): `skillArgs` in `writer.js`. Watch `/admin` Jakość
      for more lint or fact-check failures on first drafts
- [ ] 4. Open decision (Adam 2026-12-07): failed articles stay hidden for now
      (D70/D72). Watch the failure rate after D133 and D134 (`/admin`
      Jakość: failed vs passed). If more than about 1 in 10 articles still
      fail, build the alternative: after the last repair, turn each
      remaining red-flag sentence into a `[TK: sprawdź: …]` marker and
      deliver the article; the customer confirms, rewrites or deletes each
      one in the existing "Uzupełnij # rzeczy" flow, and open markers block
      publishing. No topic lost, no empty date, no extra API cost; costs the
      customer a little time. Before building, confirm in code that open TK
      markers block publishing (`approvalBlock` in `status.js`)

### E. Visual critique of customer pages (planned 2026-12-07)

Goal: pages look professional, not assembled. Adam's calls 2026-12-07:
`impeccable` critique (scored, ranked fixes) of the 5 most-seen pages
first, fix repeated issues in shared components (`src/components/ui.js`:
tables, panels, pills, empty and "brak danych" states) before per-page
work, then polish the rest in batches. Fresh session, effort high.

Done before it (uncommitted until Adam says): difficulty chip `KdBadge`
redesigned from a solid 28×22px block to a 3-segment meter + number +
band word (`DESIGN.md` updated); topic map cluster tables share fixed
column widths (`table-fixed` + `colgroup`) so the boxes line up.

Login for screenshots: `REVIEW_EMAIL` / `REVIEW_PASSWORD` in `.env.local`
(a local test customer with a site that has real data). Log in through
Playwright at `APP_URL` (not `localhost`, see D above), read the values
from the env file with a script, never print them.

- [ ] 1. Critique, desktop 1440 and phone 390: Przegląd, Artykuły,
      article review (phone matters most), Kalendarz, Bank słów
      kluczowych + Mapa tematów
      - 2026-12-08 first pass (screenshots of lifehousepoznan.pl, no
        `impeccable` scoring yet). Adam's reference: **Stripe Dashboard**.
        Findings: (a) every section is the same bordered white panel with
        header + divider, so no hierarchy; (b) calendar rows show 5 to 6
        equal secondary buttons, no primary (Stripe: one primary + "⋯"
        menu); (c) metadata as grey sentences ("Fraza: … · … · trudność")
        instead of aligned columns or label/value; (d) Kalendarz stacks 6
        sections on one page (planned, reserve, add form, materials,
        skipped, admin log): form behind a button, skipped/log collapsed or
        tabbed; (e) Bank słów: 67 tall rows, "brak danych" repeated in
        every cell (use a muted dash), excluded phrases mixed in, no
        sticky header; (f) Przegląd: topic-map bars all full teal (meaning
        unclear), KPI values barely bigger than labels and
        "49 870 wyszukiwań / mies." wraps, grey "czeka na połączenie"
        banner reads as disabled; (g) dark navy top bar vs light app.
      - Bugs seen: raw i18n key `Calendar.skipped.reason.write_failed` in
        Kalendarz "Pominięte"; sidebar background stops at viewport
        height (~900px) on long pages; a console error on every app page
        (Next dev "1 Issue" badge), not looked into yet.
      - Cleanup: a local login `ui-audit@example.test` (admin, member of
        PXLBORN) was created for screenshots before the `REVIEW_EMAIL`
        login above was noticed; delete it.
- [x] 2. Adam picks which findings to fix: all of (a) to (g) and the
      bugs. 2026-12-08 he chose **direction A "Rejestr"** from two mock-ups
      on the design canvas https://claude.ai/artifact/WiKhXMCg7nhzhA7CqLmT5s
      (artboards "A · Rejestr — Przegląd" and "A · Rejestr — Kalendarz";
      B "Kolejka" was rejected). A in short: light sidebar (`#fbfbfc`,
      border-right) instead of the dark navy top bar, site switcher and
      plan usage in the sidebar; white page, few boxes: headings sit on the
      page, tables flush with a 1px rule under the header; teal a bit
      darker (`#0a6670`); page title 28px/600, section titles 17px/600;
      Przegląd: amber inline notice for "czeka na połączenie", KPI row of
      4 numbers at 28px split by thin rules (no cards), topic map as a
      table (grupa, główna fraza, wyszukiwania, artykuły, stan), Dziennik +
      Search Console side by side; Kalendarz: header actions (publishing
      day, "Z Twoich materiałów", primary "+ Dodaj temat" opening a side
      panel), tabs Zaplanowane / W rezerwie / Pominięte / Log planowania
      (admin), one table row per topic (data + "pisanie od", tytuł + fraza
      · grupa, wyszukiwania, trudność, stan pill, primary "Akceptuj" +
      "⋯" menu: edytuj, wyżej/niżej, inny temat, pomiń, odrzuć), amber
      bar "N tematów czeka na akceptację" with "Akceptuj wszystkie".
      Missing values as "—", never "brak danych".
      Copy rule (Adam, 2026-12-08): no church words in the panel (kazanie,
      pastor, konferencja…): users may be staff, materials may be
      documents. Done: the `*Church` variants of the material texts were
      removed (`Calendar.fromMaterial.lead`, `Material.lead`,
      `Material.form.linkDescriptionPlaceholder` now name "dokumenty";
      `MaterialForm` lost its `church` prop). Verse features stay.
- [x] 3. Shared component fixes (2026-12-08). Tokens in `globals.css`
      (`sidebar`, `line-soft`, `line-strong`, `warn-subtle`, `warn-line`,
      teal `#0a6670`, white body; shell tokens gone). `ui.js`: `Panel` is
      an unboxed section (title, context, actions; `boxed` for the old
      box), flush tables (`ui.th`/`ui.td`, first/last cell no side
      padding), `Notice` with border, icon, `title`, `action`,
      `bodyClassName`; new `Dash` (muted "—" + sr-only label), `KpiStrip`,
      `EmptyState`, `PageHeader` `eyebrow`. New `ui-client.js`:
      `ActionMenu` ("⋯", fixed position so table scroll boxes don't clip
      it) and `SidePanel` (right `<dialog>`, `useCloseSidePanel`). Shell:
      light 240px sidebar with brand, `SiteSwitcher` (new
      `shell/site-switcher.js`), nav and plan meter; white top row with
      search and avatar; no dark navy. `.table-stack` CSS: tables turn
      into stacked rows under 640px (`data-cell=main|actions|hide-sm`,
      `data-label`). `DESIGN.md` rewritten for direction A.
- [x] 4. Per-page fixes for the 5 pages (2026-12-08). Przegląd: header
      with host eyebrow, KPI strip (czeka, następna publikacja,
      opublikowane z limitem + meter, wyszukiwania w tematach), topic map
      as a table with a state column, Dziennik + "Pozycje w Google"
      side by side, then chart + money phrases. Kalendarz rewritten: tabs
      Zaplanowane / W rezerwie / Pominięte / Log (admin), header actions
      (schedule link, "Z Twoich materiałów", "+ Dodaj temat" side panel),
      amber bar with "Akceptuj wszystkie" (new `approveAllAction` in
      `calendar-actions.js`), one row per topic with primary + "⋯"
      (`RowActions`, edit in a side panel `EditDialog`), drag rows as
      `<tr>`. Artykuły: tabs, flush stacked table, phrase under the title.
      Article review: pending box as Notice, aside sections split by
      rules, TK box amber. Bank słów: denser rows, sticky header (lg),
      "—" for missing values, skipped phrases folded in `<details>`, CPC
      hidden on phone. Mapa tematów: tabs, clusters split by rules.
      Bugs fixed: raw key `Calendar.skipped.reason.write_failed` (keys
      added + fallback), sidebar height, the console error on every page
      (hydration mismatch in the keyword chart SVG: float `cy`, now
      rounded in `logPos` and the scatter), missing row `key` in the
      calendar. Also closes H.3 (articles stacked on phone).
      - Not checked visually: article review page (no `in_review` article
        reachable; `.env.local` with `REVIEW_*` still doesn't exist, so
        screenshots used `ui-audit@example.test`, still to delete).
      - Dev CSS keeps its file name and is cached 4 h (Cloudflare and
        browser): after a CSS change hard reload (⌘⇧R).
      - Left for step 5: Profil firmy keeps inner `px-4` indents meant
        for the old boxes; KD column in the bank has a gap between number
        and band word (`min-w-[3ch]`); dialog backdrops still literal
        `#0f1729` (H.10).
      - Seen in `/admin`, not in scope: `email-send` jobs fail with
        "Resend: Missing `from` field" and "Invalid `to`" (example.com).
        Fixed 2026-12-09 (D162): "from" stopped once `EMAIL_FROM` was set
        (2026-12-08); "to" was the admin login `test1@example.com`: each
        hourly failed-jobs alert to it failed and was reported by the next
        one.
- [ ] 5. Polish the rest: profil, połączenia, media, autorzy,
      ustawienia, aktywność, płatności, /admin

### H. Technical audit of customer pages (2026-12-07)

`impeccable audit` of all 20 `/app` pages: 13/20 (a11y 3, performance 3,
theming 3, responsive 2, integrity 2). 0 P0, 2 P1, 5 P2, 3 P3. Full report:
`.impeccable/audit/2026-12-07T14-27-56Z__src-app-app.md`. Seen live at
1280 and 390 (headless Chromium over CDP on `localhost:3100`, as `e2e-m3`,
which is an admin, so admin-only parts were visible too), plus the
detector per page and a source read. Articles page audited with the
uncommitted working-tree changes. No fixes chosen yet; overlaps with E.

Login used: a temporary `auth_sessions` row for the user and the
`better-auth.session_token` cookie signed with `BETTER_AUTH_SECRET`
(HMAC-SHA256, base64, URL-encoded); row deleted afterwards. Port 3000 is
another app; this one is on 3100. (`.env.local` with `REVIEW_*` from E
does not exist yet.)

- [x] 1. (P1, fixed by the J work, checked 2026-12-09: Artykuły, Mapa
      tematów, Kalendarz, Słowa kluczowe are 390px wide at 390) Articles page is 766px wide on a 390px phone: the `sr-only`
      label in the last `<th>` (`articles/page.js:169`) escapes the
      `overflow-x-auto` panel (no `relative`) and widens the page. Add
      `relative` to `ui.panel`; same pattern in `topics/page.js`
- [x] 2. (P1, done 2026-12-09: `gate` and `planner_note` warnings render
      only for admins in `calendar/page.js`; checked live with a non-admin
      role) `planner_note` warnings (AI jargon: DataForSEO, bank słów,
      slugs) shown in amber to every user (`calendar/page.js:184`, no
      `isAdmin` gate). Admin only; check `gate` too
- [x] 3. (P2, already stacked, checked 2026-12-09) Articles list is a 5-column table on phone: stacked rows
      below `sm`
- [x] 4. (P2, done 2026-12-09) Every `/app` page has the same `<title>` (WCAG 2.4.2):
      `generateMetadata` per page. `pageTitle(key)` in `src/lib/page-title.js`,
      texts in `PageTitles.*`, the `/app` layout adds "· PodbijSEO"
      (`/app` itself shows the layout default "Panel · PodbijSEO"); profile
      pages "Firma · Profil firmy". Checked live on 9 pages
- [x] 5. (P2, done 2026-12-09: neutral in `calendar/page.js`; the brief
      failure stays red, the customer has to retry there) Amber for states with nothing to do ("Ostatnie planowanie
      się nie udało. Spróbujemy ponownie automatycznie."): neutral tone
- [x] 6. (P2, done 2026-12-09: below `sm` the name/e-mail block takes the
      whole line, e-mail wraps instead of being cut; member rows too) Home team invite row at 390px: email cut to "e2e-t…",
      expiry text one word per line (`src/app/app/page.js:90`): actions
      on their own line on phone
- [x] 7. (P2, already h3, checked 2026-12-09) Work log h1 → h3 (`activity-list.js:107,115`)
- [x] 8. (P3, done in J.8) `text-wrap: pretty` on body, `balance` on headings
      (`globals.css`); single-word last lines on 12 pages
- [x] 9. (P3, done in J.8) `text-[0.8125rem]` used everywhere but missing from the
      DESIGN.md type ramp: add the step or replace it
- [x] 10. (P3, done 2026-12-09: token `scrim` in `globals.css` and DESIGN.md,
      `backdrop:bg-scrim/30`; `#2a3a5c` was already gone) Literal `#2a3a5c` (`top-bar.js:147`) and `#0f1729`
      (dialog backdrops) instead of shell tokens

Not issues: "overused font" (Geist is the DESIGN.md choice), repeated
"Brak danych" / "Do sprawdzenia" (real state labels), `#1a0dab` in the
Google preview (intentional).

### I. Category management (D142, built 2026-12-08)

Customers manage categories in the app instead of wp-admin. Replaces the
"no category screen" part of D141; the term guard stays. Tags stay
automatic (no screen; edited per article in the editor).

- [x] 1. Plugin 0.1.4: `upsert_category` (create or update name, slug,
      description, parent; one level; `_seoa_ref` term meta answers a
      repeated create) and `delete_category` (posts move to the default
      category; the default is refused). Both answer with every category.
      Sync sends category `description` and `default`. Built
      (`npm run plugin:build`, release 0.1.4 is current) and copied into the
      test WordPress (`npm run wp:sync`)
- [x] 2. App: outbox commands like authors (D47: the plugin pulls them,
      5 leases, then failed), audit log `category.*_requested`; `wp_terms`
      replaced from the plugin's answer (`src/lib/plugin/category-ack.js`);
      a refused command queues a sync. A check-in from a new plugin version
      queues a full sync (`plugin_updated`), so descriptions arrive at once.
      Plugin < 0.1.4 → "zaktualizuj wtyczkę" message instead of the forms.
      No API cost (no external call besides the plugin)
- [x] 3. Screen "Kategorie" in the "Treści" group after "Kalendarz" (`/categories`,
      `src/lib/categories.js`, `category-forms.js`): list with post counts,
      children indented one level, "Domyślna" badge, pending ("Zapisujemy w
      WordPressie…") and failed changes (72 h, until a later change); add /
      edit (name, slug, description, parent) / delete with `confirm`. Slug
      change on a category with posts: inline warning plus confirmation.
      Delete confirmation names the post count and the default category.
      Name and description linted as warnings only (em dash, banned phrases,
      competitors; `lintArticle` unchanged). Polish text in `Categories.*`
- [x] 4. Writer: `site_terms.categories[].description` and
      `only_existing_categories` (when strict); SKILL.md: the description
      decides what fits, never a new category when strict. Guard default
      unchanged
- [x] 5. Ustawienia: panel "Kategorie artykułów" with "Tylko moje
      kategorie" (`sites.only_own_categories`, migration 0034, default off).
      On: no new AI category; the cluster's earlier existing category, then
      `publishing.default_category` if it exists, then the most used one
- [x] 6. Tests: `tests/article-terms.test.js` (strict, deleted and renamed
      categories), `tests/db/categories.test.js` (commands, acks, sync,
      validation, lint, failures, switch), `tests/db/article-writer.test.js`
      (strict end to end), `tests/db/article-publish.test.js` (deleted
      category), `tests/plugin-signing.test.js` (both commands through
      signed pull and ack). 807 tests pass; `next build` passes
- [x] 7. Live on the test WordPress (192.168.1.237:8080): create (with
      Polish letters), rename + new slug + re-parent, WordPress refusal
      (`term_exists` for a category added in wp-admin), delete with a
      subcategory (lifted to top level) and with posts (moved to
      Uncategorized, count 2 → 4); a UI submit created a subcategory. Each
      showed in WordPress after one pull and in the app from the answer

Decisions taken while building (tell me if you disagree):

- Customer edits win: a category deleted from the site (in the app or in
  wp-admin) is never proposed again as a new AI category, and an article
  whose category was deleted publishes into the default category (before,
  the plugin would have re-created it by name). Removed tags are dropped
  from the push the same way
- One level of nesting is enforced by the app and the plugin; a category
  that has subcategories can't be put under another
- `wp_terms` isn't changed before WordPress answers (the list shows
  "Zapisujemy…"), so the screen never shows a state WordPress refused
- The live test left categories "Gaz i kotły", "Kominki", "Porady dla
  klientów" and "Serwis" on the test WordPress; "Porady" and "Test
  wtyczki" were deleted there

**You test** (worker restarted, dev server restarted after the schema
change):

- [ ] Kategorie on the test site: add, edit (change a slug of a category
      with posts to see the warning), delete; check wp-admin → Wpisy →
      Kategorie after the next pull (up to 5 minutes, or "Synchronizuj")
- [ ] Ustawienia → "Tylko moje kategorie": the Kategorie screen's side
      panel text changes
- [ ] Lifehouse is on plugin 0.1.3: Przegląd and Połączenia → WordPress
      say "Jest nowa wersja wtyczki" with the three ways to update (Wtyczki
      → "Zaktualizuj teraz"; Kokpit → Aktualizacje → "Sprawdź ponownie";
      upload the zip). After updating to 0.1.5 the notice goes, Kategorie
      shows the categories, and Wtyczki shows automatic updates on

**Added 2026-12-08 after review: plugin updates (D143).** Nothing told the
customer their plugin was old, and the download link was gone once
connected. Plugin 0.1.5 turns WordPress's automatic updates on for itself
once (a customer's "off" stays off) and caches the update answer 1 h,
cleared on Kokpit → Aktualizacje. The app shows `PluginUpdateNotice` on
Przegląd and Połączenia → WordPress (rules in `docs/plugin-protocol.md`
"Updates"); the connection notice's wp-admin link now uses WordPress's own
address on headless sites. Checked live: test WordPress 0.1.4 → 0.1.5
through WordPress's updater, auto-updates on after the first page load,
connection kept, "off" stays off; notice seen on Lifehouse (0.1.3). Tests:
`tests/plugin-update.test.js`; 813 pass.

**Added 2026-12-08: review links when adding an author (D144).** Checked
live on the test site: the form created "Ewa Opiniująca" with review
e-mail and "Może akceptować"; WordPress got `@autor.invalid`, not the
e-mail; "Może logować się" without an e-mail shows the error and creates
nothing. Tests in `tests/db/author-accounts.test.js`; 817 pass. The test
WordPress keeps author "Ewa Opiniująca" (user 5).

**Added 2026-12-08: author consent (D145).** The idea behind review links
was that the person credited under an article agrees to it; until now
"Może akceptować" only let them approve instead of the customer. Built as
in the D145 row (migration 0035: `site_authors.consent_required`, event
codes `consent_sent` and `consent_waiting`). Tests:
`tests/db/author-consent.test.js` (16, with refusal), `tests/notify.test.js`. Refusal added the same day at Adam's request (migration 0035 also has `review_links.refused_at` / `refused_version_id`, `review_comments.refusal`, event `consent_refused`). Checked live on a test article: consent link sent by the worker, approve, refuse with a reason (customer notice, Opinie entry with "Poproś o poprawkę", e-mail queued); the test articles were deleted. Open: a live (published) article
edited later is updated in WordPress without asking the author again; the
"artykuł gotowy" e-mail on manual sites still says it waits for the
customer's approval.

---

### J. UX critique of the customer panel (2026-12-08)

`impeccable critique` of `/app` with two personas Adam asked for (a
beginner owner who knows no SEO, an SEO professional) plus a distracted
phone user: 22/40 (Acceptable), 1 P0, 13 P1, 20 P2, 11 P3, 45 findings.
Full report and findings table: `.impeccable/critique/2026-12-08T15-14-57Z__src-app-app.md`
(git-ignored; the IDs below are its F numbers). Seen live at 1280 and 390
as `ui-audit@example.test` (admin; admin-only parts not scored). Login:
temporary `auth_sessions` row, cookie `__Secure-better-auth.session_token`
(APP_URL is https), header `Authorization: Basic` from `SITE_BASIC_AUTH`;
row deleted afterwards. Article review judged from code (no article in
review visible to that user).

Adam's choices (2026-12-08): status first; Bank słów, Mapa tematów and the
keyword chart move to a folded "Dla specjalistów" sidebar group (D147);
fix all 45 findings, page by page, ending with polish.

Rules from the critique (apply on every page):
- Buttons. Filled primary: the one action that finishes why the user came,
  at most 1 per region, never in every row, none when nothing waits.
  Outline: alternatives and every per-row action; one size per region
  (36px header, 32px rows and notices, 40px+ phone). Text link:
  navigation only, never a state change, "→" when leaving the page, 24px
  min hit. Ghost/icon: "⋯", drag, close, (i), Anuluj. Destructive: inside
  "⋯", red, last, after a rule, confirmed. No state drawn as a button. No
  per-section filled "Zapisz": autosave with "Zapisano" or one sticky bar.
- Spacing (4px base, add 48 and 64, no 20 as a layout gap): 4-8 inside a
  component; 12 list rows; 16 field to field and heading to content; 24
  last field to submit and notice to next block; 32 page header to first
  section; 48 section to section and two-column gutter; 64 separate zone.
  Phone: 32 section gap, 20 side padding. Remove before adding space.

- [x] 1. Status (F1, F2, F3, F31). "Czeka na Ciebie" and the sidebar
      badges count articles in review + pending topics + materials
      (`src/lib/overview.js:126`, `shell/nav.js:33`), amber, one primary
      "Przejrzyj tematy (N)". One state per topic across Kalendarz,
      Artykuły, Dziennik. Quality-check failures admin-only; the customer
      sees the outcome ("termin 10 gru bez zmian"). Approval says where
      and when it goes live (`nextPublish` is null in the review page).
      Built 2026-12-08 (D148): `src/lib/waiting.js` (`waitingBySite`,
      `firstWaiting`) feeds the shell; badges Artykuły = articles,
      Kalendarz = topics + materials (`badgeCount` in nav.js). Przegląd:
      amber figure with its parts, header primary "Przejrzyj
      artykuły/tematy/Wybierz tematy z materiałów (N)" (outline while the
      site isn't connected, "Połącz WordPress" stays the primary);
      "Następna publikacja" skips unapproved topics ("Napiszemy po
      akceptacji tematów"). Ended articles hidden from customers
      (`listSiteArticles(…, { withEnded })`, admins see them marked "Klient
      tego nie widzi"), and so are `write_failed` rows in Pominięte; the
      empty date is one row in Kalendarz (`vacantDates`, `fixed` rows in
      `SortableSchedule`). Dziennik `article_swapped`: reason admin-only
      (`detailOf(…, { isAdmin })`), links to Kalendarz; failed article page
      and e-mail `SlotNeedsTopic` outcome-only. Mapa tematów: pending topic
      = "do akceptacji" / "Czeka na Ciebie" (`topicState` "pending").
      Artykuły empty tabs say topics wait, with "Przejrzyj tematy (N)".
      Review: "Ukaże się na {host}: czwartek, 17 grudnia, godz. 09:00."
      under Cofnij and Wycofaj, `nextPublish` filled. Tests:
      `tests/waiting.test.js`, activity-text, overview, topic-map,
      `article-writer` (D130 case); 849 pass, `next build` passes. Checked
      live on lifehouse as a non-admin (role switched back) and approve +
      Cofnij on the E2E M3 site (article back in review)
- [x] 2. Navigation (D147; F11, F14, F15, F25). "Dla specjalistów" group;
      chart and "Wkrótce" box off Przegląd; Mapa tematów as collapsed
      cluster rows; account pages keep the last site.
      Built 2026-12-08: sidebar groups Treści (+ Dziennik pracy), Twoja
      strona, then folded "Dla specjalistów" (Słowa kluczowe, Mapa
      tematów; `folded: true` in `shell/nav.js`, open state in
      localStorage `nav.fold.specialists`, forced open on its pages).
      Last site: cookie `last_site` (`src/lib/last-site.js`), written by
      `useCurrentSite` (`shell/use-current-site.js`, shared by sidebar,
      switcher and search), read in `getShellData` as `sites[].last`;
      `currentSite(sites, paramId, lastId)`. Przegląd: no chart, no
      "Wkrótce"; Dziennik full width, beside "Frazy dla Twoich stron" when
      there are any; cluster names link to `/topics#grupa-<id>`
      (`clusterAnchor`), opened by `OpenFromHash`. `getOverview` no longer
      returns `chart`; Słowa kluczowe uses `chartRows`. Mapa tematów:
      each cluster a `<details>` row (name, pillar, volume, gaps, topic
      count); skipped/covered phrases fold inside ("Pominięte frazy (N)");
      clusters with no topics and only skipped phrases go into one
      "Poza zakresem" fold at the end. lifehousepoznan.pl: Mapa tematów
      6,811 -> 1,567 px, Przegląd 2,670 -> 1,139 px at 1280. Tests:
      `tests/nav.test.js`; 855 pass, `next build` passes. Checked live as
      `ui-audit` (temporary session, deleted).
- [x] 3. Buttons and spacing (F4, F5, F6, F7, F16, F17, F18, F19, F22,
      F26, F34, F35, F36, F37) per the rules above.
      Built 2026-12-08. Shared (`ui.js`): `ui.sections` (48 between
      sections, 32 on the phone), `Panel` 16 heading to content and
      between blocks, `ui.link`/`linkDanger` min 24px (44 on the phone),
      `ui.icon` ghost (no border, the "⋯"), `TextLink` passes props,
      `KpiStrip` items as a 3-row subgrid (labels wrap without pushing
      values, F16) with `href` → value + chevron (F17). Autosave (D149):
      `src/components/app/autosave.js` (`useAutosave`, `SaveStatus`
      "Zapisywanie… / Zapisano"), used by publishing days and hour (waits
      1.5 s: each save queues a calendar top-up), approval, review links,
      "Tylko moje kategorie" and Zespół "Zmień strony"; text forms (public
      address, site password, Wytyczne, profile fields) keep an outline
      Zapisz, 24px under the last field. Kalendarz: "Akceptuj wszystkie
      (N)" the only filled button, row Akceptuj and "+ Dodaj temat"
      outline, schedule as "Publikujemy: wt., czw. · 09:00 Zmień" (F26),
      pending topic a StateTag (F22). Przegląd: header has only the
      waiting button (no Kalendarz, F18), "Połącz WordPress" filled inside
      the connection notice, current onboarding step a filled button
      (F19), 48 between sections and gutter (F7). Ustawienia, Profil firmy
      (+ section pages): 32/48 gaps, rows flush with headings (no 16px
      inset), per-field Uzupełnij / Uzupełnij ponownie (AI) and "Odczytaj
      stronę ponownie" small outline buttons (state changes, not links),
      first field 16 under the heading (F6). Strony: flush list,
      `ConnectionBadge` a StateTag (pending amber like the notice), plugin
      download in `ui.link` (F22, F35). Dziennik rows on the text column,
      hover tints the title (F37). Notice buttons 32px (plugin update).
      Artykuły row "Otwórz" outline. 855 tests pass. Checked live at 1280
      and 390 as `ui-audit` (temporary session, deleted); autosave tested on
      lifehousepoznan.pl (checkbox and hour saved, then set back). Note:
      the hour test queued a real top-up planning run there (16:32, seed
      "dary duchowe w Biblii"); it filled the empty 10 Dec date.
- [x] 4. Words and numbers (F12, F13, F20, F23, F24, F27, F28, F38, F39):
      (i) on every SEO column, dash for difficulty 0/null, flag head
      phrases, one verb per decision, neutral tone for our own gaps.
      Built 2026-12-08 (D150). `src/lib/keyword-metrics.js`: `knownKd`
      (0 = no estimate, like null) used by `kdBand` (dash), the scatter
      (0 is "missing"), `sortBank` (0 sorts with empty) and the "easy"
      reason in `topicReasons`; `isHeadPhrase` (`HEAD_VOLUME` 10 000).
      Head phrases: grey "bardzo ogólna" tag with (i) (`HeadTag` in
      `info-tip.js`) in Słowa kluczowe, Kalendarz, Mapa tematów; left out
      of `coveredVolume`. Przegląd KPI "Popyt w Twoich tematach" with the
      shared InfoTip (lifehousepoznan.pl ~52 000 -> 3 390). (i) via
      `WithInfo` on: Słowa kluczowe Intencja/Rola/Grupa, Kalendarz
      Publikacja/Wyszukiwania/Trudność, Artykuły Wyszukiwania/Trudność,
      Mapa tematów Wyszukiwania/Trudność/Rola (+ money table), Przegląd
      Grupa/Główna fraza/Wyszukiwania (+ money table); texts in
      `Keywords.info.*`. "Pisanie od" -> "zaczynamy pisać". Topic approval
      verb is "akceptuj" everywhere (e-mail SlotNeedsTopic, Dziennik,
      Artykuły, review page; buttons "Przejrzyj tematy"); profile and
      article keep "zatwierdź". "Dodaj temat" is the one add label.
      Kalendarz header "Tematy z materiałów" + (i); row note "na podstawie
      Twoich materiałów". Row menu: second line under Poproś o inny temat,
      Pomiń, Odrzuć temat (`MENU_HINT`). Mapa tematów: "w planie" teal
      (info) like Słowa kluczowe; "bez tematu", gap counts and the "Z
      lukami" tab neutral. Profil firmy "Zaproponuj ponownie" (manual
      "Uzupełnij" unchanged). Search placeholder: the site's most searched
      planned phrase that isn't very general. Tests:
      `tests/keyword-metrics.test.js`, overview, topic, activity-text;
      861 pass, `next build` passes. Checked live at 1280 as `ui-audit`
      (temporary session, deleted) on lifehousepoznan.pl.
- [x] 5. Phone and tables (F8, F9, F29, F30): Bank słów and Artykuły fit
      at 1280, sticky decision bar in review, phone drag hint.
      Built 2026-12-08. Słowa kluczowe: Grupa is a muted line under the
      phrase, header "Fraza · grupa" with the cluster (i) (F8); table
      min 48rem; at 1280 it is 960 wide in a 960 column (was 1331).
      Artykuły: min 48rem, title cell min 14rem, fits 960 (was 992, F9);
      no sticky action column needed. Review page on the phone (F30):
      while `in_review` (not when viewing the pending AI version) the
      header actions become a fixed bottom bar (`decisionBar`, shadow
      from DESIGN.md, safe-area padding), Zatwierdź full width 44px on
      top, Edytuj and Poproś o zmiany side by side under it; "Poproś o
      zmiany" opens upward above the whole bar (`bar` prop on
      `ApproveControls`/`RevisionRequest`); a spacer keeps the page end
      clear. Desktop unchanged. Kalendarz on the phone (F29): rows read
      topic, date line (date · "zaczynamy pisać"), state · Wyszukiwania ·
      Trudność (labelled, so a dash reads), then actions (order classes);
      drag hint `drag.leadPhone` points at the "⋯" menu (no handles on
      phones); TabNav gap 16 on phones. Customers' 3 Kalendarz tabs fit
      at 390; the admin-only 4th still scrolls. 861 tests pass, `next
      build` passes. Checked live at 1280 and 390 as `ui-audit`
      (lifehousepoznan.pl) and `e2e-m3` (review page, E2E M3 site; request
      panel opened and cancelled, nothing approved); temporary sessions
      deleted.
- [x] 6. Empty and first-run states (F19, F32, F41, F40, F21, F42).
      Built 2026-12-08. F19 was done in J.3 (current setup step is the
      filled button). F32: `ConnectFirstNotice` (`connection-notice.js`,
      amber, "Najpierw połącz WordPress" / "Strona jest rozłączona" + filled
      "Połącz WordPress" / "Połącz ponownie" to the connection page) on
      Autorzy (no dead "Dodaj nowego autora" form, no "Dodaj autora
      poniżej"), Kategorie (empty list hidden while not connected) and
      Profil firmy before the first profile; texts `Sites.connectFirst.*`.
      F40 (Adam's choice: drop the in-page lists, keep the sidebar
      sub-items): Profil firmy overview is one column (questions, Części
      profilu with counts, Wytyczne, Publikacja, Uwagi techniczne); part
      pages lost the right-hand parts panel (breadcrumb + prev/next stay).
      F21: `AddTopicPanel` (calendar-forms.js), the same "+ Dodaj temat"
      side panel in Kalendarz and Artykuły (only with an approved profile,
      like Kalendarz). F42: `InlineConfirm` replaces `window.confirm` for
      Pomiń, Inny temat, Napisz teraz and now also Odrzuć temat (it had
      none; `item.rejectConfirm`), in calendar rows and on the topic page:
      a small card fixed under the row's buttons (kept on screen, opens
      upward near the bottom), focus on the "yes" button, Esc / Anuluj /
      click outside / scroll close it. New `ui.smallDanger`, `ui.ghost`.
      F41: /app leads with "Twoje strony" (each site: connection,
      what waits, one filled button on the first site with something
      waiting), header line "Na Twoją decyzję czeka N spraw.", then Konto
      and Zespół (48 between sections). Other `window.confirm` calls
      (Profil firmy, Kategorie delete, Zespół, Strony) are unchanged.
      861 tests pass, `next build` passes. Checked live at 1280 and 390 as
      `ui-audit` (temporary session, deleted): /app, Autorzy and Kategorie
      on lifehousepoznan.pl (shown as "czeka na połączenie" at the time),
      Profil firmy, Artykuły panel, calendar confirm (submit intercepted
      and aborted: intent=skip sent, topic unchanged).
- [x] 7. Pro tools (F33): CSV export, "Fraza" column, CPC in PLN,
      cannibalisation note.
      Built 2026-12-08 (D151). CPC in złoty: `src/lib/fx.js`
      (`refreshUsdPln`, `latestUsdPln`, `moneyFromUsd`), job `fx-rate`
      (`src/jobs/handlers/fx-rate.js`), NBP table A USD mid rate (docs
      checked 2026-12-08), 13:30 Mon-Fri Europe/Warsaw and once at worker
      start when no rate is stored; stored in `fx_rates` (base USD, quote
      PLN, source nbp), logged in `api_calls` (provider other, cost scope
      internal, cost 0). Słowa kluczowe and the topic page show "4,09 zł";
      without a rate they show USD with the old (i) text (`info.cpcUsd`).
      CSV (`src/lib/csv.js`: ";", decimal comma, UTF-8 BOM, CRLF, formula
      cells prefixed with '): `keywords/export` (the page's filters and
      sort, skipped phrases included, CPC zł, "Też w tematach") and
      `articles/export` (all tabs, tab as "Stan", local publish time,
      ended rows only for admins); "Pobierz CSV" outline button in both
      headers. Artykuły: "Fraza" column after the title (author and words
      stay muted under it); title min 11rem, Fraza 9-12rem, volume header
      wraps after "/", progress steps min 10rem: about 948 px for
      customers at 1280 (admins 993 with the long ended state). Shared
      phrases: `phraseOverlaps` in `overview.js` (main phrase of one live
      topic that is the main or a secondary phrase of another; shared
      secondary phrases only are not flagged): grey "w N tematach" tag
      with (i) naming the topics in Słowa kluczowe, muted line under both
      topics in Kalendarz. No overlaps on the real sites today, so only
      tests show it. Tests: `tests/pro-tools.test.js`; 874 pass, `next
      build` passes. Checked live at 1280 and 390 as `ui-audit`
      (temporary session, deleted) on lifehousepoznan.pl: both CSVs,
      złoty, Fraza column; logged out the export redirects to login.
      Not done: Mapa tematów export, rank positions, internal-link view
      (F33 extras left for later).
      Follow-up 2026-12-08 (D152, Adam's screenshot at 2000 px): Autorzy
      with no authors drops the right column: note, "Inni użytkownicy
      WordPressa" (one click) and "Dodaj nowego autora" in one ~768px
      column; "poniżej" text replaced (`Authors.none` / `noneNew`). With
      authors: list left, other users then the new-author form right,
      48 gaps. `--container-form` 100rem (1600px) again for form and
      detail pages; data pages stay full width. Checked at 2000 and 1280
      as `ui-audit` (temporary session, deleted). Still open for J.9: the
      filled "Zapisz" in each author card (J.3 button rule).
      Then (D153, Adam's choice): adding an author is its own page,
      `authors/new/page.js` (back link, "Z Twojego WordPressa" with small
      outline "Dodaj jako autora", then "Nowe konto" form; ~768px).
      `NewAuthorForm` / `AddAuthorButton` take `back`, and
      `createAuthorAction` / `addAuthorAction` then redirect to the list.
      List page: author cards only (~768px), header outline "+ Dodaj
      autora"; no authors: EmptyState with the filled button. Checked at
      1600 and 390; on the local test WordPress "Dodaj jako autora" went
      back to the list with the new author (row removed afterwards).
Next (Adam, 2026-12-08): J.8 first, then J.9, each in a fresh session at
high effort. Not pushed yet: commits after 76e342d (ask before pushing).
After J.9: Adam picks what to fix from the second critique (see J.9).

- [x] 8. Type (F43, F44, F45): 13px step in the DESIGN.md ramp, 15 and
      11px mapped, caption max 70ch, `text-wrap: pretty` (overlaps H.8,
      H.9).
      Built 2026-12-08. `--text-small` (13px, no line height of its own)
      in `globals.css` @theme replaces all 68 `text-[0.8125rem]`; 11px
      (sidebar and top-bar badges, ⌘K kbd, scatter labels) -> `text-xs`;
      15px -> `text-sm` (material pick titles, verse label), `text-base`
      (brand, ⌘K field: 16px also stops iOS zoom, topic page metric
      values, verse text). `.article-body` 15.5 -> 16px (DESIGN.md
      article-body). Base layer: `text-wrap: pretty` on p, li, dd, dt,
      figcaption, blockquote, label, legend; `balance` on h1-h4. Keyword
      chart note `max-w-[70ch]` (the Przegląd chart is gone since J.2).
      DESIGN.md: `small` token and the ramp. Closes H.8 and H.9. Left:
      e-mail inline 13px (e-mail, not panel), article titles 24/28
      semibold vs DESIGN.md 30/700 (not in F43). 874 tests pass, `next
      build` passes. Not checked live: auto mode refused reading the
      basic-auth secret for the browser; please look at Słowa kluczowe
      (chart labels 12px), the sidebar badges and ⌘K.
- [x] 9. `impeccable polish`, then re-run the critique.
      Built 2026-12-08. Author card (J.7 leftover): one form per author
      (`AuthorCard` in `brief-forms.js`, `AuthorReviewFields` in
      `review-link-forms.js`), one outline Zapisz saving profile and review
      fields together (`saveAuthorCard`), default / deactivate / remove in
      its "⋯" menu. Polish 404 and error pages (`src/app/not-found.js`,
      `src/app/app/not-found.js`, `src/app/app/error.js` with `retry`,
      `Errors` texts). Pending connection amber in the sidebar and on
      Połączenia (F10 of the first run; `navDot` "check"). State changes
      drawn as links became small outline buttons, cancels ghost, filled
      saves outline (brief fields, categories, sync, disconnect, material
      links). Kategorie: flush list, Edytuj + "⋯" (delete inside), drawn
      sub-category icon. Profil firmy: Publikacja no longer "Gotowe" over
      an empty field (`groupStatus` counts all fields when a group has no
      main ones; test added), "Zaproponuj" on empty fields, footer link
      "Dalej: autorzy artykułów →". Shared `ui.legend`, `ui.checkbox`
      `flex-none` ("Tylko moje kategorie" was squeezed to 13 px),
      `Checked` (drawn check instead of "✓"; "●" and "└" replaced too).
      Article review, old version and public review link: title
      `.article-title` (30/700), FAQ `.article-faq` in the article's own
      hierarchy. Editor: save bar sticks under the top bar (was hidden),
      top bar and save bar opaque. 48 gutters on material, review and
      editor two-column pages. Artykuły: no repeated date in the
      auto-publish line; Kalendarz approval bar names topics waiting in
      the other tab; Strony states in one column; WordPress page empty
      data panel hidden. Phone: Dziennik time above the title. Palette
      selection, caret and scrollbars. DESIGN.md: these rules, the
      `metric-value` token, accent hex fixed. 875 tests pass, `next build`
      passes, no horizontal overflow on 19 pages at 390. Checked live at
      1280 and 390 as `ui-audit` and `e2e-m3` (temporary sessions deleted,
      both set back to admin).
      Critique re-run (dual agent, `.impeccable/critique/2026-12-08T18-52-07Z__src-app-app.md`,
      git-ignored): 25/40 (was 22), 1 P1, 20 P2, 26 P3, 47 findings; F5
      (church wording in Ustawienia) and F15 ("Zmień" accessible name)
      fixed during the run. Top: F1 the panel promises auto-publishing on
      a site that isn't connected (review rail, Artykuły, Przegląd KPI);
      F12 no decision at the end of the article on desktop; F6-F8 machine
      voice ("Poprawki AI", "crawla", "w polu price"); F4 amber
      everywhere; F17-F18 Firma and Autorzy walls. Detector: `overused-font`
      (Geist) is a false positive. Dev note: pages opened on
      `127.0.0.1:3100` don't hydrate (not in `allowedDevOrigins`).

Adam's choices after the second critique (2026-12-08): publishing truth
first, top 5 issues only (the other findings stay in the snapshot), and
F1 as D154. F numbers below are the second critique's.

- [x] 10. Top 5 from the second critique. Built 2026-12-09 (D161). 889
      tests pass, `next build` passes. Checked live at 1280 as `e2e-m3`
      (E2E M3 site, pending, 3 articles in review) and `ui-audit`
      (lifehousepoznan.pl, authors on the test site); temporary sessions
      deleted. The "polish" pass after it is not done.
  - [x] F1 (D154): `NotPublishingNotice` and `sitePublishes` in
        `connection-notice.js` (connected or stale = publishes). Review
        rail: amber notice with outline "Połącz WordPress" instead of the
        auto/manual line; the "Ukaże się na …" line under Zatwierdź becomes
        "Nie opublikujemy go, dopóki nie połączysz WordPressa.". Artykuły:
        one notice above the tabs while articles wait on a site that isn't
        connected, amber line in the Publikacja cell. Przegląd "Następna
        publikacja": amber date, sub-line says we won't publish.
  - [x] F12: the block repeated after the article (not a sticky rail):
        "Co dalej z tym artykułem?" with Popraw sam / Poproś o zmiany
        (panel opens upward, `up` prop) / Zatwierdź, from 640px (the phone
        keeps its bottom bar); also shown once approved (Wycofaj there).
        Control ids now `useId` (two copies on the page).
  - [x] F6, F7, F8: labels "Poprawki w tym miesiącu", "nasza propozycja",
        "Uzupełniliśmy, sprawdź.", "Wersja N · od nas", "Zastosuj naszą
        wersję", editor and pending texts without "AI"; "Pominięci przez
        AI" -> "Kogo nie proponujemy i dlaczego". Material privacy note
        keeps the AI disclosure. Brief builder: new hard rule in
        `skills/site-brief-builder/SKILL.md` (approved by Adam
        2026-12-09): evidence, conflict notes, findings, skipped-user
        reasons and questions in customer Polish, no field names, no
        "crawl", no notes to us. Old profiles change only after "Odczytaj
        stronę ponownie" (lifehousepoznan.pl has "w polu price", "z
        crawla" today). DataForSEO stays named in the (i) tips (source).
  - [x] F4, F40: Mapa tematów and Przegląd map rows teal instead of amber
        for review/pending; profile sub-menu without dots; the parent dot
        is amber only for a draft (approved = green, `navDot`); profile
        header "zatwierdzony, N pól możesz jeszcze uzupełnić"
        (`Brief.approvedOpen`, N = check + empty main fields). The parts
        list and field dots on the profile pages are unchanged.
  - [x] F17, F18: Firma fields: one outline Edytuj/Uzupełnij beside the
        value, "Zaproponuj (ponownie)" in "⋯" (confirm kept for customer
        values); finished fields (ok, no question or conflict) drop the
        state/source line and the evidence note. Autorzy: each author a
        row (name, tags, role · expertise, status lines), "Edytuj" opens a
        side panel with the fields and review-link fields (closes after
        Zapisz), "⋯" keeps default / wyłącz / usuń.

**J.10: you test** (no cost unless noted)
- [ ] E2E M3 site (not connected): Artykuły notice and Publikacja cells,
      Przegląd "Następna publikacja", review rail; nothing says
      "Opublikujemy sami".
- [ ] Review page on desktop: scroll to the end, "Co dalej z tym
      artykułem?"; open "Poproś o zmiany" there (opens upward), cancel.
      Approve from the bottom, then "Cofnij": both blocks follow.
- [ ] Autorzy: "Edytuj" on an author, change "Na czym się zna", Zapisz:
      the panel closes and the row shows the new text. "⋯" still works.
- [ ] Profil firmy → Firma: Edytuj and "⋯" → "Zaproponuj ponownie"
      (about $0.01, Haiku) on one field.
- [ ] Optional, about $0.01: lifehousepoznan.pl "Odczytaj stronę
      ponownie", then read Uwagi techniczne and the conflict notes: no
      "crawl", no field names, no "Potwierdzić przed publikacją".
- [ ] First articles at effort medium (D159): read one for quality and
      watch `/admin` Jakość.

### K. Article folder, category page, posts from WordPress (2026-12-09)

Asked by Adam after testing lifehouse.com.pl (WordPress on
content.lifehouse.com.pl, articles at lifehouse.com.pl/czytelnia/<slug>).
Effort high. Decisions D156 (folder), D157 (category page), D158 (posts
from WordPress).

- [x] 1. Article folder (D156, migration 0036): `sites.posts_path` (e.g. `/czytelnia`),
      headless only. Posts' public URL = public address + folder + slug
      (WordPress pages keep their path). `toPublicUrl` takes the post type;
      every call site passes it. Ustawienia → "Adres strony i WordPressa":
      field `https://lifehouse.com.pl/ [czytelnia] /slug` with a live
      preview on a real slug. Detection: the headless check reads the
      public sitemap(s) for the slug of a known post and stores the folder
      it finds (`sites.posts_path_detected`); Ustawienia offers it ("Użyj").
      Połączenia → WordPress "Ostatnie wpisy" linked to the raw WordPress
      URL: now the public one. Built: detection writes only while
      `posts_path` is NULL (customer's value wins), checks the newest
      synced post when no app article is live; slug previews in the
      editor and the review screen use the folder (`postUrlPattern`);
      tests in `tests/site-address.test.js`, `tests/db/headless.test.js`
- [x] 2. Category page (D157): "+ Dodaj kategorię" opens
      `/categories/new` (like authors, D153); list page shows only the list.
      After adding it goes back to the list unless lint warnings show
- [x] 3. Posts from WordPress (D158, migration 0037, plugin 0.1.7): Artykuły tab "Z WordPressa": posts
      (not pages) the app didn't write, public link, "Edytuj". Edytuj
      adopts the post: plugin command `adopt_post` (plugin 0.1.7) marks it
      ours and returns the full post; the app makes an article
      (`origin = 'wordpress'`, no calendar item) with that text as its
      first version (Markdown when it round-trips, else HTML locked, D29),
      then the normal editor, history and WordPress change reports apply.
      Adopted articles never count toward plan limits, writing stats,
      calendar, monthly "published" list. Built: `src/lib/articles/adopt.js`
      (list, `requestAdoption`, `applyAdoptAck`), `insertAdoptedVersion` in
      wp-import.js, tab in Artykuły with `AdoptButton` (polls, then opens
      the editor). Only published posts (a draft would be published by the
      first push). Pushes of an adopted post send only the SEO fields the
      customer filled and no focus keyword; plugin 0.1.7 writes only the
      SEO keys it gets. A post already marked by a lost take-over is asked
      for again with that ref. No AI revision or keyword panel on these
- [x] 4. 889 tests pass (new: `tests/db/adopt.test.js`, folder tests),
      lint clean, `next build` passes. Plugin 0.1.7 built (release
      current) and copied to the test WordPress. Live: post 6 "Jak wybrać
      pompę ciepła" taken over, title and text edited in the app, pushed;
      Rank Math focus keyword kept. lifehouse.com.pl: folder detected as
      `/czytelnia/{slug}` from its sitemap, the check of
      lifehouse.com.pl/czytelnia/czym-jest-post is all clear

Left for later: editing the body of posts the Markdown editor can't hold
(galleries, blocks, shortcodes: locked as in D29, the other fields edit);
taking over drafts and WordPress pages; Dziennik entries for take-overs.

**You test** (worker restarted; migrations 0036 and 0037 applied; no cost):

- [ ] lifehouse.com.pl → Ustawienia → "Adres strony i WordPressa": field
      `https://lifehouse.com.pl/ [czytelnia] /adres-artykulu`, preview on
      a real slug, hint "Znaleźliśmy ten adres…". Change it, save: the
      check runs again. Połączenia → WordPress: "Ostatnie wpisy" open
      lifehouse.com.pl/czytelnia/…, not content.lifehouse.com.pl
- [ ] Article editor on lifehouse: the Google preview shows
      lifehouse.com.pl/czytelnia/<slug>
- [ ] Kategorie: "+ Dodaj kategorię" opens its own page; after "Dodaj" the
      list opens again with "Zapisujemy w WordPressie…"
- [ ] Artykuły → "Z WordPressa": lifehouse's posts with public links.
      Lifehouse's plugin is 0.1.6, so the tab says to update first (it
      auto-updates within a day, or upload storage/plugin/seo-articles-0.1.7.zip).
      Then "Edytuj": "Pobieramy wpis…", the editor opens by itself (up to
      ~5 min without the wake-up). Change something, save: the post
      changes in WordPress, its Yoast focus keyword stays

### L. Google Analytics 4 (D176 to D178, 2026-12-09)

Plan under "Planned features" → "Google Analytics 4". L.1 = part 1 (read
the customer's GA4), L.2 = part 2 ("Załóż GA4 za mnie"). Effort high.

Docs read 2026-12-09: Admin API v1beta `GET /v1beta/accountSummaries`
(pageSize ≤ 200; `accountSummaries[].propertySummaries[].property`,
`displayName`, `parent`) and `GET /v1beta/properties/*/dataStreams`
(`type` WEB_DATA_STREAM, `webStreamData.measurementId`, `defaultUri`),
both `analytics.readonly` or `analytics.edit`; Data API v1beta
`POST /v1beta/properties/*:batchRunReports` (≤ 5 reports, each a
runReport: `dateRanges` with `NdaysAgo` / `yesterday`, `dimensions`,
`metrics`, `limit` default 10,000), scope `analytics.readonly`; OAuth:
`include_granted_scopes=true` makes the new token cover earlier grants;
revoking any token ends the account's whole grant for our client. Metric
names: `screenPageViews`, `activeUsers`, `userEngagementDuration`,
`sessions`, `keyEvents` (no `conversions`); dimensions `pagePath`,
`sessionDefaultChannelGroup` (values incl. "Organic Search", "Direct",
"AI Assistant", "Referral", "Organic Social", "Unassigned").

**Analityka page: mock-ups 2026-12-09** (Adam asked before L.2): canvas
https://claude.ai/artifact/LM6LsKCmFas8Nab87jQw2V. Artboards: the page
with GA4 (period switch 28 dni / 3 miesiące / Od startu over KPI strip
and chart; 28 days = daily line with the previous 28 days dashed,
weekends shaded, publication dots; longer = bars of complete Mon–Sun
weeks, running week light; revised 2026-12-09 after Adam asked why the
chart was weekly while the KPIs said 28 days; "Rosną" /
"Tracą czytelników" / "Prowadzą do kontaktu", sources bar, every article
with GA4 and Search Console columns, topic groups), one article (chart
since publication, Search Console phrases for that page, sources, reader
cities), without GA4 (connect panel only, larger, with an example and
3 steps; the Search Console table was dropped at Adam's request), phone.
Revised again 2026-12-09 (D179): Analityka expands into subpages
(Podsumowanie, Artykuły, Źródła ruchu, Czytelnicy, Zaangażowanie,
Kontakt), one blurred "Funkcja Pro" panel each. Still open: the Pro split, and the extra sync data it needs (daily per-page views,
GA4 `date` × `pagePath`, from which weeks and table sparklines are summed;
city, key events by name, per-page Search Console phrases).

**L.1: plan** (decisions D177, D178)
- [x] Action for Adam: Cloud console → enable "Google Analytics Admin
      API" and "Google Analytics Data API" (both on 2026-12-10; Lifehouse
      GA4 connected and readable); consent screen → add scope
      `.../auth/analytics.readonly`; say whether the console marks it
      sensitive (if so: fine in Testing, production needs verification)
- [x] Schema + migration 0042: `plans.analytics` (Pro true, D176);
      `ga_connections` (per site, own token, D177: status, Google account,
      encrypted refresh token, property, measurement ID, candidates, tag
      found on the page, sync state, site totals); `ga_page_stats` (site,
      page path, period last28 / prev28 / since: views, users, engagement
      seconds, sessions, key events, views by channel); api_calls purpose
      `analytics`
- [x] `src/lib/google/analytics.js`: Admin + Data API calls through
      `withApiCall` (provider google, purpose analytics, cost 0);
      `/api/google/connect?product=ga` asks `openid email
      analytics.readonly` (incremental, login_hint = the Search Console
      e-mail); callback stores the GA grant
- [x] Locate (job `ga-connect`): account summaries → web streams; match
      `defaultUri` to the site's public domain; the measurement ID found on
      the public home page settles a tie (D178); several left → the
      customer picks; none → "no property" with the help line
- [x] Sync (job `ga-sync`, daily from the maintenance sweep): one
      batchRunReports per site: page × metrics for the last 28 days, the
      28 before, and since the oldest article's publication (before its
      own publication a page has no views, so one range serves all);
      page × channel views for last 28 and since. Keep rows of our
      articles (app-written and adopted, by public path) plus site totals
- [x] Revoke: Search Console and GA4 disconnects revoke the token only
      when no other live connection (either table) uses the same Google
      account
- [x] Połączenia → Google: GA4 section (Pro lock for Starter, "Dodaj
      Google Analytics", choose property, connected, reconnect, Odłącz)
- [x] D179: GA4 for Starter too: migration `plans.analytics` true for
      Starter, drop the Pro lock here and on the article "Statystyki" box;
      Pro split not decided yet (D179) (done 2026-12-10: migration 0043,
      `PLAN_DEFAULTS.analytics` true, Pro pill gone; the lock branches stay
      as a plan gate that no plan triggers now, D180)
- [x] Bug: `syncGa` treats every Data API 403 as `no_access` and relocates
      the property; a 403 with "API has not been used in project … or it
      is disabled" (seen 2026-12-10 on Lifehouse) is our setup, not the
      customer's access: log it as our error, keep the connection, retry
      (done 2026-12-10: `apiError` marks it `service_disabled`, `ours`,
      retryable; sync and locate open a `sweep_error` incident and rethrow)
- [x] Konwersje (D179) per article by the session's landing page
      (`landingPage` × `keyEvents`), not by the page where the event fired:
      on Lifehouse (2026-12-10, 28 days) all 28 `generate_lead` fired on
      /kontakt/. Skip key events with no page or source: Lifehouse has 115
      `purchase` with pagePath "(not set)" and source "(unassigned imported)",
      i.e. imported, not from the site. Enhanced measurement works there
      (scroll, click, form_start, file_download). Adam 2026-12-10, mock-up
      done: two layers, the customer's key events (with a "Liczymy?"
      column) and actions detected without setup, grouped from the click's
      link URL (tel: Telefon, mailto: E-mail, Google Maps Dojazd, social,
      external forms Zapis) plus form_start and file_download; per-article
      table only for articles with at least 20 sessions; no list of single
      conversions and no path view (GA4 gives totals only); an empty state
      when there's nothing. Most customers install GA4 with Site Kit and
      configure nothing, so detected actions are the main layer. Later,
      separate step: our plugin sends phone, e-mail and form events
      through the page's existing tag. Unverified: whether enhanced
      measurement sends `click` for tel: and mailto: links (Google's docs
      only say "a link that leads away from the current domain"; Lifehouse
      has no such links). Test in GA4 Realtime/DebugView before relying on it
      (built in L.2 2026-12-10: Analityka → Konwersje)
- [x] Połączenia: Search Console and Google Analytics 4 as two separate
      entries in the Połączenia submenu (like WordPress, Google), each
      with its own page and status, instead of one "Google" page where
      Search Console has a large heading and GA4 a small one (Adam
      2026-12-09/10) (built 2026-12-10: `/connections/search-console` and
      `/connections/analytics`, three cards on Przegląd połączeń, a dot
      each (GA amber also for "choose"); the old `/connections/google`
      redirects, `?ga=` flags to Analytics; Google's consent screen comes
      back to the page it started from; "GA4 connected" in Dziennik pracy
      opens Analityka (it pointed at the removed Statystyki tab))
- [x] ⌘K search finds Analityka sections (Adam 2026-12-10): sub-pages show
      their parent ("Analityka" under "Źródła ruchu") and match on its
      name; nav items carry `sections` (anchor id + message key), listed
      under "Sekcje stron" and opened scrolled to the section (the
      palette keeps it in view until the page's Suspense content
      arrives, stops if the person scrolls). A test checks every
      section's copy and anchor. Only Analityka for now; Wyniki and
      Ustawienia can get `sections` the same way

**L.1 follow-up: you test**

- [ ] Połączenia: three cards; sub-menu WordPress, Search Console, Google
      Analytics, each with its own dot
- [ ] Google Analytics page: not connected (Zalecane, four benefits,
      "Dodaj Google Analytics"), connected ("Otwórz Analitykę →")
- [ ] An old link `/connections/google` opens Search Console
- [ ] Connect GA from Połączenia → Google Analytics: Google sends you back
      there with "Połączono z kontem Google…"
- [ ] ⌘K: "analityka" lists the six sub-pages; "miasta", "kliknięte
      linki", "skąd przyszli" open the page at that section
- [x] Article screen (review and editor): "Statystyki" box (views,
      users, average engagement time, Google / direct / other, key events
      when the property has any); Artykuły tab "Statystyki" ranking our
      articles; without GA4 one line with the help link
- [x] Tests: stream matching and tag scan, report parsing and path
      matching, revoke guard, plan gate

**L.1: built 2026-12-09** (migration 0042 is in the dev database; the
worker was restarted). New: `src/lib/google/analytics.js` (Admin + Data
API calls, tag scan, stream matching, report building and parsing),
`ga.js` (grant, locate, choose, search again, disconnect, revoke, daily
sync, sweep), `ga-results.js` (read side), `grants.js` (revoke guard for
both tables), queues `ga-connect` and `ga-sync`, `/api/google/connect
?product=ga` (the callback stores the GA grant; `?ga=…` flags),
Połączenia → Google: "Google Analytics 4" section under Search Console
(`ga-section.js`, `ga-forms.js`), "Statystyki" in the article screen's
rail and the editor's rail (published only), Artykuły tab "Statystyki"
(`ga-stats.js`), events `ga_connected` / `ga_reconnect`, `plans.analytics`
(Pro true), `scripts/ga-demo.mjs`, tests `tests/analytics.test.js` and
`tests/db/analytics.test.js` (965 pass). Notes:
- Two batchRunReports calls a day per site (5 page reports: last 28 days,
  the 28 before, since; views by channel for last 28 and since; then 3
  whole-site reports). Only rows of our published articles are kept,
  matched by public path (slash, case and encoding ignored); variants of
  one path are added together (users then count twice at most)
- "Since" = a day before the oldest published article (adopted posts
  included), through yesterday: before its own publication a page has no
  views, so one range serves every article
- Channels: "Wyszukiwarki" = GA4's "Organic Search" (every search engine,
  not only Google); "Asystenci AI" = "AI Assistant"; the rest "Inne"
- Average reading time = engagement seconds / users (GA4's "average
  engagement time per active user")
- Key events show only when the property recorded any (last 28 days or
  since)
- Starter: the section and the box say "w planie Pro"; a customer who
  leaves Pro keeps the stored numbers, the sync stops. No Artykuły tab
  until GA4 is being connected (no nagging)
- Account choice: "Dodaj Google Analytics" prefills the GA account, else
  the Search Console one; any other account works (D177)
- Revoking: disconnecting Search Console now also checks GA4 connections
  on the same account before revoking (and the other way round)
- Not built: GA4 numbers in the monthly e-mail and on Przegląd (not in
  the plan; ask if wanted)

**L.1: you test**

- [ ] Google Cloud console (the PodbijSEO project): APIs & Services →
      enable "Google Analytics Admin API" and "Google Analytics Data
      API"; OAuth consent screen → Data access → add scope
      `.../auth/analytics.readonly`; tell me whether the console lists it
      under "sensitive scopes". No restart needed (2026-12-09: Adam
      added it; the console marks it **sensitive**, verification needed
      before customers outside the test users can connect GA4. Testing
      status works for test users meanwhile. Needed for the submission:
      a privacy policy section on Google user data, an unlisted English
      demo video of the consent screen and the "Statystyki" box, the scope
      justification; review up to 10 days)
- [ ] Before that, the look: `node --env-file=.env scripts/ga-demo.mjs
      01a2534c-0ac3-76ca-a7b9-6bf91b20932d` (lifehouse.com.pl). An
      article's rail and editor: "Statystyki" (views with "vs poprzednie
      28 dni", czytelnicy, czas czytania, kluczowe zdarzenia, skąd
      przyszli, od publikacji); Artykuły → "Statystyki" (ranking, share
      of all views, "nowy" for the newest); Połączenia → Google: "Demo
      (G-DEMO000001)". Remove with `... ga-demo.mjs <siteId> --remove`
- [ ] Real: Połączenia → Google → "Dodaj Google Analytics" on a site
      whose GA4 you can see (any Google account): back on the page
      "Szukamy Twojej usługi Google Analytics…", then "Połączone" with the
      property and its G- ID; within a minute the article boxes and the
      Artykuły tab fill. Several properties for the domain and no tag on
      the page: the choice list
- [ ] Odłącz Google Analytics: confirm, the numbers disappear; Search
      Console on the same Google account keeps working
- [ ] As Starter (a test account on Starter; there is no plan override in
      `/admin`): the section and the article box say "w planie Pro"
- [ ] `/admin` → Koszty: Google calls with purpose "analytics", cost 0


### Analityka for the whole site (step 18, planned 2026-12-10, D181)

Asked by Adam 2026-12-10: why is Analityka empty until our first article
when the customer may have years of GA4 data? Cause: D176 framed GA4 as
per-article statistics, so `articlePaths()` (`src/lib/google/ga.js`)
gives the paths, "since" starts at the first publication and every
`ga_reports` row is cut to our paths. With no article there is nothing to
show. D179 ("detailed enough that a customer never needs to open Google
Analytics") points the other way. Analityka describes traffic; results
stay in Wyniki.

- [x] Read the GA4 Data API docs first (2026-12-10, quotas page and
      batchRunReports): standard property 200,000 core tokens a day,
      40,000 an hour, 14,000 per project per property an hour, 10
      concurrent; most requests 10 tokens or fewer; 5 reports per batch;
      10,000 rows default, 250,000 max. The sync is now about 125 reports
      (25 batches) a site a day, roughly 1,250 tokens: under 1% of the day
- [x] Sync: `siteReports` (src/lib/google/analytics.js), the same kinds
      without a path filter, for last28/last90/since and the prev
      periods; page-level kinds capped (`maxRows`: 500 pages, 2,000 list
      rows; runReports stops paging there); `sources`, `landing_sources`
      and `links` without the page dimension, stored under an empty path
      (`pad`); site-only kinds `landing_total`, `ai_pages` (filter
      sessionDefaultChannelGroup EXACT "AI Assistant") and `titles`
      (pageTitle, with the 3 months); `site_key_events` moved to the site
      scope. Whole-site daily line now with channels
      (`site_daily_channels`); `daily_paths` gets "" once it has them, so
      older stores backfill the 13 months once. Works with zero articles
- [x] `ga_page_stats` and `ga_reports`: a `scope` column (`ours` /
      `site`) in the primary key, migration 0046 (also moves
      site_key_events and puts connected properties up for the next
      sweep). The article's Statystyki box reads scope `ours`
- [x] UI: the five subpages take `?scope=` (else the cookie
      `seoa_ga_scope`, set on click, else the whole site); the switch
      sits left of the period switch once an article is out. Copy that
      names articles has a `site.*` version (`scoped()` in
      analytics-ui.js); the lead names the whole site. Site pages that
      aren't our articles link to the page on the site with their path
      under the title; our articles in the site lists say "nasz
      artykuł" and open their Analityka page. Podsumowanie on the whole
      site: no sparkline and position columns; "Udział w ruchu strony"
      stays (before the first article it says so)
- [x] Artykuły and the article page: ours only; "Liczby pojawią się po
      pierwszym artykule" stays there only (text now points to the other
      tabs)
- [x] "Od startu" for the whole site: from our first article (Adam
      2026-12-10), the same date in both views; before it only 28 dni
      and 3 miesiące
- [x] `scripts/ga-demo.mjs` fills the site scope (made-up home, offer,
      contact pages); tests: plan and storage of the site scope, padded
      rows, the "" backfill, scope choice, page titles, imported key
      events, both scopes read with and without articles (997 pass)

Found on real data (lifehousepoznan.pl, 2026-12-10) and fixed: GA4's
landing page "(not set)" (visits without a page view, and imported
purchases) is left out of every page list, and imported key events no
longer count as "Tak" on the whole site; Konwersje "Skąd przyszli" and
the sources' Konwersje column count only counted key events there.

**Step 18: you test** (the worker was restarted, migration 0046 is in the
dev database; lifehousepoznan.pl synced from its real GA4, the
lifehouse.com.pl demo refilled). Nothing here costs money.

- [ ] lifehousepoznan.pl → Analityka: every subpage shows the whole site
      (no switch, no article yet); page names are real titles without
      "• Kościół LifeHouse Poznań"; Artykuły still says "Liczby pojawią
      się po pierwszym artykule"
- [ ] lifehouse.com.pl (demo, 2 articles): "Cała strona" first; the
      switch keeps the period; choose "Nasze artykuły", open another
      subpage from the menu: it stays on "Nasze artykuły" (cookie)
- [ ] Whole site: click a page that isn't ours (opens on the site, new
      tab) and one marked "nasz artykuł" (opens its Analityka page)
- [ ] Konwersje on lifehousepoznan.pl: "Zakup" marked "Nie:
      zaimportowane", "Najwięcej daje" a real page
- [ ] Phone (390 px): the two switches stack under the lead
- [ ] Article screen → Statystyki box: numbers as before

### Second polish pass: screens built or changed since J (step 19, planned 2026-12-10)

Asked by Adam 2026-12-10. The polish pass after J's top 5 was never done
(see J item 10), and since then whole screens were added. One pass over
all of them, the same way as B and E: screenshots at 1280 and 390 on real
and demo data (lifehouse.com.pl has the GA demo, lifehousepoznan.pl real
Search Console), a critique list first, Adam picks, then fixes. Effort
high. No "Zalecane" or similar badges on connect prompts (Adam
2026-12-10: removed everywhere except the approval option in Ustawienia,
D140).

Screens in scope:
- [ ] Analityka (L.2): Podsumowanie, Źródła ruchu, Czytelnicy,
      Zaangażowanie, Konwersje, Artykuły, the article page, the connect
      screen without GA4, the "Liczby pojawią się…" state, phone layouts
- [ ] Połączenia: overview with three cards, Search Console, Google
      Analytics (connected, choosing a property, failed, reconnect)
- [ ] Wyniki (step 17): positions, Search Console weeks and phrases, the
      connect screen and the "Łączymy…" states
- [ ] Przegląd → Pierwsze kroki: the Google step
- [ ] K: article folder setting, category page, posts from WordPress
- [ ] Article screen: the Statystyki box (L.1)
- [ ] ⌘K search: the "Sekcje stron" group and the parent line under
      sub-pages

What I'd look at first (Claude's notes from the L.2 screenshots):
- [ ] Without Search Console, "Pozycja w Google" is a column of dashes
      (Podsumowanie top list, Artykuły): hide it, or one line saying where
      the numbers come from
- [ ] Article page without Search Console: "Frazy z Google" is one short
      line next to a tall sources and cities column; unbalanced
- [ ] Konwersje KPI "Najwięcej daje 43": a number with no unit; say "43
      działania" or show the title as the value
- [ ] KPI cells with no change read "bez zmian / vs poprzednie 28 dni" on
      two lines, heavy on the phone
- [ ] "Co się zmieniło" with one article per column looks empty; consider
      hiding a column with nothing or merging into one list
- [ ] Źródła ruchu "Kanały w czasie": still small at 1280 and hard to read
      at 390; check the colours against the dataviz rules
- [ ] Analityka phone: the period switch and "Pobierz CSV" share a row on
      Artykuły; the table cards are dense (eight label-value pairs)
- [ ] Google Analytics connected: a bare list plus a link; match Search
      Console's panel and put "Otwórz Analitykę" where people look
- [ ] Naming: the card says "Google Search Console", the menu "Search
      Console"; pick one rule for both Google products
- [ ] Dev overlay showed an intermittent hydration warning on panel pages
      (2026-12-10, not reproduced on reload); find the cause

Critique 2026-12-10 (session 1 of step 19): 82 screenshots at 1280 and 390
as `ui-audit` (temporary `auth_sessions` row, deleted), three sites:
lifehouse.com.pl (GA demo, no Search Console, 2 adopted posts),
lifehousepoznan.pl (real GA + Search Console, no published article),
192.168.1.237:8080 (nothing connected). Script kept outside the repo.
Already fine: the "Pozycja w Google" column is hidden without Search
Console; no hydration warning in 82 page loads (only Next's dev "server
caches disabled" note). Findings, IDs for picking:

Bugs and wrong numbers
- S1. Article screen, post imported from WordPress as HTML: text without
  `<p>` (classic editor, wpautop happens at render) shows every inline
  `<em>`/`<strong>` as its own line ("z greckiego / biblia / ,
  oznaczającego"). Cause: `.article-body` is a grid, so bare text nodes
  and inline tags become separate rows. Fix: `previewHtml` wraps top-level
  inline runs into paragraphs (wpautop rules)
- S2. Same article, same 28 days: Statystyki box "Kluczowe zdarzenia 4",
  Analityka article page "Konwersje 11" (box counts events on the page,
  Analityka counts visits that started on it). One measure and one name
- S3. Zaangażowanie KPI "Przeczytane do końca 46% / vs poprzednie 28 dni"
  with no change value: the line dangles
- S4. Analityka → Artykuły footer explains "Pozycja ze Search Console"
  while that column is hidden
- S5. Adopted WordPress posts: Analityka counts them as "nasz artykuł"
  (Opublikowane 2), Treści → Artykuły "Opublikowane 0" (D158 says they
  never count toward stats). Pick one rule
- S6. ⌘K: a stray "1 wynik" line under "Sekcje stron"
- S7. Pierwsze kroki: "1 z 3 gotowe" and "Trzy kroki" over four steps; the
  Google step names only Search Console

Layout
- S8. Analityka article page without Search Console: "Frazy z Google" is
  one line beside a tall sources + cities column
- S9. Podsumowanie "Udział w ruchu strony" before the first article: one
  sentence in a half column beside the tall sources list
- S10. "Co się zmieniło" with an empty column ("Żadna strona nie urosła
  wyraźnie")
- S11. Konwersje: "Najwięcej daje 42" has no unit; "Inne działania"
  labels cut ("ktoś zaczął wypeł…", "Facebook, I…"); "Skąd przyszli" is a
  bar chart of one row
- S12. Źródła ruchu "Kanały w czasie": search dwarfs the rest (flat lines
  near 0), last x label clipped ("30 li"), 3 of 6 channels
- S13. Czytelnicy "Kiedy odwiedzają": heatmap half width, no colour legend
- S14. Zaangażowanie "Dokąd idą dalej": the start page repeats on every
  row; group by start page
- S15. Analityka article KPI "↑5% od publikacji 21 685": two facts on one
  line
- S16. Statystyki box: 11px text, "2 min 08 s" where Analityka says
  "2:08", "Inne 14%" where Analityka lists the channels
- S17. Phone: section header order is title, link, then the period line;
  Artykuły KPI leaves a lone third cell; "Pobierz CSV" shares a row with
  the period switch; table cards are dense
- S18. Analityka → Artykuły filters: label "Pokaż" and button "Pokaż";
  the search needs a button press
- S19. Treści → Artykuły opens on "Do akceptacji 0" (empty) when another
  tab has rows; "Poprawki w tym miesiącu: 0 z 16" as the page lead

Copy and naming
- S20. Naming: card "Google Search Console", menu "Search Console";
  "Odłącz Google" vs "Odłącz Google Analytics"; overview cards show
  "https://lifehousepoznan.pl" vs "lifehousepoznan.pl"
- S21. Google Analytics texts still speak of articles only ("Ile osób
  czyta każdy nasz artykuł", connect screen "Kto czyta artykuły, które dla
  Ciebie piszemy") though Analityka covers the whole site (step 18)
- S22. Połączenia → Search Console has no "Otwórz Wyniki →" to match
  Google Analytics' "Otwórz Analitykę →"; both sit under the facts
- S23. Analityka connect screen "Jak to działa": step 3's text sits
  higher than steps 1 and 2

Adam's picks 2026-12-10: fix all 23. S2: one measure everywhere, visits
that started on the article ("Konwersje", as Analityka already counts).
S5: adopted posts are not "ours" (D158): Analityka doesn't mark or count
them; lifehouse.com.pl's "Nasze artykuły" demo goes empty until it has an
app article.

Fix progress (tick as done):
- [x] S1–S7 bugs (2026-12-10): `previewHtml` groups loose text into
      paragraphs itself (wpautop rules; `autop` split only on blank lines
      and wrapped headings in <p>), tests in `tests/wp-html.test.js`;
      Statystyki box: "Konwersje" = `landingKeyEvents`, `clock()` times,
      the six Analityka channels, context "ostatnie 28 dni", no link to
      Analityka for adopted posts, reads whole-site rows when the post
      isn't ours; `ChangeSub` in analytics-ui.js (arrow + "vs …", "bez
      zmian" alone, else the period) on Podsumowanie, Źródła, Zaangażowanie;
      position note only with Search Console; `origin = 'app'` in
      `articlePaths` (ga.js), the Analityka article list and
      `ourArticleKeys` (results.js); ⌘K count is sr-only when results
      show; the Google first step has a link icon, not "4", and names
      Analytics
- [x] S8–S19 layout (2026-12-10): Analityka article page without Search
      Console puts sources and cities side by side, the phrases line under
      them; views KPI shows the change, the total since publication moved
      to the chart note; Podsumowanie hides empty "Co się zmieniło" lists
      (`CHANGE_GRID`) and the share panel before the first article;
      Konwersje "Najwięcej daje" sub "N działań w wizytach od „…”",
      `BarList wide` for Inne działania, one source as a sentence;
      `ChannelChart` is now small multiples (own scale per channel, last
      full week, all five channels); `HourGrid` full width with a legend;
      "Dokąd idą dalej" grouped by start page; `KpiStrip` odd last cell
      spans the phone row; CSV after the switches, own row on the phone;
      Analityka → Artykuły uses `KeywordFilters` (select applies at once)
      and hides Czytelnicy, Do końca, Z wyszukiwarek in phone cards; Treści
      → Artykuły opens a tab with rows, lead says what the page is.
      Not seen live: the Analityka article page and the article list with
      an app-written article (no such published article in the dev DB;
      lifehouse.com.pl and the test site only have adopted posts)
- [x] S20–S23 copy (2026-12-10): full Google product names in the menu,
      cards, titles and buttons ("Google Search Console", "Odłącz Google
      Search Console"); the Search Console card shows the host like the
      Analytics card; Google Analytics texts speak of the whole site
      (Połączenia lead and list, Analityka connect screen; the header lead
      defaults to the whole-site text before numbers); "Otwórz Wyniki →" /
      "Otwórz Analitykę →" in the page header of both connection pages;
      "Jak to działa" steps no longer stretch. 999 tests pass, lint clean
      (no `next build`: the dev server runs)

- [x] Menu (Adam, 2026-12-10): without Google Analytics connected the
      sidebar and ⌘K show only "Analityka", not its six sub-pages
      (`childrenWhen: "ga"`, `navChildren` in nav.js; test in
      `tests/brief-status.test.js`)
- Not done in step 19: the `impeccable` passes; moved to step 20. The
  critique above was by hand from screenshots

**You test** (step 19; the worker was restarted):
- [ ] An article taken over from WordPress (lifehouse.com.pl "Czym jest
      Biblia?"): italics and bold sit inside their sentences; Statystyki
      shows "Konwersje 11", times as 2:08, six channels, no "Więcej w
      Analityce" link
- [ ] Analityka on lifehouse.com.pl: no "Nasze artykuły" switch (its two
      posts are taken over, D158); Źródła ruchu shows one small chart per
      channel; Czytelnicy heatmap full width with "mniej … więcej
      wyświetleń"; Zaangażowanie "bez zmian" under 46%, "Dokąd idą dalej"
      grouped; Konwersje "42 / działania w wizytach od „Czym jest
      Biblia?”", one source as a sentence
- [ ] lifehousepoznan.pl Podsumowanie: no empty "Rosną najszybciej"
      column, no "Udział w ruchu strony" box
- [ ] Phone (390 px): KPI rows without a lone half cell; Pobierz CSV on
      its own row
- [ ] Once the first app-written article is published: the Analityka
      article page (sources and cities side by side without Search
      Console, views change in the KPI, total in the chart note) and
      Analityka → Artykuły filters (a select applies at once)
- [ ] Połączenia: menu "Google Search Console", card shows
      "lifehousepoznan.pl", "Otwórz Wyniki →" top right
- [ ] Przegląd → Pierwsze kroki (test site): Google step has a link icon,
      not "4"
- [ ] ⌘K "źród": no "1 wynik" line

### impeccable critique and audit of step 19's screens (step 20, planned 2026-12-10)

Asked by Adam 2026-12-10. Step 19's critique was done by hand; run the
`impeccable` tools on the same screens, after step 19's fixes: `critique`
(scored, ranked findings, as in E and J) and `audit` (accessibility,
contrast, states, consistency with `DESIGN.md`). Fresh session, effort
high. Same screens and sites as step 19 (see its list); screenshots at
1280 and 390 as `ui-audit` with a temporary `auth_sessions` row, deleted
afterwards (cookie `__Secure-better-auth.session_token` signed with
`BETTER_AUTH_SECRET`, Basic auth from `SITE_BASIC_AUTH` only for the app's
origin; never print either). No published app-written article exists in
the dev DB, so the Analityka article page and list can only be judged
from code. Rules: no "Zalecane" or similar badges on connect prompts;
neutral panel copy (no church words).

- [x] 1. `impeccable critique` of the step 19 screens (2026-12-10): 26/40
      (Acceptable; trend on src/app/app 22 → 25 → 26), dual agent (design
      review + detector). F1–F50; F49, F50 added from test site D (site C
      is not visible to `ui-audit`; its screens were reshot on D, same
      address). Report: `.impeccable/critique/2026-12-10T17-23-29Z__src-app-app.md`
- [x] 2. `impeccable audit` (2026-12-10): 14/20 (Good), T1–T14, measured
      live at 390 and 1280 (overflow, contrast, targets, touch, keyboard,
      CLS). Report: `.impeccable/audit/2026-12-10T17-23-29Z__src-app-app.md`.
      Overlaps: F2 = T1, F41 = T12. P1: F2/T1 sideways scroll (sr-only
      table and unpositioned overflow wrappers), T2 charts `touch-none`,
      F3 partial first week in "Kanały w czasie", T3 `Delta` direction by
      colour only, T4 `KeywordFilters` remount loses focus. Screenshots
      and scripts in the session scratchpad (not kept). The temporary
      `ui-audit` session row (id `s20-…`) was deleted after the fixes
- [x] 3. Adam picks which findings to fix (2026-12-10): all F and T
      findings, P1 first. F16: two separate consents, same verb on both
      buttons everywhere ("Połącz Google Search Console", "Połącz Google
      Analytics"), side by side in Pierwsze kroki and Połączenia. F18 +
      F46: one baseline per KPI cell (vs the previous period; "przed
      startem" moves to the chart note); positions in words ("o 0,5
      miejsca wyżej/niżej"), no arrow; views and clicks keep arrows.
      Analityka keeps its six tabs; Podsumowanie gets one plain line at
      the top that puts the main change in context with real data only
      (e.g. what is planned next from the calendar)
- [x] 4. Fixes, with before/after screenshots; tests and lint (2026-12-10)
  - [x] P1 (2026-12-10): F2/T1 every `overflow-x-auto` wrapper is
        `relative` and the hidden channel table sits in an sr-only div;
        T2 charts `touch-pan-y`, tap picks a point, cancel clears; F3
        `getSources` reads from a Monday, `weeklyChannels` marks a week
        that starts before the data partial (test); T3 `Delta` says
        "wzrost/spadek" to screen readers, positions in words ("o 0,5
        miejsca wyżej", `Results.delta`, F46 too); T4 `KeywordFilters`
        fields stay mounted (`useSynced`), focus kept after a change.
        Checked live: no page overflow on 9 pages at 390 and 1280
        (Wyniki "Od startu" table now scrolls in its own box)
  - [x] adapt: F10 `TabNav` scrolls the active tab into view
        (`ActiveTabScroll`); F11/T13 heatmap in 3-hour blocks below 640px,
        channel names wrap; F12 Miasta "Udział 51%" without the bar on the
        phone; F25 Statystyki link on its own line; F33 `Panel` header on
        the phone: title wraps beside its link, context below; F34 bar
        notes wrap; F35 `stack-grid` (2×2 cards) on Analityka and Wyniki
        tables; T5 top bar 44px on the phone; T10 chart toggle 44px,
        InfoTip 24px with a 44px hit area (no `aria-pressed`: the label
        changes instead)
  - [x] harden: T6 charts read the point out (`aria-live`) after arrow
        keys; T7 ⌘K counts every row, close button on the phone, listbox
        not a Tab stop; T8 KPI links carry their label; T9 Google forms
        use `Button loading`, errors `role="alert"`, `Button` no longer
        lets `disabled` override `loading`; F14 GA property preselected
        only when its address is the site's, Zapisz off until a pick;
        F15 "locked" shows the plan notice, plan-neutral copy; F1
        literal entities ("&ndash;") as a lint warning (`entityFindings`,
        on import and customer saves; the review rail reads it from the
        shown text, so old versions show it too)
  - [x] clarify: F5 share changes in points; F6 "Konwersje"; F7
        sub-page "Odwiedzający", box "Czas czytania"; F8 "Pokazania w
        Google" for impressions (also the monthly e-mail); F9 "Nasze
        artykuły"; F13 `sourceLabel` (Google, Instagram…), links grouped
        by host, event codes on hover, "Kampanie (oznaczone linki)"; F16
        "Połącz Google Search Console" / "Połącz Google Analytics", both
        in Pierwsze kroki; F18 "przed startem" under the Wyniki chart
        (`beforeNote`); F19 "w ciągu doby", LAN addresses say why there
        is no measurement; F20 REST details under "Dla specjalistów";
        F22 "Edytuj" for WordPress posts; F27/F49 one status pattern on
        Połączenia cards plus what an unconnected one gives; F28 host
        only, ID muted; F30 "2–3-dniowym"; F31 Dziennik text, same event
        within an hour shown once (`dedupeEvents`, test); F32 Search
        Console date only where its numbers show; F37 "Wizyt"; F39
        "Sekcje"; F42 Wyniki lead; F43 Kategorie lead and empty-list
        text; F48 no "(28 dni)"; F50 step 3 text; Podsumowanie context
        line (change of views, biggest mover, next article from the
        calendar)
  - [x] typeset/layout: F21 address prefix inline, preview breaks only
        after "/"; F29 same gap above Odłącz; F36 device KPI instead of
        "Nowi"; F40 one `Breadcrumb`; F41/T12 panel-title, `text-small`,
        tokens in InfoTip, notes 70ch; F44 fixed bar value column, sources
        list full width when alone; F45 admin state lines wrap; F47
        weekend swatch border; T11 chart title is an h2
  - [x] optimize: T14 ⌘K scroll effect only on a new row; Statystyki in
        its own Suspense
  - [x] polish: F4 "ostatnie 13 tygodni · liczby z ostatniego tygodnia";
        F17 flat sample charts, "Dane przykładowe"; F23 no Opinie on
        WordPress posts or published posts without links; F24 grouped
        thousands in the box; F26 a WordPress post's Analityka address
        says where its numbers are; F38 ⌘K matches word starts, the
        parent is highlighted
  - [x] Checked live (2026-12-10): 83 + 17 after screenshots (all 200,
        no page errors), no page overflow at 390 and 1280, focus kept;
        1006 tests pass, lint clean. Worker restarted. The temporary
        `ui-audit` session row was deleted

**You test** (step 20; the worker was restarted):
- [ ] Phone (390 px): Treści → Artykuły opens with the active tab in
      view; Odwiedzający heatmap fits (3-hour blocks); Analityka cards
      2×2; top bar buttons easy to tap; ⌘K has a close button
- [ ] lifehouse.com.pl "Czym jest post?": Kontrola jakości says "kod
      „&ndash;” zamiast znaku"; button "Edytuj"; no Opinie box
- [ ] Analityka Podsumowanie: the line on top (change, biggest mover,
      next article); sidebar "Odwiedzający" and "Nasze artykuły"
- [ ] Źródła ruchu: "Google", "Instagram" instead of raw names; tile
      changes in "pkt"
- [ ] Wyniki: "Pokazania w Google"; one line under each number; "Przed
      startem współpracy (…)" under the chart
- [ ] Połączenia: "Połączone · host", "Nie połączone" with a line on what
      it gives; GA property choice (when several) has nothing picked
      unless one matches the site
- [ ] Pierwsze kroki (test site): two buttons, "Połącz Google Search
      Console" and "Połącz Google Analytics"
- [ ] Dziennik pracy: "Połączono z Google Analytics" once, not three
      times

## 6. Presets

Decided: D12, D102 to D106 (2026-12-06). Prompt edits approved 2026-12-06.

- [x] Download UBG from eBible.org (your OK 2026-12-06): `polubg_vpl.zip`
      committed in `data/bible/`, sha256 pinned; loaded unchanged into
      `bible_verses` (31,102 verses) by `ensureBible` at worker start and
      `npm run bible:load` (D102). Book names and abbreviations from UBG's
      USFM headers (D12): `src/lib/bible/books.js`, table for your check in
      `docs/bible-books.md`
- [x] Internal verse API: `src/lib/bible/verses.js` (`lookupRefs`,
      `lookupVersion`): OSIS reference (aliases such as Php, Psa accepted;
      ranges, also across chapters, max 10 verses) → exact text + Polish
      reference (`refs.js`)
- [x] Fill `{{verse:…}}` and `{{ref:…}}`: placeholders stay in the
      Markdown; filled in the review screen, older versions, and the push
      to WordPress (body as marked spans, title, meta, FAQ and JSON-LD as
      plain text). `[added words]` in italics (D106). A WordPress edit turns
      the spans back into placeholders (`unfillVerses`)
- [x] Credit line: once at the end of every post that quotes UBG (also when
      the quote is only in the FAQ); shown under the article in review
- [x] A reference UBG doesn't have: AI output = lint failure with one retry
      (D70); customer or WordPress edit = blocking like a broken placeholder
      (D22); publishing refuses it. Polish message `verseMissing`
- [x] Forced manual approval for church, health and legal sites: was
      already in place (`manualApproval(site)` in handoff, writer, revision,
      publish; Ustawienia shows it as forced); now covered by the church
      tests
- [x] Tradition detection (D62, D103): brief builder sets
      `preset_inputs.tradition` and `charismatic` (prompt edit); profile
      shows them as choices ("Tradycja kościoła", "Kościół zielonoświątkowy
      lub charyzmatyczny"), always on church sites; `promptPresetsFor(site,
      brief)` sends `church-evangelical` to evangelical and unknown churches
- [x] Fact check (D104): church sites send `verses` and `doctrine`
      (statement of faith, guidelines, tradition) plus the profile; red
      flags `doctrine` and `misquoted_scripture` block and go to repair
- [x] Seasonal topics (D105): church sites give the planner `today` and
      `feasts` (`src/lib/planning/feasts.js`, Easter computed); a feast
      topic's `publish_before` is checked by the app, dated in the latest
      free slot within 21 days before the feast, and skipped ("święto już
      minęło") if it never got one
- [x] Tests: `tests/bible.test.js` (references, filling, credit line,
      WordPress round trip, feasts, scheduling, profiles),
      `tests/db/bible.test.js` (load, lookups, customer edits, review data,
      seasonal calendar), church cases in `tests/db/article-writer.test.js`
      and `tests/db/article-publish.test.js`. 593 of 594 tests pass; the one
      failure is the old Polar test "cancel at period end" (fails without
      M6 too; likely Docker's clock behind the Mac's, the test needs 10 ms
      precision). `next build` passes
- Not built: a verse preview inside the Tiptap editor (chips show the
  reference; the review screen shows the text); orthodox feasts

**You test** (restart the worker first: it loads UBG once, log line
"bible loaded"; `npm run bible:load` then says "already loaded"):

- [ ] Check the 66 rows in `docs/bible-books.md` (names, abbreviations;
      e.g. UBG writes "1Kor" without a space). Tell me what to change
- [ ] Lifehouse → Profil firmy: the church fields show "Tradycja kościoła"
      and "Kościół zielonoświątkowy lub charyzmatyczny" as choices; set them
- [ ] Optional, about $0.01: onboard a second church site (or re-run the
      profile on a test copy) and see the tradition filled in, or asked
      about when unclear
- [ ] With `ARTICLE_PIPELINE=1` on lifehouse: write an article. In review,
      every verse shows its text in a light tint and the credit line sits
      under the article. Compare each verse with eBible.org
      (https://ebible.org/polubg/) word for word. "Zatwierdź" is required
      (no auto-publish)
- [ ] In the editor, type `{{verse:Ps.151.1}}` and save: the version is
      blocked with "Nie ma takiego wersetu w Biblii (UBG)"; fix it to a real
      verse and it passes
- [ ] Approve and publish to the WordPress test site: verses and one credit
      line in the post; the page source has `class="seoa-verse"`. Edit
      another sentence in WordPress: the app imports it and the editor
      still shows verse chips, not plain text
- [ ] Kalendarz on lifehouse after the next planning run: a Christmas or
      Easter topic, if the planner proposes one, is dated within 3 weeks
      before the feast
- [ ] `/admin` costs: fact checks on church articles cost slightly more
      (verses, doctrine and the profile in the prompt, roughly +3,000 input
      tokens on Haiku, about $0.0003)

## 7. Operations

- [x] Admin dashboard: cost per customer, failed jobs, churn signals
      (failed jobs and open incidents 2026-12-07, D115; costs per customer
      by month and churn signals 2026-12-07, D117)
- [x] Admin "Limity" view (D58): usage per site and cap (e.g. 2 of 2), when
      it frees up, reset button; customers only see a friendly message
      (D117)
- [x] Connection monitoring: no check-in for N hours → incident + alerts
      (6 h, D42; e-mails to the customer and the admins, D111, D115)
- [x] Publishing failure alerts (customer and Adam) (D114, D115)
- [x] Customer e-mails: ready for review, revision ready, published,
      gaps to fill, WordPress held the post, indexing problem, review
      reminders on manual sites, "damy znać" for slow runs (D111 to D114)
- [x] Monthly email to the customer (Polish) (D146, built 2026-12-08,
      `src/lib/notify/monthly.js`, step `monthlySummaries` of the `notify`
      sweep; no migration; 839 tests pass, `next build` passes). Search
      Console numbers join it when Search Console is connected (after M7)

**You test:** disconnect a test site and get the alert, check the cost
numbers against the Anthropic and DataForSEO consoles, receive the monthly email.

**Monthly email: you test** (restart the worker first: new `notify` step).
Nothing here costs money (Resend only).

- [ ] `npm run email:monthly` sends the summary of the current month now
      (as if it were 1 January, 10:00). The terminal says how many e-mails
      were queued; the worker sends them (or prints them in its log
      without `RESEND_API_KEY`; with `EMAIL_FROM=onboarding@resend.dev`
      only to your own Resend login). One e-mail per site per member who
      sees it. Note: a month summed up this way is skipped on the real 1st
- [ ] Read it: subject "Podsumowanie miesiąca: grudzień 2026, <strona>",
      published articles with links to the live pages, "Czeka na Ciebie"
      only when something waits (approval or [TK], indexing problem,
      site offline), "Plan na styczeń" with dates, "Otwórz Przegląd"
- [ ] Running it again queues 0 (once per site and month). A site with
      nothing to show gets nothing

## Planned features (not scheduled)

Planned 2026-12-06, not before the manual testers. Both are Pro features
(D110) and need e-mail sending (step 6 of "Road to manual testers"), so
they come after it.

### L.2 Analityka subpages (D179, mock-ups on the canvas, 2026-12-10)

Build from the canvas https://claude.ai/artifact/LM6LsKCmFas8Nab87jQw2V
(Main = Podsumowanie, second row = subpages, Jeden artykuł, Bez GA4,
Telefon). Real data to test with: Lifehouse (lifehousepoznan.pl, GA4
property 474658608, connected 2026-12-10). Do the open L.1 items above
first (D179 Starter unlock, 403 bug). Suggested effort: high.

- [x] Data: replace the period rows with a daily store per site and page
      (`date` × `pagePath`: views, users, engagement, sessions, key
      events), kept 13 months, so 28 days / 3 months / Od startu, weeks
      and sparklines are sums. Plus per-site reports for the subpages,
      refreshed with the daily sync (or read live and cached for a day;
      propose which): `sessionSource` + channel, `deviceCategory`,
      `newVsReturning`, `city`, `scroll` and `click` (with `linkUrl`),
      `file_download`, `form_start`, key events by name, and
      `landingPage` × key events for Konwersje. Only our articles' paths,
      except site totals and "Udział w ruchu strony"
      (built 2026-12-10, migration 0044, D180. Refreshed by the daily
      sync, not live: every external call is a job. `ga_daily` (site,
      path or '' for the whole site, day: views, users, engagement,
      sessions, key events, channels), 400 days; each sync fetches the
      last 3 days again, the first sync and new paths (`daily_paths`) get
      the whole 13 months. `ga_page_stats` now has periods last28, prev28,
      last90, prev90, since plus `scrolled_users` and landing sessions /
      engaged / views / key events. `ga_reports` (site, period, kind,
      rows) holds the subpage reports (kinds in `GA_REPORT_KINDS`; prev
      periods only `ours` and `sources`), rows already cut to our paths as
      path keys. `analytics.js`: `syncPlan` (64 reports, 13 batch calls),
      `dailyReports`, `dailyRows`, `storedRows`, `periodPageStats`. Checked
      on Lifehouse's real property: every request shape and dimension
      combination works, about 20 s per site a day, free. Lifehouse
      (lifehousepoznan.pl) has no published articles of ours yet, so its
      article panels will be empty; the probe used its top pages)
- [x] Menu: "Analityka" in the SEO group, no Pro badge, expands like
      Połączenia into Podsumowanie, Źródła ruchu, Czytelnicy,
      Zaangażowanie, Konwersje, Artykuły (last). Replaces Artykuły →
      Statystyki (`ga-stats.js`) (built: under Wyniki in the top group,
      the menu has no "SEO" group; the Statystyki tab and `gaRanking` are
      gone; the article's Statystyki box links to its Analityka page)
- [x] Podsumowanie: period switch (28 dni = daily line with the previous
      28 days dashed, weekends shaded, publication dots; 3 miesiące and
      Od startu = bars of complete Mon–Sun weeks, running week light;
      Od startu only after 90 days), KPI strip, Co się zmieniło (min. 50
      views for "Tracą"), sources, share of site traffic, top 7 articles
- [x] Artykuły: every article, filters, CSV, topic groups; click → the
      article page (chart of weeks since publication, Search Console
      phrases for that page, sources, cities)
- [x] Źródła ruchu, Czytelnicy, Zaangażowanie: as on the canvas. Hide
      bots-looking cities? Ask (Lifehouse shows Kashgar, Boardman)
      (D180: known list hidden)
- [x] Konwersje: see the Konwersje item above (landing page, two layers,
      hide zero rows, 20-session threshold, skip imported key events,
      empty state)
- [x] Bez GA4: the connect page only (example + 3 steps)
- [x] Pro: which panels are Pro is undecided (D179). The canvas blurs one
      panel per subpage as a placeholder; ask before gating anything
      (D180: nothing gated; campaigns and reading hours shown to all)
- [x] Phone layout of every subpage; i18n keys for all copy
- [x] Tests: daily store sums (weeks, periods, sparklines), landing-page
      attribution, imported key event filter, link-URL grouping

**L.2: built 2026-12-10** (migration 0045 in the dev database; worker and
dev server restarted). New: `src/lib/google/ga-analytics.js` (read side:
periods, daily sums, weeks, sparklines, channels, sources, link actions,
key events, bot cities, Polish place names, one builder per page),
`ga-articles.js` (filters, sorting), pages under
`src/app/app/sites/[id]/analytics/` (Podsumowanie, sources, readers,
engagement, conversions, articles + `articles/export` CSV +
`articles/[articleId]`), `analytics-ui.js` (header, period switch,
states, bars, sparkline, channel chart, hours grid) and
`analytics-chart.js` (daily line / weekly bars, tooltip, table), copy under
`Analytics.subpages`, `gsc_lists.article_pages` (migration 0045: our
articles' Search Console numbers and top 10 phrases, from the page and
query × page lists the GSC sync already fetches, no new call),
`scripts/ga-demo.mjs` now fills the daily store and every report, tests
`tests/ga-analytics.test.js` (full suite: 986 pass). Notes:
- Period switch in the URL (`?period=90`, `all`); "Od startu" shows once
  the first article is 90 days old; charts reach back 13 months (the
  daily store), the numbers above them cover the whole period
- Readers are never summed over days or articles where a period report has
  them (`ours` report); per-article tables add articles' users up (a
  person reading two articles counts twice there)
- Changes only for articles published before the previous period starts;
  newer ones show "nowy"
- Konwersje KPI on Podsumowanie and the article page = key events in
  sessions that started on the article; detected actions are "plus N
  innych działań"
- Dropped from the canvas (D180): reading-time buckets, scroll at 25/50/75%,
  paragraph drop-off, "Gdzie wysłali formularz" (GA4 has no landing × event
  page); "Z okolicy (do 50 km)" became "Z jednego regionu" (top region's
  share); "Przechodzą dalej" became pages per visit
- The canvas's "Odświeżymy oba w grudniu" was left out: there is no
  refresh plan feature yet
- Real data: Lifehouse Poznań (lifehousepoznan.pl) has no published
  article of ours, so its Analityka says "Liczby pojawią się po pierwszym
  artykule"; the look is checked on demo data (lifehouse.com.pl)

**L.2: you test**

- [ ] Demo numbers: `node --env-file=.env scripts/ga-demo.mjs
      01a2534c-0ac3-76ca-a7b9-6bf91b20932d` (already run). On lifehouse.com.pl:
      menu Analityka opens with six sub-items; Podsumowanie (28 dni: daily
      line, dashed previous 28 days, grey weekends; 3 miesiące and Od
      startu: weekly bars, running week lighter; Co się zmieniło, sources,
      share of site traffic, top articles with sparklines)
- [ ] Each subpage on 28 dni / 3 miesiące / Od startu: Źródła ruchu,
      Czytelnicy (Boardman and "(not set)" not listed as cities),
      Zaangażowanie, Konwersje ("Zakup" marked "Nie: zaimportowane"),
      Artykuły (search, Pokaż, column sort, Pobierz CSV opens in Excel)
- [ ] Click an article title: its page with weekly bars since
      publication, sources, cities; "Frazy z Google" says to connect Search
      Console (the demo site has none)
- [ ] Phone (390 px): every subpage, tables turn into cards
- [ ] A site without GA4 (e.g. 192.168.1.237:8080): Analityka shows the
      connect page with the example and 3 steps
- [ ] Lifehouse Poznań: "Liczby pojawią się po pierwszym artykule"; after
      the first published article and the next daily syncs (GA4 and Search
      Console) its numbers and phrases appear
- [ ] Artykuły: the "Statystyki" tab is gone; the article screen's
      Statystyki box has "Więcej w Analityce"
- [ ] Remove the demo before a real GA4 connection on that site:
      `... ga-demo.mjs 01a2534c-0ac3-76ca-a7b9-6bf91b20932d --remove`

### Starter and Pro plans (D110)

Prices in `PLAN.md` → "Pricing". Needs the Polar docs checked first (tax
inclusive prices, add-on per site as quantity or separate product, upgrades
and downgrades mid-period).

- [ ] `plans` rows: `starter` (99 zł gross, 1 site, 8 articles, 8 revisions,
      1 member, no instant writing, no author links) and `pro` (249 zł, 12
      articles, 16 revisions, 5 members, instant writing, author links).
      Extra site on Pro: +69 zł, its own 8 articles and 8 revisions.
      Limits per site, not pooled across the account
- [ ] Polar products for both plans and the site add-on (`plan_products`);
      upgrade and downgrade in Płatności. Downgrade with extra sites:
      customer picks which site stays, the others pause (no deletion)
- [ ] Locked Pro features show a short "w planie Pro" note, not hidden
- [ ] Complimentary accounts (testers, D21) get Pro
- [ ] Re-price: the 100 zł product exists only in the Polar sandbox, nobody
      has paid (checked with you 2026-12-07), so set it to 99 zł or replace
      it; no old prices to keep. Price text in the app is 99 zł since
      2026-12-09 (D160); the Polar sandbox product still says 100 zł

### Progress reporting: positions and Search Console (D165)

Planned 2026-12-09, part of the MVP and scheduled as step 17 of "Road to
manual testers" (next, top priority). Goal: from the first month the
customer sees where the site started and that something moves. Read the
current DataForSEO, Google Search Console API, Site Verification API and
Google OAuth docs before building; check prices before choosing the
measuring frequency.

- [x] Baseline at purchase, no customer work: DataForSEO snapshot of the
      phrases the domain already ranks for (a "ranked keywords" type
      endpoint) plus positions of the plan's phrases and money pages. Small
      new sites may start near zero; that is still a valid starting point
      (built 2026-12-09, D166: Labs `ranked_keywords`, 300 rows, then
      every 30 days; the baseline check comes once the site has phrases)
- [x] Regular measurement (weekly proposed) of the phrases we write for and
      the money pages; a pg-boss job with cost per customer, like every call
      (built 2026-12-09, D166: weekly, Standard queue, top 30, up to 30
      phrases; on/off in /admin → Koszty, D167). D168 the same day: not
      scheduled any more; positions come from Search Console (17b),
      DataForSEO only snapshots for sites without it
- [x] "Połącz z Google" in onboarding (marked "Zalecane") and in
      Ustawienia: OAuth, pick the property. Without a property: the app gets
      a verification token (Site Verification API, META method), the plugin
      prints the meta tag in `<head>`, the app verifies and adds the site
      (built 2026-12-09, 17b: the step sits in Pierwsze kroki on Przegląd;
      the settings place is Połączenia → Google, next to WordPress, not
      Ustawienia)
- [x] Import Search Console history (up to 16 months) so even a late
      connection shows the state before the subscription. To check: what
      Google shows for a property verified only now (17b: up to 16 months;
      a property added now has no history, Google starts collecting on
      that day, D170)
- [x] New tab "Wyniki" in the side menu, right under Przegląd: charts of
      positions, impressions and clicks, start of subscription marked.
      Without Google connected it shows the DataForSEO data and a clear
      "Połącz z Google" button that starts the connection right there.
      17a built the tab with the DataForSEO part (numbers, weekly chart
      with the start marked, tracked phrases, "Na co strona już pojawia
      się w Google"); clicks, impressions and the button come in 17b (built
      2026-12-09, D169 direction A)
- [x] Połączenia → Google card (next to WordPress, D81): state, property
      choice, disconnect
- [x] Przegląd: replace the "Wkrótce" box with 3–4 numbers and a link to
      Wyniki. Lead with impressions and the
      number of phrases the site shows for (they move first), then clicks
      ("Wejścia z Google") and positions; start of subscription marked.
      17a: "Wyniki w Google" under the status strip with the DataForSEO
      numbers (phrases the site shows for, top 10, our phrases in the top
      30, each against the start); impressions and clicks join in 17b
      (built: with Search Console the four numbers of the last week)
- [x] Monthly e-mail (D146): add the same numbers. 17a (D168): "W
      Google:" section with the newest DataForSEO snapshot against the
      start; Search Console numbers in 17b (built: "W Google (dane z
      Google Search Console):", last 4 weeks against the 4 before)
- [x] Action for Adam, early: Google Cloud project and OAuth consent
      screen (2026-12-09: the console marks none of our scopes as
      sensitive, so no verification was needed, D176)
- GA4 moved to its own plan: "Google Analytics 4" below (D176). Still
  later: own visit counter in the plugin as a fallback for sites without
  Search Console or GA4 (cache and GDPR questions)

Adam's brief for Wyniki (2026-12-09, before 17b; mock-ups first):
- A strong nudge to connect Google in Wyniki: "more detailed and more
  frequent data" with Search Console. The page without Google must not
  look like the same data (no reason to connect), and must not show empty
  sections that look broken
- Wyniki = real analytics: many numbers, well split, week-to-week change
  visible (data at least weekly, since the customer pays)
- Goal is retention: in the first months the customer sees that it starts
  to work; after a year, that it brought something and is worth keeping
- Mock-ups 2026-12-09: canvas https://claude.ai/artifact/5w2Y9qosFJKjNmRcEuvK7s
  (directions A "Wykres" and B "Przed i po", each with and without Google,
  desktop and phone). Adam chose A for both states (D169). Decided
  2026-12-09 after 17b: D173 (planner uses the phrases near the first
  page), D174 (tiles: 28 days against the 28 before), D175 (Google dot in
  the sidebar)

**Step 17b: plan** (2026-12-09, D170 to D172; effort high). Built against
tests until Adam has the OAuth client (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).

- [x] Schema + migration 0040: `google_connections` (per site), `gsc_weeks`,
      `gsc_lists`; outbox kind `set_site_verification`
- [x] `src/lib/google/`: OAuth (auth URL, code exchange, refresh, revoke,
      id_token e-mail), Search Console and Site Verification calls through
      `withApiCall` (provider `google`, cost 0)
- [x] Routes: `/api/google/connect` (state cookie) and `/api/google/callback`
- [x] Property: match sites.list to the site's domain (sc-domain first, then
      URL prefixes); several → customer picks; none → verify through the
      plugin (getToken META → command → insert → sites.add)
- [x] Plugin 0.1.8: `set_site_verification` command, meta tag in `wp_head`
- [x] Jobs: `google-connect` (property / verification steps), `gsc-sync`
      (16-month import, then daily refresh from the maintenance sweep);
      DataForSEO snapshots skipped for connected sites (D168)
- [x] Połączenia → Google card and page (state, property choice, disconnect)
- [x] Wyniki with Google (D169) and the "Połącz z Google" panel without it
- [x] Przegląd numbers, onboarding step "Połącz z Google" (Zalecane),
      monthly e-mail numbers
- [x] Tests: state, property matching, weekly aggregation, sweep skip

**Step 17b: built 2026-12-09** (migration 0040 is in the dev database; the
worker was restarted). New: `src/lib/google/` (`client.js` OAuth + Search
Console + Site Verification calls, `match.js` property choice,
`connection.js` connect / verify / disconnect steps, `sync.js` import and
daily sync, `weeks.js` week maths, `results.js` read side), routes
`/api/google/connect` and `/api/google/callback`, queues `google-connect`
and `gsc-sync` (the maintenance sweep queues the daily sync), plugin 0.1.8
(`set_site_verification`, meta tag in `<head>`), Połączenia → Google
(card, page, sidebar entry), Wyniki with Google (D169 A: four tiles, weekly
chart 3/6/12/16 months with the start line, hover and keyboard tooltip,
"Pokaż jako tabelę", tabs Frazy / Strony / Nasze artykuły, "Blisko
pierwszej strony", "Od startu współpracy", "Jak liczymy") and without it
(the "Połącz z Google" panel with a sample chart above the monthly
DataForSEO numbers), Przegląd numbers, the "Połącz z Google" step in
Pierwsze kroki (Zalecane, not counted in "x z 3"), the monthly e-mail
section, `scripts/gsc-demo.mjs` (demo data for looking at the pages before
a real connection), tests `tests/google.test.js` and
`tests/db/google.test.js`. DataForSEO snapshots skip connected sites
(D168). Notes:
- "Przed startem" appears only once a full week after the start is in;
  in the first days every week is a pre-start week (no comparison then)
- Disconnecting deletes the Google data and revokes the token unless
  another site uses the same Google account (revoking ends Google's whole
  grant)
- Headless sites and sites without plugin 0.1.8 can't verify through the
  plugin: Połączenia → Google shows the meta tag to paste and "Sprawdź
  ponownie"
- Not built: the OAuth client itself (your step below); a Google dot in
  the sidebar

**Step 17b: you test**

- [ ] Google Cloud console (once): create a project; enable "Google Search
      Console API" and "Site Verification API"; OAuth consent screen
      (External, app name PodbijSEO, your support e-mail, the app domain);
      scopes `openid`, `email`, `.../auth/webmasters`,
      `.../auth/siteverification.verify_only`; add yourself as a test user
      (Testing status: up to 100 test users, each grant expires after 7
      days, D170). Credentials → OAuth client ID → Web application,
      authorized redirect URI `<APP_URL>/api/google/callback` (dev:
      the https APP_URL from `.env`). Put `GOOGLE_CLIENT_ID` and
      `GOOGLE_CLIENT_SECRET` in `.env`, then restart the dev server and the
      worker (I can do it). For production: publish the app (the console
      marks none of these scopes as sensitive, so no verification, D176)
- [ ] Before that, the look: `node --env-file=.env scripts/gsc-demo.mjs
      <siteId>` fills one site with demo data; open its Wyniki (tiles
      switch the chart, range buttons, hover and arrow keys on the chart,
      "Pokaż jako tabelę", the three tabs, also on the phone), Przegląd
      ("Wyniki w Google" with four numbers) and Połączenia → Google.
      Remove with `... gsc-demo.mjs <siteId> --remove`
- [ ] Without Google: Wyniki shows the "Zalecane" panel with "Przykład"
      above the monthly numbers; without the OAuth client it says the
      connection comes soon
- [x] With the client: Połączenia → Google → "Połącz z Google" on
      lifehouse.com.pl, an account that owns its Search Console property:
      back on the page "Szukamy Twojej strony w Google Search Console…", then "Połączone" with the property,
      data up to 2–3 days ago; Wyniki fills within minutes (16 months)
      (done 2026-12-09 on lifehousepoznan.pl: existing URL-prefix property,
      siteOwner, no plugin step; 69 weeks imported, data through 2026-12-06)
- [ ] A site whose property is not in your Search Console (plugin 0.1.8
      connected; `npm run plugin:build` and update the plugin first): the
      app adds the meta tag through the plugin, verifies and adds the
      property ("Dodaliśmy ją dla Ciebie …"); Wyniki then says Google is
      collecting data
- [ ] Odłącz Google: confirm, the data disappears, Wyniki goes back to the
      monthly numbers
- [ ] `/admin` → Koszty: Google calls listed with cost 0
- [ ] `npm run email:monthly` with a connected site: "W Google (dane z Google
      Search Console):" with impressions, clicks and phrases

- Skipped by Adam 2026-12-09 (not tested): the demo-data look, Wyniki
  without Google, the plugin verification path, Odłącz Google, Koszty
  listing, monthly e-mail section. Revisit before testers if needed

**Step 17c: to build** (decided 2026-12-09, D173 to D175; effort high)

- [x] D173: phrases near the first page (positions 11–20, last 28 days)
      as a new keyword-planner input; update `skills/keyword-planner/`
      (SKILL.md input section and rules: a supporting article that links
      to the page already ranking, never a duplicate of it) and
      `check-plan.mjs` if needed; the line under "Blisko pierwszej strony"
      says these phrases go into the plan; tests
- [x] D174: Wyniki tiles and Przegląd numbers: last 28 days against the
      28 before (sum for impressions and clicks, phrases with impressions
      in the period, position weighted by impressions), recomputed on each
      weekly sync; "przed startem" stays the average week (×4 for 28
      days). Needs daily totals for both periods from the sync (the weekly
      table alone can't give 28 days ending on the last data day)
- [x] D175: status dot on Połączenia → Google: ok when connected, check
      when reconnect / failed / verification waiting on the customer, none
      when never connected or disconnected; shell data gains the Google
      status per site

**Step 17c: built 2026-12-09** (migration 0041 is in the dev database; the
worker was restarted and lifehousepoznan.pl re-synced: 28 days to 7.12
against the 28 before, 2,438 vs 2,310 impressions, 182 vs 191 clicks, 150
vs 154 phrases, 152 phrases in the 28 days before the start).

- D174: `gsc_lists.totals` (migration 0041): `current` and `previous`
  28-day totals (clicks, impressions, position weighted by impressions,
  phrases), and `before` = phrases in the 28 days before the start. The
  sync's daily `date` call now reaches back 60 days, so the totals cost no
  extra call; one more `query` call counts the pre-start phrases, once per
  start date. `previous` is null when Search Console has no data for all of
  it (no comparison with zeros). "Przed startem": impressions and clicks
  are the average week ×4, position the average week. Phrases are a real
  28-day count, not ×4: a phrase seen in 3 weeks would count 3 times, so
  the start would look bigger than it was (agent's call within D174). Wyniki:
  "Ostatnie 28 dni", "vs poprzednie 28 dni", "Od startu współpracy" per
  28 days, "Jak liczymy" names both periods; Przegląd: "ostatnie 28 dni
  (…), dane z Google". The chart stays weekly; the monthly e-mail is
  unchanged (4 weeks against the 4 before)
- D175: `navDot("google")` from `googleStatus` in the shell data (green
  connected, amber reconnect / failed, which includes "paste the tag
  yourself"; no dot otherwise, also while locating or verifying). The
  folded "Połączenia" shows the worse of WordPress and Google, with the
  label of its cause
- D173 (your choice 2026-12-09: planner + writer rule): `near_first_page`
  ([{query, position, impressions, page}], up to 15, page on the site's own
  address, the site page's URL when known) goes to seeds and plan mode for
  sites connected to Google (not manual mode). Prompt edits: keyword-planner
  SKILL.md (what the input is, 1–2 seeds may come from it, never a primary
  or secondary on the same query, `supports` on jobs, prefer jobs that
  support a phrase), output-format.md (`supports`), content-writer SKILL.md
  (each `job.supports` page linked once with the phrase as link text).
  `check-plan.mjs`: same query as a near phrase fails (manual mode: warning
  via gatePlan); `supports` must be 1–2 entries copied from the input. App:
  `src/lib/articles/support-links.js` puts supported pages first in the
  link targets and fails a draft that doesn't link each once (like
  material links; the D70 fix pass gets the failure). Wyniki's "Blisko
  pierwszej strony" says they go into the plan
- Tests: `tests/google.test.js` (tiles, period totals, planner phrases),
  `tests/db/google.test.js` (stored totals, pending and moved start),
  `tests/brief-status.test.js` (dots), `tests/gates.test.js` (check-plan),
  `tests/db/planning.test.js` (input, manual warning),
  `tests/support-links.test.js`. 942 pass

**Step 17c: you test**

- [ ] Wyniki on lifehousepoznan.pl: tiles headed "Ostatnie 28 dni" with
      "vs poprzednie 28 dni" (impressions up, clicks and phrases slightly
      down) and "przed startem …" under each; "Od startu współpracy" table
      in 28-day units; "Jak liczymy" names both dates; the chart is still
      weekly
- [ ] Przegląd: "Wyniki w Google" says "ostatnie 28 dni (10 listopada – 7
      grudnia), dane z Google" with the same four numbers
- [ ] Sidebar: Połączenia → Google shows a green dot (connected). To see
      amber, set the connection to `reconnect` in the database (or wait for
      the 7-day Testing grant to expire); the folded Połączenia then shows
      amber too
- [ ] "Blisko pierwszej strony": the new second sentence
- [ ] Next planning run on lifehousepoznan.pl (costs as usual): `/admin` or
      the run's stored input has `near_first_page`; a job may carry
      `supports`, and its article links that page once

**Step 17a: built 2026-12-09** (D166, D167; migrations 0038 and 0039 are in
the dev database; the worker was restarted). New: `src/lib/ranks/`
(`tracking.js` jobs and sweep, `results.js` read side, `constants.js`),
`src/jobs/handlers/ranks.js` (queues `rank-snapshot`, `rank-check`,
`rank-collect` every 10 min), `/app/sites/[id]/results`, "Wyniki w
Google" on Przegląd, the switch in `/admin` → Koszty (`app_settings`),
`tests/ranks.test.js`. One real run on lifehousepoznan.pl only (your OK,
2026-12-09): snapshot $0.0122 (2 phrases: "lifehouse" #2, "life house
group" #4), weekly check of 8 phrases in Poznań $0.0144; the switch stays
OFF (DataForSEO balance was about $0.60).

**Step 17a: you test** (nothing here costs money unless you switch it on;
restart nothing, the worker was restarted after D168)

- [ ] Sidebar: "Wyniki" right under Przegląd. lifehousepoznan.pl → Wyniki:
      lead with the start date, three numbers (phrases in Google 2, top 10
      2, top 3 1), "Pomiar startowy z 9 grudnia 2026 …", the table "Na co
      strona już pojawia się w Google" and "Jak mierzymy". Read the
      Polish, also on the phone
- [ ] Przegląd of lifehousepoznan.pl: "Wyniki w Google" under the topic
      map (Adam 2026-12-09) with two numbers and "Wszystkie wyniki". A site
      without a measurement shows no such section; its Wyniki page says
      "Pierwszy pomiar zrobimy wkrótce"
- [ ] `/admin` → Koszty: "Pomiar startowy i miesięczny (DataForSEO)" with
      an iOS-style switch (Adam 2026-12-09) that asks to confirm, and the
      estimate (up to $0.024 a month per site). Switch on only when
      DataForSEO has credit: within 10 minutes every site with access and
      a public domain without a snapshot gets its baseline (about
      $0.012–0.024 each); then one snapshot a month from the 25th
- [ ] `npm run email:monthly` (prints the e-mails in the worker output
      without `RESEND_API_KEY`): lifehousepoznan.pl's summary has "W
      Google:" with "Strona pojawia się w Google na 2 frazy."
- Kept but not scheduled (D168): the weekly SERP check code (`postCheck`,
  `collectChecks`, queues `rank-check` and `rank-collect`, tables
  `rank_checks` / `rank_positions`), for a possible local-position option
  for local businesses later. The 8 positions from the test run stay in
  the dev database, unused

### Google Analytics 4 (D176)

Planned 2026-12-09 (Adam: "kozacka opcja dla pro-userów"), scheduled as
section L (part 1 = L.1, part 2 = L.2); two sessions, effort high. Pro feature (D110: Pro sells more than
volume). Before building: read the current GA4 Data API, Analytics Admin
API and OAuth scope docs; check in the Cloud console whether
`analytics.readonly` and `analytics.edit` are marked sensitive (if one is,
verification is needed before customers can use it, D176). API calls have
no price, only quotas (checked 2026-12-09, developers.google.com/analytics/
devguides/reporting/data/v1/quotas): per customer property 200,000 tokens a
day and 40,000 an hour, plus 14,000 an hour per our project per property;
most requests cost 10 tokens or fewer, so a daily sync of a dozen reports
is about 100 to 200 tokens. Customers don't share one pool.

Part 1: read the GA4 the customer already has
- [ ] Same Google connection per site (D171), plus `analytics.readonly`,
      asked only when the customer clicks "Dodaj Google Analytics"
      (incremental consent); Search Console keeps working without it
- [ ] Find the property: account summaries, then each property's web
      data streams matched to the site's domain (like the Search Console
      match, D170); the plugin reports the `G-…` measurement ID it sees on
      the page, which settles it when several match; several left → the
      customer picks in Połączenia → Google
- [ ] Daily sync job (pg-boss, logged with cost 0 like Search Console):
      per page path of our articles and the site, last 28 days and since
      publication: views, users, average engagement time, source split
      (Google / direct / other), key events when the property has them
- [ ] Article page (review and editor): a "Statystyki" box with those
      numbers; a tab with every article ranked (which topics work)
- [ ] Without GA4: one line with a link to the setup help, no nagging;
      headless sites work the same (we only read)

Part 2: "Załóż GA4 za mnie" (Adam's call: build with part 1)
- [ ] Only on the customer's explicit click. The app creates the GA4
      property and web stream in the customer's own Google account
      (`analytics.edit`; the account itself may need the customer to
      accept Google's terms, check the Admin API docs)
- [ ] The plugin prints the tag in `<head>` (like `set_site_verification`)
      with Consent Mode: storage denied by default, so GA4 runs without
      cookies until the site's cookie banner grants them. Warn when the
      site has no banner (numbers will be low and the customer is
      responsible for consent)
- [ ] Never a second tag: before inserting, the plugin checks the page for
      an existing `G-…` / `gtag` / Google Tag Manager; when found, it
      doesn't insert and the app uses part 1 instead. Headless sites: show
      the snippet to paste (like the meta tag in 17b)
- [ ] Removing it: "Usuń kod GA4" in Połączenia; disconnecting Google
      doesn't delete the customer's property
- [ ] Lawyer review (GDPR to-do in PLAN.md): we add tracking to the
      customer's site, so the DPA and terms must say so

### Collaboration (D108)

Moved before testers (step 11 of "Road to manual testers", D122). Plan
gating only as data in this step: `plans.max_members` (Starter 1, Pro 5)
and `plans.review_links` (Starter `false`, Pro `true`), complimentary
accounts count as Pro, locked parts show "w planie Pro". Polar products,
prices and upgrades stay in D110.

Session (a), team members (builds on `customer_members`, D26). Built
2026-12-07 (D123):

- [x] The owner invites by e-mail from "Moje konto" → "Zespół". The invitation
      link is single use and expires after 7 days; the owner can resend or
      cancel it. New table `customer_invitations` (e-mail, token hash,
      `invited_by`, `expires_at`, `accepted_at`)
- [x] Roles: `owner` = everything; `member` = everything except billing,
      inviting, removing members and deleting the account. One owner;
      handing ownership over is later
- [x] D34 stays (one customer per login): an e-mail that already belongs to
      another customer can't accept; the message says to use another e-mail
- [x] Member limit per plan as data (`plans.max_members`): Starter 1 (owner
      only), Pro 5
- [x] Who did what: approvals, edits and revision requests show the
      person's name (Dziennik pracy, article history)

**Step 11a: you test** (restart `npm run dev` **and** the worker first:
the dev server keeps the old Better Auth setup in memory, so sign-up from
an invitation only works after a restart; the worker needs the new
`team_invite` e-mail). Migration 0027 is already in the dev database.
Without `RESEND_API_KEY` the invitation e-mail is printed in the worker
output with its link. The agent's test login `e2e-m3@example.test` has an
open invitation for `e2e-team@example.test` (no inbox needed: the link is
in the worker output after "Wyślij ponownie").

- [ ] Moje konto (`/app`) → Zespół: you as Właściciel, "1 z 5 osób"
      (complimentary = Pro). Invite an address you can read: "Wysłaliśmy
      zaproszenie", the row "Zaproszenie · link ważny do …" with "Wyślij
      ponownie" and "Anuluj". Read the e-mail's Polish
- [ ] Open the link in a private window: sign-up form with the address
      fixed. Set a name and password: you land in the app at once (no
      "potwierdź e-mail"), see the same sites, and the menu has no
      "Płatności i plan". `/app/billing` says who the owner is. Zespół
      shows the list without buttons
- [ ] As the member, edit an article, approve it or ask for a revision:
      Dziennik pracy shows "Zaakceptowano …", "Zmieniono tekst …" (one
      entry per hour of editing), "Poproszono o poprawkę …" with "Kto:
      <name>"; as the owner, editor → Wersje shows the member's name on
      their versions ("Ty" on your own)
- [ ] Open a link while signed in as someone else: "jest tu zalogowane
      konto …" with "Wyloguj się", which comes back to the invitation.
      Invite an address that already has its own account (e.g.
      `e2e-m2@example.test`): the link says it can't join (D34)
- [ ] "Wyślij ponownie": the older link says "Ten link nie działa". "Anuluj":
      same. Owner → "Usuń z zespołu" on the member: they are signed out;
      signing in again gives them an empty account of their own
- [ ] Starter look: in psql set `plan_override_code = 'starter'` on the
      customer: Zespół says "Zapraszanie osób do konta jest w planie Pro"
      (set it back to NULL after)

Session (b), review link (Pro only, D110). Built 2026-12-07 (D126,
migration 0028):

- [x] Who may get a link is a setting per site, default "Tylko autorzy":
      links go only to the article's credited author. "Każdy" also lets
      the customer send one to anyone by name and e-mail, no author entry
      needed (e.g. an elder board). "Może akceptować" is set per recipient
      in both modes (your call 2026-12-07). Details confirmed 2026-12-07
      (D124): one-way comments, several recipients with one link each
- [x] Review screen → "Wyślij do autora": a private link for the article's
      credited author (`site_authors`), no account needed. The app never
      syncs WordPress e-mails (C17), so the customer types the author's
      e-mail once on Autorzy (new field, optional) or copies the link and
      sends it themselves
- [x] The author sees the article as in review (verses filled, credit line,
      image, FAQ) and can leave comments; comments reach the customer (in
      the app and by e-mail) and can be turned into a revision request with
      one click. No editing in the link view
- [x] "Może akceptować" switch per author on Autorzy (off by default): such
      an author also sees "Akceptuję". That approval counts the same as the
      customer's, also on church, health and legal sites (a named person
      approved), and is logged as "zatwierdził(a) autor <name> przez link"
- [x] Link security: token stored as a hash, one article and one author,
      expires after 14 days or when the article is published, revocable,
      `noindex`, rate limited. A new AI version keeps the link working and
      shows the current version

**Step 11b: you test** (restart `npm run dev` **and** the worker first: the
worker needs the new e-mail kinds; migration 0028 is already in the dev
database). You need an article in "Do akceptacji": the dev database has no
articles now, so this goes with step 4 (`ARTICLE_PIPELINE=1`, a few cents
per article). Without `RESEND_API_KEY` the e-mails are printed in the
worker output with their links.

- [ ] Autorzy (Pro, complimentary is fine): each linked author has a "Link
      do opinii" part with an e-mail field and "Może akceptować". Save an
      address you can read; leave "Może akceptować" off for now
- [ ] Review screen → "Opinie" in the right column → "Wyślij do autora":
      the form names the article's author and fills in their e-mail.
      "Wyślij link": the link to copy appears once, the worker prints the
      e-mail ("Prośba o opinię: …"). Read its Polish. The list shows the
      author with "Link aktywny", "jeszcze nie otwarty"
- [ ] Open the link in a private window: the article as on the review
      screen (image, verses with the credit line on a church site, FAQ),
      no menu and no login. Leave two comments. Back in the app (refresh):
      "Opinie" shows both, amber, with "Poproś o poprawkę" and
      "Załatwione"; Dziennik pracy has "Nowy komentarz do …"; the worker
      printed **one** e-mail ("… skomentował(a) …"), not two
- [ ] "Załatwione" on one, "Poproś o poprawkę" on the other: the revision
      starts (one unit used). The link page now shows "Załatwione" and
      "Poprawka zlecona" under "Twoje komentarze", and "Właśnie nanosimy
      poprawki" while it runs; afterwards it shows the new version
- [ ] Turn on "Może akceptować" for the author on Autorzy. The link page
      (refresh) shows "Akceptacja" → "Akceptuję". Click it: the app shows
      the article approved and "Zaakceptował(a) … przez link" in Opinie,
      Dziennik pracy has "Zaakceptowano … przez link", the worker printed
      the "zaakceptował(a)" e-mail. On a church site this replaces your own
      approval (it publishes on its date)
- [ ] Ustawienia → "Linki do opinii" → "Każdy": the review screen now says
      "Wyślij do opinii" with "Autor artykułu" / "Inna osoba". Send to a
      name without an e-mail: you only get the link to copy. Send the same
      name again: the first link says "Link nie działa"
- [ ] "Zatrzymaj link" (asks to confirm): the link page says "Link nie
      działa". After publication the link says "Artykuł jest już
      opublikowany"
- [ ] Starter look: in psql set `plan_override_code = 'starter'` on the
      customer: Opinie says "Link do opinii dla autora jest w planie Pro",
      Ustawienia and Autorzy show no link settings, an open link says "Link
      nie działa" (set it back to NULL after)

### Instant writing (D109)

- [x] "Napisz teraz" on a calendar topic (and own titles): writes right away
      with the regular Messages API instead of the Batch API, ready for
      review in about 5 to 10 minutes. Counts toward `articles_per_month`;
      the topic's publish date stays unless the customer moves it
- [x] Plan flag as data (`plans.instant_writing`: Starter `false`, Pro
      `true`); Starter customers see the button locked with a short "w
      planie Pro" note. Costs logged as usual (Sonnet at full
      price, about double the batch price, still cents per article)
- [x] Re-check Anthropic docs and prices before building (CLAUDE.md rule):
      checked 2026-12-07, Sonnet 5.5 $2 / $10 per MTok, Batch half; the
      price book already matches, the request shape is unchanged

- [x] Every new customer's first article after onboarding is written
      instantly, whatever the plan, so the first result arrives the same
      day instead of days later (decided 2026-12-07, D125)

Built 2026-12-07 (D127, migration 0029).

**Instant writing: you test** (restart `npm run dev` **and** the worker
first, they apply migration 0029; everything here needs
`ARTICLE_PIPELINE=1`):

- [ ] Calendar (Pro, e.g. a complimentary account): an approved topic whose
      writing hasn't started shows "Napisz teraz"; topics waiting for
      approval or still being prepared don't. Click it and confirm: you
      land on the article page with the progress steps; the article list
      says "piszemy od razu, gotowe w ciągu kilkunastu minut"; Dziennik
      pracy has "Piszemy „…” od razu" with your name
- [ ] About 5 to 15 minutes later the article is in review; its publish
      date is still the topic's date. In psql:
      `SELECT operation, provider_batch_id FROM api_calls WHERE purpose =
      'write' ORDER BY occurred_at DESC LIMIT 1;` shows `messages.create`
      and no batch
- [ ] The same button on the topic page ("Dlaczego ten temat")
- [ ] Starter look: in psql set `plan_override_code = 'starter'` on the
      customer: the button is greyed out with "w planie Pro" next to it
      (set it back to NULL after)
- [ ] First article: a brand-new account (new e-mail), connect a site,
      approve the profile. When the first plan fills the calendar, the
      earliest approved topic starts at once (Starter too; usually within
      a minute of the plan, at the latest the next 10-minute maintenance
      run). Dziennik pracy: "To Twój pierwszy artykuł, więc piszemy go od
      razu…". The next topics wait for their dates
- [ ] An existing account with articles never gets this (migration 0029
      marks them as done)

---

## Decisions

All decided 2026-12-01.

| ID | Question | Decision |
| --- | --- | --- |
| D1 | Email service | Resend (check EU data hosting for GDPR before building) |
| D2 | DB access library | Drizzle |
| D3 | Plugin distribution | Self-hosted zip, updates served by the app; WordPress.org later if useful |
| D4 | Schema with Yoast / Rank Math | Merge our pieces (FAQ, LocalBusiness, author details) into their graph via their hooks; full standalone output only when neither is active |
| D5 | After cancellation | Free "keep" mode: no new posts, plugin keeps outputting stored structured data, one-click reconnect |
| D6 | Keyword planner model | Haiku 5.5 first, one retry on Sonnet 5.5 if `checkPlan` fails; log which model passed |
| D7 | Prompts for source summaries and fact check | Agent writes `skills/source-summarizer/` and `skills/fact-checker/` in the kit format; user reviews before M5. Red flag (blocks publishing) = claim or statistic with no supporting source, or a number contradicting its source; style issues only flagged |
| D8 | Included revisions | 8 per site per month, pooled across articles, no rollover |
| D9 | Publishing days and time | Default Tue + Thu 9:00 Europe/Warsaw, customer can change days and hour |
| D10 | Indexing check | M5: page loads, no noindex, correct canonical, listed in sitemap. Search Console connection is a separate step after M7 |
| D11 | `data_market` in planner input | App sends `{country, language}` of the DataForSEO request; prompt file unchanged |
| D12 | OSIS → Polish book abbreviations | Built from UBG book names in the eBible download, gaps filled with standard Polish abbreviations; user checks the 66 rows. Still ask before downloading UBG |
| D13 | Auth library | Better Auth (Drizzle adapter) |
| D14 | Database schema | Agent writes `SCHEMA.md` (tables, key columns, reasons); user reviews it before M1 migrations |
| D15 | Plugin protocol | Plugin pulls via signed (HMAC) requests + data-free wake-up nudge (`wp-cron.php` hit, signed ping where allowed); alert when a site stops checking in |
| D16 | Own sources, own titles, guidelines: paid or included? | Included in the base plan. Higher plans later are about volume (articles, revisions, sites, reports) |
| D17 | Own planned titles | Customer gives title (+ optional keyword, notes, date). New `manual` mode in `keyword-planner` builds the job and keeps the title word for word; `checkPlan` runs; warn on clashes. Prompt edit shown to user first |
| D18 | Own sources per article | URLs or pasted text, up to 10. Default "my sources + research", option "only my sources". No writer prompt change needed |
| D19 | "What we want / don't want" | Optional site-wide `guidelines` in the brief (customer-only, never AI-filled; planner and writer must follow it) + optional notes per article (`job.notes`). Prompt edits shown to user first |
| D20 | Approving topics before writing | AI topics stay "proposed" until approved on sites with an approval preset (church, health, legal); optional setting for everyone else. Customer-added titles count as approved |
| D21 | Free accounts (test church) | Admin "complimentary until <date>" switch, no Polar; same features and limits; costs still logged |
| D22 | Checks on customer edits in the article editor | `lintArticle` runs on every save; results are warnings, customer can still publish. Only broken verse placeholders block. AI output stays fully gated |
| D23 | Edits after publishing / edits in WordPress | Plugin reports posts changed in WordPress; app imports them as the newest version ("edited in WordPress") before editing again. No silent overwrites |
| D24 | Replanning future titles | Items not yet being written (about 4 to 5 days before the publish date) can be edited, swapped, moved or skipped. Monthly planning fills free slots only and never touches customer-added or customer-edited items. After writing starts: editor or revision |
| D25 | CSS framework | Tailwind CSS 4 (decided 2026-12-01, set up in M0) |
| D26 | Logins per customer | `customer_members` table (owner / member); one owner in v1, invitations later (decided 2026-12-02) |
| D27 | Subscription level | Per customer; plan limits sites (`plans.max_sites`, Starter = 1) (decided 2026-12-02) |
| D28 | Login method | Email + password with email verification and password reset (Better Auth). Magic link possibly later as a second option (decided 2026-12-02) |
| D29 | WordPress edits the Markdown editor can't hold (blocks, galleries, shortcodes) | Keep the WordPress HTML untouched; app editor locks the body ("edit the text in WordPress") but still edits title, SEO fields, slug, category, tags, author, image, FAQ. Clean imports stay editable Markdown (decided 2026-12-02) |
| D30 | Topic still unapproved when writing should start | Swap in the next approved topic further ahead; if none, leave the slot empty and remind the customer. Never write an unapproved topic (decided 2026-12-02) |
| D31 | Manual approval given after the planned date | Publish right after approval (decided 2026-12-02) |
| D32 | Failed payment (Polar `past_due`) | Service continues while Polar retries, with an "update your card" banner; access ends when Polar cancels (decided 2026-12-02) |
| D33 | Writing lead time vs approval window | Writing starts at publish date minus `auto_after_days` minus 1 day (Batch API); `auto_after_days` 1 to 7; manual sites use 3. Agent's call, 2026-12-02 |
| D34 | Customers per login | One customer per login in v1 (`UNIQUE(user_id)` on members); admins see all via the admin role. Agent's call, 2026-12-02 |
| D35 | External calls while the customer waits | Exception to "every external call is a pg-boss job": Polar checkout and customer-portal links are created inline (the customer waits for a redirect), still logged in `api_calls`. Everything else stays a job (decided 2026-12-02) |
| D36 | Plugin name | Slug and text domain `seo-articles`, code prefix `seoa_`; display name "PodbijSEO" since plugin 0.1.6 (D155); display name can change in any update, slug can't (decided 2026-12-02) |
| D37 | Local test WordPress | WordPress + MariaDB in `docker-compose.yml` (dev only), WP-CLI script installs Yoast or Rank Math (decided 2026-12-02) |
| D38 | Plugin minimum versions | PHP 7.4+, WordPress 6.2+ (decided 2026-12-02) |
| D39 | Connect and answer security | PKCE on the connect code (a leaked code is useless without the plugin's verifier); every app answer to a signed request is signed and bound to the request's nonce, so the plugin never acts on forged commands or `key_revoked`. Agent's call, 2026-12-02 |
| D40 | Test post in M2 | Admin-only tools on the site page; one test post per site (ref `test:<site>`), reusing its image. Customers never see them. Agent's call, 2026-12-02 |
| D41 | Push over a WordPress edit | Plugin refuses (`changed_in_wp`), reports the edit, keeps it. Command fails without an incident (expected, D23). Agent's call, 2026-12-02 |
| D42 | Site health timings | Nudge quiet sites after 30 min; `stale` + `site_offline` incident after 6 h without check-in; daily full sync. Agent's call, 2026-12-02 |
| D43 | Connecting a URL that another customer's site holds | Refuse (`url_taken`) whatever that site's connection status; never archive another customer's site automatically. Adam checks who owns it and archives the old site in `/admin`. Same customer: unchanged. Replaces "proof of control wins" (R14), which any paying customer could abuse (`M2_REVIEW.md` #1) (decided 2026-12-02) |
| D44 | How onboarding reads the site | The worker fetches the public pages over HTTP (private-address guard as in the wake-up job) and keeps the visible text; no plugin change. AI cost is the same either way (it depends on the capped text) (decided 2026-12-04) |
| D45 | When onboarding starts | Customers: automatically after the first full plugin sync (authors in the same run), or "Utwórz profil" on the site page. Admins can also start it on a site that isn't connected (admin-only "add site without the plugin", not counted against the site limit) to test on live client sites (decided 2026-12-04) |
| D46 | `guidelines` in the brief | One row in `brief-schema.md`: customer-only, added by the app after each run, never output by the model; stripped from `existing_brief` before sending (decided 2026-12-04) |
| D47 | Creating authors from the app | The app can create WordPress author accounts (`upsert_author`): role always Author, random password, no e-mail sent. E-mail optional; without one the account gets `<login>-<hash>@autor.invalid` (reserved TLD, can't receive mail); the app forgets the e-mail after the plugin answers. Optional bio, typed by the customer only (never AI-written), written to the WordPress profile on create and on edit (decided 2026-12-04) |
| D48 | Planner prompt edits for manual mode and guidelines | Approved as shown: `brief.guidelines` outranks the rest of the brief in every mode; new `manual` mode builds one job and keeps the title character for character; `check-plan.mjs` unchanged, the app turns clash / title-keyword / intent failures into warnings in manual mode (decided 2026-12-04) |
| D49 | DataForSEO call set | Per seed: Labs `keyword_ideas/live` (100 rows with volume > 0; includes difficulty and intent) + SERP `organic/live/advanced` (depth 10, city location for local businesses). No separate difficulty, intent or Google Ads volume calls. AI search volume built but off (`DATAFORSEO_AI_VOLUME=0`) to save cost; Poland is supported (decided 2026-12-04) |
| D50 | "Swap" on the calendar | "Inny temat" = a different topic on the same date (reserve first, otherwise the next planning). "Pomiń" = later planner topics move up one date. Rejecting a proposed topic works like swap (decided 2026-12-04) |
| D51 | Data for the customer's own titles | Small fresh lookup: `keyword_ideas` (50 rows) + SERP for the customer's phrase (or the title), about $0.02 + Haiku per title (decided 2026-12-04) |
| D52 | Planning cadence and caps | Calendar kept ~5 weeks ahead; daily top-up 05:15 Warsaw plus after every change; planned jobs beyond the free slots wait in `reserve`; caps: 2 plan runs per site per day, 8 per 30 days, 1 seeds run per day, 10 own titles per day. Agent's call, 2026-12-04 |
| D53 | Base for `skills/source-summarizer/` | NicoSKOOL `cite-me` (in `content-revival`, MIT) source rules: primary studies / .gov / .edu / official docs / first-party data first, then recognised industry authorities; reject generic help-centre pages, undated listicles, SEO-vendor blogs and competitors' marketing pages; every source needs URL, publication and year, and the claim must actually be on the fetched page. Rejected sources kept with a reason (like `sources_considered` in the-four-systems, MIT). Add credit and NOTICE as for the other skills (decided 2026-12-05) |
| D54 | Base for `skills/fact-checker/` | No ready-made skill exists (Nico has none). Built on two Apache-2.0 projects: RAGAS "faithfulness" (split the article into single claims, check each only against the provided sources) and DeepEval "citation faithfulness" (the link on each claim must point to a source that supports that exact claim, not just any source). D7 red flags on top; prices and services checked against the brief. Add credit and NOTICE (Apache-2.0 needs the licence kept). Not used: FActScore / SAFE / Loki (check against the open web, slower and costlier), MiniCheck / Vectara HHEM (self-hosted models) (decided 2026-12-05) |
| D55 | Anthropic API citations feature for the fact check | For later, not now. The API can return the exact source sentence behind a claim, which could make the D54 link check more reliable. Before using it: read the current docs, and check whether it's priced on top of normal tokens (decided 2026-12-05) |
| D56 | Panel UX and design | Before M5: UX plan for the review queue and article editor plus a small `DESIGN.md`, made with the `impeccable` skill (product UI and dashboards). Later: `dataviz` for charts (site stats, M7 cost dashboard), `design-taste-frontend` only for our own marketing site. Nico's `seo-os-ai-ranking` dashboard looked at and not used: it's an agency tool on another stack (decided 2026-12-06) |
| D57 | AI-proposed guidelines | Amends D46: the brief builder may propose `guidelines` (e.g. church: "piszemy głównie o Biblii i wierze, nie powielamy podstron, linkujemy do nich"). Shown as a draft on the brief screen; planner and writer use it only after the customer accepts or edits it. Accepted text is customer-sourced (decided 2026-12-06) |
| D58 | Planning limits for admins | No reset exists today (caps count `plan_runs` in a rolling 24 h / 30 days window). Now, with the M4 fixes: admin-only "Resetuj limit" per site (logged who / when / why, counting restarts from it, history and costs kept) and all limits in one file. M7: admin "Limity" view with usage and when each cap frees up. Customers never see the numbers, only a friendly message (decided 2026-12-06) |
| D59 | Keyword data source for a seed | `keyword_suggestions/live` (searches containing the seed phrase) first; when it returns under 10 rows, `keyword_ideas/live` too, keeping only rows that share a topic word with the seed (the brief's city doesn't count). Same price per call ($0.012 + $0.00012/row, docs checked 2026-12-06); usually ~$0.026 per seed, up to ~$0.05 with the fallback (decided 2026-12-06) |
| D60 | Publish time | The customer picks the hour (D9); the post goes out at that hour plus a random 0–30 minutes, never earlier (the approval window ends at the hour). Said under "Dni i godzina publikacji", e.g. "Artykuły ukazują się między 9:00 a 9:30, o losowej minucie, żeby wyglądały naturalnie". No date backdating: WordPress gets the real publish time. Google doesn't penalise a fixed hour; this is cosmetic (decided 2026-12-06) |
| D61 | Spreading topics in the calendar | At most 2 dated planner topics from one seed (one plan run) at a time, never two of them on neighbouring dates; the rest waits in reserve. A dated topic keeps its date when the rules allow; a slot nothing fits stays free and the next planning (another seed) fills it. Customer titles and topics the customer moved or edited are never moved, but planner ones still count. `LIMITS.topicsPerSeed`, `spreadTopics()` in `schedule.js`, applied in `fillFromReserve()` (decided 2026-12-06 after lifehouse got 4 prayer topics in a row) |
| D62 | Church tradition profile | `skills/presets/church-evangelical.md`: evangelical core (prayer to the Father through Jesus in the Spirit, in your own words; vocabulary; Catholic practices skipped; 8 topic pillars with Christian life aimed for on purpose; questions Catholics ask, answered calmly and fairly; charismatic churches aim for the gifts of the Spirit; neutral where churches differ). Kept in git, every change shown to the user first. The app appends it to the system prompt only for its sites (`PROMPT_PRESETS` in `src/lib/brief/presets.js`), after the skill's files; church guidelines and statement of faith outrank it. Now: keyword planner, every `church` site. M5: writer. M6: tradition detection, fact check. Lessons from one church go into the profile only after review, never automatically (decided 2026-12-06) |
| D63 | Article titles and primaries | Planner prompt: a title promises the answer to the searcher's real problem (concrete angle, outcome, number), primary keyword near the start, under ~60 characters; no formula titles ("Czym jest X?" alone, "prosty przewodnik", "prostymi słowami"); vary title shapes. A more specific question with its own problem becomes its own primary instead of a secondary of the broad term. Prompted by "Czym jest łaska Boża? … prostymi słowami" and the buried "jak się modlić, by Bóg wysłuchał" (decided 2026-12-06) |
| D64 | No cannibalisation: same-intent check | Prompt: one search intent, one article; the planner now sees each queued article's `title` and `secondary_keywords`. App, after `checkPlan`: organic top 10 of every new primary is compared with the top 10 of every live article (scheduled, reserve, written); 4 or more shared URLs = same intent → planner topic dropped (noted on the run); the site's own page in the top 10 = covered → dropped. Own titles are never dropped, they get a `same_intent` / `serp_covered` warning (D17). A run that places nothing is `no_fit` (next seed at once, not counted against the plan-run caps). SERPs stored in `serp_snapshots`, bought once per query and market (about $0.002 each; the writer reuses them in M5). DataForSEO SERP calls now send `resolve_goto_urls: true` (no extra cost, up to +40 s; tested 2026-12-06: 8 of 8 organic URLs resolved). Threshold 4/10 is a heuristic, tune it in `src/lib/planning/intent.js` (decided 2026-12-06) |
| D65 | Panel look | A professional SEO tool at Ahrefs' level of polish (Surfer SEO for the editor), in a look of our own: dark navy top bar, white grouped sidebar with icons, light work area, one petrol-teal accent `#0B7A84`, Geist, tabular numbers. SEO data visible to customers with plain Polish labels; reasoning behind topics shown from stored data. Light theme only in v1. Replaces the first idea of hiding SEO data (decided 2026-12-06; `DESIGN.md`, `docs/ux-plan.md`) |
| D66 | Profile in the top bar | Initials avatar with a dropdown (account, billing and plan, help, admin panel for admins, log out). No Gravatar: it would send the e-mail hash to an outside service (GDPR). Billing leaves the sidebar; "Ustawienia" moves under "Twoja strona" (decided 2026-12-06) |
| D67 | Source of "Dziennik pracy" | New `site_events` table: each job writes one row (event code + params jsonb, shown via i18n) when it happens, so the reason is kept as it was at that moment. One migration in M5 (decided 2026-12-06) |
| D68 | When the dashboard work is built | End of M5, after the pipeline, review and editor: dashboard, Mapa tematów, Dziennik pracy, keyword chart, ⌘K search (decided 2026-12-06) |
| D69 | Withdrawing an approval | "Cofnij" for 10 s after approving, then "Wycofaj akceptację" on the article until publishing starts (decided 2026-12-06) |
| D70 | AI article still failing `lintArticle` after the retry (`needs_review`) | Fully automatic, no human fixing: (1) app code fixes mechanical failures (em dashes, stray H1, links not in sources or with generic anchors) and re-runs the gate; (2) one targeted Sonnet repair with only the remaining failures, minimal changes (~$0.05–0.06, re-check price before building); (3) still failing → the topic swaps out like D30 (next approved topic takes the date, the failed one goes to reserve with a note). The customer never sees failing text; `/admin` shows only failure statistics per rule, used to improve the writer prompt. `lint-article.mjs` stays unchanged and still decides (decided 2026-12-06) |
| D71 | "Pomoc i kontakt" in the avatar menu | A `mailto:` link to `SUPPORT_EMAIL` (env var); hidden when empty. A help page can come later (decided 2026-12-06) |
| D72 | Fact check red flags after the lint gate passed | Same as D70: a targeted Sonnet repair with the red flags, re-lint and re-check, sharing D70's limit of two fixes per article; still red → the topic swaps out; the customer never sees it (decided 2026-12-06) |
| D73 | Editor library for the visual Markdown editor | Tiptap 3 (`@tiptap/react`, `@tiptap/starter-kit`, the official `@tiptap/markdown`; MIT). Verse placeholders are an inline atom node with a custom Markdown tokenizer; a test checks an unedited article saves back to the same Markdown. Milkdown 7 was the alternative (decided 2026-12-06) |
| D74 | `[TK: …]` markers (facts only the customer knows) | Block approval and auto-publish until none are left: the review highlights each in amber with a field to fill it in or remove the sentence. If an auto-publish date arrives with markers left, an automatic Sonnet repair writes around the missing fact and publishes (no manual work). Manual-approval sites just wait (decided 2026-12-06) |
| D75 | [TK] repair that fails (D74) | Sonnet repair first; if it fails its checks or leaves markers, the app removes each sentence holding a marker, re-runs `lintArticle` and publishes if it passes; only if that also fails does the article wait for the customer (log entry, no approval window). One repair per article; manual sites never get one (decided 2026-12-06) |
| D76 | Edits after publishing (step 7c, with D23 / D29) | A published article stays editable; a saved edit or new alt text is pushed at once and the article stays `published`. A WordPress edit becomes the newest, current and published version; an app edit not yet sent isn't pushed over it (kept in the history, said on the review screen). Body stays Markdown only if it renders back the same, else HTML. Status follows WordPress (bin/draft/deleted → `unpublished`, the app never republishes by itself). A WordPress-chosen featured image is kept. Alt text is written to WordPress only when changed in the app. Agent's call, 2026-12-06 |
| D77 | Indexing check schedule and wording (step 7d, D10) | First check 10 min after each publish or update ack; a failure is checked again after 1 h, 6 h, 24 h, then stops. The customer is told after two failures in a row (caches may lag) and whenever the result changes; "Sprawdź ponownie" runs it at once and reports straight away. A missing canonical and a sitemap too large to read are not problems. Wording: "gotowy do indeksowania", never "zaindeksowany" (that needs Search Console, after M7). Agent's call, 2026-12-06 |
| D78 | "Artykuł z Twoich materiałów" (notes or a transcript → SEO article) | In the Starter plan. Each one takes a calendar date and counts as 1 of the 8 articles a month, like other topics (D16: higher plans are about volume) (decided 2026-12-06) |
| D79 | How material gets in | A plain notes field (pasted text or a .txt / .docx file) plus "links to include": pages on the customer's own site, e.g. the page listing the sermon videos. Not called a YouTube feature, and nothing is fetched from YouTube (decided 2026-12-06) |
| D80 | Company profile split into pages | Overview page plus section pages (Firma, Rynek, Klienci, Ton i styl, Tematy) with a sidebar sub-menu; green / amber / grey dots computed from the data; one "Zatwierdź profil" on the overview, as today; no "więcej szczegółów" fold, secondary fields indented (decided 2026-12-06) |
| D81 | Connections split into pages | Like the profile (D80): "Połączenia" overview with a card per connector, "WordPress" as its own page, so PrestaShop and other connectors can be added later. Dots: green connected, amber stale, grey never connected, red disconnected. UI and routes now; data-model connector layer only when a second connector is built (decided 2026-12-06) |
| D82 | Clusters across plan runs | A new plan's cluster joins an existing one when the planner names it in `attach_to_existing` or uses the same name (case and Polish letters folded); otherwise one row per pillar query as before. The planner's `keyword_bank` now carries each phrase's cluster name, and SKILL.md step 5 says to attach to an existing cluster and never create a second one for a topic (prompt edit approved 2026-12-06). Migration 0020 merged same-name clusters per site (oldest kept) |
| D83 | Admin "Zacznij planowanie od nowa" | Reason required. Keyword bank, clusters, seeds and money-page phrases go into `planning_archives` (jsonb snapshot) and leave the live plan; unwritten planner topics (scheduled or reserve, no article) become skipped with `skip_reason = 'archived'`, hidden from the customer and not restorable. Customer titles, articles, plan runs, costs and SERP snapshots stay; clusters still used by kept topics stay. Also writes a limit reset (D58) and queues a top-up, so seeds and a new plan start at once. Audit log `site.planning_restarted`. Agent's call, 2026-12-06 |
| D84 | Profile status dots | Green = filled and not low confidence (medium confidence from the site counts as fine), amber = open question, conflict, or a low-confidence value the customer hasn't confirmed, grey = empty. A page is amber if any field is, grey if a main field is empty. Medium confidence was amber in the first build: nearly every field lit up, against "Warn means you" (DESIGN.md). `src/lib/brief/status.js`. Agent's call, 2026-12-06 |
| D85 | Where keyword numbers come from | An "i" tooltip (hover, focus, tap) next to volume, difficulty and CPC: volume = "szacowana średnia miesięczna liczba wyszukiwań … w całej Polsce", difficulty = 0–100 chance of the top 10, from link profiles of the current top 10 (DataForSEO docs read 2026-12-06), CPC = average ad click cost in USD. Texts in `Keywords.info` |
| D86 | Page widths | Two tokens: `max-w-page` (1600px) for data pages (overview, articles, calendar, keywords, topic map, sites, admin), `max-w-form` (1152px) for profile and connection pages, whose fields go label | value from 1280px. Calendar actions move right of each topic from 1280px. Agent's call, 2026-12-06 |
| D87 | States in lists | Status pills in lists became a dot and a word (`StateTag`): articles list, calendar, topic page, topic map. Plain tags ("Twój temat", "Zmieniony przez Ciebie") are quiet text. Kept as pills: count and label chips ("w planie", "filar", the review header). Agent's call, 2026-12-06 |
| D88 | Links in an article from material | At most 3, on the site's own domain (or a subdomain). They go first in the writer's `internal_link_targets`, so the unchanged `lintArticle` allows them and counts them in its 3 to 5 internal links. An app check after the lint gate fails a draft where a link is missing or repeated (decided 2026-12-06) |
| D89 | Research for an article from material | Default "material + research" (research only fills gaps, never contradicts the material). "Tylko mój materiał" shows a warning that the article will have no citations and may rank lower (decided 2026-12-06) |
| D90 | .docx upload | mammoth (BSD-2) reads the text on the server, up to 2 MB; the text fills the field so the customer checks it before sending. .txt the same way (decided 2026-12-06) |
| D91 | Topic suggestions from material | `keyword-planner` `mode: "material"` (Haiku, one retry with the problems listed) returns 3 topics; each phrase gets the D51 lookup (about $0.02); the pick runs `manual` mode with that data (no second purchase). 5 materials a day per site, 2 retries per material. Agent's call on the details, 2026-12-06 |
| D92 | Outage-failed articles (M5 review #2) | Record why an article failed (outage or content). A maintenance step re-queues outage failures from the stored run input after about 1 h, 6 h and 24 h while the publish date is ahead; after that the topic swaps out like D70, with a "Dziennik pracy" entry. Calendar doesn't move during an outage (decided 2026-12-06) |
| D93 | Approve while an AI version waits (M5 review #4) | Approving means "this text": it discards the waiting AI version (logged). On auto-publish sites the end of the window discards it too and publishes the customer's text (R10) (decided 2026-12-06) |
| D94 | Late topics at handoff (M5 review #5) | Topics whose write start already passed are moved to the next free dates (planning's `reslot`) before writing. Every first draft gets at least 24 h of review (`resumeDue`, as revisions) (decided 2026-12-06) |
| D95 | Lint coverage (M5 review #11) | Extend `lint-article.mjs` to FAQ answers (also: must match the body), image alt text, new category and tag names and the meta title (banned phrases, competitors, links). The lint diff is shown to Adam before it's applied (decided 2026-12-06). Diff approved and applied 2026-12-06: em dashes, banned phrases and competitors also in FAQ answers, alt text, category and tags (and the meta title); links in FAQ answers must be allowed; each FAQ answer must appear word for word in the body (formatting and link syntax ignored). `fixes.js` fixes em dashes and bad links in these fields first, so only a reworded FAQ answer costs a fix call |
| D96 | Stuck articles (M5 review #3) | An article in `researching`, `writing` or `revising` with no activity for 15 min and no live job on any article queue: research and writing fail as `stuck` and automatic recovery retries at once (counts as one of the D92 retries, no Dziennik entry for that first retry); a revision is queued once more (`revision_requests.swept_at`), stuck again it fails (unit back, text unchanged). A write waiting in a batch is left alone. Agent's call, 2026-12-06 |
| D97 | Who approved (M5 review #6) | `articles.approved_by` (`customer` / `system`). The [TK] repair on a site that is manual by now goes to review without a window instead of approving. Switching to "always wait" sends `system` approvals (window end, [TK] repair, a failed push waiting for its retry) back to review; publishing refuses them on manual sites. Agent's call, 2026-12-06 |
| D98 | When a topic is late (D94 detail) | Write start more than 12 h ago (writing gets about a day before the window; 12 h late still leaves every window its 24 h minimum). It takes the next free date; the rest of the calendar doesn't move. Dziennik entry `topic_moved_late`. Agent's call, 2026-12-06 |
| D99 | Plugin commands per article (M5 review #7, #8, #10) | One post command per article at a time: a newer one waits while an older one is leased (it may have run with its ack lost; the plugin acks it with `repeated()`), so the newer one expects the real state. A leased command is superseded only when a newer one was acked, or by a WordPress edit import (pending and leased). Late acks: a failure ack of a settled command is only recorded; a success ack of a superseded command updates posts, media and terms but not the article; an ack never moves the article's WordPress baseline back in time. No plugin change. Agent's call, 2026-12-06 |
| D100 | WordPress didn't publish our post (M5 review #13) | The ack reports draft, pending or future: the article becomes `unpublished`, Dziennik pracy says so ("WordPress nie opublikował …"), `publish_failed` incident for the admin. Publishing it in WordPress brings it back through the import (D23). No automatic retry (it would end the same way). Agent's call, 2026-12-06 |
| D101 | Sweeps and batch submit (M5 review #12, #14) | Publish sweep, batch poll, handoff, recovery and each maintenance step catch and log errors per item, so one bad row can't stop the others (an admin incident after repeated failures comes with the M7 failed-jobs view). Batch submit: the batch row, its `api_calls` and the run's link are stored in one transaction; an earlier submit whose batch was never recorded is marked `unknown` at once. Not built: finding such an orphan batch through Anthropic's batch list (the window is the moment between the API reply and that transaction). Agent's call, 2026-12-06 |
| D102 | UBG source (M6) | `polubg_vpl.zip` from eBible.org, committed in `data/bible/` with its sha256 pinned in code (`62dfc2c1…72ae`, downloaded 2026-12-06, eBible "last updated 2018-10-23"). The loader reads `polubg_vpl.txt` unchanged, including the `[ ]` that mark added words (printed in italics in UBG). KJV versification, 31,102 verses, 66 books. Book names and abbreviations (D12) from UBG's own USFM headers (`\toc1` name, `\toc3` abbreviation), so all 66 rows are `abbrev_source = ubg`; the USFM zip was read once for this and not kept (decided 2026-12-06) |
| D103 | Church tradition (M6, D62) | Brief builder sets `preset_inputs.tradition` (`evangelical` / `catholic` / `orthodox` / `lutheran_reformed` / `unknown`, asks when unsure) and `charismatic` (`"true"` / `"false"` / `""`, never asked). `church-evangelical` goes to `evangelical` and `unknown` churches (your call: most clients are evangelical); catholic, orthodox and lutheran_reformed get no profile. Prompt edits approved (decided 2026-12-06) |
| D104 | Doctrinal check (M6) | Fact checker gets `verses` (exact UBG text per placeholder) and `doctrine` (statement of faith, guidelines, tradition) on church sites, plus the church profile when the site gets it. New red flags `doctrine` (clear contradiction only; points where churches differ are notes) and `misquoted_scripture`; both block and go the D70 repair path. Prompt edits approved (decided 2026-12-06) |
| D105 | Seasonal topics (M6) | Church sites: the planner gets `today` and `feasts` for the next 120 days (Easter computed; orthodox churches get none for now); a feast item carries `publish_before` (a feast date, else dropped by the app). The app dates it in the latest free slot within 21 days before the feast; if none fits it waits in reserve and is skipped once the feast has passed. Prompt edits approved (decided 2026-12-06) |
| D106 | How verses are shown (M6) | Placeholders stay in `body_markdown`; filled when rendered (review, preview, publish). `{{verse:…}}` → „text” (Abbr r,w UBG), bracketed words in italics; `{{ref:…}}` → "Abbr r,w"; ranges "Rz 8,28-30", across chapters "Rz 8,28–9,2"; common OSIS aliases accepted (Phil/Php, Ps/Psa…). Credit line once at the end, only when a `{{verse:…}}` is quoted. Marked HTML (`data-verse`, credit paragraph) so a WordPress import turns it back. A reference UBG doesn't have blocks: AI output = lint failure (D70), customer edit = blocking like a broken placeholder (D22). Agent's call, 2026-12-06 |
| D107 | Ultrawide layout and neutral wording | `max-w-page` 2400px, `max-w-form` 1600px; form and detail pages get a right sidebar from 1280px (material form: material left, date / "Tylko mój materiał" / submit / "Jak to działa" right; topic pick: "Twój materiał" right; authors: new/add right; settings: two panels side by side; profile section pages: list of profile pages right). New `3xl` breakpoint (1792px): article review and editor rails split into two columns. Church words ("kazanie", verses) only on church sites: `leadChurch`, `linkDescriptionPlaceholderChurch` (by `industry_code`), `chipsHintVerses` (by `preset_verse_placeholders`). Agent's call, 2026-12-06 |
| D108 | Collaboration (planned) | Team members invited by e-mail into one customer account (owner / member; member can't see billing, invite or delete), member limit per plan. Plus a no-account review link per article for its credited author: comments, and approval when the customer turns on "Może akceptować" for that author (counts as manual approval). Details under "Planned features". Moved before testers 2026-12-07 (D122) |
| D109 | Instant writing (planned) | "Napisz teraz" writes a topic with the regular API instead of the Batch API, counts toward the monthly limit; a higher-plan feature (`plans.instant_writing`), starter waits for the schedule. Open: instant first article for everyone. Not before testers (decided 2026-12-06) |
| D110 | Plans and pricing | Two plans, prices gross (VAT included), monthly via Polar. Starter 99 zł: 1 site, 8 articles, 8 revisions, owner only. Pro 249 zł: 12 articles, 16 revisions, instant writing (D109), up to 5 team members and the author review link (D108), extra sites +69 zł each (8 articles, 8 revisions; Pro only). No agency plan: agencies use Pro + sites; site-limited client access would be a later Pro option. Testers get complimentary Pro. Not before testers (decided 2026-12-06) |
| D111 | Customer e-mails (M7 minimum) | Sent from "Dziennik pracy" entries by the `notify` sweep (every minute), one per member of the account, only while the customer has access, never for archived sites or events older than 3 days. E-mailed: profile ready (full run), article ready (manual sites: "czeka na Twoją akceptację"; auto-publish: "Nowy artykuł", with the publish date), revision ready, revision failed, published, gaps to fill ([TK] waiting), WordPress held the post, indexing problem, site offline, site back online. Not e-mailed: topics planned, delays and retries we handle ourselves, the customer's own edits and WordPress changes. One button per e-mail to one screen (ux-plan §5). Agent's call within your choices, 2026-12-07 |
| D112 | "Damy znać" | A brief, planning (customer-started, not daily or admin), own-title or material run with no progress for 5 min opens a `slow_notices` row; when it ends the customer gets one e-mail saying how it ended (planning waits 2 min for the next run of the chain). A full profile run that ends well sends only the "profil gotowy" e-mail, which always goes out (decided 2026-12-07) |
| D113 | Review reminders | Only articles that need approval (church and other manual sites): one e-mail after 2 days in review (again for each new version), one on the planned date from 08:00 site time (not within 12 h of the article arriving), no 2-day reminder within 24 h after it. Auto-publish sites: no reminders, the "ready" e-mail gives the date (decided 2026-12-07) |
| D114 | Publishing alerts for the customer; no e-mail settings | The customer gets an e-mail when they can act: site offline, WordPress held the post, and once per article when its first publish failed 3 times (about 8 h; "Nie możemy opublikować", retries go on). Shorter failures stay in "Dziennik pracy". No switches to turn e-mails off for testers (all service e-mails); ask testers, add a switch where needed (decided 2026-12-07) |
| D115 | Admin alerts and "Problemy" | E-mail to every admin user: at once for each new incident (one open per site and kind), again every 24 h while open; `sweep_error` (D101: caught per-item errors in sweeps, counted per site) from the 3rd error; failed jobs (after all retries) at most once an hour. `/admin` → Problemy: open incidents with "Zamknij" (audit `incident.resolved`) and pg-boss failed jobs of the last 7 days, no manual retry. `publish_failed` closes by itself after a later successful publish to the site when no article waits for a retry (decided 2026-12-07) |
| D116 | Terms, privacy policy, acceptance | Beta terms (`/regulamin`) with the processor clause (Art. 28 GDPR) as § 14, privacy policy (`/prywatnosc`) with the sub-processor list; texts in `messages/pl.json` → `Legal`, operator details from env (`LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `LEGAL_NIP`, `LEGAL_EMAIL`, `LEGAL_HOSTING`, required in production). Required checkbox at sign-up, enforced on the server (Better Auth before hook, `LEGAL_NOT_ACCEPTED`); acceptances stored per login and `LEGAL_VERSION` in `legal_acceptances` (source signup / prompt, IP, browser); `requireCustomer()` sends anyone without the current version to the one-time `/zgody` screen, which returns to the page asked for. VPS host left as an env placeholder until step 7. Lawyer review before paid launch (decided 2026-12-07) |
| D117 | Admin reports (M7) | `/admin` sections: Problemy, Sygnały odejścia, Koszty, Limity, Klienci, Strony, Jakość. Costs: per customer per calendar month (Warsaw), by provider, calls without a price or pending counted, published articles and cost per article, subscription amount; shared costs and totals per purpose; zł only with `USD_PLN_RATE`. Limity: every cap from `src/lib/limits.js` counted like the checks (rolling, after the last reset), when a full one frees up, "Resetuj limit" moved here. Churn: cancelling, past due, no access, complimentary ending in 7 days without a subscription, no login 14 days, no site / no approved profile after 3 days, site offline, article waiting 7 days, 3+ topics skipped in 30 days, 75%+ of revisions used. No chart yet (tables are enough at this size). Agent's call, 2026-12-07 |
| D118 | D7 prompts approved | `skills/source-summarizer/`, `skills/fact-checker/`, the writer's `REPAIR_INSTRUCTION` and `BAD_JSON_FAILURE` approved as written, plus one fix: `misquoted_scripture` and `doctrine` added to the fact checker's `output-format.md` code list. `ARTICLE_PIPELINE=1` for step 4. To watch: how often `no_source` / `business_mismatch` block articles; if often, loosen the prompt or make a rule a warning (decided by Adam 2026-12-07) |
| D119 | Verse chips in the editor (F16 to F21) | Chips are a React node view: Polish reference, kind word, ✓ when the site's translation has the verse (lookup sent with the page and after each save), "!" + dashed border + hidden words when broken. Selecting a chip opens a card under it (Tiptap bubble menu, fixed position) with the text and "Zmień"; broken chips open with the field. One field for fixing and for the toolbar's "Werset" (church sites only): Polish input (UBG abbreviations and names, Roman numerals, "," or ":", ranges across chapters, OSIS) → `osisFromPl`, checked by `verseAction` against the translation before the chip changes; quote or reference only chosen there. Save message and lint list name refs as "J 3,16". The card closes on Escape or "Anuluj" with the cursor after the chip. Agent's call within F17 to F21, 2026-12-07 |
| D120 | Material form and consent fixes (F1 to F10, F15, F25 to F32) | All material form fields are controlled (React 19 resets a form after its action); server errors carry the field (and the link row) and show under it with `aria-invalid`, focus on the first; a row left at the pre-filled `https://host/` counts as empty. An on-time material run writes a `material_ready` site event (migration 0026) whose e-mail "Tematy z Twojego materiału są gotowe" is skipped when a slow notice exists for that material (the slow e-mail goes instead; the `notify` sweep reads events before it opens notices, so they can't both go). "Kalendarz" shows an amber count of materials with topics ready or failed. "Usuń materiał" now erases text, notes and links (the form says it can be deleted). `Notice` renders a `<div>`. Production start-up runs the config check in `src/instrumentation.js` (fails on missing `LEGAL_*`); `acceptLegalAction` also refuses in production while any is missing (not locally, so `/zgody` stays testable without them). One `LegalConsent` field for sign-up and `/zgody`. Legal copy is new and waits for Adam's review. Agent's call within the approved findings, 2026-12-07 |
| D121 | Slow and offline notices (F37 to F46) | Slow progress: no amber (nothing for the customer to do); the current segment stays light teal and stops pulsing, a clock marks the muted note, which promises the e-mail (D112) except for daily and admin planning (`Progress.slowQuiet`); `WorkProgress` drops its "możesz zamknąć" line while slow. One label per connection state everywhere (`Sites.status`: połączona, nie łączy się, rozłączona, czeka na połączenie; `Shell.site.status` removed). `ConnectionNotice` on Przegląd and the WordPress page: headline (the stale one matches the e-mail and Dziennik), publishing impact with the last check-in, what to check, one button (overview → connection page; WordPress page → the site's own `wp-admin/plugins.php` or the plugin's settings, new tab). Colours follow the dots: stale amber, disconnected red (new `Notice` tone `bad`, role status), pending neutral. Dziennik pracy: dot per event code (`toneOf`: green done, amber the customer's side, red our failure, grey routine), whole-row links with a chevron (44px), the latest `site_offline` pinned as "Trwa nadal" while the site is stale (not on older pages). Agent's call within the approved findings, 2026-12-07 |
| D122 | Collaboration timing and gating | Collaboration (D108) is built before testers (step 11), team members first, then the review link. Plan gating as data only (`plans.max_members`, `plans.review_links`; complimentary = Pro); Polar products and prices stay in D110. Review links: per-site setting "Tylko autorzy" (default) or "Każdy" (any named person, no author entry needed); "Może akceptować" per recipient in both modes (decided by Adam 2026-12-07) |
| D123 | Team members (step 11a) | Invitation bound to the invited address (case-insensitive); the link proves it, so sign-up from the link skips verification and signs in at once, and a signed-in login with that address joins with "Dołącz do zespołu". Signed in as another address: sign out first. Address with its own account: refused (D34), owner invites another. Seats: owner + members + open unexpired invitations ≤ `plans.max_members`; resend = new link (old one dies) + 7 days; at most 20 invitation e-mails per customer per 24 h (`LIMITS.invitesPerDay`). Removing a member deletes the membership and their sessions, the login stays (names in history keep working); their next sign-in gives them an empty account of their own. Members: no billing in the menu, account page or `/app/billing` (shows the owner), billing actions owner only. `pro` plan row added now with D110 numbers (12 articles, 16 revisions, 1 site, 5 logins, review links) and complimentary = Pro, so testers get 12 articles and 16 revisions. Who did what: Dziennik entries `article_approved`, `article_edited` (one per person per article per hour), `revision_requested` (with the request) with "Kto: <name>", not e-mailed; editor → Wersje shows a teammate's name. Agent's call within D108 and D122, 2026-12-07 |
| D124 | Review link details (step 11b) | Comments go one way: the recipient comments, the customer reads them in the app and by e-mail and can turn one into a revision request with one click; the recipient sees their own earlier comments and whether each was handled; no replies back. Several recipients per article, one link each (own name on comments and approval), at most 5 open links per article; one approval from a recipient with "Może akceptować" is enough (decided by Adam 2026-12-07) |
| D125 | Instant writing timing and first article | Built right after step 11b, in its own session (effort high), before testers (amends D109 "not before testers"). Every new customer's first article after onboarding is written at once whatever the plan (regular API, once per customer); "Napisz teraz" stays Pro (decided by Adam 2026-12-07) |
| D126 | Review links (step 11b) | Public page `/opinia/<token>` (256-bit token, SHA-256 stored, shown once to the sender; `noindex`, `no-referrer` so the token doesn't leak through the article's links), image through `/opinia/<token>/obraz`. Open while not revoked, under 14 days, the article in review, approved or revising, and the customer has access on a plan with `review_links`; publishing closes it. Authors' "Może akceptować" and e-mail live on `site_authors` (read when used); other people's on the link. Same person again = new token, old link and its e-mail dead. Caps: 5 open links per article, 30 links sent per customer per 24 h, 30 comments per link per 24 h, in-memory 60 page views and 10 actions per address per minute. Comment → revision sends the comment text unchanged and takes one unit. E-mails: the link to the recipient; to the account, comments at most once per link and hour, approvals at once; the recipient gets nothing back (D124). Approval sets `approved_by = reviewer` (counts as a person's on manual sites), audit `actor_kind = reviewer`. Agent's call on the details, 2026-12-07 |
| D127 | Instant writing (built) | Both ways in reuse the calendar handoff with an `articles.instant` mark (`first` / `write_now`): the article is created at once, keeps its publish date, and the writer always takes the regular API for it, recovery fixes included. "Napisz teraz": scheduled, approved topics whose writing hasn't started and whose data is ready; Pro only (`plans.instant_writing`), Starter sees it locked; no extra daily cap, since it only writes topics already in the calendar early. First article (D125): the earliest approved scheduled topic of a customer with no article and `customers.first_article_at` unset, claimed with that marker in the same transaction; started right after a plan run or top-up and after a topic approval, with the 10-minute maintenance sweep as the fallback; existing customers with articles were marked done in migration 0029. Dziennik pracy entry `article_writing_now`, no e-mail (the "ready" e-mail follows as usual) (built 2026-12-07) |
| D128 | Full-width content | `max-w-page` and `max-w-form` set to `none`: data, form and detail pages use the whole content area at any screen width. Reading pages and short forms (`max-w-3xl`: Twoje strony overview, Dziennik pracy, billing, legal) stay narrow. Adam's call, 2026-12-07 |
| D129 | Keyword bank chart in a sidebar | Słowa kluczowe: from `3xl` (1792px) "Szanse w słowach kluczowych" sits in a sticky 28rem right sidebar next to the table; below that it stays above the table. 1792px is where the 7-column table still fits without side scrolling (checked at 1700 / 1920px). "Grupa" column gets a minimum width so long cluster names don't make rows tall. Adam's call, 2026-12-07 |
| D130 | Failed article, no topic to take its date | When an article swaps out (D70/D72/D92) and no approved topic can take its date, but the site has topics waiting for approval: the failed row in Artykuły says so in amber ("needs you") with a link to the calendar, and the customer gets one e-mail. Approving a waiting planner topic (not edited by the customer, writing not started) moves it into the vacant date with writing at once. Never "zajmujemy się tym" when nothing is being done. Adam's call 2026-12-07 |
| D131 | Failed articles in /admin (amends D70) | Jakość also lists each failed article of the last 30 days: site, topic, the blocking check text, cost, what took its date. Read-only, no manual fixing. Adam's call 2026-12-07 |
| D132 | Church sources | Investigate why a non-Catholic church's article was researched from Catholic sources before changing anything; prompt changes need Adam's OK. Adam's call 2026-12-07 |
| D133 | Fact check blocks high-stakes claims only (amends D7) | A red flag for a missing source only on high-stakes claims: numbers (hedged frequencies too), laws and who may do what, health/safety/legal/money effects, statistics, named facts, comparisons stated as fact. Business claims are the customer's own promises (prices, services, areas, hours, response times, guarantees, certificates, years, a way of working presented as theirs), not a general description of how such work goes. The rest becomes a style note. Wrong links, contradicted numbers, scripture and doctrine rules unchanged. Prompt diff approved by Adam 2026-12-07 |
| D134 | Repairs as edits | The targeted repair (D70 step 2, D72) asks for sentence replacements instead of the whole article; the app applies them to the draft, then lint and the fact check run as before. Saves most of a repair's output tokens. Adam's call 2026-12-07 |
| D135 | First article may be batched (amends D127) | The first article (D125) is still handed off at once, but the writer follows the normal D33 rule: batch (half price, up to 24 h) when its publish date leaves the full approval window plus 12 h, else a direct call; its fixes too. "Napisz teraz" stays on the direct call. Copy: "gotowe najpóźniej w ciągu doby" instead of "w ciągu kilkunastu minut". Adam's call 2026-12-07 |
| D136 | Write a week ahead, first article by batch (amends D33, D135) | Writing starts 7 days before publishing, or approval window + 1 day when longer (`WRITE_LEAD_DAYS`, `writeStartFor`), always through the batch when that leaves the window, and the article reaches the customer as soon as the batch ends (5-minute poll), so they get about 6 days to read instead of about 3. Topics lock (no edit, move or approval) a week ahead. The first article starts at once when its topic is approved and always takes the batch, unless its date is under 36 h away. Migration 0030 moves existing write starts earlier only where the new start is still ahead. Copy: calendar lead "około tygodnia przed publikacją", approval hint "co najmniej tyle dni…, zwykle około tygodnia". Adam's call 2026-12-07 |
| D137 | Headless WordPress (planned, step 13) | A site has two addresses: the public one (`sites.url`, typed by the customer; crawling, keyword research, Search Console, internal links, article URLs) and the WordPress one (`home_url_key`, set by the plugin at connect; pull/disconnect identity checks and wake-ups only). Normally the same. Today a plugin on `wp.example.pl` creates a duplicate site (or hits the Starter limit) instead of joining `example.pl`. Connect screen: when the plugin's address matches none of the customer's sites, "Połącz z istniejącą stroną" lists them, a subdomain match first. Settings, advanced "WordPress pod innym adresem (headless)": both addresses; the public one is editable after connecting, the WordPress one changes only by reconnecting. A public address held by another customer's site is refused (`url_taken`). Article URL: WordPress path on the public domain, optional pattern (e.g. `/blog/{slug}`); after publishing, check the page answers on the public address and warn if not. Schema and Yoast tags only show if the frontend renders them: a note in settings. Plugin probably unchanged (it already sends `home_url` and `site_url`). Headless frontends: use Yoast and render its `yoast_head_json` (our FAQ schema goes into Yoast's graph; without Yoast or Rank Math our `wp_head` output never reaches a headless frontend), swap the WordPress domain for the public one in canonical and og:url, keep `wp.…` out of Google (noindex or redirect) but leave `/wp-json`, `admin-ajax.php` and `wp-cron.php` reachable, ideally a system cron on `wp-cron.php`. Adam's call 2026-12-07 |
| D138 | Headless WordPress, basic version (builds D137) | Public address = `sites.url`, WordPress's = `home_url_key`; headless when they differ. WordPress permalinks stay stored as WordPress sends them and become public URLs where used (same path on the public domain, WordPress's subfolder dropped): internal links for the writer and planner, crawl, calendar clash links, Artykuły and article links, review link page, Dziennik "Opublikowaliśmy", indexing check. A connected site holds both addresses against other customers (`url_taken`); a never-connected one doesn't hold its typed URL. Connect: when no site matches, the customer picks one of their sites (subdomain match first and preselected) or adds a new one. Ustawienia: public address editable once connected (refused: invalid, another customer's, own other site), WordPress's read-only. Daily check per headless site (`site-headless-check` job, queued by maintenance, also after an address change and "Sprawdź teraz", 2-minute gap): WordPress's address must answer noindex, redirect or not answer; the public page (newest live article, else home) needs title, meta description, JSON-LD on an article, and canonical/og:url not on WordPress's address. Warnings only: shown in Ustawienia, Dziennik pracy when the problem set changes and when all clear; no e-mail yet. Not built: URL pattern (`/blog/{slug}`). 2026-12-07 |
| D139 | Per-site access and site password (step 14) | Team members see every site (`site_ids` NULL, also later ones; the default and what existing members keep) or only chosen sites, set by the owner at invitation and with "Zmień strony" (audited `team.member_sites`); the owner always sees all. Every app page, action and the site switcher go through the session scope; a member with chosen sites doesn't see the others' names in Zespół; per-site e-mails (events, reminders, slow notices) go only to people who see the site; a member with chosen sites who connects a new site gets it, and can't connect a site of the account they don't see. Site password: one .htaccess login per site in Ustawienia → "Hasło do strony", owner only, password AES-256-GCM encrypted with `SITE_SECRET_KEYS`, never shown again; sent as Basic auth on every app request to the site's own hosts (public and WordPress's: crawl, wake-up ping and wp-cron, headless check, indexing check, the customer's own source pages), never to other hosts. A profile run that failed with 401 says so with a link, and saving the login restarts it. Decided by Adam 2026-12-08 ("All or chosen", "One login per site") |
| D140 | Approval presets are defaults, not locks | Church, health and legal_finance sites (`preset_force_manual_approval`) see the full Akceptacja form in Ustawienia. Detecting the preset sets manual article approval and topic approval on, both marked "(Zalecane)"; other sites get "(Zalecane)" on automatic publishing. Choosing automatic on a preset site shows a warning but is allowed. Effective approval = the customer's setting only; the writer's `requires_manual_approval` (still required by `lintArticle` for these presets) no longer holds an article. Migration 0033 stored the forced values as settings for existing preset sites. Verse placeholders still block publishing when broken (D22). Decided by Adam 2026-12-08 |
| D141 | Categories and tags of AI articles (PLAN.md "Categories and tags") | No category screen in the app: terms come from the WordPress sync; new ones are created by the plugin when an article that uses them is published. The writer gets `site_terms` (categories without "uncategorized", top 100 tags, with post counts) and a SKILL.md rule to pick existing names. Guard `src/lib/articles/terms.js` on every AI version: an existing name maps to its term ID; a new category is kept only if the cluster has 3+ non-skipped calendar items, otherwise the cluster's earlier category, then `publishing.default_category`, then the most used real category; at most 2 new tags per article (new names another article already proposed are reused, not counted); new names of the base version (customer edits) are kept. The customer's own picks in the editor are not guarded. Editor: "Nowa kategoria…" lets the customer type a new category (a name matching an existing one picks that one, in the browser and in `editorChanges`) (decided 2026-12-08) |
| D142 | Category management in the app | Customers add, edit and delete categories in a "Kategorie" screen so they never need wp-admin. Changes go to WordPress at once through new plugin actions `upsert_category` / `delete_category` (pg-boss jobs, like authors in D47). Fields: name, slug (warning when an existing category with posts changes its archive URL), description, parent (one level), delete (confirmation; posts move to the default category; the default category cannot be deleted). AI prefers the customer's categories and may still propose a new one under the D141 guard, visible in review; Ustawienia switch "Tylko moje kategorie" makes the list strict. Tags stay automatic with no screen. Replaces D141's "no category screen" (decided 2026-12-08). Built 2026-12-08 as plugin outbox commands (plugin 0.1.4); a deleted category is never re-created by the AI or by publishing. Sidebar: under "Treści" after Kalendarz, since customers edit categories and the AI adds them with articles (Adam's call, 2026-12-08) |
| D143 | Plugin updates reach every site | Plugin 0.1.5+ adds itself once to WordPress's auto-update list (`auto_update_plugins`); turning it off in Wtyczki is respected. The app tells the customer about a newer plugin on Przegląd and Połączenia → WordPress: at once when a feature needs it or the plugin can't update itself, else after 2 days; the connection page explains the three ways to update and links the zip. Adam's call, 2026-12-08 |
| D144 | Review links when adding an author | On Pro, "Dodaj nowego autora" asks for the e-mail for review links (kept on the author as `review_email`) and "Może akceptować artykuły"; the same e-mail goes to the WordPress account only with "Może logować się do WordPressa" (default off, since the Author role can publish in WordPress; without it the account gets the `@autor.invalid` address as in D47). On Starter the form is as before (e-mail = WordPress login) with one line saying review links are Pro. Autorzy's lead mentions review and approval. Rule: `newAuthorEmails` in `src/lib/brief/runs.js`. Adam's call, 2026-12-08 |
| D145 | Author consent before publishing | Per author on Autorzy (and in "Dodaj nowego autora"): "Wymaga zgody autora na publikację" (`site_authors.consent_required`, Pro, needs the author's e-mail, implies "Może akceptować"). An article credited to such an author publishes only after that author approves that exact version through their own review link: the customer's "Zatwierdź" is refused (`author_consent`), auto-publish and earlier customer approvals are held at publish time (`consent_waiting` in Dziennik, once per version), nobody else's link approves for them, and a customer edit of an author-approved text sends it back to the author. The customer's way out is crediting another author in the editor. The app sends the link itself (`notify` step `consentLinks`, e-mail `review_consent`, Dziennik `consent_sent`) once the text passes the gate, and renews it 2 days after the last send, at most 3 sends; the customer's review reminders skip these articles. The author may also refuse, with a required reason ("Nie zgadzam się na publikację", `refuseByLink`): the reason is a review comment marked `refusal`, so "Poproś o poprawkę" turns it into a revision; the customer gets e-mail `consent_refused`, a Dziennik entry and a notice with the quote; the article stays held, a consent already given to that version is taken back, reminders stop, and a new version of the text gets the author a new link at once; the author may still approve the refused text later. Off on Starter (no review links). Rule in `src/lib/author-consent.js`. Adam's call, 2026-12-08 |
| D146 | Monthly summary e-mail (M7) | One e-mail per site (not per account) to the members who see it (D139), on the 1st from 09:00 site time, or the 2nd or 3rd after a worker outage; once per site and month (`email_log` key `monthly_summary:<site>:<YYYY-MM>`). About the month that ended: articles first published in it (title, date, link to the live page, else the app; 10 listed, then "i jeszcze N"), "Czeka na Ciebie" only when something waits (in review on manual sites or without an approval window, i.e. [TK]; published with an indexing problem; site offline), and the new month's plan (titles and dates, 10 listed) with a note that Kalendarz can change it. Sent when any of the three has something; skipped for sites added in the month summed up. No plan-usage line. No switch to turn it off (D114). `npm run email:monthly [-- YYYY-MM]` sends one now for testing. Search Console numbers join it later. Adam: per site, send when there is a plan or something to do (2026-12-08); content agent's call |
| D147 | SEO data screens for specialists | Bank słów, Mapa tematów and the keyword chart move into a folded "Dla specjalistów" sidebar group; Przegląd keeps status and what waits for the customer. From the 2026-12-08 critique (section J). Adam's call, 2026-12-08 |
| D148 | Failed articles and what waits (J.1) | An article that ended for good (D70/D130: failed or duplicate, its topic back in reserve or its date taken) isn't shown to customers in Artykuły, and its skipped `write_failed` original isn't in Pominięte; admins see both. The topic shows once (Rezerwa); the date it left empty shows once, as a "Wolny termin" row in Kalendarz's schedule. Dziennik and the failed article page give the outcome; why our check failed is admin-only (a duplicate is still said). Replaces D130's amber Artykuły row. "Czeka na Ciebie" (Przegląd, sidebar) = articles in review + topics waiting for approval + materials waiting for a pick. Adam's call, 2026-12-08 |
| D149 | Settings save themselves (J.3, F5) | Checkboxes, radios and selects in Ustawienia (publishing days and hour, approval, review links, "Tylko moje kategorie") and Zespół "Zmień strony" save on change, no Zapisz button; "Zapisywanie…" then "Zapisano" under the group, an error keeps the old value on the server. Publishing days wait 1.5 s after the last change (each save queues a calendar top-up). Typed forms (addresses, site password, Wytyczne, profile fields) keep an explicit outline Zapisz. Adam's call, 2026-12-08 |
| D150 | Very general phrases and unknown difficulty (J.4, F13) | Phrases with 10 000+ searches/month are "bardzo ogólna": grey tag with (i), left out of the Przegląd demand figure (now "Popyt w Twoich tematach"). Keyword difficulty 0 from DataForSEO means no estimate: shown as a dash, off the scatter, sorted with empty values, never an "easy" reason. Adam chose this over flag-only or showing both sums (2026-12-08) |
| D151 | Pro tools (J.7, F33) | CPC shown in złoty at the NBP table A average USD rate, fetched once a working day by the `fx-rate` job into `fx_rates` (USD shown until the first rate exists). CSV export on Słowa kluczowe (current filters) and Artykuły (all tabs), Polish Excel format. Target phrase as its own "Fraza" column in Artykuły only; Kalendarz keeps its row layout. Overlap note for a phrase that is the main phrase of one live topic and appears in another (grey tag in Słowa kluczowe, muted line in Kalendarz); no API cost. Adam chose all four recommended options (2026-12-08) |
| D152 | Form pages on wide screens | Form and detail pages (`max-w-form`) stop at 1600px again, so the right column stays near the main one; data pages stay full width (D128). A list page with nothing in it yet (Autorzy with no authors) drops the right column and shows its forms in one ~768px column, existing WordPress users first. Adam chose this over only fixing the empty state or only the cap (2026-12-08) |
| D153 | Adding an author | "+ Dodaj autora" opens its own page (/authors/new): existing WordPress users first (one click), then the new-account form; after either the list opens again. The author list page shows only the authors. Adam chose this over a side panel or keeping the form on the list page (2026-12-08) |
| D154 | Approving on a site that isn't connected | Approval stays possible, but nothing on the panel promises publishing: the review rail, the Artykuły "Publikacja" cell and Przegląd "Następna publikacja" show an amber "Strona nie jest połączona. Nie opublikujemy artykułu, dopóki nie połączysz WordPressa." with "Połącz WordPress" instead of "Opublikujemy sami…". Adam chose this over blocking approval (2026-12-08, second critique F1) |
| D155 | Brand name | The product is PodbijSEO (domain podbijseo.pl). APP_URL moved from seo-tool.pxlborn.com to https://podbijseo.pl the same day; plugins built before that (0.1.5 and older) still call the old host, so those sites need the 0.1.6 zip uploaded once. App UI, WordPress plugin display name and plugin translations renamed from the working name "Artykuły SEO"; plugin bumped to 0.1.6 so sites pick it up. Slug, text domain `seo-articles` and prefix `seoa_` stay (D36). The landing heading "Artykuły SEO dla Twojej firmy" stays as a tagline. Adam's call (2026-12-08) |
| D156 | Article folder on headless sites | `sites.posts_path`: a path template (`/czytelnia/{slug}`), headless sites only; NULL unset, '' same path as WordPress. Posts' public URL = public address + template with the WordPress slug; WordPress pages keep their path. Ustawienia: folder field with prefix, live preview on the newest post's slug. The daily headless check detects it while unset (public sitemaps, then home page links, for an address ending in a recent post's slug) and stores it; the customer's value is never replaced. Slug previews in the editor and review screen use it. Adam chose "folder + detection" over a `{slug}` pattern field (2026-12-09) |
| D157 | Adding a category | "+ Dodaj kategorię" opens its own page (/categories/new), like authors (D153); back to the list after adding unless the text has warnings. Adam's call (2026-12-09) |
| D158 | Posts written outside the app | Artykuły tab "Z WordPressa": published posts the app didn't write, linked to their public address. "Edytuj" takes one over on demand: plugin 0.1.7 `adopt_post` marks it with the app's ref and returns it; it becomes an article with `origin = 'wordpress'` and no calendar item, first version = the post (D29 rules), then the usual editor, history, pushes and WordPress change reports. Never counts toward the plan, stats or the monthly summary; no AI revisions. Pushes send only SEO fields the customer filled and no focus keyword. Adam asked for editing, not only viewing; take-over on demand was Claude's call when asked to decide (2026-12-09) |
| D159 | First draft effort | Content-writer first drafts run at effort medium instead of high (revisions and repairs were already medium). About 70% of first-draft output tokens were thinking. Adam's call 2026-12-09, without the ~$0.40 comparison test; watch first-draft failure rates in `/admin` Jakość |
| D160 | Starter price shown | The app shows 99 zł a month (landing page and Płatności), as decided in D110. The Polar product is re-priced with the rest of D110. Adam's call 2026-12-09 |
| D161 | Second critique top 5 (J.10) | F1 as D154 with one shared notice; F12 as the decision block repeated after the article (not a sticky rail); no "AI" in customer labels except the material privacy note; brief-builder notes in customer Polish by a prompt rule (Adam approved the SKILL.md line 2026-12-09); amber only for what blocks writing or publishing (approved profile green, map rows teal); Firma one action per field with regenerate in "⋯"; authors as rows with a side panel. Claude's calls inside Adam's choices of 2026-12-08, F8 rule approved by Adam |
| D162 | Undeliverable e-mail addresses | With Resend on, an address on a reserved test domain (example.com/.net/.org, .test, .example, .invalid, .localhost) is not sent: `email_log` row `failed` with the reason, no retries (`undeliverableAddress` in `email-send.js`). The hourly failed-jobs alert leaves out failed sends of admin alert e-mails (`admin_*`) so it can't feed itself; `/admin` still lists them. Agent's call 2026-12-09 |
| D163 | Logo and fitting entry pages | Logo: "PODBIJ" in Outfit 700, the same size as "SEO" and on its baseline, then a teal (`accent`) label with "SEO" and a white rising chart mark; one `Logo` component (`src/components/brand/logo.js`) everywhere the brand shows; favicon `src/app/icon.svg` (the label alone), `favicon.ico` removed. Outfit is loaded for the logo only. Home and sign-in pages tighten on screens up to 800 px tall (`short:` variant) so they fit without scrolling on laptops; phones still scroll on home. Chosen on the logo canvas (option E). Adam's call, 2026-12-09 |
| D164 | Sign-in pages and phone inputs | Inputs, textareas and selects use 16px text below 640px, so iOS Safari doesn't zoom in on tap (it looked like the form widening). Logowanie and Załóż konto: light grey page, white card with a soft shadow and a muted lead line, 44px fields and button (`size="lg"` on `Field` and `Button`), "Nie pamiętasz hasła?" under the password field, the switch link under a rule. Terms checkbox: the documents are linked inside its sentence, the separate "Przeczytaj…" line is gone (replaces F28). The global focus outline lives in `@layer base`, so inputs' own focus style wins (it drew a second ring that looked like the field widening). Focused fields show a teal border thickened inward (1px inset ring) and no outer glow, so the box never changes size. Adam's call, 2026-12-09 |
| D165 | Progress reporting in the MVP | Customer sees progress from the start of the subscription: DataForSEO baseline at purchase and regular position checks (no customer work), plus "Połącz z Google" (Search Console) in onboarding with automatic verification through the plugin, history imported. Traffic = Search Console clicks. Shown in a new "Wyniki" tab under Przegląd; "Połącz z Google" both there and in Połączenia → Google. GA4 and an own plugin counter later. Plan in "Planned features" → "Progress reporting". Adam's call 2026-12-09 |
| D166 | How positions are measured (17a) | Adam's call 2026-12-09 ("weekly top 30"): every week a DataForSEO Standard-queue SERP check (task_post, then tasks_ready/task_get; $0.0006 per 10 results, charged at posting) of up to 30 phrases per site, depth 30, at the site's SERP location (city for local businesses): up to 10 money-page phrases by volume, then main phrases of published articles (oldest first), then upcoming topics. Position = best organic `rank_group` of the site's host (www ignored, other subdomains not counted); NULL = "poza top 30". Every 30 days (and at the start) a Labs `ranked_keywords` snapshot, 300 rows ($0.012 + $0.00012 a row). About $0.28 a month per site. The sweep (maintenance, every 10 min) queues the baseline as soon as a site with access exists; sites on an IP, localhost or .local/.test are skipped. Start of subscription = first `subscriptions.started_at`, else account creation. Prices and shapes read in the DataForSEO docs 2026-12-09 |
| D167 | Rank tracking switch in /admin | Adam 2026-12-09: rank tracking is switched on and off in `/admin` → Koszty ("Pomiar pozycji w Google"), stored in a new `app_settings` table (key `rank_tracking`, default off), not an env variable. Off stops new snapshots and checks; checks already posted are still collected. Off for now (DataForSEO balance about $0.60) |
| D168 | Search Console first, DataForSEO as a fallback | Adam 2026-12-09, after comparing what each source adds: with Search Console connected, DataForSEO mostly repeats it (phrases the site shows for, positions), and Search Console is free and more complete. So Wyniki is built on Search Console (17b; without it the page shows the DataForSEO start and monthly snapshot until "Połącz z Google" lands). DataForSEO is used only on sites without Search Console: the baseline snapshot at the start and one snapshot a month from the 25th (site time) for the monthly e-mail ("W Google:" section). Labs `ranked_keywords`, 100 rows, at most about $0.024 each. The weekly SERP checks of D166 are not scheduled (code kept for a possible local-position option). 17b: skip snapshots for sites with Search Console connected |
| D169 | Wyniki layout: direction A "Wykres" | Adam 2026-12-09, from the canvas (link under "Adam's brief for Wyniki"). With Google: 4 KPI tiles for the last week vs the week before (wyświetlenia, frazy, wejścia z Google, średnia pozycja, each with "przed startem"); the selected tile drives one weekly chart (grey before the start, accent from the start, dashed start line, hover tooltip, "Pokaż jako tabelę"), range 3/6/12/16 mies.; tabs Frazy / Strony / Nasze artykuły (last 28 days); "Blisko pierwszej strony" and "Od startu współpracy" side by side; "Jak liczymy". Without Google: "Połącz z Google" panel marked "Zalecane" with what the customer gains and a sample chart labelled "Przykład", then the monthly DataForSEO numbers and phrase table. Phone: tiles 2×2, lists instead of tables |
| D170 | Google scopes for "Połącz z Google" (17b) | Adam 2026-12-09: full set, so the app adds and verifies the property itself: `webmasters` (sites.add needs the full scope), `siteverification.verify_only`, plus `openid email` (which Google account is connected). Google starts collecting Search Console data only once someone adds the property (Search Console Help, "Add a website property"), so a site with no property has no history; adding it for the customer starts the clock. Verification: META method, token printed by the plugin in `<head>` (command `set_site_verification`). Testing publishing status: 100 test users, authorizations expire after 7 days; production needs sensitive-scope verification (about 10 business days, no CASA). Corrected by D176: the console marks none of these scopes as sensitive |
| D171 | One Google connection per site (17b) | Adam 2026-12-09: each site stores its own Google grant (refresh token encrypted with SITE_SECRET_KEYS) and property. Agency sites often sit in different Google accounts. Google returns a refresh token only on consent, so every connection asks with `prompt=consent` (a second site on the same Google account shows the consent screen again, prefilled with `login_hint`) |
| D172 | Search Console data kept weekly (17b) | Weeks Monday–Sunday in Google's dates (Pacific time). Per site and week: clicks, impressions, average position (weighted by impressions) and the number of phrases with impressions; per site: the last 28 days (and the 28 before) by phrase and by page as JSON lists, replaced on each sync. Import on connection: up to 16 months. Daily sync job refreshes the last weeks. Search Console calls are free; each is still logged in `api_calls` (provider `google`, cost 0) |
| D173 | Planner uses Search Console phrases near the first page (17c) | Adam 2026-12-09: the phrases at positions 11–20 in the last 28 days go to the keyword planner as a new input, so "Blisko pierwszej strony" can say we write for them. Often the page ranking for them is the customer's own page, which we don't edit, so the planner writes supporting articles that link to it. Search Console is free; the prompt grows a little |
| D174 | Wyniki tiles compare 28 days with the 28 before (17c) | Adam 2026-12-09: single weeks are noisy (a red arrow on a growing month hurts retention). The tiles and Przegląd numbers show the last 28 days against the 28 before, the same period as the tables and Search Console's default, refreshed with every sync; the chart keeps the week-by-week detail |
| D175 | Google status dot in the sidebar (17c) | Adam 2026-12-09: like WordPress. Green when connected, amber when it needs the customer (reconnect, verification failed), no dot when Google was never connected, so customers who chose not to connect aren't nagged. Grants in Testing status expire after 7 days, so breaks will happen |
| D176 | Google Analytics 4 for Pro (planned) | Adam 2026-12-09: per-article statistics in the panel from the customer's GA4 (views, users, engagement time, sources, key events), a Pro feature. Both parts: read an existing GA4 found by domain (the plugin reports the `G-…` ID on the page), and "Załóż GA4 za mnie" (the app creates the property, the plugin inserts the tag with Consent Mode, never next to an existing tag). Whether to turn GA4 on is the customer's choice. The console marks none of the current Google scopes (Search Console, Site Verification) as sensitive, so no OAuth verification was needed (corrects D170); check the GA4 scopes the same way before building. Plan under "Planned features" → "Google Analytics 4" |
| D177 | GA4 has its own Google token (L.1) | Adam 2026-12-09: "Dodaj Google Analytics" stores a separate grant in `ga_connections`, so GA4 may sit in another Google account than Search Console (agencies). Same OAuth client and routes; Search Console keeps working without it. Revoking ends Google's whole grant for an account, so a disconnect revokes only when no other live connection uses that account |
| D178 | The app finds the GA4 measurement ID on the page (L.1) | Adam 2026-12-09, instead of the plugin reporting it (D176): the app reads the public home page for `G-…` IDs. No plugin release, works on headless sites; IDs added through Google Tag Manager aren't visible, then the customer picks the property |
| D179 | GA4 analytics in every plan (supersedes the Pro-only part of D176) | Adam 2026-12-09: Analityka is in Starter and Pro, no Pro badge on the menu item. It should be detailed enough that a customer never needs to open Google Analytics. The menu item expands into subpages like Połączenia: Podsumowanie, Artykuły, Źródła ruchu, Czytelnicy, Zaangażowanie, Kontakt. Which parts are Pro is not decided yet; the mock-ups blur one panel per subpage with "Funkcja Pro" as a placeholder. GA4 costs us nothing (Data API free, no manual work). Code to change: `plans.analytics` true for Starter, the Pro lock in Połączenia → Google and on the article Statystyki box removed |
| D180 | Analityka: what GA4 can't give, bot cities, no Pro gating yet (L.2) | Adam 2026-12-10, after checking the Lifehouse property: GA4 sends `scroll` only at 90% (`percentScrolled` "90"), counts only outbound `click`s, has no next-page dimension, no per-user time distribution and no coordinates. So: "Do końca" = users with scroll 90%; "Wychodzą od razu" = non-engaged sessions; "Dokąd idą po artykule" = other pages viewed in sessions that started on the article (`landingPage` × `pagePath`, compatible); "Z okolicy" = share of the top region/city; the paragraph and time-bucket panels are dropped. Finer data from our plugin (scroll every 25%, internal clicks) later, with the phone/e-mail events. Cities: a list of known data-center/bot cities is hidden (Kashgar, Boardman, Prineville, …), the rest shown as GA4 gives it. Pro: nothing gated now; every panel has a key so gating later is configuration, decided after the testers |
| D181 | Analityka shows the whole site (step 18) | Adam 2026-12-10: Analityka is traffic, not our results, so a customer with existing GA4 data sees it from the first sync, not after our first article. Podsumowanie, Źródła ruchu, Czytelnicy, Zaangażowanie, Konwersje: whole site, with a "Cała strona / Nasze artykuły" switch once an article is published. Artykuły and the article page stay ours only. Supersedes the per-article-only scope of D176 for these subpages. Built 2026-12-10 (step 18): default after the first article is the whole site, remembered per browser; "Od startu" counts from our first article in both views |
| D182 | Brand colour: signal yellow (replaces the petrol teal of D65) | Brand yellow `#FFC72C` (energetic, fits "Podbij"), always with ink `#111827` text on it; yellow never carries text or thin lines on white (1.6:1). Yellow lives in the logo label, favicon, landing page and chart fills. In the panel, primary buttons, focus rings, tab underlines and chart lines go ink; the active menu item uses a grey ground, not soft yellow (it would look like a warning). Amber "needs you" notices shift toward orange so they stay apart from the brand. Considered on the colour canvas (https://claude.ai/artifact/TYpr5fsRiuLNnUUQG9HWK5): green with a yellow highlighter was picked first, then dropped the same day for yellow alone; lemon `#FFDD00` and marigold `#FFB300` rejected (Adam: lemon is too energetic, marigold looks like an adult-site colour; also lemon fades on white and marigold matches our amber); yellow with a green arrow rejected. Not built yet: tokens, logo, favicon, DESIGN.md and about 150 `accent` uses in 43 files. Adam's call, 2026-12-11 |
