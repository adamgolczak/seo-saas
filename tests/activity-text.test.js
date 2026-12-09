// Dziennik pracy texts (D67): every event code reads as a full Polish
// sentence, with no unfilled {placeholder} and no ICU error.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createFormatter, createTranslator } from "use-intl/core";
import { SITE_EVENT_CODES } from "@/db/schema/index.js";
import { detailOf, hrefOf, titleOf, toneOf } from "@/lib/activity-text.js";
import { planParams } from "@/lib/events.js";

const messages = JSON.parse(readFileSync(new URL("../messages/pl.json", import.meta.url), "utf8"));
const errors = [];
const t = createTranslator({
  locale: "pl",
  messages,
  namespace: "Activity.events",
  onError: (e) => errors.push(e.message),
});
const format = createFormatter({ locale: "pl", timeZone: "Europe/Warsaw" });

const plan = {
  summary: { fetched: 64, dropped_filtered: 21, dropped_duplicates: 7, new_in_bank: 36 },
  clusters: [
    {
      keywords: [
        { keyword: "a", role: "skip" },
        { keyword: "b", role: "primary" },
      ],
    },
  ],
};
const SAMPLES = {
  brief_ready: [{ versionNo: 2 }],
  material_ready: [{ materialId: "m1", topics: 3 }],
  plan_done: [
    planParams({
      seed: "piec gazowy",
      plan,
      planned: 2,
      alreadyPlanned: ["x"],
      clashes: [
        { code: "same_intent", keyword: "awaria pieca", with: "Przegląd pieca" },
        { code: "covered", keyword: "serwis pieca", url: "https://hydro.pl/serwis" },
      ],
    }),
  ],
  plan_no_fit: [planParams({ seed: "piec", plan, planned: 0 })],
  plan_failed: [
    { seed: "piec", reason: "check", manual: false },
    { seed: "piec", reason: "market", manual: false },
    { title: "Jak wybrać piec?", reason: "check", manual: true },
  ],
  own_title_checked: [
    { title: "Jak wybrać piec?", keyword: "jaki piec", volume: 1300 },
    { title: "Jak wybrać piec?", keyword: "jaki piec", volume: null },
  ],
  topic_swapped_unapproved: [{ title: "A", written: "B" }],
  topic_to_reserve_unapproved: [{ title: "A" }],
  topic_moved_late: [{ title: "A", date: "2026-12-10T08:00:00.000Z" }],
  article_ready: [
    { title: "A", manual: true, dueAt: null },
    { title: "A", manual: false, dueAt: "2026-12-10T08:00:00.000Z" },
  ],
  article_delayed: [{ title: "A" }],
  article_swapped: [
    { title: "A", duplicate: false, written: "B", toReserve: true },
    { title: "A", duplicate: false, technical: true, written: "B", toReserve: true },
    { title: "A", duplicate: true, written: null, toReserve: false },
  ],
  revision_done: [
    { title: "A", pending: false },
    { title: "A", pending: true },
  ],
  revision_failed: [{ title: "A" }],
  article_published: [{ title: "A", url: "https://hydro.pl/a/" }],
  article_publish_retry: [{ title: "A" }],
  site_offline: [{ since: "2026-12-10T08:00:00.000Z" }],
  site_online: [{}],
  article_approved: [{ title: "Przegląd pieca", by: "Anna Nowak", byId: "u1" }],
  headless_problem: [
    {
      problems: [
        "wp_indexable",
        "public_unreachable",
        "public_noindex",
        "public_no_title",
        "public_no_description",
        "public_no_schema",
        "public_wp_address",
      ],
      wpUrl: "https://wp.firma.pl/",
      url: "https://firma.pl/",
    },
  ],
  headless_ok: [{}],
  google_connected: [
    { property: "sc-domain:firma.pl", added: false },
    { property: "https://firma.pl/", added: true },
  ],
  google_reconnect: [{}],
  ga_connected: [{ property: "Firma" }],
  ga_reconnect: [{}],
  article_writing_now: [
    { title: "Przegląd pieca", first: true },
    { title: "Przegląd pieca", first: false, by: "Anna Nowak", byId: "u1" },
  ],
  article_edited: [{ title: "Przegląd pieca", by: "Anna Nowak", byId: "u1" }],
  revision_requested: [
    { title: "Przegląd pieca", by: "Anna Nowak", byId: "u1", request: "Dodaj ceny." },
  ],
  review_sent: [
    { title: "Przegląd pieca", by: "Anna Nowak", byId: "u1", to: "Jan Kowalski", emailed: "yes" },
    { title: "Przegląd pieca", by: "Anna Nowak", byId: "u1", to: "Jan Kowalski", emailed: "no" },
  ],
  review_comment: [
    { title: "Przegląd pieca", by: "Jan Kowalski", linkId: "l1", comment: "Za długi wstęp." },
  ],
  review_approved: [{ title: "Przegląd pieca", by: "Jan Kowalski", linkId: "l1" }],
  consent_sent: [
    { title: "Przegląd pieca", to: "Anna Nowak", again: "no" },
    { title: "Przegląd pieca", to: "Anna Nowak", again: "yes" },
  ],
  consent_waiting: [{ title: "Przegląd pieca", author: "Anna Nowak", version: "v1" }],
  consent_refused: [
    {
      title: "Przegląd pieca",
      by: "Anna Nowak",
      reason: "Nie zgadzam się z akapitem 2.",
      linkId: "l1",
    },
  ],
  article_tk_repaired: [
    { title: "A", approved: true },
    { title: "A", approved: false },
  ],
  article_tk_waiting: [{ title: "A" }],
  article_updated: [{ title: "A", url: "https://firma.pl/a/" }],
  article_wp_edited: [
    { title: "A", unsent: false },
    { title: "A", unsent: true },
  ],
  article_wp_status: [
    { title: "A", live: false },
    { title: "A", live: true },
    { title: "A", live: false, held: true },
  ],
  article_index_ok: [{ title: "A", url: "https://firma.pl/a/" }],
  article_index_problem: [
    {
      title: "A",
      url: "https://firma.pl/a/",
      problems: ["http", "noindex", "canonical", "not_in_sitemap"],
      status: 404,
      canonical: "https://firma.pl/",
      sitemap: "https://firma.pl/wp-sitemap.xml",
    },
    { title: "A", problems: ["unreachable", "no_sitemap"], status: null },
  ],
};

