---
name: Artykuły SEO (working name)
description: Customer panel of a done-for-you SEO service. A professional SEO tool in plain Polish.
colors:
  sidebar: "#FBFBFC"
  ground: "#F3F4F6"
  surface: "#FFFFFF"
  surface-subtle: "#FAFBFC"
  line: "#E6E8EB"
  line-soft: "#EEF0F2"
  line-strong: "#D9DCE1"
  ink: "#111827"
  ink-muted: "#5B6474"
  accent: "#0A6670"
  accent-hover: "#074C53"
  accent-soft: "#EEF6F7"
  ok: "#1B7A47"
  ok-soft: "#E4F3EA"
  warn: "#9A5800"
  warn-soft: "#FCF0DA"
  warn-subtle: "#FDF7EA"
  warn-line: "#F0D9AB"
  bad: "#B42318"
  bad-soft: "#FCEBE9"
  neutral-soft: "#EDEFF2"
  kd-low: "#1D7F45"
  kd-mid: "#A15F00"
  kd-high: "#B8321F"
  status-published: "#1B7A47"
  status-review: "#D08A11"
  status-scheduled: "#0A6670"
  status-reserve: "#C9D3DB"
  status-upcoming: "#5AAEB6"
  chart-muted: "#A3ADBB"
typography:
  page-title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  panel-title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 600
    lineHeight: 1.4
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  small:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  label:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.4
  article-body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.7
  article-title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.2
  metric-value:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
    letterSpacing: "-0.02em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  xl: "10px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "12": "48px"
  "16": "64px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    height: "36px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    height: "36px"
    padding: "0 14px"
  status-pill-warn:
    backgroundColor: "{colors.warn-soft}"
    textColor: "{colors.warn}"
    rounded: "{rounded.pill}"
    height: "22px"
    padding: "0 8px"
  kd-meter-segment-low:
    backgroundColor: "{colors.kd-low}"
    rounded: "1.5px"
    height: "6px"
    width: "10px"
  nav-item-active:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent-hover}"
    rounded: "{rounded.md}"
    height: "32px"
  box:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
---

# Design System: Artykuły SEO (working name)

Status: direction A "Rejestr" (Stripe Dashboard as reference), chosen by
Adam on 2026-12-08 from the mock-ups on the design canvas (MILESTONES E
step 2), built in E steps 3 and 4. It replaced the 2026-12-06 dark navy
shell. Light sidebar, white page, few boxes: headings sit on the page and
tables are flush with a rule under the header. Screens and flows:
`docs/ux-plan.md`.

## Overview

A professional SEO tool at Ahrefs' level of polish (Surfer SEO for the
editor), in a look of our own and in plain Polish. Light, dense where data
lives, calm where reading happens. The customer should see real SEO work
(keywords, demand, difficulty, competitors, checks) and the reasoning behind
every decision, without needing to know SEO.

Physical scene: a business owner at a desk in daylight, or on the phone
between clients after an email. Light theme. No dark mode in v1.

Mode: Operate. Familiar patterns, standard controls, brand only in details.

## Colors

### Primary

- **Accent `#0A6670` (petrol teal)**: primary buttons, active navigation,
  focus rings, selected tab underline, "scheduled" status, our own data
  highlights (keywords we are writing about). Hover `#074C53`, soft
  background `#EEF6F7`. Text selection is accent at 20% on white, the
  caret is accent, scrollbars `line-strong` (J.9). Chosen to differ from Ahrefs orange, Semrush and
  Surfer purple, and the purple that reads as "AI". A future brand colour
  replaces this one token.

### Neutral

- **Surface `#FFFFFF`**: the page. **Sidebar `#FBFBFC`** with a `line`
  rule on its right. **Ground `#F3F4F6`**: hovers and quiet fills only.
- **Line `#E6E8EB`** for rules under table headers, section rules and box
  borders; **line-soft `#EEF0F2`** between table rows and list items;
  **line-strong `#D9DCE1`** for the borders of buttons and inputs.
- **Ink `#111827`** text, **muted `#5B6474`** secondary text (5.5:1 on the
  ground).

### State

- ok `#1B7A47` / `#E4F3EA`, warn `#9A5800` / `#FCF0DA`, bad `#B42318` /
  `#FCEBE9`, neutral `#5B6474` / `#EDEFF2`. Always text on soft background
  (all at least 4.6:1).
- Article status colours (dots, segment bars): published `#1B7A47`, to
  review `#D08A11`, in progress or scheduled `#5AAEB6` (light teal), reserve
  `#C9D3DB`. Always next to a text label or legend, never colour alone.
  The accent teal (then `#0B7A84`) was dropped for segments in step 6c: the
  `dataviz` validator measured it too close to the published green
  (normal-vision ΔE 9.4, floor 15); the light teal passes (17.5).
