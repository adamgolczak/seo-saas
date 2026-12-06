# Brief schema

The brief is one JSON object. Every leaf marked **(F)** is a *field object*:

```json
{ "value": <any>, "source": "site|customer|inferred|missing", "confidence": "high|medium|low", "evidence": "<url or short note, optional>" }
```

`value` is null when `source` is `missing`.

## Top level

| Key | Type | Notes |
| --- | --- | --- |
| `version` | number | Always `1` |
| `site_url` | string | |
| `language` | string | `pl`, `en`, ... |
| `search` | object | below. Load-bearing: wrong values silently give wrong keyword volumes |
| `business` | object | below |
| `location` | object | below |
| `audience` | object | below |
| `tone` | object | below |
| `topics` | object | below |
| `services` | object | below |
| `experience` | object | below |
| `brand` | object | below |
| `competitors` | object | below |
| `goal` | object | below |
| `authors` | array | below |
| `skipped_users` | array | WordPress users not used as authors, `{id, reason}` |
| `publishing` | object | below |
| `industry` | object | below |
| `guidelines` | string or null | Customer-only "what we want / don't want" for the whole site. The app adds it after your run, from the customer's settings. Never output this key. |
| `proposed_guidelines` | string or null | Your draft for `guidelines` (SKILL.md step 9), 1 to 3 sentences in the site language. Shown to the customer as a suggestion only |
| `site_findings` | array | technical problems noticed while crawling, `{finding, url}` (e.g. sitemap missing or returns HTML, no schema, no author pages) |
| `conflicts` | array | `{field, values: [...], note}` when the site contradicts itself |
| `questions` | array | `{field, question}`, max 7, in the site language |

## search
- `country` (F) string, ISO code, e.g. `PL`. Never default to `US`
- `language` (F) string, e.g. `pl`
- `location` (F) string or null: narrower target for local businesses, e.g. "Poznań"

The app maps these to DataForSEO location and language codes.

## business
- `name` (F) string
- `summary` (F) string: 2 to 4 specific sentences: what, for whom, where, what makes it different
- `founded` (F) string or null: only if stated
- `price_positioning` (F) `budget` | `mid` | `premium` | null
- `money_pages` (F) array of URLs: service, product, booking or contact pages that earn money. Articles link to them; internal linking is prioritised towards them
- `phone` (F) string or null
- `will_not_do` (F) array: jobs or offers the business refuses (feeds `topics.out_of_scope`)

## location
- `scope` (F) `local` | `regional` | `national` | `online`
- `areas` (F) array of strings: cities, districts, regions served
- `address` (F) string or null

## audience
- `primary` (F) string: who the customers are
- `knowledge_level` (F) string: what they already know, what not to over-explain
- `problems` (F) array: problems that bring them to the site
- `dislikes` (F) array: what this audience hates in content

## tone
- `style` (F) string: e.g. "rzeczowy, ciepły, bez żargonu"
- `address_form` (F) `formal` (Pan/Pani, Państwo) | `informal` ("ty") | `impersonal`
- `person` (F) `we` | `i` | `impersonal`: how the business speaks about itself
- `sentence_length` (F) `short` | `medium` | `long`
- `phrases_used` (F) array: phrases the business really uses
- `phrases_avoided` (F) array
- `sample_paragraph` (F) string: a real paragraph from the site the writer should match, copied verbatim
- `own_words` (F) array: real short lines from the site or the owner, verbatim. The writer echoes them
- `say_dont_say` (F) array of `{always, never}` pairs, e.g. `{"always": "fachowiec", "never": "specjalista z wieloletnim doświadczeniem"}`. The single highest-value voice field. Each pair is a real substitution: `always` replaces `never` in the same sentence with the same meaning. Only pairs the site itself shows (it uses one wording and clearly avoids the other) or the customer gave. Never infer a pair from beliefs or doctrine. If there are none, return an empty list and ask (the "never" question)

## topics
- `in_scope` (F) array, 8 to 15: questions or subjects people search for, in searchers' words. Never the business's page or programme names
- `out_of_scope` (F) array, 5 to 10
- `already_covered` (F) array: existing post titles or topics, and the site's service, programme or information subpages

## services
- `items` (F) array of `{name, description, price, includes}`; `price` exactly as stated, or null
- `edge_cases` (F) array: e.g. "nie dojeżdżamy poza 30 km od Poznania"
- `faq` (F) array of `{question, answer}`: only answers stated by the business

