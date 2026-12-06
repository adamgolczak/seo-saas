# Output format

Return one JSON object, no prose, no markdown fences around it.

```json
{
  "serp_notes": "Searchers want a clear yes/no on whether a permit is needed, then the steps. Most top pages cover ...",
  "sources": [
    {
      "page_id": "p3",
      "url": "https://www.gov.pl/web/...",
      "title": "Zgłoszenie budowy – krok po kroku",
      "publication": "Ministerstwo Rozwoju i Technologii",
      "year": 2025,
      "rank": 1,
      "summary": "Oficjalny opis procedury zgłoszenia budowy. Wyjaśnia, kiedy wystarczy zgłoszenie, a kiedy potrzebne jest pozwolenie, oraz ile urząd ma czasu na sprzeciw.",
      "key_facts": [
        {
          "fact": "Urząd ma 21 dni na wniesienie sprzeciwu od dnia doręczenia zgłoszenia.",
          "quote": "Organ ma 21 dni na wniesienie sprzeciwu od dnia doręczenia zgłoszenia"
        }
      ]
    }
  ],
  "rejected": [
    {"page_id": "p1", "url": "https://firma-konkurencyjna.pl/uslugi", "reason": "competitor", "note": "Strona usług firmy budowlanej z tego samego miasta."}
  ]
}
```

## Field rules

- `serp_notes`: English, 5 to 10 sentences (see SKILL.md step 2).
- `sources`: at most 8, customer sources first, then by `rank`.
  - `page_id` and `url`: copied from the input (`url` stays null for
    `customer_text`).
  - `title`: the page title from the input, or a short descriptive title
    in the site language when the input has none.
  - `publication`: organisation or site name; for `customer_text`, use
    "Materiał od klienta".
  - `year`: a number or null, never guessed.
  - `rank`: 1 to 4 from `source-rules.md`; customer sources use the rank
    their content deserves.
  - `summary`: site language, 2 to 4 sentences.
  - `key_facts`: 2 to 8 items, each `{fact, quote}`; `fact` in the site
    language, `quote` copied exactly from the page `text`.
- `rejected`: every page not in `sources`, with `reason` from the reject
  list in `source-rules.md` and a one-sentence `note` in the site language.
