# Kickoff prompt

Paste this as your first message to the coding agent, from the project folder.

---

Read CLAUDE.md, then PLAN.md in full, then skills/README.md and all three skills in skills/ (SKILL.md and
every file in references/ and scripts/). Don't write code yet.

First, reply with:
1. A short summary of the product in your own words, so I know you understood it.
2. Anything in the plan that is unclear, contradictory or missing, as questions.
3. Your proposal for the open decisions in CLAUDE.md (database schema, plugin
   protocol, auth library), with a recommendation for each.

After I answer, build milestone by milestone. Stop after each milestone,
tell me what to test and how, and wait for my go-ahead.

Milestones:

0. Setup: Next.js app, Postgres in Docker Compose for local dev, pg-boss worker
   as its own process, env handling, i18n (Polish), lint and test setup.
1. Data model, customer accounts, Polar billing in sandbox (one plan,
   webhooks update subscription status).
2. WordPress plugin (PHP) and connect flow: connect token, signed requests,
   site sync (users, posts, categories, tags), publish a test post with
   author, category, featured image, Yoast/Rank Math meta.
3. Onboarding: crawl the site, run site-brief-builder, review screen that
   highlights low-confidence fields and shows the questions, save the brief
   (customer edits always win), authors screen with expertise.
4. Keyword planning: DataForSEO calls (with the brief's country and language),
   keyword-planner skill in seeds and plan mode, checkPlan gate, keyword bank,
   content calendar the customer can reorder or skip.
5. Article pipeline: SERP research and source summaries (Haiku), content
   writer (Sonnet), lintArticle gate with one retry, fact check pass, Pixabay
   image, JSON-LD built from the article's faq, review queue, revisions,
   auto-publish after the approval window, sitemap/indexing check after
   publishing.
6. Presets: verse API (UBG from eBible.org in Postgres), placeholder filling,
   Bible credit line, forced manual approval for church sites.
7. Operations: admin dashboard (cost per customer, failed jobs), connection
   monitoring and alerts, monthly email to the customer.

Ground rules: check current official docs before every external API, never
guess request formats or prices, and ask when the plan doesn't decide something.