describe("Dziennik pracy texts", () => {
  it("has samples for every event code", () => {
    expect(Object.keys(SAMPLES).sort()).toEqual([...SITE_EVENT_CODES].sort());
  });

  it("renders every code without errors or leftover placeholders", () => {
    for (const code of SITE_EVENT_CODES) {
      for (const params of SAMPLES[code]) {
        const ev = { code, params };
        const title = titleOf(t, ev);
        const detail = detailOf(t, ev, format);
        expect(title, code).not.toMatch(/[{}]|Activity\./);
        expect(detail, code).not.toMatch(/[{}]|Activity\./);
        expect(title.length, code).toBeGreaterThan(5);
        expect(detail.length, code).toBeGreaterThan(5);
      }
    }
    expect(errors).toEqual([]);
  });

  it("plan texts carry the counts and an example of each reason", () => {
    const ev = { code: "plan_done", params: SAMPLES.plan_done[0] };
    expect(titleOf(t, ev)).toBe("Zaplanowaliśmy 2 nowe tematy z frazy „piec gazowy”");
    const d = detailOf(t, ev, format);
    expect(d).toContain("Sprawdziliśmy 64 frazy. Do banku słów kluczowych: 36, odrzucone: 21");
    expect(d).toContain("(np. „awaria pieca” i „Przegląd pieca”)");
    expect(d).toContain("(np. „serwis pieca”)");
    expect(d).toContain("1 temat był już w kalendarzu.");
    expect(d).toContain("Słowa kluczowe): 1.");
    expect(titleOf(t, { code: "plan_done", params: { planned: 5, seed: "x" } })).toBe(
      "Zaplanowaliśmy 5 nowych tematów z frazy „x”",
    );
  });

  it("lists every indexing problem in the event", () => {
    const d = detailOf(
      t,
      { code: "article_index_problem", params: SAMPLES.article_index_problem[0] },
      format,
    );
    expect(d).toContain("zwraca błąd 404.");
    expect(d).toContain("„noindex”");
    expect(d).toContain("Adres kanoniczny wskazuje inną stronę.");
    expect(d).toContain("Artykułu nie ma w mapie witryny.");
    expect(d).toContain("Co poprawić, piszemy na stronie artykułu.");
  });

  it("links to the article, the topic or the profile", () => {
    expect(hrefOf("s", { code: "article_ready", articleId: "a" })).toBe("/app/sites/s/articles/a");
    expect(hrefOf("s", { code: "plan_failed", calendarItemId: "i" })).toBe(
      "/app/sites/s/calendar/i",
    );
    expect(hrefOf("s", { code: "brief_ready" })).toBe("/app/sites/s/brief");
    expect(hrefOf("s", { code: "plan_done" })).toBeNull();
  });
});

