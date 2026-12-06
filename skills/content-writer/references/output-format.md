# Output format

Return one JSON object, no prose, no markdown fences around it.

```json
{
  "status": "ok",
  "job_id": "job_123",
  "title": "Hydraulik w Poznaniu: kiedy wezwać fachowca, a kiedy poradzisz sobie sam?",
  "slug": "hydraulik-poznan-kiedy-wezwac",
  "meta_title": "Hydraulik w Poznaniu: kiedy go wezwać? | Hydro-Serwis",
  "meta_description": "Cieknący kran naprawisz sam, ale pękniętej rury już nie. Sprawdź, kiedy wezwać hydraulika w Poznaniu i ile kosztuje wizyta.",
  "excerpt": "Krótki opis do listy wpisów, 1 do 2 zdań.",
  "author_wp_user_id": 3,
  "author_reason": "Marek specjalizuje się w awariach instalacji wodnych.",
  "category": "Porady",
  "tags": ["hydraulik", "awaria", "Poznań"],
  "body_markdown": "**W skrócie:**\n\n- ...\n\n...",
  "image": {
    "pixabay_query": "plumber fixing pipe",
    "alt_text": "Hydraulik naprawia rurę pod zlewem"
  },
  "faq": [{"question": "Ile kosztuje hydraulik w Poznaniu?", "answer": "Wizyta zaczyna się od 150 zł. Do tego dochodzi koszt części i robocizny."}],
  "sources_cited": ["https://..."],
  "internal_links": ["https://..."],
  "fan_out_covered": ["hydraulik poznań cena"],
  "fan_out_dropped": [{"variant": "hydraulik warszawa", "reason": "poza obszarem działania"}],
  "experience_mode": "first-person",
  "verse_refs": [],
  "tk_flags": [],
  "requires_manual_approval": false,
  "word_count": 1430,
  "revision_note": null,
  "quality_score": "22/22",
  "self_review": [
    {"check": "tldr", "pass": true, "note": ""}
  ]
}
```

`status` is one of `ok`, `needs_review`, `rejected_duplicate` (then only
`status`, `job_id` and `duplicate_of` are required).

## Field rules

- `title`: contains the keyword (inflected form is fine), max about 65 characters if possible.
- `slug`: lowercase ASCII, no Polish diacritics (ą→a, ć→c, ę→e, ł→l, ń→n, ó→o, ś→s, ź→z, ż→z), hyphens, 3 to 6 words.
- `meta_title`: max 60 characters, keyword near the start.
- `meta_description`: 120 to 160 characters, keyword included, ends with a reason to click.
- `body_markdown`: starts with the TL;DR block (bold label in the site language, e.g. "**W skrócie:**", then 3 to 5 bullets). Do NOT repeat the title as an H1; WordPress renders the title. Headings start at `##`.
- `image.pixabay_query`: 2 to 4 concrete English words (Pixabay has more English-tagged photos). Prefer objects and scenes over faces. `alt_text` in the site language, describes the image.
- `word_count`: words in `body_markdown`.
- `tk_flags`: `{field_or_section, note}` for anything the customer must confirm.
- `faq`: 3 to 6 items copied from capsule H2s and their two-sentence answers, word for word.

## Self-review checks

Report every check in `self_review` with `check` set to the id below, and
set `quality_score` to `"<passed>/<total>"`. Report failures honestly: an honest
20/22 is more useful than a perfect score reached by inventing something.

| id | Passes when |
| --- | --- |
| `tldr` | TL;DR block at top with 3 to 5 bullets |
| `sources` | every statistic or external fact links to a URL from `research.sources` |
| `anchors` | every link anchor is 1 to 3 contextual words, none generic |
| `no_reference_list` | no list of sources at the end |
| `internal_links` | 3 to 5 internal links from `internal_link_targets` (fewer is OK if fewer exist; note it) |
| `business_facts` | every price, service and area matches the brief exactly or is `[TK]` |
| `experience` | first-person mode uses a real brief story; research-only mode has no experiential claims |
| `banned` | no `brand.banned_phrases`, no "never" words from `tone.say_dont_say`, no forbidden competitors, no regulated claims |
| `out_of_scope` | no section on an out-of-scope topic |
| `capsules` | 60 to 70% of H2s are questions, each answered completely in its first two sentences |
| `one_table` | exactly one table, or none with a note if nothing in the topic fits a grid |
| `money_page` | at least one link to a fitting page in `business.money_pages` (if any exist) |
| `faq` | 3 to 6 FAQ items, copied word for word from capsules |
| `three_kings` | keyword in title, first paragraph (first 100 words) and at least 2 H2s |
| `fan_out` | each cluster variant covered or in `fan_out_dropped` |
| `voice` | address form, person and sentence length match `tone` |
| `polish` | passes the checklist in `polish-writing.md` (Polish sites only) |
| `no_em_dash` | zero "—" characters |
| `length` | `word_count` within ±15% of `target_word_count` |
| `meta` | title, meta title, meta description and slug follow the field rules |
| `cta` | one CTA with `goal.cta_url` near the end |
| `presets` | every active preset rule followed (verse placeholders, no advice, etc.) |
| `material` | only when `material` is set (leave it out otherwise): the article follows the material's points, every `material.links` URL is linked exactly once, no fact goes beyond the material, sources and brief |
