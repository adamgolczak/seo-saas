# Source rules

A source is something the article will link to on the claim it supports.
Readers, Google and AI search engines judge the article by it, so the bar
is high.

## Rank (best first)

1. Primary sources: original studies and reports, official statistics
   (e.g. GUS, Eurostat), laws and regulations (e.g. ISAP / Dziennik Ustaw,
   EUR-Lex), official guidance from public bodies (ministries, NFZ, ZUS,
   urzędy, WHO, EU agencies), standards bodies.
2. Official documentation and first-party data: a manufacturer's own
   manual or specification, a public institution's own page about its own
   service, an organisation's own published data about itself.
3. Recognised authorities: universities and research institutes (.edu,
   .edu.pl, uczelnie), professional and trade bodies (izby, stowarzyszenia
   branżowe), established encyclopaedias and reference works, major news
   outlets reporting a specific, dated fact.
4. Everything else that passes the reject list below: a dated, signed
   expert article with its own substance.

Pick from the top of this list first. When a lower-ranked page only repeats
a fact that a higher-ranked page states, keep the higher-ranked one.

## Reject (with the reason in `rejected`)

- `competitor`: a business selling the same services or products as the
  customer, in the customer's area or online; its marketing and service
  pages, its blog posts. (Use it for `serp_notes` only.)
- `vendor_blog`: SEO, marketing or software vendors' blogs, affiliate and
  "best X" comparison sites, lead-generation pages.
- `undated_listicle`: lists and "top 10" posts with no date and no named
  author or sources.
- `help_centre`: generic help-centre and FAQ pages of a product that isn't
  the subject of the article.
- `thin`: almost no text, mostly ads or navigation, or nothing on the topic.
- `forum`: forums, Q&A sites, comments, social posts (they can show what
  people ask, but are not sources).
- `machine_text`: pages that read as mass-produced AI or spun text: vague,
  no specifics, no author, no date.
- `outdated`: the page's facts depend on time (prices, laws, statistics,
  procedures) and it is old enough that they are likely wrong now (as a
  rule, more than 3 years for statistics and prices, or overtaken by a
  newer rule the other pages mention).
- `unreadable`: empty, error page, login or cookie wall, wrong language
  with nothing usable.
- `own_site`: the customer's own domain (the writer links those as
  internal links instead).
- `forbidden`: matches `site.competitor_names_forbidden`.
- `duplicate`: says nothing that a kept, better source doesn't already say.

Customer sources (`customer_url`, `customer_text`) skip this list except
`unreadable` and off-topic (`thin`).

## Facts worth keeping

Good key facts are what readers and AI engines quote: numbers with their
unit and date, legal requirements with the act's name, official deadlines
and amounts, definitions from an authority, steps of an official procedure,
named study findings with the sample or scope.

Not worth keeping: marketing claims ("najlepsza jakość"), the page's own
opinions presented as facts, vague statements ("wiele osób", "coraz
częściej") and anything only true for the page's own business.

When a page gives a number without saying where it comes from, keep it only
if the page itself is a primary or official source (rank 1 or 2).