## experience
- `origin_story` (F) string or null
- `wins` (F) array: real results with numbers, as stated
- `stories` (F) array of `{title, text, topics}`: real situations only
- `opinions` (F) array: strong views the business holds, as stated
- `proof` (F) array: certifications, awards, memberships, years in business, team size. Only what is published or stated by the customer

## brand
- `banned_phrases` (F) array: starts with the default AI-cliché list below, plus customer additions
- `competitor_names_forbidden` (F) array
- `spellings` (F) array: e.g. "Hydro-Serwis (z myślnikiem)"
- `regulated_claims` (F) array: claims the writer must never make
- `formatting` (F) array: e.g. "ceny w zł brutto"

Default `banned_phrases` for Polish sites (source `inferred`, confidence `high`):
"w dzisiejszym dynamicznym świecie", "w dzisiejszych czasach", "warto zauważyć, że",
"nie da się ukryć, że", "kluczowe znaczenie", "kompleksowe rozwiązania",
"podsumowując", "na koniec dnia", "odkryj moc", "rewolucyjny", "przełomowy",
"gra zmieniająca zasady".

## competitors
- `direct` (F) array
- `notes` (F) string: topics competitors cover well, gaps nobody covers

## goal
- `primary_action` (F) `call` | `booking` | `form` | `purchase` | `visit` | `newsletter`
- `cta_url` (F) string: contact, booking or product page URL
- `cta_text` (F) string: short CTA in the site language
- `cta_outcome` (F) string: what happens after the click (e.g. "oddzwaniamy w ciągu 2 godzin"), used to make the CTA concrete

`cta_url`, `cta_text` and `cta_outcome` describe one action and must agree. When `existing_brief` has `cta_text` from the customer, pick the page that matches it (for example "w niedzielę" → the Sunday service page) and describe that page's outcome.

## authors
Array of:
```json
{
  "wp_user_id": 3,
  "name": "Anna Kowalska",
  "role": "właścicielka, technolog żywności",
  "expertise": { "value": ["pieczywo na zakwasie", "alergeny"], "source": "site", "confidence": "medium", "evidence": "https://.../o-nas" },
  "style_notes": { "value": "pisze krótko, z humorem", "source": "inferred", "confidence": "low" },
  "is_default": true
}
```

## publishing
- `approval` (F) `auto_after_days` | `always_manual`
- `auto_after_days` (F) number, default 3
- `default_category` (F) string or null

## industry
- `code` (F) string from `industry-presets.md`, e.g. `trades`, `church`, `general`
- `preset_flags` object, not shown to the customer: e.g. `{"verse_placeholders": true, "force_manual_approval": true, "bible_translation": "UBG"}`
- `preset_inputs` (F) object: anything the preset needs, e.g. `{"statement_of_faith": "...", "tradition": "evangelical", "charismatic": "true"}`. Every value is a string

## Minimal example (abridged)

```json
{
  "version": 1,
  "site_url": "https://piekarnia-zakwas.pl",
  "language": "pl",
  "search": {
    "country": {"value": "PL", "source": "inferred", "confidence": "high", "evidence": ".pl domain, Polish content, Poznań address"},
    "language": {"value": "pl", "source": "inferred", "confidence": "high"},
    "location": {"value": "Poznań", "source": "site", "confidence": "high", "evidence": "https://piekarnia-zakwas.pl/kontakt"}
  },
  "business": {
    "name": {"value": "Piekarnia Zakwas", "source": "site", "confidence": "high", "evidence": "https://piekarnia-zakwas.pl/"},
    "summary": {"value": "Rodzinna piekarnia rzemieślnicza w Poznaniu (Jeżyce). Pieczywo wyłącznie na naturalnym zakwasie, bez polepszaczy. Sprzedaż w sklepie i dostawy do kawiarni.", "source": "site", "confidence": "high", "evidence": "https://piekarnia-zakwas.pl/o-nas"},
    "founded": {"value": null, "source": "missing", "confidence": "low"}
  },
  "tone": {
    "address_form": {"value": "informal", "source": "site", "confidence": "medium", "evidence": "homepage: 'Wpadnij po świeży chleb'"}
  },
  "experience": {
    "wins": {"value": [], "source": "missing", "confidence": "low"}
  },
  "questions": [
    {"field": "experience.stories", "question": "Czy jest jakaś historia z piekarni, którą lubicie opowiadać klientom?"},
    {"field": "location.areas", "question": "Do jakich dzielnic lub miejscowości dowozicie pieczywo?"}
  ]
}
```