- Charts (`dataviz` skill, emphasis form): our data in the accent
  `#0A6670`, everything else in `#A3ADBB` (2.3:1 on white, so the chart
  always has a table view), highlight areas in accent-soft `#EEF6F7`.
  Solid 1px gridlines in `line`, axis text in `muted`, never series colour
  on text.
- Keyword difficulty meter segments (all at least 5:1 on white): low 0–29
  `#1D7F45`, medium 30–59 `#A15F00`, high 60+ `#B8321F`. Always paired with
  the word ("niska", "średnia", "wysoka") the first time it appears on a
  screen.

### Named Rules

- **One accent.** Teal means "ours / active / do this". Nothing decorative is
  teal.
- **Warn means "you".** Amber marks exactly what needs the customer
  (to approve, one fact to check, a site to connect). If amber is
  everywhere, nothing is urgent. Amber notices: ink text on `warn-subtle`
  with a `warn-line` border, the icon in `warn`.

## Typography

One family: **Geist** (via `next/font/google`, subsets `latin` and
`latin-ext` for Polish letters; check ą ę ł ń ó ś ź ż render in the build),
fallback `system-ui`. Numbers use `font-variant-numeric: tabular-nums`
everywhere data is shown. Thousands use a space ("1 300") through
next-intl's number formatter.

### Hierarchy

- Page title 28px / 600, -0.02em (24px on phones). Section title 17px /
  600. Body and tables 14px. Labels and table headers 12px / 500 muted. No
  uppercase, no letter-spaced labels.
- Ramp (J.8, the only sizes in the panel chrome): 12 `text-xs` (labels,
  table headers, badges, chart text), 13 `text-small` (secondary lines,
  breadcrumbs, field labels, row and notice buttons; inherits line
  height), 14 `text-sm` (body), 16 `text-base` (brand, search field,
  topic page metric values, verse text), 17 panel title, 24/28 page title
  and KPI figures (`metric-value`, `KpiStrip`). No 11 or 15px. Article
  preview has its own ramp (16 body, 17 h3, 20 h2).
- Wrapping: `text-wrap: pretty` on paragraphs, list items, labels and
  definitions, `balance` on headings (`globals.css` base layer). Muted
  captions under charts stop at 70ch.
- Article preview and editor: 16px / 1.7, measure ~70 characters, title
  `.article-title` 26px on the phone, 30px / 700 from 640px. FAQ
  (`.article-faq`): heading like an article h2, questions 17px / 600,
  answers in ink as article body (J.9). Headings inside the article follow the
  customer's site only in the plain preview, never in the panel chrome.

## Layout

- Desktop shell: 240px light sidebar (product mark and name, site
  switcher, navigation, plan usage at the bottom; its content sticks to the
  viewport) + content column on white with a 56px top row (search left,
  avatar menu right), padding 40px at the sides. Below 1024px the top row
  carries the menu button and the product name; the sidebar is a drawer.
  /admin has no sidebar: the site switcher sits in the top row. Content width (D86, D107, D128, D152): `max-w-page`
  for data pages (overview, articles, calendar, keywords, topic map,
  admin) is full width (no max); `max-w-form` for forms and detail pages
  stops at 1600px. Forms and detail pages put a right
  sidebar next to the main column from 1280px (profile pages, material,
  settings, article review and editor); reading pages and short
  forms ~768px. A rare "add" form gets its own page, not a column next
  to the list (Autorzy: "+ Dodaj autora" → /authors/new, D153). From 1792px (`3xl`) the article review and editor rails
  split into two columns so the article column stays ~800-900px.
- Two-column forms and detail pages (material, article review, editor,
  Kategorie): 48 gutter, 32 when stacked (J.9).
- Spacing on a 4px grid (tokens above), J.3 scale: 4–8 inside a
  component; 12 list rows; 16 field to field and heading to content
  (`Panel`); 24 last field to its button and notice to the next block;
  32 page header to the first section; 48 section to section and the
  two-column gutter (`ui.sections`); 64 a separate zone. Phone: 32
  between sections, 20 side padding. 20 is never a layout gap. More
  space above a heading than below it; remove before adding space.
- Rows and lists line up with their section heading: no 16px inset and
  no negative-margin hover fills; hover tints the title instead.
- Below 1024px the sidebar becomes a drawer opened from the top bar; below
  640px pages become single column and tables turn into stacked rows (title,
  then a metrics line). The phone review screen has its own layout
  (`docs/ux-plan.md`).

## Elevation & Depth

