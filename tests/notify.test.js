// Notification e-mails (M7 minimum, D111 to D115): rendering, which events
// send what, and when the review reminders are due. Pure functions only;
// the sweeps are in tests/db/notify.test.js.
import { describe, expect, it } from "vitest";
import { EMAIL_KINDS, renderEmail } from "@/jobs/handlers/email-send.js";
import { emailForEvent } from "@/lib/notify/events.js";
import { reminderCandidates } from "@/lib/notify/reminders.js";
import { summaryParams, summaryWindow } from "@/lib/notify/monthly.js";
import messages from "../messages/pl.json" with { type: "json" };

const site = { name: "firma.pl", url: "https://firma.pl", timezone: "Europe/Warsaw" };
const HOUR = 60 * 60 * 1000;

describe("renderEmail (notifications)", () => {
  it("has Polish strings with a subject and body for every kind", () => {
    for (const [kind, ns] of Object.entries(EMAIL_KINDS)) {
      const strings = messages.Emails[ns];
      expect(strings, kind).toBeTruthy();
      expect(strings.subject, kind).toBeTruthy();
      expect(strings.body, kind).toBeTruthy();
    }
  });

  it("renders a customer e-mail with title, button, link and the site footer", () => {
    const e = renderEmail("article_ready_auto", {
      name: "Anna",
      site: "firma.pl",
      title: "Przegląd pieca: poradnik",
      date: "czwartek, 10 grudnia",
      url: "https://app.test/app/sites/1/articles/2",
    });
    expect(e.subject).toBe("Nowy artykuł: „Przegląd pieca: poradnik”");
    expect(e.text).toContain("Dzień dobry, Anna!");
    expect(e.text).toContain("Opublikujemy go czwartek, 10 grudnia");
    expect(e.text).toContain("Przeczytaj artykuł: https://app.test/app/sites/1/articles/2");
    expect(e.text).toContain("Ta wiadomość dotyczy strony firma.pl.");
    expect(e.html).toContain('href="https://app.test/app/sites/1/articles/2"');
  });

  it("renders the author consent e-mails (D145)", () => {
    const ask = renderEmail("review_consent", {
      site: "firma.pl",
      title: "Przegląd pieca",
      days: 14,
      url: "https://app.test/opinia/x",
    });
    expect(ask.subject).toBe("Prośba o zgodę na publikację: „Przegląd pieca”");
    expect(ask.text).toContain("z Twoim podpisem");
    expect(ask.text).toContain("bez Twojej zgody nie zostanie opublikowany");
    const no = renderEmail("consent_refused", {
      name: "Adam",
      site: "firma.pl",
      title: "Przegląd pieca",
      by: "Anna Nowak",
      reason: "Nie podpiszę akapitu 2.",
      url: "https://app.test/app/sites/1/articles/2",
    });
    expect(no.subject).toBe("Anna Nowak nie zgadza się na publikację „Przegląd pieca”");
    expect(no.text).toContain("Uzasadnienie: „Nie podpiszę akapitu 2.”");
  });

  it("escapes article titles in HTML", () => {
    const e = renderEmail("article_published", {
      name: "A",
      site: "firma.pl",
      title: "<script>x</script>",
      url: "https://a.test",
    });
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("&lt;script&gt;");
  });

  it("lists admin alert items and leaves out the site footer", () => {
    const e = renderEmail("admin_incidents", {
      name: "Adam",
      count: 2,
      url: "https://app.test/admin#problemy",
      items: [
        {
          fresh: "yes",
          since: "1.12.2026",
          kind: "Strona nie łączy się",
          where: "firma.pl",
          error: "-",
        },
        {
          fresh: "no",
          since: "1.12.2026, 10:00",
          kind: "Publikacja nie powiodła się",
          where: "b.pl",
          error: "boom",
        },
      ],
    });
    expect(e.subject).toBe("2 problemy do sprawdzenia");
    expect(e.text).toContain("- Nowy: Strona nie łączy się, firma.pl. -");
    expect(e.text).toContain(
      "- Otwarty od 1.12.2026, 10:00: Publikacja nie powiodła się, b.pl. boom",
    );
    expect(e.html).toContain("<li>");
    expect(e.text).not.toContain("Ta wiadomość dotyczy strony");
  });

  it("uses Polish plurals in the failed-jobs subject", () => {
    const subject = (count) =>
      renderEmail("admin_failed_jobs", { count, since: "x", items: [], url: "u" }).subject;
    expect(subject(1)).toBe("1 zadanie nie powiodło się");
    expect(subject(3)).toBe("3 zadania nie powiodły się");
    expect(subject(5)).toBe("5 zadań nie powiodło się");
  });
});

