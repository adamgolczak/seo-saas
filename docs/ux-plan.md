# UX plan: customer panel (M5)

Agreed direction (2026-12-06): a professional SEO tool in plain Polish
(D65). Visual system: `DESIGN.md`. Product truth: `PRODUCT.md`. Sketches
(sample data, not committed): `.impeccable/mocks/pro/` (dashboard, article
list, review on desktop and phone, topic page).

Status: approved by Adam 2026-12-06. Built: sections 2, 3 and 4 (section 7
steps 1–6d).

## 1. Principles for every screen

1. **One task per visit.** Most visits start from an email link straight to
   the thing that needs the customer. The link opens that screen, not the
   dashboard.
2. **Read it as it will be published.** Review happens on the article in its
   final form; checks sit beside it.
3. **Show the work and the reason.** Every SEO number has a plain label, and
   every decision we made (topic picked, phrase skipped, check passed) can be
   traced to data.
4. **Nobody waits blind.** Background work is shown as named steps with a
   time to expect; nothing needs a manual refresh; stuck work says so calmly.
5. **The customer's word wins and shows.** Whose version is current (AI, you,
   WordPress) is always visible; nothing is overwritten silently (R10, D23).

## 2. Shell and navigation

- **Top bar (dark):** product name, site switcher (shows the site and its
  connection dot; a dropdown only when the account has more than one site,
  i.e. admins now, higher plans later), avatar menu on the right.
- **Avatar menu (D66):** initials circle + name + chevron. Items: name and
  e-mail, Moje konto, Płatności i plan (with plan name), Pomoc i kontakt,
  Panel administratora (admins only), Wyloguj. Replaces the header links in
  `src/components/app/app-header.js`.
- **Sidebar:** see `DESIGN.md` Navigation. Routes:

  | Item | Route | Exists today |
  | --- | --- | --- |
  | Przegląd | `/app/sites/[id]` | yes (site page, rebuilt as dashboard) |
  | Artykuły | `/app/sites/[id]/articles` | new |
  | Kalendarz | `/app/sites/[id]/calendar` | yes |
  | Kategorie | `/app/sites/[id]/categories` | yes (D142; under Treści: customers edit them and the AI adds them with articles) |
  | Słowa kluczowe | `/app/sites/[id]/keywords` | yes (upgraded) |
  | Mapa tematów | `/app/sites/[id]/topics` | new |
  | Dziennik pracy | `/app/sites/[id]/activity` | new |
  | Profil firmy | `/app/sites/[id]/brief` (overview) and `/brief/[company, market, audience, tone, topics]` (D80) | yes |
  | Autorzy | `/app/sites/[id]/authors` | yes |
  | Połączenia | `/app/sites/[id]/connections` (overview) and `/connections/wordpress` (D81; old `/connection` redirects) | yes |
  | Ustawienia | `/app/sites/[id]/settings` | new (publish days and hour move here from the calendar, approval mode, topic approval) |

- **Search (⌘K / Ctrl K):** opens a command list over the page. Finds
  articles and topics by title, keywords in the bank, and the pages above.
  One server action, `ILIKE` on the site's own rows, top 8 per group,
  keyboard only usable (arrows, Enter, Esc). No external calls.
- **Responsive:** below 1024px the sidebar is a drawer from a menu button in
  the top bar; below 640px tables become stacked rows.

## 3. Screens

### 3.1 Przegląd (dashboard)

Order from the sketch, all from data we already store:

| Panel | Shows | Source |
| --- | --- | --- |
| Status strip | Waiting for you (link), next publication, published this month of the plan, monthly searches our topics cover, AI revisions used | `articles`, `calendar_items`, `revision_quota`, plan limits |
| Mapa tematów (short) | Each cluster: pillar phrase and volume, total volume of its keywords, one segment per topic coloured by status, topic chips | `keyword_clusters`, `keywords`, `calendar_items`, `articles` |
| Szanse w słowach kluczowych | Scatter of the keyword bank: difficulty (x) vs monthly searches (y, log), our topics highlighted, the "easy and popular" corner shaded, 4 labels max | `keywords` |
| Dziennik pracy (last 5) | Plain-language events with the reason | `site_events` (new, D67) |
| Frazy dla Twoich stron | Money-page opportunities: phrase, volume, the customer's page | planner `money_page_opportunities` (store them; today they are only in `plan_attempts.output`) |
| Pozycje w Google i ruch | Honest "Wkrótce" box until rank tracking / Search Console | none |

