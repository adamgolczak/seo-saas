# SEO article skills

Five skills, run in this order by the pipeline:

1. `site-brief-builder/`: onboarding. Turns the crawled site, WordPress users and
   customer answers into one JSON brief (each field marked by its source) plus up
   to 7 questions for the review screen.
2. `keyword-planner/`: proposes seeds, then turns DataForSEO data for one seed into
   clusters and article jobs, deduplicated against everything researched, queued
   or published. `scripts/check-plan.mjs` validates the output.
3. `source-summarizer/`: reads the pages the app fetched for one article (top
   Google results, official pages they link to, the customer's own sources),
   keeps only citable sources and returns the research pack: notes on the top
   results plus a summary and quoted key facts per source. The app drops every
   fact whose quote it can't find on the page.
4. `content-writer/`: writes one article (or a revision) from the brief, a job and
   a research pack, returning JSON for the review queue and the WordPress plugin.
   `scripts/lint-article.mjs` is the hard quality gate.
5. `fact-checker/`: checks the finished article claim by claim against the
   exact sources the writer got and the brief; red flags block publishing (D7),
   only for high-stakes claims (D133).

## How the app uses them

Each skill runs as one Claude API call: system prompt = `SKILL.md` plus its
`references/*.md`; user message = the input JSON described in `SKILL.md`; parse
the JSON reply (strip stray code fences first).

Prompt presets in `presets/` are the one exception to "every reference": the
app appends a preset only for the sites it is for, after the skill's own
files, as `<file path="presets/<name>.md">`. Today:
`presets/church-evangelical.md` for church sites whose
`preset_inputs.tradition` is `evangelical` or `unknown` (D62, D103), sent to
the keyword planner, the content writer and the fact checker (with its
`doctrine` input, D104). The church's own guidelines and statement of faith
outrank it.

Suggested models: Haiku for the brief builder, keyword planner, source
summaries and fact check; Sonnet for the content writer. Scheduled work can use the Batch API.

```
onboarding:  crawl site + plugin sync -> site-brief-builder -> customer review screen
monthly:     keyword-planner (seeds) -> DataForSEO calls per seed -> keyword-planner (plan)
             -> checkPlan() -> content calendar (customer can reorder or skip)
per article: DataForSEO SERP -> fetch top pages + linked official pages + customer
             sources -> source-summarizer (Haiku) -> quotes checked on the pages
             -> content-writer (Sonnet, Batch API when the approval window allows)
             -> app fixes mechanical failures -> lintArticle() -> fact-checker (Haiku)
             -> ok: fill {{verse:...}} placeholders, add Bible credit line if any,
                    fetch Pixabay image, review queue (JSON-LD is built from
                    faq when the post is pushed, so edits reach it)
             -> fail (lint or red flags, D70): one retry with failures appended
                    (lint) or a targeted repair (red flags), then one more targeted
                    repair; still failing -> the topic swaps out, never shown
```

Article from the customer's material (D78): `keyword-planner` `mode:
"material"` suggests 3 topics from the notes or transcript; the app looks up
each phrase in DataForSEO; the customer's pick runs `manual` mode (reusing
that data) and goes on the calendar. The writer gets `material` (text, up to
3 links that go first in `internal_link_targets`, `only_material`) and works
in "Material mode"; the app checks after `lintArticle` that every material
link appears once. The fact checker gets the material as a source without a
URL.

DataForSEO data the planner expects (verify exact endpoints and fields in the
current docs): Labs keyword ideas and related keywords, Google Ads search
volume, bulk keyword difficulty, search intent, AI keyword data (AI search
volume), and SERP organic results with People Also Ask. Always pass the
location and language from `brief.search`.

## Verse placeholders (church preset)

The writer never types Bible text. It writes `{{verse:John.3.16}}` (quote) or
`{{ref:John.3.16}}` (reference only) with OSIS book codes. The app replaces them
with the exact text from its own verse API and a Polish reference, e.g.
„...” (J 3,16 UBG). The linter fails any plain-text reference like "Flp 4,13".

Verse source: Uwspółcześniona Biblia Gdańska from eBible.org
(https://ebible.org/find/show.php?id=polubg), downloadable as SQL or USFM.
Licence: CC BY-ND 4.0: reuse is allowed with the copyright and source
information included and without changing any words or punctuation. So every
article that quotes verses ends with a small credit line added by the app:

> Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei
> (wrotanadziei.org), licencja CC BY-ND 4.0, źródło: eBible.org.

## Credits

Adapted from NicoSKOOL (Nicolas Gorrono / AI Ranking), MIT licence:
- https://github.com/NicoSKOOL/the-four-systems (context-bootstrapper,
  keyword-researcher, content-writer, scripts/lint-post.py)
- https://github.com/NicoSKOOL/site-brief-builder
- https://github.com/NicoSKOOL/keyword-fanout-map
- https://github.com/NicoSKOOL/seo-content-writer

- https://github.com/NicoSKOOL/content-revival (`cite-me` source rules, used in
  `source-summarizer`; same licence as `NOTICE-ai-ranking-LICENSE`)

See `NOTICE-the-four-systems-LICENSE` and `NOTICE-ai-ranking-LICENSE`.

`fact-checker` adapts the method of two Apache-2.0 projects, RAGAS
"faithfulness" and DeepEval "citation faithfulness" (prompts rewritten, no
code copied). See `fact-checker/NOTICE-apache-2.0`.

## For later features (read for ideas)

MIT, adaptable: `internal-link-architect` (links from existing posts to new
ones, with the exact sentence; the plugin could insert them), `datawise-schema-skill`
(schema per page type), `onpage-optimizer`, `content-revival` (refresh slipping
posts), `ai-citation-finder` and `ai-visibility-checker` (GEO), `jev-cannibalization`
(uses a paid external model), `backlink-finder`.

No licence, so ideas only, don't copy code: `seo-os-ai-ranking`,
`blog-revival-agent`, `astro-seo-website-builder`, `99-website`,
`scroll-site-builder`, `dataforseo-codex-plugin`.
