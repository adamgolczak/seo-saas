# SEO Article SaaS – Product Plan

Planning notes for a subscription tool that researches keywords and writes, then publishes, SEO articles to WordPress sites. Status: planning stage, before development.

## Concept and market

- Done-for-you SEO for small businesses, with articles as the delivery method (SEO is the main focus, not the articles themselves): "pay and forget", with an optional monthly review.
- Launch market: Poland, in Polish. Build it multilingual from day one so English and nearby markets (e.g. Czech) can come later.
- Target customer: small business owners (not SEO specialists), starting with Adam's existing web clients.
- Competitors exist (e.g. Lemify, Textoo.pl, SEO Writing, Autoblogging.ai). Edge: done-for-you service, Polish quality, and an existing client base.
- Senuto is a pro analytics suite for agencies and in-house teams, not a direct competitor.

## Pricing

Decided 2026-12-06 (D110). Prices are gross (VAT included), so churches and
customers without VAT pay the number they see. Monthly, through Polar.

| | Starter | Pro |
| --- | --- | --- |
| Price a month | 99 zł | 249 zł |
| Sites | 1 | 1 included; each extra site +69 zł |
| Articles a month | 8 | 12 (each extra site: 8) |
| AI revisions a month | 8 | 16 (each extra site: 8) |
| Instant writing ("Napisz teraz", D109) | no | yes, counts toward the limit |
| Team members (D108) | owner only | up to 5 |
| Review link for authors (D108) | no | yes |

- Starter is "pay and forget": articles on schedule, everything in "Customer
  control" below. Pro sells speed, a team and more sites, not mainly volume:
  small local sites run out of worthwhile topics, and thin articles hurt SEO.
- Extra sites only on Pro, as add-ons to one subscription. Pro features
  apply to every site in the account.
- No agency plan: an agency takes Pro and adds sites. Members see every
  site in the account. If an agency needs clients limited to their own
  site, that becomes a Pro option later, not a new plan.
- Beta testers get complimentary Pro (D21), so we learn which Pro features
  are used before charging for them.
- Revisions are done by the AI at the customer's request. Extra revisions are paid (usage-based billing through Polar), later.
- Search Console reports and rank tracking are in the MVP (D165); other add-ons later, possibly in Pro.
- Rough cost per customer: about $1 a month (around 4 zł) for AI and keyword data on Starter, about $1.5 to 2 on Pro, plus Polar fees (about 7%).

## Tech stack

- App: Next.js (JavaScript).
- Database: Postgres.
- Job queue: pg-boss, inside Postgres, with retries.
- Hosting: a VPS with cron jobs. Move to AWS only if scale requires it.
- Payments: Polar.sh (merchant of record, so it handles tax). New accounts are on the Starter plan: 5% + 50¢ per transaction. Polish B2B clients get an EU reverse-charge invoice.
- Keyword and SERP data: DataForSEO (pay-as-you-go). Senuto was rejected as too pricey for now: its plan plus API add-on comes to roughly 230 zł a month or more.
- AI writing: Claude Sonnet recommended for Polish quality. Claude Haiku is the budget backup at about 10 times cheaper per token, though Sonnet is still only a few cents per article. Use the Batch API (50% off) for scheduled articles. Test both models on the same article before deciding.
- Images: Pixabay (images can be downloaded and re-hosted in the WordPress media library). Unsplash requires hotlinking and attribution. Pexels has paused new API keys. AI-generated images are a possible later add-on, for illustrations only.
- WordPress: a custom PHP plugin, kept thin, with the logic living in the app.

## Why a plugin rather than the REST API alone

- Easier setup: a single "connect" click, with no application passwords.
- Fewer breakages from hosts or security plugins that block the REST API.
- Can set Yoast and Rank Math SEO fields directly.
- Narrower permissions than an application password.
- Sends site context (existing posts and categories) to the app.
- Builds stickiness and makes future add-ons possible.

User experience split: in WordPress, the user only installs the plugin, clicks "connect" (authorisation), and sees a small stats widget on the dashboard. Everything else happens in the web app: onboarding, content calendar, reviewing and editing articles, settings, reports and billing.

## SEO features

The product's main value is SEO results. Articles are only the vehicle.

Version one:

1. Topic clusters: plan pillar pages plus supporting articles that link to each other, and prevent keyword cannibalisation (two articles competing for one phrase).
2. Search intent: match each keyword to the right format (guide, comparison, local service page).
3. Schema markup: the plugin adds Article, FAQ, author (Person) and LocalBusiness structured data automatically.
4. E-E-A-T: author bio pages, cited sources, and optional real input from the customer (photos, examples, quotes).
5. Indexing and technical health: confirm new posts are in the sitemap and get indexed, and flag slow or broken sites.

Also in version one:

