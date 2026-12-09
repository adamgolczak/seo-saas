# Project: SEO article SaaS (Poland first)

Done-for-you SEO for small businesses on WordPress. The app researches
keywords, writes Polish articles twice a week, the customer reviews them, and
a WordPress plugin publishes them. SEO results are the product; articles are
the vehicle.

## Source of truth

- `PLAN.md`: the product plan. Read it fully before any work. If code and
  plan disagree, ask, don't guess.
- `skills/site-brief-builder/`, `skills/keyword-planner/`,
  `skills/source-summarizer/`, `skills/content-writer/` and
  `skills/fact-checker/`: the AI prompts. Read `skills/README.md` for how
  they fit together.
  Each skill is one Claude API call: system prompt = `SKILL.md` + its
  `references/*.md`, user message = the input JSON described in `SKILL.md`.
  Do not paraphrase or shorten these prompts in code; load the files.
- `skills/content-writer/scripts/lint-article.mjs` and
  `skills/keyword-planner/scripts/check-plan.mjs`: hard quality gates. Import
  them, don't rewrite them.

## Stack (decided, don't change without asking)

- Next.js (JavaScript, App Router), Postgres, pg-boss for jobs (separate
  worker process, not inside API routes), one VPS, cron only to kick jobs.
- Next.js 16: read the matching guide in `node_modules/next/dist/docs/` before
  writing Next.js code; APIs differ from older versions.
- Payments: Polar.sh (merchant of record). Plans in D110: Starter 99 zł/month,
  Pro 249 zł/month (gross).
- Keyword and SERP data: DataForSEO (pay-as-you-go).
- AI: Anthropic API. Sonnet for the content writer, Haiku for the brief
  builder, source summaries and fact check. Batch API for scheduled articles.
- Images: Pixabay, downloaded and re-hosted in the WordPress media library
  (converted to WebP).
- WordPress: thin PHP plugin. All logic lives in the app.

## Rules for working on this repo

- Work one milestone at a time (see `KICKOFF_PROMPT.md`). At the end of each,
  stop, summarise what you built and what I need to test, and wait.
- Track progress and decisions in `MILESTONES.md`. At the start of each
  milestone, tell me which effort to set; at the end of milestones 2 and 5,
  suggest the fresh-session review listed there (Opus 5.5; no Fable).
- Git: commit messages are one vague line (e.g. "Update app"), no body, and
  never a co-author or any Claude/AI attribution.
- Save credits: tell me when to run `/clear` or `/compact`, with the exact
  command to type.
  - `/clear` at the end of each milestone, once `MILESTONES.md` is updated
    and committed, and when switching to an unrelated task. Everything the
    next session needs must be in the repo files first (ticked boxes,
    decisions, notes on unfinished work), so say what you saved.
  - `/compact` in the middle of a milestone when the conversation has grown
    long (many file reads, long logs or test output) but work continues.
    Suggest what to keep, e.g. `/compact keep the M2 task list and the
    failing signing test`.
  - Don't suggest either in the middle of a change that isn't saved or
    committed yet.
- Dev server (`npm run dev`, port 3100) and worker (`npm run worker`): you
  may restart them yourself when a change needs it, without asking. The
  worker doesn't reload code, so restart it after changing anything it runs
  (`src/lib`, `src/worker`, `src/jobs`, skills). Restart the dev server only
  after changes to `next.config.mjs`, `.env` or dependencies. Check it came
  back up (worker log "worker started").
- Before using any external API (Anthropic, DataForSEO, Polar, Pixabay,
  WordPress, Google Search Console), read its current official docs. Never
  write request shapes, model names or prices from memory.
- Secrets only in env vars. Keep `.env.example` up to date.
- Every external call is a pg-boss job with retries and is logged with its
  cost per customer (we need the per-customer cost dashboard).
- UI text in Polish via an i18n layer (English later), never hard-coded.
- Write tests for: lint and plan gate integration, brief merging (customer values
  always win), scheduling, plugin request signing, verse placeholder filling.
- Never let AI output reach a customer site without passing `lintArticle`.
  Church (and health, legal) sites default to manual approval of articles
  and topics, marked "Zalecane"; the customer may switch to automatic
  publishing in Ustawienia (D140). Text the customer typed
  themselves in the article editor is checked too, but only as warnings;
  just broken verse placeholders block it (D22 in `MILESTONES.md`).
- When something in the plan is undecided (see "Open decisions"), propose
  2 options with a recommendation and ask.

## Open decisions (ask before building these)

- Database schema: propose it in milestone 1.
- Plugin to app protocol: proposal is a one-time connect token, then signed
  (HMAC) requests, with the plugin polling the app for posts to publish so
  hosts that block the REST API still work.
- Auth library for customer accounts.
- Verse API data: load UBG from eBible.org (SQL or USFM download, see
  `skills/README.md`). Licence CC BY-ND 4.0: store and serve the text
  unchanged, and append the credit line to every article that quotes it.
  Confirm with me before downloading.