describe("failed article in Dziennik (J.1, F2, F3)", () => {
  const ev = (params) => ({
    code: "article_swapped",
    articleId: "a",
    params: { title: "A", ...params },
  });

  it("the customer reads the outcome, not why our check failed", () => {
    const quality = ev({ toReserve: true, slot: "2026-12-10T08:00:00.000Z" });
    const customer = detailOf(t, quality, format);
    expect(customer).not.toContain("kontroli");
    expect(customer).toContain("Temat wrócił do rezerwy");
    expect(customer).toContain("Zaakceptuj jeden z czekających tematów");
    expect(detailOf(t, quality, format, { isAdmin: true })).toContain("kontroli jakości");
    const technical = ev({ technical: true, written: "B" });
    expect(detailOf(t, technical, format)).toBe("W jego terminie ukaże się „B”.");
    expect(detailOf(t, technical, format, { isAdmin: true })).toContain("problem techniczny");
  });

  it("a duplicate is said to everyone; nothing else to say means the rest stays", () => {
    expect(detailOf(t, ev({ duplicate: true }), format)).toContain("jest już artykuł");
    expect(detailOf(t, ev({}), format)).toBe("Pozostałe artykuły z kalendarza piszemy bez zmian.");
  });

  it("links to the topic in Kalendarz, not the hidden article", () => {
    expect(hrefOf("s", ev({ toReserve: true }))).toBe("/app/sites/s/calendar?tab=reserve");
    expect(hrefOf("s", ev({ toReserve: true, slot: "2026-12-10T08:00:00.000Z" }))).toBe(
      "/app/sites/s/calendar",
    );
  });
});

describe("toneOf (F44)", () => {
  const tones = ["ok", "check", "bad", "empty"];

  it("gives every event code a StatusDot tone", () => {
    for (const code of SITE_EVENT_CODES) expect(tones).toContain(toneOf({ code, params: {} }));
  });

  it("marks problems apart from routine entries", () => {
    expect(toneOf({ code: "site_offline" })).toBe("check");
    expect(toneOf({ code: "site_online" })).toBe("ok");
    expect(toneOf({ code: "plan_failed" })).toBe("bad");
    expect(toneOf({ code: "revision_failed" })).toBe("bad");
    expect(toneOf({ code: "article_tk_waiting" })).toBe("check");
    expect(toneOf({ code: "article_published" })).toBe("ok");
    expect(toneOf({ code: "topic_moved_late" })).toBe("empty");
    expect(toneOf({ code: "article_wp_status", params: { live: true } })).toBe("ok");
    expect(toneOf({ code: "article_wp_status", params: { held: true } })).toBe("check");
  });
});
