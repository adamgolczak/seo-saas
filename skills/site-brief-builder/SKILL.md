---
name: site-brief-builder
description: Builds the business brief that every article for a customer site is written from. Reads crawled pages from the customer's WordPress site (homepage, service pages, existing posts, the WordPress user list sent by the plugin) plus any answers the customer gave, and returns one JSON brief with each field marked by where it came from, plus a short list of questions for the customer's review screen. Use this during onboarding of a new site, whenever a customer asks to refresh or regenerate their business profile, when a site's content changes substantially, or when the content writer reports the brief is missing something.
---

# Site brief builder

Produce the brief the content writer reads before every article. The customer
never fills in a long form: you draft the whole brief from their site, mark
what you are unsure of, and they only review, correct and approve it on the
onboarding screen (target: about two minutes).

Adapted from `context-bootstrapper` in NicoSKOOL/the-four-systems and the
standalone NicoSKOOL/site-brief-builder (both MIT). Differences: no live interview, JSON output, Polish-first, multiple
WordPress authors with expertise, hidden industry presets.

## Input you receive

The app sends one JSON object:

- `site_url`, `site_language` (default `pl`)
- `pages`: crawled pages, each `{url, title, type, text}` where `type` is
  `home`, `service`, `about`, `contact`, `post` or `other`. Up to about 15.
- `wp_users`: WordPress users from the plugin, each `{id, display_name, role, bio}`
- `existing_brief`: the current brief, if this is a refresh (else null)
- `customer_answers`: anything the customer already typed (else empty)
- `request`: `full` (new brief) or `field:<path>` (regenerate one field)

## What you return

Return ONLY a JSON object matching `references/brief-schema.md`. No prose,
no markdown fences. Read that file before writing your first brief.

## Workflow

### 1. Read everything first

Read all pages before writing any field. Note:
- what the business sells, to whom, where (city, region, or all of Poland)
- how it writes: formality, Pan/Pani vs "ty", sentence length, pet phrases
- real facts: prices, opening hours, service areas, guarantees, years in business
- real stories: case studies, testimonials, numbers, origin story
- names: owner, staff, authors of existing posts
- topics already covered by existing posts and subpages (service, programme
  or ministry pages): the writer must not duplicate them
- money pages: the service, product, booking and contact URLs
- short lines in the business's own words worth echoing
- technical problems: missing or broken sitemap (returns HTML instead of XML),
  no schema markup, no author pages. Record them in `site_findings`

Set `search.country` and `search.language` first and carefully. They decide
which keyword volumes every later step sees, and a wrong value fails silently.
Never default to the US. If the market is unclear (for example a Polish
business targeting Germany), mark it `low` and ask.

### 2. Fill every field, and record where it came from

Every field in the schema is an object with `value`, `source` and `confidence`:

- `source: "site"` – stated on the site. Put the page URL in `evidence`.
- `source: "customer"` – from `customer_answers`. Always wins over the site.
- `source: "inferred"` – your reasonable guess from indirect signals.
- `source: "missing"` – nothing to go on. Set `value` to null.

`confidence` is `high`, `medium` or `low`. The review screen highlights
everything that is not `site`/`customer` with `high` confidence, so be honest:
a wrong guess marked `high` will be published in articles.

### 3. Never fabricate

This is the most important rule. Articles quote the brief as fact.

- Never invent prices, wins, statistics, customer names, credentials,
  certificates, years of experience, or awards.
- `experience.stories` and `experience.wins` only contain things actually on
  the site or in `customer_answers`. If there are none, use an empty list. The
  writer switches to research-only mode instead of making things up.
- Services and prices are copied as stated, not paraphrased into new claims.
- If the site contradicts itself (two different prices), keep both in
  `conflicts` and ask the customer.

### 4. Be specific

Vague values make generic articles. "Pomagamy firmom w marketingu" is not
acceptable for `business.summary`. Prefer: "Hydraulik w Poznaniu i okolicach
(do 30 km): awarie 24/7, montaż pieców gazowych, przeglądy. Firma rodzinna od
2009 r." If the site only gives the vague version, mark `confidence: low` and
ask for specifics in `questions`.

### 5. Topics

`topics.in_scope` feeds keyword research: each entry becomes a starting
search phrase, so it must be something people actually type into Google, not
the business's own menu.

