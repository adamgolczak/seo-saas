---
name: Artykuły SEO (working name)
description: Customer panel of a done-for-you SEO service. A professional SEO tool in plain Polish.
colors:
  shell: "#0F1729"
  shell-raised: "#1C2740"
  shell-text-muted: "#AEB6C4"
  ground: "#F5F6F8"
  surface: "#FFFFFF"
  surface-subtle: "#FAFBFC"
  line: "#E2E5EA"
  ink: "#111827"
  ink-muted: "#5B6474"
  accent: "#0B7A84"
  accent-hover: "#08636B"
  accent-soft: "#E2F2F3"
  ok: "#1B7A47"
  ok-soft: "#E4F3EA"
  warn: "#9A5800"
  warn-soft: "#FCF0DA"
  bad: "#B42318"
  bad-soft: "#FCEBE9"
  neutral-soft: "#EDEFF2"
  kd-low: "#1D7F45"
  kd-mid: "#A15F00"
  kd-high: "#B8321F"
  status-published: "#1B7A47"
  status-review: "#D08A11"
  status-scheduled: "#0B7A84"
  status-reserve: "#C9D3DB"
  status-upcoming: "#5AAEB6"
  chart-muted: "#A3ADBB"
typography:
  page-title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  panel-title:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    lineHeight: 1.4
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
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
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 14px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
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
    height: "36px"
  panel:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
---

# Design System: Artykuły SEO (working name)

Status: direction agreed with Adam on 2026-12-06 from the sketches in
`.impeccable/mocks/pro/` (dark navy shell, grouped icon sidebar, avatar
menu). Written before the build (D56); refresh it from the real components
after the M5 screens exist. Screens and flows: `docs/ux-plan.md`.

## Overview

A professional SEO tool at Ahrefs' level of polish (Surfer SEO for the
editor), in a look of our own and in plain Polish. Light, dense where data
lives, calm where reading happens. The customer should see real SEO work
(keywords, demand, difficulty, competitors, checks) and the reasoning behind
every decision, without needing to know SEO.

Physical scene: a business owner at a desk in daylight, or on the phone
between clients after an email. Light theme. No dark mode in v1 (the old
`prefers-color-scheme` block in `globals.css` goes; the dark navy shell
carries the contrast).

Mode: Operate. Familiar patterns, standard controls, brand only in details.

## Colors

### Primary

- **Accent `#0B7A84` (petrol teal)**: primary buttons, active navigation,
  focus rings, selected tab underline, "scheduled" status, our own data
  highlights (keywords we are writing about). Hover `#08636B`, soft
  background `#E2F2F3`. Chosen to differ from Ahrefs orange, Semrush and
  Surfer purple, and the purple that reads as "AI". A future brand colour
  replaces this one token.

### Neutral

- **Shell `#0F1729`**: the top bar only. Raised elements on it `#1C2740`,
  muted text `#AEB6C4`.
- **Ground `#F5F6F8`** behind panels; **surface `#FFFFFF`** for panels,
  sidebar, tables; **line `#E2E5EA`** for every divider and border.
- **Ink `#111827`** text, **muted `#5B6474`** secondary text (5.5:1 on the
  ground).

### State

- ok `#1B7A47` / `#E4F3EA`, warn `#9A5800` / `#FCF0DA`, bad `#B42318` /
  `#FCEBE9`, neutral `#5B6474` / `#EDEFF2`. Always text on soft background
  (all at least 4.6:1).
- Article status colours (dots, segment bars): published `#1B7A47`, to
  review `#D08A11`, in progress or scheduled `#5AAEB6` (light teal), reserve
  `#C9D3DB`. Always next to a text label or legend, never colour alone.
  The accent teal `#0B7A84` was dropped for segments in step 6c: the
  `dataviz` validator measured it too close to the published green
  (normal-vision ΔE 9.4, floor 15); the light teal passes (17.5).
- Charts (`dataviz` skill, emphasis form): our data in the accent
  `#0B7A84`, everything else in `#A3ADBB` (2.3:1 on white, so the chart
  always has a table view), highlight areas in accent-soft `#E2F2F3`.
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
  (to approve, one fact to check). If amber is everywhere, nothing is
  urgent.

## Typography

One family: **Geist** (via `next/font/google`, subsets `latin` and
`latin-ext` for Polish letters; check ą ę ł ń ó ś ź ż render in the build),
fallback `system-ui`. Numbers use `font-variant-numeric: tabular-nums`
everywhere data is shown. Thousands use a space ("1 300") through
next-intl's number formatter.

### Hierarchy

- Page title 22px / 650. Panel title 15px / 650. Body and tables 14px.
  Labels and table headers 12px / 600 muted. No uppercase, no letter-spaced
  labels.
- Article preview and editor: 16px / 1.7, measure ~70 characters, title
  30px / 700 (phone 19–26px). Headings inside the article follow the
  customer's site only in the plain preview, never in the panel chrome.

## Layout

- Desktop shell: 52px dark top bar (product name, site switcher, avatar
  menu) + 240px white sidebar + content on the ground colour, padding
  24px / 32px. Content width (D86, D107, D128): `max-w-page`
  for data pages (overview, articles, calendar, keywords, topic map,
  admin) and `max-w-form` for forms and detail pages are both full width
  (no max); forms and detail pages put a right
  sidebar next to the main column from 1280px (profile pages, material,
  authors, settings, article review and editor); reading pages and short
  forms ~768px. From 1792px (`3xl`) the article review and editor rails
  split into two columns so the article column stays ~800-900px.
- Spacing on a 4px grid (tokens above). Panels have 14–16px inner padding;
  more space above a heading than below it.
- Below 1024px the sidebar becomes a drawer opened from the top bar; below
  640px pages become single column and tables turn into stacked rows (title,
  then a metrics line). The phone review screen has its own layout
  (`docs/ux-plan.md`).

## Elevation & Depth

Flat. Panels use a 1px `line` border, no shadow. Only floating layers get a
shadow: dropdowns and popovers `0 12px 32px rgba(15,23,41,.16)`, the phone's
sticky decision bar `0 -4px 12px rgba(15,23,41,.06)`. Never border and wide
shadow together on the same element.

## Shapes

Buttons and inputs 6px, panels and tables 8px, menus 10px, pills (status)
fully rounded, small badges 4–5px. No card radius above 12px.

## Components

### Buttons

Height 36px (40–46px on the phone). Primary: teal fill, white 600 text.
Secondary: white with a `line` border. Only one primary per view. Every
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
reached by its `#f-` link is tinted accent soft.

### Panels and tables

White panel, 1px border, 8px radius, header row (title left, small muted
context right) divided by a line. Tables: 12px muted header on
`surface-subtle`, 12–14px row padding, numbers right-aligned, no zebra
stripes, single-line cells except the title column. No panels inside
panels.

### Inputs

36px, 6px radius, `line` border, teal border and ring on focus, error text
under the field in `bad` with the fix in words. Labels always visible above
the field (no placeholder-only labels).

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
- Search in the top bar, left of the avatar (also on phones, where the
  sidebar is a drawer): "Szukaj" with a ⌘K / Ctrl K hint, an icon only
  below 640px. Opens a command list over the page (640px wide, 12vh from
  the top): groups Strony panelu, Artykuły, Tematy, Słowa kluczowe; the
  active row in teal soft; the matched word in 600.
- Plan usage at the sidebar bottom: plan name, a thin teal meter, "3 z 8
  artykułów · 2 z 8 poprawek".
- Avatar menu (top right): initials in a circle (no Gravatar: it would send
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