describe("emailForEvent (D111)", () => {
  const ev = (code, params = {}) => ({
    id: "e1",
    site_id: "s1",
    article_id: "a1",
    code,
    params: { title: "Tytuł", ...params },
  });

  it("sends the customer to the material when its topics are ready (F3)", () => {
    expect(emailForEvent(ev("material_ready", { materialId: "m1" }), site)).toMatchObject({
      kind: "material_ready",
      path: "/app/sites/s1/calendar/material/m1",
    });
  });

  it("asks for approval on manual sites and gives the date on auto-publish sites", () => {
    expect(emailForEvent(ev("article_ready", { manual: true, dueAt: null }), site)).toMatchObject({
      kind: "article_ready",
      path: "/app/sites/s1/articles/a1",
    });
    const auto = emailForEvent(
      ev("article_ready", { manual: false, dueAt: "2026-12-10T08:00:00.000Z" }),
      site,
    );
    expect(auto.kind).toBe("article_ready_auto");
    expect(auto.params.date).toBe("czwartek, 10 grudnia");
  });

  it("e-mails only a post WordPress held, not one the customer took down", () => {
    expect(emailForEvent(ev("article_wp_status", { held: true }), site).kind).toBe(
      "article_wp_held",
    );
    expect(emailForEvent(ev("article_wp_status", { live: false }), site)).toBeNull();
    expect(emailForEvent(ev("article_wp_status", { live: true }), site)).toBeNull();
  });

  it("sends the connection alerts to the connection page", () => {
    expect(emailForEvent(ev("site_offline"), site)).toMatchObject({
      kind: "site_offline",
      path: "/app/sites/s1/connections/wordpress",
      params: { site: "firma.pl" },
    });
    expect(emailForEvent(ev("site_online"), site).kind).toBe("site_online");
  });

  it("stays quiet for events that need nothing from the customer", () => {
    for (const code of [
      "plan_done",
      "plan_no_fit",
      "article_delayed",
      "article_swapped",
      "article_publish_retry",
      "article_updated",
      "article_wp_edited",
      "article_index_ok",
      "topic_moved_late",
      "article_writing_now",
    ]) {
      expect(emailForEvent(ev(code), site), code).toBeNull();
    }
  });
});

describe("reminderCandidates (D113)", () => {
  // Publish date Thursday 2026-12-10, 09:00 Warsaw (08:00 UTC).
  const row = (since, over = {}) => ({
    id: "a1",
    publish_at: new Date("2026-12-10T08:00:00Z"),
    timezone: "Europe/Warsaw",
    since: new Date(since),
    since_event_id: "ev1",
    due_sent_at: null,
    ...over,
  });

  it("reminds 2 days after the article arrived, not before", () => {
    const r = row("2026-12-05T10:00:00Z");
    expect(reminderCandidates(r, new Date("2026-12-07T09:59:00Z"))).toEqual([]);
    expect(reminderCandidates(r, new Date("2026-12-07T10:00:00Z"))).toEqual([
      { kind: "review_reminder", periodKey: "review_reminder:a1:ev1" },
    ]);
  });

  it("reminds on the planned date from 08:00 site time", () => {
    const r = row("2026-12-09T12:00:00Z");
    expect(reminderCandidates(r, new Date("2026-12-10T06:59:00Z"))).toEqual([]); // 07:59 Warsaw
    expect(reminderCandidates(r, new Date("2026-12-10T07:00:00Z"))).toEqual([
      { kind: "review_due", periodKey: "review_due:a1:2026-12-10" },
    ]);
    // Only that day ("Dziś mija..."), never the day after.
    expect(reminderCandidates(r, new Date("2026-12-11T09:00:00Z"))).toEqual([]);
  });

  it("skips the due-date reminder for an article that arrived less than 12 h before", () => {
    const r = row("2026-12-10T05:00:00Z");
    expect(reminderCandidates(r, new Date("2026-12-10T10:00:00Z"))).toEqual([]);
    expect(reminderCandidates(r, new Date("2026-12-10T17:00:00Z"))).toEqual([
      { kind: "review_due", periodKey: "review_due:a1:2026-12-10" },
    ]);
  });

  it("holds the 2-day reminder for 24 h after the due-date one", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    const r = row("2026-12-01T10:00:00Z", { due_sent_at: new Date("2026-12-10T07:00:00Z") });
    expect(reminderCandidates(r, now)).toEqual([
      { kind: "review_due", periodKey: "review_due:a1:2026-12-10" },
    ]);
    expect(reminderCandidates(r, new Date(now.getTime() + 20 * HOUR)).map((c) => c.kind)).toEqual([
      "review_reminder",
    ]);
  });
});