"Tematy pokrywają X wyszukiwań / mies." = sum of `search_volume` of primary
and secondary keywords of live topics (scheduled, written, published). It is
demand, not traffic; the label says so in the tooltip.

States: new site without a brief → a three-step setup checklist replaces the
panels (connect, profile, first plan) with progress steps; planning running
→ the topic map shows the progress row; a cluster with no articles yet shows
"Planujemy".

Charts are built with the `dataviz` skill (D56).

### 3.2 Artykuły (review queue)

- Tabs: **Do akceptacji** (default when it has items), **W przygotowaniu**,
  **Zaplanowane**, **Opublikowane**. Counts in the tab.
- Columns: Artykuł (title, author, word count), Fraza, Wyszukiwań/mies.,
  Trudność, Stan, Publikacja, action. Sorted by publish date.
- Status mapping (article `status` → label):

  | Status | Tab | Label in "Stan" |
  | --- | --- | --- |
  | `researching`, `writing` | W przygotowaniu | progress steps + "gotowe ok. HH:MM" |
  | `revising` | W przygotowaniu | "Poprawiamy według Twoich uwag" + steps |
  | `needs_review` | W przygotowaniu | "Dopracowujemy tekst" (never shown to the customer; automatic recovery D70, then a topic swap) |
  | `in_review` | Do akceptacji | "Sprawdź N rzeczy" (amber) or "Wszystko zaliczone" (green) |
  | `approved` | Zaplanowane | "Zaakceptowany" + publish time |
  | `publishing` | Zaplanowane | "Publikujemy…" |
  | `published` | Opublikowane | link to the post, indexing result (D10) |
  | `unpublished` | Opublikowane | "Zdjęty ze strony" (grey) |
  | `failed`, `rejected_duplicate` | W przygotowaniu | "Nie udało się, zajmujemy się tym" (admin sees the error) |

- Auto-publish sites: rows in "Do akceptacji" show "Opublikujemy sami
  [date], jeśli nic nie zmienisz" under the date.
- Phone: stacked rows (title, status pill, date); tap opens the review.

### 3.3 Article review

Desktop (sketch `review-desktop.html`):

- Header bar: breadcrumb, status pill, actions on the right: Podgląd (opens
  the plain preview full width), Edytuj, Poproś o zmiany · N/8, **Zatwierdź
  artykuł** (primary).
- Centre: the article as it will look (featured image, title, author, body,
  FAQ, Bible credit line when present). Phrases the checks flag for the
  customer are highlighted in amber in the text; clicking a check scrolls to
  its highlight.
- Right rail: Publikacja (date and hour window, approval required or
  auto-publish date, author), Słowo kluczowe (phrase, volume, difficulty,
  intent), Kontrola jakości (customer items first, then passed checks),
  Dlaczego ten temat (three facts + "Szczegóły ›" to the topic page), W
  Google (snippet preview).

Phone (sketch `review-phone.html`):

- Status pill, title, publish time, metrics strip (phrase, volume,
  difficulty), then two foldable lines: "Kontrola jakości: N rzeczy dla
  Ciebie ›" (amber when N > 0) and "Podgląd w Google i dlaczego ten temat ›".
  The article starts on the first screen.
- Sticky bar: **Zatwierdź artykuł** full width; below it Popraw sam and
  Poproś o zmiany · N/8.

Actions:

- **Zatwierdź:** no modal. The button turns into "Zaakceptowany ✓ ·
  Cofnij" for 10 seconds (after that "Wycofaj akceptację" on the article until publishing
  starts, D69). Then the next article in the queue opens, or
  "To wszystko na dziś" with the next publication date.
