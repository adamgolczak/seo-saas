# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- Primary: owners and staff of small Polish businesses and organisations
  with a WordPress site (Adam's existing web clients first, a church as the
  first test customer). Not SEO specialists, not technical. They paid so
  they don't have to think about SEO.
- They mostly ignore the panel. They come in when an email says something
  needs them (an article to review, a topic to approve, a broken
  connection), usually on the phone. Real editing happens on a computer.
- Secondary: Adam as admin (`/admin`): sites, limits, costs, failed jobs.

## Product Purpose

Done-for-you SEO. The app researches keywords, plans a calendar, writes two
Polish articles a week, the customer reviews them, and a WordPress plugin
publishes them. SEO results are the product; articles are the vehicle.
Success for the customer: articles go out on time, sound like them, and
nothing wrong reaches their site, with as little of their time as possible.

## Positioning

A done-for-you service in Polish quality, not a writing tool. Every article
passes hard quality gates (lint, fact check, verse checks for churches)
before it can reach a site; the customer keeps the last word (their edits
always win, nothing is overwritten silently).

## Operating Context

- Entry is an email link to one task, not a dashboard visit.
- Approve or ask for changes on the phone; edit text on a computer.
- Articles wait in a review window (1 to 7 days, or always manual for
  church, health and legal sites), then publish at the chosen hour.
- Long background work is normal: site reading, planning, writing (Batch
  API, up to hours). The customer must never wait on a spinner or refresh
  by hand.

## Capabilities and Constraints

- Next.js 16 App Router, Tailwind CSS 4, next-intl. UI text in Polish via
  `messages/pl.json`, English later; never hard-coded.
- Screens today: sites, site overview, brief (profile), authors, calendar,
  keyword bank, billing, connect, admin.
- M5 adds: review queue, article review, article editor (title, body as a
  visual editor over Markdown, SEO fields, slug, category, tags, author,
  featured image, FAQ), revisions with a monthly quota.
- Body locked when WordPress holds content the editor can't round-trip
  (D29). AI results never overwrite newer customer edits (R10).
- No WebSocket in v1: polling with `router.refresh()`.

## Brand Commitments

- Brand: PodbijSEO (podbijseo.pl). Plugin display name "PodbijSEO"; slug stays `seo-articles` (D36, D155).
  The panel's look must accept a later name, logo and accent colour without
  a redesign.
- Look (decided by Adam, 2026-12-06): a professional SEO tool, at Ahrefs'
  level of polish (Surfer SEO for the editor: checks beside the text), in a
  look of our own. SEO data is visible (keyword, monthly searches,
  difficulty, later positions) so customers see what they pay for, but
  every number has a plain Polish label and the review flow stays simple.
- Voice: plain, calm Polish. Never "AI magic": no robots, sparkles or
  wording that makes the customer feel a machine wrote their articles.

## Evidence on Hand

- Real test sites: lifehousepoznan.pl (church) and a local test WordPress.
- No testimonials, customer logos, results or metrics yet. Do not invent
  them.

## Product Principles

1. Pay and forget: every screen asks for as few decisions as possible;
   control is there when wanted, never in the way.
2. Read it as it will be published: review happens on the article in its
   final form, not on a summary.
3. The customer's word wins: their edits and choices are never overwritten,
   and the UI shows whose version is current.
4. Nobody waits blind: background work shows steps, a time to expect, and
   an email when done.
5. Written for them, not by a machine: no AI theatrics in look or copy.

## Accessibility & Inclusion

- WCAG 2.2 AA. Non-technical, possibly older users: generous tap targets,
  readable body size on the phone, keyboard and screen-reader fallbacks for
  every drag interaction (calendar "Wyżej" / "Niżej").