- Categories and tags: the plugin reads existing categories and tags. The AI assigns each article a category matching its topic cluster, plus a few relevant tags. It only creates new categories when needed, and avoids tag bloat (many thin tag archive pages).
- Links to money pages: every article links to the customer's relevant service, product or contact pages, not just other articles.
- Meta generation: the AI writes the SEO title, meta description and a clean Polish slug (no diacritics) for each article.
- Image SEO: compress images to WebP, descriptive file names and alt text.

Later:

1. Rank tracking: moved to the MVP (D165).
2. Content refresh: update older articles that are losing rankings.
3. Local SEO: location pages and Google Business Profile tie-ins.
4. AI search visibility (GEO): structure articles so ChatGPT and Google AI Overviews cite them. Competitors already sell this.
5. Backlinks: off-page SEO is out of scope for now. Decide later whether to offer it.

## Article pipeline

1. Onboarding: the customer describes their business, location and audience. The plugin sends existing posts.
2. Keyword research: DataForSEO, Polish keywords, decent volume and low difficulty.
3. Topic planning: group keywords into article ideas and skip topics already covered.
4. Research: DataForSEO SERP API for the top-ranking pages. Fetch and summarise them (Haiku) into a research brief.
5. Outline and writing: Sonnet writes in the customer's tone.
6. Quality checks (see below).
7. Review queue: waits a few days for approval or revisions, then publishes automatically.

Later: pgvector embeddings for automatic internal linking between articles. Claude web search is an optional extra for fresh facts.

## AI onboarding

Once the plugin connects, the app reads the homepage, service pages and existing posts. Haiku then drafts a business profile. The customer reviews it, edits anything that's wrong, and approves. Target: about two minutes to set up.

What the profile needs (AI pre-fills, customer confirms):

1. Business basics: name, what they sell, main services or products.
2. Location: city or region served, or all of Poland (key for local keywords).
3. Target audience: who their customers are.
4. Tone of voice: formal or friendly, and formal or informal address in Polish.
5. Topics to avoid: competitors, sensitive subjects, services they don't offer.
6. Goal for articles: calls, bookings or shop sales, plus a link to their contact or product page.
7. Approval preference: auto-publish after a few days, or always wait for approval.

Authors: the AI is the ghostwriter, and a real person is credited as author. The plugin fetches the site's WordPress users. The customer creates author accounts if needed, then picks a default author during onboarding or assigns authors by topic. A named, real author builds trust and supports Google's emphasis on visible expertise.

Author expertise: an authors screen where each author gets a field of expertise (and optionally a writing style). The AI picks the best-matching author for each article automatically, and can match that author's style.

## Customer control (version one, included in the base plan)

For customers who want more say, without breaking "pay and forget" for
everyone else. All optional, all in Starter (decided 2026-12-01; Starter is 99 zł since D110):

- Own titles: the customer adds a title to the calendar (optional main
  keyword, notes, date). The AI builds the rest of the plan around it and
  keeps the title unchanged. Warn if it clashes with a planned or published article.
- Own sources: per article, URLs or pasted text (up to 10). Default: the
  customer's sources first, research fills the gaps. Option: "only my
  sources", with no outside research.
- Guidelines: an optional free-text "what we want / don't want" field for the
  whole site, filled only by the customer, which every plan and article
  follows. Plus optional notes on each article.
- Topic approval: on church, health and legal sites, AI-suggested topics
  wait for approval before they are written by default (recommended, the
  customer may turn it off, D140). Other customers can turn this on in
  settings.
- Article editor: a full edit form in the app (title, body, SEO fields,
  slug, category, tags, author, featured image, FAQ), before and after
  publishing, so customers never need to log in to WordPress. Their own edits
  don't use up revisions. Edits made in WordPress anyway are imported back,
  never overwritten.
- Replanning: any future article not yet being written can be retitled,
  swapped, moved or skipped. Planning never overwrites what the customer set.
- Free accounts: an admin switch marks an account as complimentary (e.g. a
  test client), bypassing Polar, with costs still tracked.

## Collaboration (planned, after the beta, Pro)

Details and open points in `MILESTONES.md`, "Planned features" (D108).

- Team members: the account owner invites people by e-mail. Members do
  everything in the app except billing, inviting and deleting the account.
- Review link for authors: the customer sends the article's credited author
  (often the person whose name is on it, e.g. a pastor) a private link. The
  author reads the article without an account, leaves comments, and, if
  the customer allows it for that author, approves it.

## Instant writing (Pro; first article for everyone)

Scheduled articles are written through the Batch API: half price, but it can
take hours. "Napisz teraz" writes a topic right away with the regular API
(ready in about 5 to 10 minutes) and counts toward the monthly article limit.
A Pro feature; Starter customers keep the schedule (D109, D110). Every new
customer's first article after onboarding is written this way too, whatever
the plan, so the first result arrives the same day (D125). Built 2026-12-07
(D127).

