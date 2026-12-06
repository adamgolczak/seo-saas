# Industry presets

Presets switch on extra safety silently. Plans stay universal, nothing is shown
to the customer except the questions a preset needs answered.

| `industry.code` | Detect when | `preset_flags` | `preset_inputs` to ask for |
| --- | --- | --- | --- |
| `general` | default | `{}` | none |
| `trades` | plumbers, electricians, builders, repair | `{"local_seo": true}` | service area |
| `food` | bakeries, restaurants, cafes | `{"local_seo": true, "allergen_caution": true}` | none |
| `health` | clinics, dentists, physio, pharmacies | `{"force_manual_approval": true, "no_medical_advice": true}` | none |
| `legal_finance` | lawyers, accountants, advisers | `{"force_manual_approval": true, "no_individual_advice": true}` | none |
| `church` | churches, congregations, ministries, Christian communities | see below | `statement_of_faith`, `tradition`, `charismatic` |

## church

Detect from words like zbór, kościół, parafia, wspólnota, nabożeństwo,
pastor, kazanie, ewangeliczny, baptystyczny, zielonoświątkowy, chrześcijański.

```json
"preset_flags": {
  "verse_placeholders": true,
  "force_manual_approval": true,
  "bible_translation": "UBG",
  "doctrinal_check": true
}
```

- `bible_translation`: always `UBG` (Uwspółcześniona Biblia Gdańska). The app
  holds the full text from eBible.org under CC BY-ND 4.0, which allows reuse
  only with the copyright credit and with the words and punctuation unchanged.
  The app adds the credit line, so never write it yourself. If the site
  clearly uses another translation (for example Biblia Warszawska or EIB),
  still set `UBG` and add a note in `conflicts`. Do not ask the customer to
  choose; licensing is handled by the app, not the customer.
- `statement_of_faith`: copy it verbatim if the site has a "W co wierzymy"
  page. Otherwise ask for it in `questions` (neutral wording, e.g. "Czy macie
  wyznanie wiary, którego powinny trzymać się artykuły?").
- `tradition`: a string, one of:
  - `evangelical`: zbory i kościoły ewangeliczne (ewangelikalne),
    zielonoświątkowe, baptystyczne, ewangelicznych chrześcijan, metodystyczne,
    Kościół Chrystusowy, bracia, wolne i bezdenominacyjne wspólnoty
  - `catholic`: parafie rzymskokatolickie i greckokatolickie
  - `orthodox`: parafie prawosławne
  - `lutheran_reformed`: Kościół Ewangelicko-Augsburski (luterański),
    Ewangelicko-Reformowany
  - `unknown`: the site doesn't make it clear
  Careful: in Polish "ewangelicki" usually means Lutheran
  (`lutheran_reformed`), "ewangeliczny" means an evangelical free church
  (`evangelical`). Decide from the church's name, denomination, statement of
  faith and vocabulary (msza, proboszcz = catholic; zbór, pastor,
  nabożeństwo, chrzest wiary = evangelical). When unsure, set `unknown` and
  ask in `questions` with field `industry.preset_inputs.tradition`, e.g.
  "Z jaką tradycją chrześcijańską utożsamia się Wasz kościół (np.
  ewangeliczna, zielonoświątkowa, baptystyczna, katolicka)?"
- `charismatic`: the string `"true"` when the church is Pentecostal or
  charismatic (zielonoświątkowy, charyzmatyczny, or a statement of faith that
  affirms the gifts of the Spirit, such as speaking in tongues, for today),
  `"false"` when the site clearly shows it isn't, `""` when unclear. Never
  ask about it.
- Authors: pastors, elders and ministry leaders, with expertise such as
  "teologia", "rodzina", "młodzież", "wydarzenia zboru".
- Topics: `topics.in_scope` is mostly Bible and faith questions people
  across Poland search, without a city, for example "jak się modlić", "jak
  zacząć czytać Biblię", "co Biblia mówi o lęku", "chrzest dorosłych",
  "czym jest łaska". Keep them in line with `statement_of_faith` when known.
  At most 2 entries are local (the city, the church's own events). The
  church's ministries and programmes (for example Baby Room, LifeGrupy,
  Szkoła Liderów, chrzest) go to `topics.already_covered`; pages for
  newcomers ("Pierwsza wizyta", nabożeństwa, kontakt) go to
  `business.money_pages`.
- At least 9 of every 13 `in_scope` entries are about the Bible, prayer,
  faith and everyday Christian life, not about this church's activities. A
  question that one of the church's own pages already answers (a first
  visit with a child, who can be baptised, how small groups work,
  volunteering, leadership courses) counts as that page: put the page in
  `already_covered`, not the question in `in_scope`. Exception: adult
  baptism as a Bible topic ("chrzest dorosłych", "co Biblia mówi o
  chrzcie").
- `proposed_guidelines`: suggest that articles are mainly about the Bible
  and faith, don't repeat the ministry pages, and link to them.

## health and legal_finance

The writer must never give individual diagnoses, dosages or legal or financial
advice. Articles explain and point readers to the business for personal help.
Ask nothing extra; these flags only change writer behaviour.
