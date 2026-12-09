# Output format (plan mode)

Return one JSON object, no prose, no code fences.

```json
{
  "status": "ok",
  "seed": "piec gazowy",
  "data_market": {"country": "PL", "language": "pl"},
  "summary": {
    "fetched": 64,
    "dropped_filtered": 21,
    "dropped_duplicates": 7,
    "new_in_bank": 36,
    "queued": 3,
    "note": "Mała nisza lokalna: większość fraz ma 10 do 90 wyszukiwań miesięcznie."
  },
  "clusters": [
    {
      "name": "serwis pieca gazowego",
      "pillar_keyword": "serwis pieca gazowego",
      "attach_to_existing": null,
      "keywords": [
        {
          "keyword": "przegląd pieca gazowego",
          "variants": ["przeglad pieca gazowego"],
          "intent": "informational",
          "role": "primary",
          "priority": 1,
          "search_volume": 590,
          "ai_search_volume": null,
          "keyword_difficulty": 18,
          "cpc": 1.2,
          "covered_by": null,
          "skip_reason": null
        }
      ]
    }
  ],
  "money_page_opportunities": [
    {"keyword": "serwis pieca gazowego poznań cena", "search_volume": 40, "money_page": "https://hydro.pl/serwis-piecow", "note": "fraza zakupowa, wzmocnić stronę usługi"}
  ],
  "new_items": [
    {
      "id": "przeglad-pieca-gazowego",
      "primary_keyword": "przegląd pieca gazowego",
      "intent": "informational",
      "cluster": "serwis pieca gazowego",
      "is_pillar": true,
      "search_volume": 590,
      "keyword_difficulty": 18,
      "secondary_keywords": ["przegląd pieca gazowego cena", "jak często przegląd pieca"],
      "fan_out_cluster": ["czy przegląd pieca jest obowiązkowy", "co obejmuje przegląd pieca", "przegląd pieca a gwarancja", "kto może robić przegląd pieca"],
      "paa_questions": ["Jak często trzeba robić przegląd pieca gazowego?", "Ile trwa przegląd pieca?"],
      "suggested_title": "Przegląd pieca gazowego: jak często i co obejmuje?",
      "suggested_slug": "przeglad-pieca-gazowego",
      "target_word_count": 1500,
      "notes": "Linkować do strony serwisu pieców."
    }
  ]
}
```

`status` is `ok` or `wrong_market` (then only `status`, `seed`, `data_market`).

`manual` mode returns the same object with exactly one `new_items` entry,
whose `suggested_title` is `manual.title` unchanged.

## Rules

- `search_volume`, `ai_search_volume`, `keyword_difficulty`, `cpc`: copied
  exactly from `keyword_data` for that keyword, or null.
- `id` and `suggested_slug`: lowercase ASCII with hyphens, no Polish
  diacritics, unique against `queue`.
- `new_items` contains at most `settings.max_new_items` jobs, each with a
  `primary_keyword` that also appears in `clusters` with role `primary`.
- `secondary_keywords`: 2 to 5. `fan_out_cluster`: 4 to 8.
  `paa_questions`: 0 to 6, taken from the input, not invented.
- `publish_before` (optional, `new_items` only): a `feasts` date, see
  SKILL.md. Leave the key out otherwise.
- `supports` (optional, `new_items` only): `[{query, page}]`, 1 or 2
  entries copied exactly from `near_first_page`, see SKILL.md. Leave the
  key out otherwise.
- Each `new_items` entry is passed unchanged to `content-writer` as `job`,
  after the customer's calendar approves it.