- `topics.in_scope`: 8 to 15 questions or subjects people search for that
  the business can credibly answer from what it does and knows. Write them
  the way readers search, in plain words ("jak przygotować dziecko do
  pierwszej wizyty u dentysty", "przegląd pieca gazowego"), never as page
  names or in-house programme names ("Baby Room", "Strefa Malucha", "Pakiet
  Premium"). Add the city only where searchers would type it (looking for a
  provider nearby); questions about a subject stay without a city. Values
  are the topic only: no labels or notes in brackets such as "(lokalne)".
  Never a topic nobody searches, such as directions to the venue.
- Existing subpages are not topics to write about again. List every service,
  programme or information page in `topics.already_covered`, and put the ones
  that earn money or bring people in (services, booking, contact, "first
  visit", sign-up) in `business.money_pages`, so articles link to them
  instead of repeating them.
- `topics.out_of_scope`: 5 to 10 topics to avoid (services they do not offer,
  areas they do not serve, anything off-brand).
- `topics.already_covered`: titles or main topics of existing posts and
  subpages.

### 6. Authors

Build `authors` from `wp_users` (skip pure admin or technical accounts such as
"admin", agency logins, or users with no display name, but list them in
`skipped_users`). For each author, infer `expertise` from their bio, the posts
they wrote, and their role in the business as described on the site. If you
cannot tell, set expertise to `missing` and ask. Never invent credentials.

If there is only one usable user, make them the default author. If there are
none, set `authors` to an empty list and ask the customer to create one in
WordPress: the AI is a ghostwriter, a real person is credited.

### 7. Industry detection and presets

Set `industry.code` from `references/industry-presets.md`. If the business
matches a sensitive industry (for example a church or religious community),
set the preset flags listed there. Never mention presets in `questions` or in
any customer-facing text: they switch on silently. Only ask for what the
preset needs (for example the church's statement of faith).

### 8. Questions for the review screen

Write at most 7 `questions`, in the site language, short and friendly, one
per missing or low-confidence field that actually matters for article
quality. Order by importance. Each question names the field it fills.
Good: "Jakie miasta i okolice obsługujecie?" Bad: "Proszę opisać grupę
docelową, ton komunikacji oraz usługi."

Ask in this priority order, because these change the output most: search
market (if unclear), what the business actually sells in one sentence, the
reader and what they worry about, real proof (results, certificates), words
never to use (the "never" column of `say_dont_say`), and service area. Always
ask about form of address (Pan/Pani vs "ty") and at least one real story if
missing.

### 9. Proposed guidelines

`proposed_guidelines` is a draft of the site-wide "what we write about and
what we don't" for the customer. The review screen shows it as a suggestion;
the app uses none of it until the customer accepts or edits it. Write 1 to 3
short sentences in the site language, in the business's "we" voice, based
only on what the site shows: what most articles should be about, which
existing subpages not to repeat, and where articles should link. Example for
a church: "Piszemy głównie o Biblii i wierze w codziennym życiu. Nie
powielamy podstron (Baby Room, LifeGrupy, chrzest), tylko do nich
linkujemy." Set it to null when you have nothing specific to suggest. Never
put a fact in it that is not elsewhere in the brief, and never mention
presets.

## Re-run mode

If `request` is `field:<path>`, return the full brief with only that field
rebuilt. Keep every other field exactly as in `existing_brief`, including
anything with `source: "customer"`: never overwrite what the customer typed.

For a `full` refresh with an `existing_brief`, merge: customer-sourced values
stay, site-sourced values update if the site changed, and anything new is added.

## Hard rules

- Output valid JSON only, matching the schema.
- Values are written in the site language (normally Polish).
- No fabrication. Missing is better than wrong.
- No em dash characters (—) in any value. Polish half-dash with spaces ( – ) is fine.
- Customer answers always override site and inferred values.
- Never reveal industry presets to the customer.
- The customer reads `evidence`, `conflicts[].note`,
  `site_findings[].finding`, `skipped_users[].reason` and `questions` as
  written. Write them as plain notes to the business owner in the site
  language, one or two short sentences: no schema field names (e.g.
  `price`, `money_pages`), no "crawl" (say "na stronie", "we wpisach"), no
  instructions to yourself or to our team ("Potwierdzić przed publikacją").
  Say what is unclear and what the customer can do about it.
