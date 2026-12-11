# Cost per customer

What one customer costs us, step by step: which external services each part
of the pipeline calls, and how much. Prices were checked on the official
pages on 2026-12-10. "Measured" figures are averages from `api_calls`,
2026-12-02 to 2026-12-10 (3 test customers, 5 articles, $3.10 in total), so
treat them as early numbers, not a forecast.

Exchange rate used: 1 USD = 4.0965 zł (NBP, 2026-12-10, `fx_rates`).

## How costs are tracked

- Every external call goes through `withApiCall()` (`src/lib/costs.js`) and
  gets one row in `api_calls`, with the customer, site, article or plan run
  it belongs to. A retry is a new row.
- Anthropic calls are priced from token counts × `price_book` (the newest
  row valid on the call's date). DataForSEO calls use the `cost` that
  DataForSEO itself reports in each answer. Free calls are logged at $0.
- A price change is a new `price_book` row with a new `valid_from`; older
  calls keep their old price. `priceApiCall(id)` recomputes one row.
- `/admin` shows costs per customer.

## Price list (official pages, 2026-12-10)

| Service | What we use | Price |
| --- | --- | --- |
| Anthropic, Haiku 5.5 | brief, seeds, planner, source summary, fact check | $0.10 in / $0.50 out per MTok; cache write (5 min) $0.125, cache read $0.01. Prompts over 100K tokens: **$0.50 / $2.50** for the whole request |
| Anthropic, Haiku 5.5 Batch | (not used yet) | $0.05 / $0.25 per MTok |
| Anthropic, Sonnet 5.5 | content writer, lint fixes, revisions, planner retry | $2 in / $10 out per MTok; cache write $2.50, cache read $0.10. No long-prompt surcharge |
| Anthropic, Sonnet 5.5 Batch | scheduled articles and their fixes | $1 / $5 per MTok |
| DataForSEO Labs (live) | `keyword_ideas`, `keyword_suggestions`, `ranked_keywords` | $0.012 per task + $0.00012 per returned row (general Labs rate; these endpoints aren't in the exceptions list) |
| DataForSEO SERP, live | Google organic, `live/advanced` | $0.002 per SERP (top 10) |
| DataForSEO SERP, Standard queue | `task_post` (rank checks, not scheduled) | $0.0006 per SERP; fetching the result is free |
| Polar (merchant of record) | subscriptions | Starter plan: 5% + 50¢ per payment, **+1.5% for cards issued outside the US** (all Polish cards), on the amount including VAT. Refunds don't return the fee; disputes $15 each |
| Google Search Console, GA4 | positions, traffic | free |
| Pixabay | article images | free (100 requests a minute; results must be cached for 24 h, no hotlinking) |
| Resend | e-mail | free up to 3,000 a month **and 100 a day**; then Pro $20/month for 50,000 |
| WordPress plugin, page fetches, NBP rates | publishing, crawling, FX | free (our own requests) |

Sources: platform.claude.com/docs/en/about-claude/pricing,
dataforseo.com/pricing (Labs and Google Organic SERP pages),
polar.sh/docs/merchant-of-record/fees, resend.com/pricing,
pixabay.com/api/docs.

Account minimums (prepaid, not per customer): Anthropic $5 credit,
DataForSEO $50 top-up (does not expire).

## The pipeline, step by step

### 1. Onboarding (once per site)

| Step | Service | Measured |
| --- | --- | --- |
| Crawl the site | own requests | $0 |
| Site brief (`site-brief-builder`) | Haiku, ~27K in / ~16K out | **$0.011** per run |
| Rank baseline (`ranked_keywords`) | DataForSEO Labs | ~$0.012–0.024 |
| Search Console / GA4 connect | Google | $0 |

"Odczytaj stronę ponownie" runs the brief again: $0.011 each time.

### 2. Planning (keeps the calendar full)

| Step | Service | Measured |
| --- | --- | --- |
| Topic areas (seeds) | Haiku, ~13K in / ~1.3K out | **$0.002** per run |
| Plan run for one seed | DataForSEO keyword ideas or suggestions (~$0.014–0.024) + SERPs ($0.002 each) + Haiku planner (~$0.008) | **$0.059** average (up to $0.16) |
| Planner retry when `check-plan` fails | Sonnet | ~$0.11 per retry (seen once) |
| Run that finds nothing fitting (`no_fit`) | same data calls | ~$0.04 |
| Customer's own title | DataForSEO + Haiku | ~$0.024 |
| "Artykuł z Twoich materiałów" | Haiku + 3 DataForSEO lookups | ~$0.08 (estimate) |

One plan run puts up to 2 topics in the calendar (`topicsPerSeed`), so
planning costs about **$0.03 per article**.

Caps in `src/lib/limits.js` (per site): 2 plan runs a day / 8 per 30 days,
4 empty runs a day / 12 per 30 days, 1 seeds run a day, 10 own titles a day,
5 material suggestions a day. At the caps, one site can spend about $0.95 a
month on planning.

### 3. Writing one article

| Step | Service | Measured |
| --- | --- | --- |
| SERP for the keyword | DataForSEO live, reused for 30 days | $0–0.002 |
| Source summary (`source-summarizer`) | Haiku, ~27K in / ~7.5K out | **$0.006** |
| First draft, scheduled | Sonnet **Batch**, ~17K in / ~23.5K out | **$0.113** |
| First draft, "Napisz teraz" (Pro) | Sonnet direct | **$0.298** |
| Each lint fix | Sonnet Batch $0.052, direct $0.141 | per fix |
| Fact check (after each version) | Haiku, ~19K in / ~18K out | **$0.011** each |
| Image | Pixabay | $0 |
| Publishing | WordPress plugin | $0 |

| Article | Clean (no fixes) | Measured so far |
| --- | --- | --- |
| Scheduled (Batch) | **$0.13** | $0.22–0.29 (2 fixes each) |
| "Napisz teraz" (direct) | **$0.32** | $0.44–0.77 (2 fixes each) |

**All 5 articles so far needed two lint fixes.** That roughly doubles the
cost of an article. Getting first drafts to pass `lintArticle` is the
biggest cost lever we have.

### 4. Revision ("Popraw", per customer request)

One direct Sonnet call (~$0.12 estimated), then the same gates: fact check
$0.011, a fix if lint fails (~$0.14). **About $0.13–0.27**. No revision
has run against the real API yet.

### 5. Monitoring (monthly)

| Step | Service | Cost |
| --- | --- | --- |
| Monthly rank snapshot (from the 25th) | DataForSEO Labs `ranked_keywords` | ≤ $0.024 |
| Search Console, GA4 reports | Google | $0 |
| Weekly SERP rank check | DataForSEO Standard queue | not scheduled (D168) |
| Monthly summary and other e-mails | Resend | $0 on the free tier |

## Per customer per month

Assumptions: articles at the measured rate (2 fixes each) vs. clean; a
typical customer asks for a quarter of their revisions; the worst case is
every cap and every revision used.

| | Starter (8 articles) | Pro (12 articles, 1 site) |
| --- | --- | --- |
| Planning | $0.28 | $0.40 |
| Articles, measured / clean | $2.04 / $1.06 | $3.06 / $1.58 |
| Revisions, typical (2 / 4) | $0.26 | $0.52 |
| Monitoring + brief refresh | $0.03 | $0.03 |
| **AI and data, typical (measured / clean)** | **$2.61 / $1.63** | **$4.01 / $2.53** |
| AI and data, worst case | ~$5.20 | ~$12.50 (all "Napisz teraz", 16 revisions) |

Each extra Pro site adds 8 articles and 8 revisions: about $2.60 typical.

### Against the price

| | Starter | Pro |
| --- | --- | --- |
| Price (gross) | 99 zł = $24.17 | 249 zł = $60.78 |
| VAT 23% (B2C) | −$4.52 | −$11.36 |
| Polar: 6.5% of gross + 50¢ | −$2.07 | −$4.45 |
| AI and data, typical (measured) | −$2.61 | −$4.01 |
| **Left per month** | **$14.97 (≈ 61 zł)** | **$40.96 (≈ 168 zł)** |
| Left, worst case | ~$12.40 (≈ 51 zł) | ~$32.50 (≈ 133 zł) |

The extra Pro site (+69 zł = $16.84 gross) leaves about $10 after VAT
(−$3.15), Polar (−$1.09; no second 50¢, same payment) and AI (−$2.60).

Not included: the VPS, Stripe payout fees passed on by Polar, Resend Pro
once we pass 100 e-mails a day across all customers, and time spent by hand.

## Things to watch

- **Lint fixes.** At 2 fixes per article, a Starter customer costs about
  $1 a month more than planned. `PLAN.md` still says "about $1 a month" for
  Starter; the measured figure is about $2.60.
- **Haiku prompts over 100K tokens** cost 5× for the whole request
  (`:long` rows in `price_book`). Source summaries and briefs are around
  27K today; a site with very long source pages could cross the line.
- **"Napisz teraz"** skips the Batch discount: about 2.4× a scheduled
  article.
- **Resend's 100 e-mails a day** applies to all customers together, not
  per customer. We'll hit it long before the 3,000 a month.
- **Failed calls are free.** Rejected Anthropic calls (for example the 401s
  on 2026-12-10) cost nothing, but retries of a call that did run are
  charged again.

## Keeping this file current

- When a provider changes prices: add a `price_book` row (with
  `source_url`) and update the price list above.
- Re-measure from `api_calls` (`group by purpose, model_served`) once there
  are real customers, and replace the "measured" figures.