- **Poproś o zmiany:** an inline panel under the bar (sheet on the phone):
  text field ("Co zmienić? Np. krócej, mniej formalnie, dodaj nasze
  godziny"), remaining revisions this month, "Wyślij". After sending: the
  article shows progress steps (Czytamy uwagi → Poprawiamy → Sprawdzamy →
  Gotowe), expected time, and "napiszemy e-mail, gdy będzie gotowe". The
  approval window pauses (schema: `approval_due_at` cleared) and the screen
  says so. With 0 revisions left the button explains when the quota renews.
- **Popraw sam:** opens the editor on the same article.
- **AI version arrived after an edit (R10):** a banner above the article:
  "Mamy nową wersję od AI, ale wcześniej zmieniłeś tekst. Porównaj ·
  Zastosuj · Odrzuć". Nothing replaces the customer's text without a click.
- **Edited in WordPress (D23):** banner "Ten artykuł zmieniono w WordPressie
  [date]. Pokazujemy tę wersję." Imported before any edit.

### 3.4 Article editor (D22, D29)

Layout: like the review, with the centre column editable and the right rail
holding fields in sections:

- **Centre:** title field (character count against ~60), body in a visual
  editor over Markdown (headings H2/H3, bold, italic, lists, links, quotes;
  no fonts or colours). Verse placeholders show as locked chips ("Ps 119,105
  ✓") that can be moved or removed, not typed into.
- **Rail sections:** SEO (meta title with counter, meta description with
  counter, slug, live Google preview); Publikacja (category, tags with
  suggestions from WordPress terms, author from `site_authors`); Obraz
  (featured image, alt text required, "Zmień" → Pixabay search or upload);
  FAQ (question / answer pairs, add, reorder, delete); Kontrola jakości.
- **Saving:** explicit "Zapisz" (Ctrl S) plus a leave-page guard for unsaved
  changes. Each save is a new `customer_edit` version, compare-and-set on
  `base_version_id`. If someone or something saved in between: "Artykuł
  zmienił się w międzyczasie (AI / WordPress). Otwórz nową wersję" with both
  kept. `lintArticle` runs on every save: results show as warnings in the
  rail; only broken verse placeholders block publishing, and the save
  message says which one. Own edits never use a revision.
- **Locked body (D29):** when the current version is `html`, the body shows
  read-only with "Ten tekst ma elementy z WordPressa (np. galerię), więc
  treść edytuj w WordPressie. Pozostałe pola możesz zmieniać tutaj."
- **History:** "Wersje" list in the rail (number, who: AI / Ty / WordPress,
  when); open an old one read-only, "Przywróć jako nową wersję".
- **Phone:** the editor works (single column, rail sections become
  accordions under the text) but is not the target device.

### 3.5 Topic page "Dlaczego ten temat" (calendar item)

Opened from the calendar, the review rail and the topic map. Sketch:
`topic-desktop.html`.

- Header: title, origin (proposed by us / your own title), cluster, when
  writing starts; actions Edytuj temat, Inny temat, Akceptuję temat (when
  pending, D20).
- Metrics strip: primary phrase, volume, total volume of the topic's
  phrases, difficulty, intent (in words: "szukają wiedzy", "porównują",
  "chcą kupić", "szukają miejsca"), CPC.
- **Dlaczego ten temat**: 3 to 5 reasons built by the app from stored data,
  no AI call. Rules (each shown only when true):
  - difficulty band ("łatwo wejść do top 10: trudność 8 na 100");
  - SERP make-up from `serp_snapshots.top` ("głównie fora i małe blogi",
    when forum / blog domains dominate by the rules below);
  - demand (primary volume, group volume);
  - fits the profile (topic is in the brief's `topics.in_scope`);
  - no cannibalisation (passed the D64 same-intent check);
  - links to money pages (`internal_link_targets`).
- **Frazy, które obejmie artykuł**: primary + secondary keywords with role,
  volume, difficulty.
- **Kto jest dziś w top 10 Google**: position, domain, title, a type tag
  when a rule recognises it (forum: domain or path contains forum /
  wątek / quora / reddit; portal: a short list of big Polish portals kept in
  code; otherwise no tag, never a guess). Date of the snapshot.
- **Ludzie pytają też w Google**: PAA questions (the FAQ will answer them).
- **Twoje uwagi**: notes (D19) and own sources (D18), "nie zużywa poprawek".

### 3.6 Mapa tematów

Full version of the dashboard panel: every cluster with its pillar, all its
keywords (volume, difficulty, role), its topics and their status, and which
money page it links to. Filter: all / with gaps. Each topic links to its
topic page.

### 3.7 Dziennik pracy

Reverse-chronological list grouped by day: time, one bold line (what), one
muted line (why / result). Events: planning runs (counts from the planner
summary: fetched, added, dropped by reason, planned), topics skipped with
the reason (guidelines, already covered, same intent), articles written
(checks passed, sources), revisions done, published (indexing check), and
connection problems. Customers never see costs or limits (D58).

### 3.8 Słowa kluczowe (upgrade of the current bank page)

Scatter chart on top (same as the dashboard, larger, all labels on hover /
focus), then the table with filters (rola, intencja, "w planie / nie") and
sortable columns (volume, difficulty, CPC). Skipped phrases stay visible in
grey with their reason.

### 3.9 Kalendarz (changes only)

- Each item links to its topic page; written items show the article status
  from 3.2.
- **Drag and drop** (asked 2026-12-06): drag an editable topic onto another
  date; topics in between shift by one slot. Only editable items (D24) can
  be dragged or dropped on; a moved item counts as moved by the customer
  (`customerEditedAt`, D61 never moves it back). One server action sets the
  new order in one transaction. "Wyżej" / "Niżej" stay as the keyboard and
  screen-reader way and on touch. Library: `@dnd-kit` (has keyboard and
  screen-reader support; check its current docs before use).
- Publish days and hour move to Ustawienia (a link stays here).

## 4. Waiting and progress (applies to every screen)

Named steps and expected times:

| Process | Steps shown | Expect |
| --- | --- | --- |
| Profile (brief) | Czytamy stronę → Piszemy profil → Gotowe | 1–3 min |
| Planning | Wybieramy tematy → Sprawdzamy wyszukiwania → Planujemy | 1–5 min per seed |
| Own title | Sprawdzamy frazę → Planujemy | about 1 min |
| Article (scheduled, Batch API) | Badamy temat → Piszemy → Sprawdzamy jakość → Gotowe | "do 24 h, napiszemy e-mail" |
| Revision | Czytamy uwagi → Poprawiamy → Sprawdzamy → Gotowe | minutes (no batch), e-mail when ready |
| Publishing | Wysyłamy do WordPressa → Sprawdzamy stronę | 1–2 min |

Rules:

- A queued pg-boss job counts as working, as does a run that finished in
  the last ~30 s with a follow-up queued (fixes the calendar gap found in
  M4).
- Pages with active work poll with `router.refresh()` every 5 s, pause when
  the tab is hidden (`visibilitychange`), stop when nothing is active. One
  shared client component replaces today's `AutoRefresh`.
- No progress for ~5 min (~2 h for Batch) → the step line changes to "Trwa
  to dłużej niż zwykle, damy znać". The 10-minute `maintenance` job marks
  runs stuck for ~15 min as failed (retry once, then visible to the admin).
- Loading a page: skeletons in the shape of the panels, never a centred
  spinner.

## 5. E-mail entry points (M5)

Each e-mail has one button deep-linking to one screen:

- "Artykuł czeka na Twoją akceptację" → review screen.
- "Poprawki gotowe" → review screen.
- Auto-publish sites: "Jutro opublikujemy: [tytuł]" → review screen
  (proposal: one reminder the day before the approval window ends).
- Manual sites: reminder after 2 days in review, then on the planned date.

## 6. Accessibility and language

- WCAG 2.2 AA: contrast checked in `DESIGN.md`, focus ring on everything,
  targets at least 40px on the phone, every chart has a table or text
  equivalent, status never colour-only, drag and drop has a keyboard path.
- All text in `messages/pl.json` (new namespaces per screen). Dates and
  numbers through next-intl formatters (Polish: "1 300", "czw. 11 gru").

## 7. Build order inside M5

1. Shell: tokens in `globals.css`, Geist, sidebar, top bar, avatar menu,
   shared components (button, pill, badge, panel, table, progress steps).
   Restyle existing screens to the shell (no behaviour change).
2. Waiting pattern (section 4) and the M4 polling fixes.
3. Pipeline (SERP research → writer → gates), as already listed in
   `MILESTONES.md`.
4. Articles list, review screen, revisions, editor.
5. Topic page, calendar drag and drop, Ustawienia page.
6. Dashboard, Mapa tematów, Dziennik pracy, keyword chart, ⌘K search.

## 8. Decisions

Decided 2026-12-06: `site_events` table for Dziennik pracy (D67); dashboard,
map, log, chart and search at the end of M5 (D68); an approval can be
withdrawn until publishing starts (D69); articles failing the lint gate
after the retry are recovered automatically and never shown (D70).

Also decided 2026-12-06: the editor uses Tiptap 3 (D73); `[TK: …]`
markers block approval and auto-publish until the customer fills them in,
with an automatic repair on auto-publish sites when the date arrives (D74).