Flat. Few boxes (direction A): sections are headings on the page, not
cards. Boxes (1px `line`, 10px radius, no shadow) only for the article
preview, empty states (dashed), notices, and the amber card at the top of
the review rail. Only floating layers get a
shadow: dropdowns and popovers `0 12px 32px rgba(15,23,41,.16)`, the phone's
sticky decision bar `0 -4px 12px rgba(15,23,41,.06)`. Never border and wide
shadow together on the same element.

## Shapes

Buttons and inputs 8px, boxes and menus 10px, pills (status) fully
rounded, small badges 4–5px. No card radius above 12px.

## Components

### Buttons

Height 36px (40–46px on the phone), 500 text. Primary: teal fill, white
text. Secondary: white with a `line-strong` border. Rules (J.3):

- Filled primary: the one action that finishes why the user came, at
  most one per region, never in every row, none when nothing waits
  ("Akceptuj wszystkie (3)", "Przejrzyj tematy (3)", the current
  onboarding step, "Połącz WordPress" in its notice).
- Outline: alternatives and every per-row action; one size per region
  (36 header, 32 rows and notices, 40+ phone).
- Text link (`ui.link`, min 24px, 44 on the phone): navigation only,
  never a state change; "→" when it leaves the page.
- Ghost: the "⋯" menu (`ui.icon`, no border), drag, close, (i), Anuluj
  (`ui.ghost`).
- A card that is one form (author card) has one outline Zapisz; its
  state changes (default author, deactivate, remove) go in its "⋯" menu
  (J.9).
- No state drawn as a button (a setting is text + "Zmień").
- Settings save themselves (D149, `useAutosave` + `SaveStatus`
  "Zapisano"); typed forms keep one outline Zapisz.

In a table row at most one visible action (32px outline) and the rest in
a "⋯" menu (`ActionMenu`: fixed to the viewport so scroll boxes don't clip it,
destructive items last in red after a rule). Every
button has hover, focus (2px teal ring, 2px offset), active, disabled
(50% opacity, no hover) and loading (label stays, small spinner replaces the
icon, button disabled).

### Status dots, states, pills and badges

- Status dot (`StatusDot`, 8px): green ok / confirmed / connected, amber
  needs the customer, light teal in progress, grey empty or not yet, red
  broken. Never alone: always next to a word, or with an aria-label.
- State in lists (`StateTag`, D87): dot + short word ("Do akceptacji",
  "Opublikowany"); amber text only when it needs the customer. Replaces
  status pills in tables and lists. Plain tags ("Twój temat") are quiet
  muted text.
- Pill: 22px, soft background + text, only for counts and label chips
  ("w planie", "filar") and the review header ("1 do sprawdzenia").
- Difficulty meter (`KdBadge`): three 10×6px segments with 2px gaps, 1/2/3
  filled in the band colour (the rest in `line`), then the number in ink
  (13px semibold, tabular) and the band word in muted. The segment count
  carries the band, so it is never colour-only, and a table column of them
  stays quiet next to amber "needs you" states. Replaced the solid 28×22px
  badge, which made the difficulty column the loudest thing on the page.
- Count badge in the sidebar: amber soft, only for things waiting for the
  customer.

### Field cards (company profile, D80)

One row per field inside a section panel: dot, label and a short state
("Gotowe", "Do sprawdzenia", "Do uzupełnienia") with the source as quiet
text ("ze strony", "wpisane przez Ciebie", "propozycja AI"); the AI's
question inside the card on amber soft; value, evidence, "Edytuj" (or
"Uzupełnij") edits in place. Secondary fields follow in a lighter
`surface-subtle` "Szczegóły" group, indented, never folded. A field
reached by its `#f-` link is tinted accent soft. A section's state
counts its main fields; a section with no main fields (Publikacja)
counts all of them and shows them without a "Szczegóły" group
(`groupStatus`, J.9). An empty field offers "Zaproponuj", a filled one
"Zaproponuj ponownie".

### Sections and tables

