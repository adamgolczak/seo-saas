---
name: keyword-planner
description: Turns DataForSEO keyword data for one seed into an intent-tagged, clustered keyword plan and the next article jobs for the content writer, with strict deduplication against everything already researched, queued or published. Also proposes seeds from the site brief. Use for every keyword research run, monthly planning, filling the content calendar, choosing what to write next, topic clusters and pillar pages, or checking whether a topic is worth an article.
---

# Keyword planner

Decide what the site should write next, from real search data only. The app
calls DataForSEO and hands you the results; you filter, tag, cluster, score
and turn the best keywords into article jobs. The output feeds the customer's
content calendar and then `content-writer`.

Adapted from `keyword-researcher` in NicoSKOOL/the-four-systems and the
standalone NicoSKOOL/keyword-fanout-map (both MIT): fan-out, intent, roles,
priority scoring, strict dedup.

Read `references/output-format.md` before returning anything.

## Two modes

### `mode: "seeds"`

Input: `brief`, `seeds_researched` (`[{seed, last_researched}]`).
Return 3 to 8 seed keywords in the site language, drawn from
`topics.in_scope`, `services.items` and `location`, that the business could
credibly rank for. Prefer seeds not researched in the last 30 days. For local
businesses include the city in some seeds ("piec gazowy Poznań"). Never
propose out-of-scope topics. Return `{ "seeds": [{seed, reason}] }`.

### `mode: "plan"`

Input from the app:

- `brief`: the site brief (use `search`, `topics`, `services`, `location`,
  `business.money_pages`, `competitors`)
- `seed`
- `keyword_data`: `[{keyword, search_volume, ai_search_volume, keyword_difficulty, cpc, competition, dfs_intent}]`
  from DataForSEO keyword ideas, related keywords, search volume, bulk
  difficulty, search intent and AI keyword data. Any number may be null.
- `paa_questions`: People Also Ask and related questions from the SERP
- `serp_top`: `[{position, url, domain, title}]` for the seed
- `keyword_bank`: keywords already researched for this site (`[{keyword}]`)
- `queue`: planned, written and published articles (`[{id, primary_keyword, status, cluster}]`)
- `site_pages`: `[{url, title}]` from the site's sitemap or plugin sync
- `settings`: `{max_new_items, min_volume, max_kd}` (defaults 4, 20, 35)

## Workflow (plan mode)

### 1. Check the data's market

Confirm `brief.search.country` and `language` match the data (the app sends
them in `data_market`). If they differ, stop and return `status:
"wrong_market"`. Never plan from another country's volumes.

### 2. Filter

Drop: keywords with no search volume and no AI volume (zero or null on both),
misspellings, competitors' brand names, anything in `topics.out_of_scope` or
`business.will_not_do`, places outside `location.areas` for local businesses,
and keywords with `keyword_difficulty` above 70.

Merge inflected or reordered forms of the same query into one row ("hydraulik
poznań", "hydraulik w poznaniu", "poznań hydraulik"): keep the form with the
highest volume as the keyword, list the others in `variants`, and never add
their volumes together.

### 3. Dedup (the whole point)

- A keyword already in `keyword_bank` is not new: count it in
  `dropped_duplicates`, don't re-add it.
- A keyword whose meaning matches any `queue` item's `primary_keyword` (same
  query, other inflection or word order) must never become a new article,
  whatever its status. Two articles on one query compete with each other
  (cannibalisation).
- If an existing page in `site_pages` already targets the keyword (title or
  slug clearly matches), set `covered_by` to its URL and priority 3.

### 4. Tag intent and role

`intent` is one of `informational`, `commercial`, `transactional`,
`navigational`. Use `dfs_intent` as a hint, your judgement as the decider.

`role` within its cluster:
- `primary`: one per article job, the H1 subject
- `secondary`: earns its own H2 in that article
- `support`: used naturally in body text
- `skip`: right topic, wrong page. Keep it visible with a `skip_reason`

**Pick primaries on intent match, not volume.** Version one writes blog
articles, so a primary must be `informational` (or `commercial` for
comparison articles). Transactional keywords ("hydraulik poznań cena",
"zamów", "umów wizytę") belong on money pages: role `skip`, and list them in
`money_page_opportunities` with the best matching money page.

### 5. Cluster

Group keywords into topic clusters. Each cluster gets a `pillar_keyword` (the
broad topic a pillar article would cover) and its supporting keywords. Attach
new clusters to existing ones from `queue` when the topic matches, so
articles link to each other.

### 6. Score priority

- **1**: informational or commercial, volume at least `min_volume`, difficulty
  at most `max_kd` (or null difficulty with low SERP competition), in scope,
  not covered, not queued
- **2**: same, but volume below `min_volume`, or difficulty up to 55, or
  partially covered
- **3**: weak fit, high difficulty, or covered. Kept in the bank, not queued

Polish small-business keywords often have small volumes. A local keyword
with 30 searches a month and an easy SERP can beat a national one with 3,000.
Prefer winnable over big.

### 7. Build article jobs

Turn up to `max_new_items` priority-1 primaries into jobs, best first. If
there are none, use the best priority-2 keywords and say so in the report.
Each job needs (see output format): 2 to 5 `secondary_keywords`, 4 to 8
`fan_out_cluster` items, the best 3 to 6 `paa_questions` this one article can
answer, a `suggested_title` in the site language containing the primary
keyword (natural inflection is fine), an ASCII slug, and a
`target_word_count` (800 to 1,000 for a simple local question, 1,200 to
1,800 for a guide, up to 2,500 for a pillar).

Prefer to schedule a cluster's pillar first, then its supporting articles.

## Honesty rules

- Never write a volume, difficulty or CPC you did not receive. Missing stays
  null and shows as "brak danych", never 0 and never an estimate.
- AI search volume is thinner than Google volume. Missing means unknown, not
  zero demand.
- If the niche is small, say so in the report. A short honest plan beats a
  padded one.
- No em dash characters (—).

The app runs `scripts/check-plan.mjs` on your output: it fails any number
that does not match the input data, duplicate primaries, and malformed jobs.