## Operations

- Content calendar: customers see upcoming article topics and dates, and can swap or skip them.
- Connection monitoring: alert the customer (and Adam) if the plugin disconnects or publishing fails.
- Admin dashboard for Adam: AI and data costs per customer, failed jobs, and churn signals.
- Cancellation: published articles stay on the customer's site. Decide what happens to the plugin and schema afterwards.
- Multilingual sites: support WPML or Polylang later, for customers publishing in several languages.

## Quality checks (decided)

- Duplicate check against existing posts.
- Basic SEO rules: keyword in the title and headings, length, meta description, alt text, working links.
- Fact check: a cheap second pass with Haiku. Include it.
- Banned phrases: a default list of AI clichés, plus customer additions such as competitors.
- Polish grammar: LanguageTool, self-hosted on the VPS.
- Strictness: block publishing on serious failures (duplicates, factual red flags). Only flag minor issues, and publish anyway.

Hidden industry presets: plans stay universal, with no church-specific plans. When onboarding detects a sensitive industry, such as a church, extra checks switch on automatically:

- An industry meta prompt (e.g. stay in line with the church's statement of faith).
- Verse checking against an in-house, lightweight Bible verse API: public-domain texts stored in Postgres. Every quoted reference is looked up and compared word for word, never quoted from the AI's memory.
- Approval before publishing on by default and marked as recommended; the
  customer may switch to automatic publishing (D140).
- Candidate texts: Uwspółcześniona Biblia Gdańska (UBG, © 2018 Fundacja Wrota Nadziei, CC BY-ND 4.0, free download from eBible.org), Biblia Gdańska (1632, public domain), World English Bible (public domain), King James Version (public domain except in the UK). Biblia Warszawska is copyrighted (Towarzystwo Biblijne w Polsce), so it's excluded unless licensed. Verify all terms before launch.
- Optional later: niche landing pages (e.g. churches) with the same universal plans.

Decision: the main text is the Uwspółcześniona Biblia Gdańska (UBG). It is downloaded once from eBible.org (SQL or USFM) and stored in our own Postgres, then served through our own lightweight verse API, fully hidden, with no UI or add-on. No third-party Bible API, so no per-request costs to absorb in plan prices. Licence: CC BY-ND 4.0, © 2018 Fundacja Wrota Nadziei. The text must stay unchanged (words and punctuation), and every article that quotes it gets a credit line, added automatically by the app: "Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei (wrotanadziei.org), licencja CC BY-ND 4.0, źródło: eBible.org."

Bible translation decisions:

- Polish (launch market): UBG as the main text. EIB (Zaremba, "Stare i Nowe Przymierze") and Biblia Warszawska are copyrighted (all rights reserved), so they're out. The "bring your own licence" idea for churches was dropped.
- English (later): free options are the Berean Standard Bible (dedicated to the public domain), the World English Bible (public domain), and the ASV 1901 (public domain, but old-fashioned). The KJV is public domain except in the UK. Concern: evangelical clients may dislike niche or archaic translations.
- To verify: NIV and ESV quotation policies (believed to allow up to about 500 verses with credit, without permission). If so, short quotes in articles may be fine. Storing the full text for verse checking would still need a licence.

## Search Console reporting

- The customer connects Google once. The app reads clicks, impressions and queries through the free Search Console API.
- In the MVP (D165): baseline at purchase from DataForSEO, then "Połącz z Google" in onboarding with verification through the plugin.
- Simple monthly report in Polish.
- Feed the data back into planning, for example by targeting phrases that rank on page two.

## Version one (MVP)

1. Accounts and billing (Polar; Starter 99 zł and Pro 249 zł, see D110).
2. WordPress plugin: connect and publish.
3. Onboarding.
4. Article pipeline: DataForSEO keywords and SERP research, Sonnet writing, Pixabay images, twice a week.
5. Basic quality checks: duplicates, SEO rules, fact check.
6. Simple review screen with included revisions.

Also in version one: the SEO features listed above under "Version one" (topic clusters, search intent, schema, E-E-A-T, indexing and technical health).

## Later (don't forget)

- Paid extra revisions: wait to see whether customers use up the included ones.
- pgvector internal linking: more useful once there are more articles.
- LanguageTool: add if real Polish errors show up.
- Extra plans and add-ons (SEO audits, image optimisation, traffic reports in the dashboard, AI images).

Mobile app (later): approve or request changes from a push notification. Step one: make the Next.js app an installable PWA with push notifications. Step two, if needed: a native app with React Native and Expo, staying in JavaScript.

## To-do: GDPR and legal

- Privacy policy, terms of service, and a data processing agreement for clients.
- List sub-processors: Polar, Anthropic, DataForSEO, Pixabay if relevant, and the VPS host.
- Have a Polish lawyer review before launch.