`Panel` is a section on the page: title 17px left, small muted context
next to it, actions or a "Cały …" link right, content below, no box
(`boxed` for the rare exception). Tables sit flush: 12px muted header with
a `line` rule under it, `line-soft` between rows, 12px row padding, the
first and last column aligned with the text around (a table inside a box
uses `ui.tableBox` for side padding), numbers right-aligned, no zebra.
The title cell holds the title and one muted line under it ("fraza ·
grupa"), not grey sentences in several cells. Missing values are a muted
"—" (`Dash`, read as words by screen readers), never "brak danych" in
cells. Long tables get a sticky header (keyword bank, from 1024px).
Below 640px tables marked `table-stack` turn into stacked rows: the
`data-cell="main"` cell first at full width, the rest in one wrapping
line, `data-label` cells with a small label before the value.

Key numbers: `KpiStrip`, one row of up to 4 values at 28px split by thin
rules with a rule above and below (no cards); 2 × 2 on phones.

Side panel (`SidePanel`): a 480px panel from the right for a form that
would otherwise sit on the page ("+ Dodaj temat", editing a topic). Esc,
the backdrop and navigation close it.

### Inputs

36px, 6px radius, `line` border, teal border and ring on focus, error text
under the field in `bad` with the fix in words. Labels always visible above
the field (no placeholder-only labels). Fieldset legends `ui.legend` (14px
/ 500 ink, 8 below). Checkboxes `ui.checkbox` (16px, never shrink next to
long text). Passed checks use `Checked` (drawn Lucide check, never a "✓"
glyph); no text glyphs as icons anywhere (J.9).

### Navigation

- Sidebar groups: Przegląd; **Treści** (Artykuły, Kalendarz, Kategorie); **SEO**
  (Słowa kluczowe, Mapa tematów, Dziennik pracy); **Twoja strona** (Profil
  firmy, Autorzy, Połączenia, Ustawienia). Group headers 12px /
  600 muted; items 36px with an 18px outline icon (one icon library, 1.7px
  stroke, e.g. Lucide); active item teal soft background and teal icon.
- Sub-menus (D80, D81): Profil firmy (Przegląd profilu, Firma, Rynek,
  Klienci, Ton i styl, Tematy) and Połączenia (Przegląd połączeń,
  WordPress) open under their item while it is active: 32px rows, 13px
  text, indented to the label, a status dot on the right. Closed, the
  parent shows its dot only when it isn't green.
- Search in the top row (left on desktop, an icon on phones) (also on phones, where the
  sidebar is a drawer): "Szukaj" with a ⌘K / Ctrl K hint, an icon only
  below 640px. Opens a command list over the page (640px wide, 12vh from
  the top): groups Strony panelu, Artykuły, Tematy, Słowa kluczowe; the
  active row in teal soft; the matched word in 600.
- Plan usage at the sidebar bottom: plan name, a thin teal meter, "3 z 8
  artykułów · 2 z 8 poprawek".
- Site switcher at the top of the sidebar: a bordered white button with
  the connection dot (green connected, amber waiting or not connecting,
  red disconnected) and the address.
- Avatar menu (top right): initials in a teal-soft circle (no Gravatar: it would send
  the e-mail hash to an outside service), name, chevron. Menu: name and
  e-mail, Moje konto, Płatności i plan, Pomoc i kontakt, Wyloguj.
  Admins also see "Panel administratora".

### Progress steps (signature)

Background work is shown as named steps with a time to expect, never a bare
spinner: a row of short segments (done teal, current light teal, next grey)
plus one line of text ("Piszemy tekst · gotowe ok. 14:00"). Used in tables,
page headers and the phone screen. States and timings: `docs/ux-plan.md`.
Slow (no progress for 5 min): never amber, since nothing waits for the
customer; the current segment stays light teal without the pulse, a small
clock leads the muted note, which says we'll e-mail when there is an
e-mail to promise (D121).

### Quality report (signature)

The `lintArticle` and fact-check results shown as a checklist beside the
article (desktop right rail, phone: one foldable line). Items needing the
customer come first in amber with the exact phrase highlighted in the text;
passed checks follow in green. Header pill counts only what needs the
customer ("1 do sprawdzenia") or "Wszystko zaliczone".

### Google preview

Search result snippet (URL line, blue title, description) in Arial at
Google's sizes, from the article's meta title and description. The only
place where non-Geist type and Google blue appear.

### Error and missing pages (J.9)

Polish, from `messages/pl.json` `Errors`. Inside the panel
(`src/app/app/not-found.js`, `error.js`): the shell stays, a page header
with what happened and what to do, one filled button ("Wróć do panelu",
or "Spróbuj ponownie" with an outline "Wróć do panelu"), and the error
code in muted text so support can find it. Outside the panel
(`src/app/not-found.js`): one centred box. No eyebrow label above the
title.

## Do's and Don'ts

### Do:

- Show the data and the reason together: a number always has a plain label
  ("Wyszukiwań / mies.", "Trudność: niska").
- Put what needs the customer first and in amber; everything else stays
  quiet.
- Use real states: loading skeletons in the shape of the content, empty
  states that say what will appear and when, errors that say what to do.
- Keep every text in `messages/pl.json`.

### Don't:

- No robots, sparkles, gradients or "AI magic" wording (PRODUCT.md).
- No hero-metric tiles with giant numbers; key numbers sit in one compact
  strip.
- No modal for anything that can happen inline (approve, edit a field,
  notes). Modals only for destructive confirmations.
- No colour-only meaning, no emoji as icons, no dark mode in v1.
- No invented data: positions and traffic show an honest "Wkrótce" until
  rank tracking or Search Console exists.
