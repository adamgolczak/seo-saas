# Output format

Return one JSON object, no prose, no markdown fences around it.

```json
{
  "claims": [
    {
      "id": "c1",
      "section": "Ile czasu ma urząd na sprzeciw?",
      "claim": "Urząd ma 21 dni na wniesienie sprzeciwu od dnia doręczenia zgłoszenia.",
      "kind": "external",
      "link": "https://www.gov.pl/web/...",
      "verdict": "supported",
      "source_id": "s1",
      "evidence": "Organ ma 21 dni na wniesienie sprzeciwu od dnia doręczenia zgłoszenia",
      "link_in_sources": true,
      "link_supports": true,
      "note": ""
    },
    {
      "id": "c2",
      "section": "Ile kosztuje zgłoszenie?",
      "claim": "Zgłoszenie budowy kosztuje 17 zł.",
      "kind": "external",
      "link": null,
      "verdict": "unsupported",
      "source_id": null,
      "evidence": null,
      "link_in_sources": null,
      "link_supports": null,
      "note": "Żadne źródło nie podaje opłaty za zgłoszenie."
    }
  ],
  "red_flags": [
    {"claim_id": "c2", "code": "no_source", "note": "Opłata 17 zł nie występuje w żadnym źródle."}
  ],
  "style_notes": [
    {"section": "Wstęp", "note": "Zdanie „coraz więcej osób buduje bez pozwolenia” jest ogólnikowe."}
  ]
}
```

## Field rules

- `claims`: every claim found, in article order, ids `c1`, `c2`, ...
  - `section`: the H2 or H3 the claim is under; "Tytuł", "Opis meta",
    "Wstęp" or "FAQ" when it is outside a section.
  - `claim`: self-contained, in the article's language.
  - `kind`: `external` | `business` | `common` | `scripture` | `doctrine`
    (the last two only on church sites, see SKILL.md).
  - `link`: the external URL on the claim, or null. Internal links (to
    `internal_link_targets`) and the call-to-action link are null here.
  - `verdict`: `supported` | `contradicted` | `unsupported` | `common`.
  - `source_id`: the supporting or contradicting source's id, `"brief"`
    for business claims checked against the brief, the verse ref (e.g.
    `"John.3.16"`) for scripture claims, `"doctrine"` for doctrine claims, or
    null.
  - `evidence`: the exact words from the source text, key fact or brief, or
    null.
  - `link_in_sources`, `link_supports`: booleans when `link` is set,
    otherwise null.
  - `note`: one short sentence in the article's language, empty when there
    is nothing to add.
- `red_flags`: `{claim_id, code, note}`, `code` one of `no_source`,
  `contradicts_source`, `wrong_link`, `business_mismatch`,
  `misquoted_scripture`, `doctrine` (the last two only on church sites, see
  SKILL.md); `note` in the article's language. Empty array when there are
  none.
- `style_notes`: `{section, note}`, at most 10, in the article's language.