describe("monthly summary (D146)", () => {
  const tz = "Europe/Warsaw";
  const w = summaryWindow(new Date("2026-12-01T08:30:00Z"), tz);

  it("goes out from 09:00 site time on the 1st until the 3rd, about the month that ended", () => {
    expect(summaryWindow(new Date("2026-12-01T07:59:00Z"), tz)).toBeNull(); // 08:59 in Warsaw
    expect(w.month).toBe("2026-11");
    expect(w.from.toISOString()).toBe("2026-10-31T23:00:00.000Z");
    expect(w.to.toISOString()).toBe("2026-11-30T23:00:00.000Z");
    expect(w.nextTo.toISOString()).toBe("2026-12-31T23:00:00.000Z");
    expect(summaryWindow(new Date("2026-12-03T22:00:00Z"), tz).month).toBe("2026-11");
    expect(summaryWindow(new Date("2026-12-03T23:00:00Z"), tz)).toBeNull(); // the 4th
    expect(summaryWindow(new Date("2027-01-01T10:00:00Z"), tz).month).toBe("2026-12");
  });

  it("has nothing to say for a site without publications, plan or open matters", () => {
    const empty = { published: [], plan: [], review: 0, indexProblems: 0, offline: false };
    expect(summaryParams({ id: "s1", ...site }, w, empty)).toBeNull();
    expect(summaryParams({ id: "s1", ...site }, w, { ...empty, offline: true })).not.toBeNull();
  });

  it("lists published articles with links, open matters and the new month's plan", () => {
    const published = Array.from({ length: 12 }, (_, i) => ({
      id: `a${i}`,
      title: `Artykuł ${i + 1}`,
      at: new Date(`2026-11-${String(i + 2).padStart(2, "0")}T09:00:00Z`),
      url: i === 0 ? null : `https://firma.pl/artykul-${i + 1}/`,
    }));
    const params = summaryParams({ id: "s1", ...site }, w, {
      published,
      plan: [{ title: "Serwis pieca", at: new Date("2026-12-10T07:00:00Z") }],
      review: 2,
      indexProblems: 1,
      offline: false,
    });
    const e = renderEmail("monthly_summary", { ...params, name: "Anna" });
    expect(e.subject).toBe("Podsumowanie miesiąca: listopad 2026, firma.pl");
    expect(e.text).toContain(
      "W zeszłym miesiącu opublikowaliśmy na stronie firma.pl 12 nowych artykułów.",
    );
    expect(e.text).toContain("- Artykuł 2 (3 listopada): https://firma.pl/artykul-2/");
    // No public address yet: the article in the app.
    expect(e.text).toContain(
      "- Artykuł 1 (2 listopada): http://localhost:3100/app/sites/s1/articles/a0",
    );
    expect(e.text).not.toContain("Artykuł 11 ");
    expect(e.text).toContain("i jeszcze 2 artykuły (lista w aplikacji)");
    expect(e.text).toContain("2 artykuły czekają na Twoją akceptację lub uzupełnienie.");
    expect(e.text).toContain("1 artykuł ma problem z indeksowaniem.");
    expect(e.text).toContain("Plan na grudzień:\n- 10 grudnia: Serwis pieca");
    expect(e.text).toContain("Otwórz Przegląd: http://localhost:3100/app/sites/s1");
    expect(e.html).toContain('<a href="https://firma.pl/artykul-2/"');
  });

  it("adds the Google numbers from the DataForSEO snapshots (D168)", () => {
    const empty = { published: [], plan: [], review: 0, indexProblems: 0, offline: false };
    const baseline = { id: "b1", totalCount: 2, top10: 1 };
    const latest = { id: "b2", totalCount: 14, top10: 3 };
    const e = renderEmail("monthly_summary", {
      ...summaryParams({ id: "s1", ...site }, w, { ...empty, google: { baseline, latest } }),
      name: "Anna",
    });
    expect(e.text).toContain("W Google:");
    expect(e.text).toContain("- Strona pojawia się w Google na 14 fraz (na starcie: 2).");
    expect(e.text).toContain("- W pierwszej dziesiątce wyników: 3 frazy (na starcie: 1).");
    // Only the start so far: no comparison.
    const first = renderEmail(
      "monthly_summary",
      summaryParams({ id: "s1", ...site }, w, {
        ...empty,
        google: { baseline, latest: baseline },
      }),
    );
    expect(first.text).toContain("- Strona pojawia się w Google na 2 frazy.");
  });

  it("shows Search Console numbers instead when Google is connected (17b)", () => {
    const empty = { published: [], plan: [], review: 0, indexProblems: 0, offline: false };
    const gsc = {
      impressions: { now: 13680, prev: 9120 },
      clicks: { now: 384, prev: null },
      queries: { now: 486, before: 213 },
    };
    const google = { baseline: { id: "b1", totalCount: 2 }, latest: { id: "b2", totalCount: 3 } };
    const e = renderEmail(
      "monthly_summary",
      summaryParams({ id: "s1", ...site }, w, { ...empty, gsc, google }),
    );
    // Polish grouping uses a no-break space ("13 680").
    e.text = e.text.replace(/\u00a0/g, " ");
    expect(e.text).toContain("W Google (dane z Google Search Console):");
    expect(e.text).toContain(
      "- Wyświetlenia w wynikach Google w ostatnich 4 tygodniach: 13 680 (4 tygodnie wcześniej: 9 120).",
    );
    expect(e.text).toContain("- Wejścia z Google w ostatnich 4 tygodniach: 384.");
    expect(e.text).toContain(
      "- W ostatnim tygodniu strona pokazała się w Google na 486 fraz (przed startem: 213 tygodniowo).",
    );
    expect(e.text).not.toContain("Strona pojawia się w Google na");
  });
});
