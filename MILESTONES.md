# Milestones

Build tracker for `KICKOFF_PROMPT.md`. One milestone at a time: at the end of
each, the agent stops, summarises what was built and what to test, and waits
for the go-ahead. Tick boxes as work lands; record decisions in the
"Decisions" table so they don't get re-asked.

Status: `todo` · `in progress` · `waiting for test` · `done`

| # | Milestone | Status | Build effort | Claude API models the app needs |
| --- | --- | --- | --- | --- |
| 0 | Setup | todo | high | none |
| 1 | Data model, accounts, Polar billing | todo | high | none |
| 2 | WordPress plugin and connect flow | todo | xhigh | none |
| 3 | Onboarding (site brief) | todo | high | Haiku 5.5 |
| 4 | Keyword planning and calendar | todo | high | Haiku 5.5 or Sonnet 5.5 (decision D6) |
| 5 | Article pipeline | todo | xhigh | Sonnet 5.5 (writer), Haiku 5.5 (summaries, fact check), Batch API |
| 6 | Presets (verses, church) | todo | high | none new |
| 7 | Operations | todo | high | none new |

## Coding agent: model and effort

- Build on Claude Opus 5.5. Fable 5.2 costs about twice as much and gains
  little here: most open questions are product decisions, and the stack is
  standard.
- Set effort with `/effort` before each milestone, as in the table above.
  Use medium for small fixes, copy changes and renames.
- At the end of milestones 2 and 5, the agent suggests a review of that
  milestone's design and code with Fable 5.2 (or `/code-review`). These are
  where bugs cost the most: security in the plugin protocol, and AI output
  reaching customer sites in the article pipeline.

Model IDs and prices must be re-checked in the official Anthropic docs at the
start of milestones 3 and 5 (rule in `CLAUDE.md`). As of the last check:
`claude-haiku-5-5` ($0.10 / $0.50 per MTok in/out, prompts up to 100K tokens),
`claude-sonnet-5-5` ($2 / $10 per MTok); Batch API at 50% off.

---

## 0. Setup

- [ ] `git init`, `.gitignore`
- [ ] Next.js app (JavaScript, App Router)
- [ ] Postgres in Docker Compose for local dev
- [ ] pg-boss worker as its own process (`npm run worker`), not inside API routes
- [ ] Env handling: validated config module, `.env.example`
- [ ] i18n layer with Polish messages (no hard-coded UI text)
- [ ] ESLint, Prettier, test runner
- [ ] Skills loader: reads `SKILL.md` + `references/*.md` from disk, no paraphrasing
- [ ] `lintArticle` and `checkPlan` imported from `skills/`, with a smoke test each

**You test:** `docker compose up`, `npm run dev` shows a Polish placeholder
page, `npm run worker` starts and logs a test job, `npm test` passes.

## 1. Data model, accounts, Polar billing

Needs: D1 (email), D2 (DB library), D13 (auth library), D14 (schema approved).

- [ ] Migrations for the full schema (accounts, users, subscriptions, sites,
      briefs, keyword bank, jobs, articles, outbox, `api_calls` cost ledger, verses)
- [ ] Auth: sign up, log in, log out, password reset or magic link
- [ ] Admin role for Adam
- [ ] Polar sandbox: one product at 100 zł/month (check PLN support in docs), checkout
- [ ] Polar webhooks: verified signature, idempotent, update subscription status
- [ ] Access gate: features need an active subscription
- [ ] Cost logging helper used by every external call (`api_calls`)

**You test:** create an account, pay in the Polar sandbox, see status turn
active; cancel in sandbox, see it update; replay a webhook, nothing duplicates.

## 2. WordPress plugin and connect flow

Needs: D3 (distribution), D4 (schema output with Yoast/Rank Math), D5
(cancellation), D15 (protocol approved).

- [ ] Thin PHP plugin: settings page with "Połącz" button, dashboard widget
- [ ] Connect flow: redirect to app, one-time code (10 min), server-to-server exchange for site ID + secret
- [ ] HMAC-SHA256 request signing both ways, timestamp window, nonce replay protection
- [ ] Plugin polling via WP-Cron, plus app wake-up (`wp-cron.php` hit, signed ping)
- [ ] Site sync: users, posts, categories, tags
- [ ] Publish a test post: author, category, tags, featured image (WebP), Yoast/Rank Math meta, JSON-LD
- [ ] Disconnect / reconnect
- [ ] Tests: request signing (valid, tampered body, old timestamp, replayed nonce)
- [ ] Suggest a Fable 5.2 review: connect flow, HMAC signing, nonce replay
      protection, polling, handling of sites that stop checking in

**You test:** install the zip on a test WordPress (with Yoast, then Rank
Math), connect, see synced data in the app, publish the test post and check
it in WordPress and in Google's Rich Results Test.

## 3. Onboarding

Needs: Anthropic docs check (Haiku 5.5).

- [ ] Crawl homepage, service, about, contact pages and posts (up to ~15)
- [ ] `site-brief-builder` job (Haiku), cost logged
- [ ] Review screen: highlights low-confidence and inferred fields, shows the questions
- [ ] Save brief as a new version; customer edits set `source: "customer"`
- [ ] Deterministic merge after every AI run: customer values always win
- [ ] Regenerate one field (`field:<path>`)
- [ ] Authors screen: expertise, style notes, default author
- [ ] Tests: brief merging (customer values always win)

**You test:** onboard 2 or 3 of your client sites, check the brief is
accurate, edit fields, regenerate, confirm your edits survive.

## 4. Keyword planning

Needs: D6 (planner model), D9 (cadence), D11 (`data_market` input),
DataForSEO docs check.

- [ ] Map `brief.search` to DataForSEO location and language codes
- [ ] DataForSEO jobs: keyword ideas, related keywords, search volume,
      difficulty, intent, AI keyword data, SERP + People Also Ask
- [ ] `keyword-planner` seeds mode, then plan mode per seed
- [ ] `checkPlan` gate (fail: one retry with failures appended, then flag)
- [ ] Keyword bank with dedup on `queryKey`
- [ ] Content calendar: reorder, skip, swap; kept ~4 weeks ahead
- [ ] Tests: plan gate integration, scheduling

**You test:** run planning on a real site, check the keywords make sense for
the business and location, reorder and skip calendar items.

## 5. Article pipeline

Needs: D7 (new prompts for summaries and fact check), D8 (revisions), D10
(indexing check), Anthropic (incl. Batch API), Pixabay docs check.

- [ ] SERP research and page fetching
- [ ] Source summaries (Haiku) into the research pack
- [ ] `content-writer` (Sonnet), via Batch API for scheduled articles
- [ ] `lintArticle` gate: one retry with failures appended, then `needs_review`
- [ ] Fact-check pass (Haiku); red flags block publishing
- [ ] Pixabay image: download, convert to WebP, descriptive file name and alt text
- [ ] JSON-LD built from the article's `faq` (Article, FAQPage, Person)
- [ ] Review queue: approve, request revision (quota), edit
- [ ] Auto-publish after the approval window; manual-only sites never auto-publish
- [ ] Sitemap / indexing check after publishing
- [ ] Tests: lint gate integration
- [ ] Suggest a Fable 5.2 review: article state machine (approval window,
      lint retry, Batch API delays, revisions, auto-publish)

**You test:** generate articles for a test site, read them for Polish
quality, request a revision, let one auto-publish, check the post, image and
schema in WordPress.

## 6. Presets

Needs: D12 (book abbreviation table), your OK before downloading UBG.

- [ ] Download UBG from eBible.org (after confirmation), load into Postgres unchanged
- [ ] Internal verse API: OSIS reference → exact text + Polish reference
- [ ] Fill `{{verse:…}}` and `{{ref:…}}` placeholders
- [ ] Append the Bible credit line to every article that quotes UBG
- [ ] Forced manual approval for church (and health, legal) sites
- [ ] Tests: verse placeholder filling, credit line, manual approval

**You test:** onboard a church site, check the preset switches on silently,
generate an article, compare every verse with the UBG text.

## 7. Operations

- [ ] Admin dashboard: cost per customer, failed jobs, churn signals
- [ ] Connection monitoring: no check-in for N hours → incident + alerts
- [ ] Publishing failure alerts (customer and Adam)
- [ ] Monthly email to the customer (Polish)

**You test:** disconnect a test site and get the alert, check the cost
numbers against the Anthropic and DataForSEO consoles, receive the monthly email.

---

## Decisions

| ID | Question | Recommendation | Decision |
| --- | --- | --- | --- |
| D1 | Email service | Resend or Postmark | open |
| D2 | DB access library | Drizzle | open |
| D3 | Plugin distribution | Self-hosted zip, updates from the app; WordPress.org later | open |
| D4 | Schema with Yoast / Rank Math | Add our schema into their graph; output our own only without them | open |
| D5 | After cancellation | Schema in post meta, plugin keeps outputting it in a free "keep" mode | open |
| D6 | Keyword planner model | Haiku, Sonnet fallback if `checkPlan` fails | open |
| D7 | Prompts for source summaries and fact check | New skills in `skills/`, reviewed by you; red flag = unsupported claim or number contradicting its source | open |
| D8 | Included revisions | Number, per month or per article | open |
| D9 | Publishing days and time | Fixed or per customer | open |
| D10 | Indexing check | Sitemap + URL check in M5; Search Console later | open |
| D11 | `data_market` in planner input | App adds it; prompt unchanged | open |
| D12 | OSIS → Polish book abbreviations | From eBible data, rest by hand | open |
| D13 | Auth library | Better Auth | open |
| D14 | Database schema | As proposed in the kickoff reply | open |
| D15 | Plugin protocol | Poll + wake-up nudge, HMAC signing | open |
