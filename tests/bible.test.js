// M6 presets, pure parts: verse references, filling, the credit line, the
// WordPress round trip, feasts and seasonal scheduling, church profiles.
import { describe, expect, it } from "vitest";
import { BOOKS, osisBook } from "@/lib/bible/books.js";
import {
  describePlaceholder,
  fillPlain,
  formatRefPl,
  osisFromPl,
  refLabel,
  parseRef,
  placeholdersIn,
  verseTextHtml,
  verseTextPlain,
  versionTexts,
} from "@/lib/bible/refs.js";
import { parseVpl, readUbg } from "@/lib/bible/load.js";
import { brokenVerses, isOsis, renderMarkdown } from "@/lib/articles/markdown.js";
import { renderPublishHtml, fillHtmlBody } from "@/lib/articles/publish-html.js";
import { importBody, unfillVerses } from "@/lib/articles/wp-html.js";
import { publishBlock } from "@/lib/articles/publish.js";
import { lintMessage } from "@/lib/articles/lint-messages.js";
import { checkPublishBefore, easterSunday, upcomingFeasts } from "@/lib/planning/feasts.js";
import { spreadTopics } from "@/lib/planning/schedule.js";
import { seasonalInput } from "@/lib/planning/runs.js";
import { churchInputs, promptPresetsFor } from "@/lib/brief/presets.js";

const verses = new Map([
  ["John.3.16", { text: "Tak bowiem Bóg [umiłował] świat.", refPl: "J 3,16" }],
  ["Rom.8.28-30", { text: "A wiemy. Bo tych. A tych.", refPl: "Rz 8,28-30" }],
]);
const CREDIT = "Cytaty biblijne: Uwspółcześniona Biblia Gdańska, © 2018 Fundacja Wrota Nadziei";

describe("books and references", () => {
  it("has the 66 books in canon order with UBG abbreviations", () => {
    expect(BOOKS).toHaveLength(66);
    expect(BOOKS[0]).toMatchObject({ vpl: "GEN", osis: "Gen", abbrevPl: "Rdz", position: 1 });
    expect(BOOKS.find((b) => b.osis === "John").abbrevPl).toBe("J");
    expect(BOOKS.find((b) => b.osis === "1Cor").abbrevPl).toBe("1Kor");
    expect(BOOKS[65]).toMatchObject({ osis: "Rev", abbrevPl: "Obj", position: 66 });
  });

  it("accepts the codes models write instead of OSIS", () => {
    expect(osisBook("Php")).toBe("Phil");
    expect(osisBook("psalm")).toBe("Ps");
    expect(osisBook("JHN")).toBe("John");
    expect(osisBook("Hezekiah")).toBeNull();
  });

  it("parses single verses, ranges and ranges across chapters", () => {
    expect(parseRef("John.3.16")).toEqual({ book: "John", c1: 3, v1: 16, c2: 3, v2: 16 });
    expect(parseRef("Rom.8.28-30")).toEqual({ book: "Rom", c1: 8, v1: 28, c2: 8, v2: 30 });
    expect(parseRef("Rom.8.38-9.2")).toEqual({ book: "Rom", c1: 8, v1: 38, c2: 9, v2: 2 });
    expect(parseRef("Rom.8.38-Rom.9.2")).toEqual({ book: "Rom", c1: 8, v1: 38, c2: 9, v2: 2 });
    expect(parseRef("Php.4.13")?.book).toBe("Phil");
    for (const bad of ["Flp 4,13", "John.3", "Rom.8.30-28", "Rom.9.1-8.2", "Xyz.1.1", "John.0.1"]) {
      expect(parseRef(bad), bad).toBeNull();
    }
    expect(isOsis("John.3.16")).toBe(true);
    expect(brokenVerses("{{verse:Flp 4,13}} {{ref:Php.4.13}} {{verse:John.3")).toEqual([
      "{{verse:Flp 4,13}}",
      "{{verse:John.3",
    ]);
  });

  it("formats Polish references", () => {
    expect(formatRefPl(parseRef("John.3.16"))).toBe("J 3,16");
    expect(formatRefPl(parseRef("Rom.8.28-30"))).toBe("Rz 8,28-30");
    expect(formatRefPl(parseRef("Rom.8.38-9.2"))).toBe("Rz 8,38–9,2");
  });

  it("shows added words in italics in HTML and without brackets as text, words unchanged", () => {
    expect(verseTextHtml("że światłość [była] dobra <x>")).toBe(
      "że światłość <em>była</em> dobra &lt;x&gt;",
    );
    expect(verseTextPlain("że światłość [była] dobra")).toBe("że światłość była dobra");
  });

  it("finds placeholders in every text field and fills plain text", () => {
    const v = {
      title: "Co mówi {{ref:John.3.16}}",
      bodyFormat: "markdown",
      bodyMarkdown: "{{verse:John.3.16}} i {{verse:John.3.16}}",
      faq: [{ question: "?", answer: "{{verse:Rom.8.28-30}}" }],
    };
    expect(placeholdersIn(versionTexts(v))).toEqual([
      { kind: "ref", ref: "John.3.16" },
      { kind: "verse", ref: "John.3.16" },
      { kind: "verse", ref: "Rom.8.28-30" },
    ]);
    expect(fillPlain("Jak pisze {{verse:John.3.16}} ({{ref:John.3.16}})", verses)).toBe(
      "Jak pisze „Tak bowiem Bóg umiłował świat.” (J 3,16 UBG) (J 3,16)",
    );
    expect(fillPlain("{{verse:Ps.151.1}}", verses)).toBe("{{verse:Ps.151.1}}");
  });
});

describe("verse references typed in Polish (editor field, F18)", () => {
  it("reads UBG abbreviations, names, Roman numerals and both separators", () => {
    const cases = {
      "J 3,16": "John.3.16",
      "j 3:16": "John.3.16",
      "Jana 3,16": "John.3.16",
      "1 Kor 13,4-7": "1Cor.13.4-7",
      "I Kor 13,4–7": "1Cor.13.4-7",
      "1Kor13,4": "1Cor.13.4",
      "Rz 8,28–9,2": "Rom.8.28-9.2",
      "Łk 2,1": "Luke.2.1",
      "Lk. 2, 1": "Luke.2.1",
      "1 J 1,9": "1John.1.9",
      "III J 1,2": "3John.1.2",
      "Jk 1,5": "Jas.1.5",
      "Jak 1,5": "Jas.1.5",
      "Iz 53,5": "Isa.53.5",
      "Jon 1,1": "Jonah.1.1",
      "Obj 21,4": "Rev.21.4",
      "Ap 21,4": "Rev.21.4",
      "Księga Rodzaju 1,1": "Gen.1.1",
      "Php.4.13": "Phil.4.13",
      "John.3.16": "John.3.16",
    };
    for (const [input, osis] of Object.entries(cases)) expect(osisFromPl(input), input).toBe(osis);
  });

  it("refuses what isn't one verse or range", () => {
    for (const input of ["", "Ps 23", "foo 3,16", "J 3,16-15", "J 3", "{{verse:John.3.16}}"]) {
      expect(osisFromPl(input), input).toBeNull();
    }
  });

  it("labels placeholders the way people read them", () => {
    expect(refLabel("John.3.16")).toBe("J 3,16");
    expect(refLabel("Jan 3:16x")).toBe("Jan 3:16x");
    expect(describePlaceholder("{{verse:Rom.8.28-30}}")).toMatchObject({
      kind: "verse",
      ref: "Rom.8.28-30",
      label: "Rz 8,28-30",
      closed: true,
    });
    expect(describePlaceholder("{{verse:John.3")).toMatchObject({
      closed: false,
      raw: "{{verse:John.3",
    });
    expect(
      describePlaceholder(
        "verse not found in the Bible text: {{ref:John.99.1}}; use a reference that exists",
      ),
    ).toMatchObject({ kind: "ref", ref: "John.99.1", label: "J 99,1", raw: "{{ref:John.99.1}}" });
    expect(lintMessage("invalid verse placeholder: {{…:Jan 3:16}}").values.ref).toBe("Jan 3:16");
  });

  it("shows chips in the preview as Polish references", () => {
    expect(renderMarkdown("Zob. {{ref:Rom.8.28-30}}.")).toContain(">Rz 8,28-30</span>");
  });
});

describe("UBG download", () => {
  it("reads the committed zip, checks its sha256 and keeps the text unchanged", () => {
    const { verses: all } = readUbg();
    expect(all).toHaveLength(31102);
    const john = all.find((v) => v.osisBook === "John" && v.chapter === 3 && v.verse === 16);
    expect(john.text).toBe(
      "Tak bowiem Bóg umiłował świat, że dał swego jednorodzonego Syna, aby każdy, kto w niego wierzy, nie zginął, ale miał życie wieczne.",
    );
    const gen = all.find((v) => v.osisBook === "Gen" && v.chapter === 1 && v.verse === 4);
    expect(gen.text).toContain("[była]");
  });

  it("refuses a changed download and unexpected lines", () => {
    expect(() => readUbg({ ...readUbgSource(), sha256: "0".repeat(64) })).toThrow(/changed/);
    expect(() => parseVpl("GEN 1:1 Na początku.\nXYZ 1:1 coś")).toThrow(/unknown book/);
    expect(() => parseVpl("GEN 1 Na początku.")).toThrow(/format/);
    expect(parseVpl("﻿GEN 1:1 Na początku.  \n")).toEqual([
      { osisBook: "Gen", chapter: 1, verse: 1, text: "Na początku." },
    ]);
  });
});

function readUbgSource() {
  // The real source with only the expected hash changed (the file stays the same).
  return {
    code: "UBG",
    file: new URL("../data/bible/polubg_vpl.zip", import.meta.url).pathname,
    entry: "polubg_vpl.txt",
    verses: 31102,
  };
}

describe("rendering filled verses", () => {
  it("preview shows the text, a missing one stays a broken chip", () => {
    const html = renderMarkdown(
      "A: {{verse:John.3.16}} B: {{ref:Rom.8.28-30}} C: {{verse:Ps.151.1}}",
      {
        verses,
      },
    );
    expect(html).toContain("„Tak bowiem Bóg <em>umiłował</em> świat.” (J 3,16 UBG)");
    expect(html).toContain('verse-filled" data-verse="Rom.8.28-30" data-kind="ref"');
    expect(html).toContain('class="verse verse-broken" data-verse="Ps.151.1"');
    // Without a lookup: chips, broken only by shape.
    expect(renderMarkdown("{{verse:John.3.16}}")).toContain('class="verse" data-verse="John.3.16"');
  });

  it("publish fills the body and adds the credit line once, only for a quote", () => {
    const html = renderPublishHtml("{{verse:John.3.16}}\n\nI {{verse:John.3.16}}.", {
      verses,
      credit: CREDIT,
    });
    expect(html.match(/seoa-verse/g)).toHaveLength(2);
    expect(html.match(/seoa-bible-credit/g)).toHaveLength(1);
    expect(html.endsWith(`<small>${CREDIT}</small></p>`)).toBe(true);
    const refOnly = renderPublishHtml("Zob. {{ref:John.3.16}}.", { verses, credit: CREDIT });
    expect(refOnly).not.toContain("seoa-bible-credit");
    const faqOnly = renderPublishHtml("Tekst.", { verses, credit: CREDIT, quotedElsewhere: true });
    expect(faqOnly).toContain("seoa-bible-credit");
    // Without a lookup (the import's comparison) a placeholder is plain text.
    expect(renderPublishHtml("{{verse:John.3.16}}")).toBe("<p>{{verse:John.3.16}}</p>");
  });

  it("fills placeholders typed into an HTML body", () => {
    const { html, quoted } = fillHtmlBody("<p>{{verse:John.3.16}} {{verse:Ps.151.1}}</p>", {
      verses,
    });
    expect(quoted).toBe(true);
    expect(html).toContain('data-verse="John.3.16"');
    expect(html).toContain("{{verse:Ps.151.1}}");
  });

  it("a WordPress edit turns verses back into placeholders and drops the credit line", () => {
    const md = "## Miłość\n\nJezus mówi: {{verse:John.3.16}} Zob. {{ref:Rom.8.28-30}}.\n\nKoniec.";
    const html = renderPublishHtml(md, { siteUrl: "https://x.pl", verses, credit: CREDIT });
    expect(importBody(html, { siteUrl: "https://x.pl" })).toEqual({
      bodyFormat: "markdown",
      bodyMarkdown: md,
      bodyHtml: null,
    });
    // Words changed inside a verse don't survive: the licence keeps the text as it is.
    const edited = html.replace("Tak bowiem", "Tak oto").replace("Koniec.", "Koniec!");
    expect(importBody(edited, { siteUrl: "https://x.pl" }).bodyMarkdown).toBe(
      md.replace("Koniec.", "Koniec!"),
    );
    expect(unfillVerses("<p>Bez wersetów.</p>")).toBe("<p>Bez wersetów.</p>");
  });

  it("publishBlock: placeholders block only when the lookup says one is missing", () => {
    const base = {
      article: {
        id: "a",
        status: "approved",
        publishAt: new Date(Date.now() - 3 * 3600_000),
        approvedBy: "customer",
      },
      site: { status: "active", connectionStatus: "connected", approvalMode: "always_manual" },
      hasAccess: true,
      version: {
        gateStatus: "passed",
        bodyFormat: "markdown",
        bodyMarkdown: "{{verse:John.3.16}}",
      },
      revisionOpen: false,
      now: new Date(),
    };
    expect(publishBlock(base)).toBe("verses");
    expect(publishBlock({ ...base, versesMissing: false })).toBeNull();
    expect(publishBlock({ ...base, versesMissing: true })).toBe("verses");
  });

  it("names a missing verse in Polish", () => {
    expect(
      lintMessage(
        "verse not found in the Bible text: {{verse:Ps.151.1}}; use a reference that exists",
      ),
    ).toEqual({
      key: "verseMissing",
      values: { placeholder: "{{verse:Ps.151.1}}", ref: "Ps 151,1" },
    });
  });
});

describe("feasts and seasonal topics", () => {
  it("computes Western Easter", () => {
    expect(easterSunday(2025).toISOString().slice(0, 10)).toBe("2025-04-20");
    expect(easterSunday(2026).toISOString().slice(0, 10)).toBe("2026-04-05");
    expect(easterSunday(2027).toISOString().slice(0, 10)).toBe("2027-03-28");
  });

  it("lists the feasts ahead for a tradition", () => {
    const ev = upcomingFeasts("evangelical", "2026-12-06");
    expect(ev.map((f) => f.date)).toEqual(["2026-12-25", "2027-03-26", "2027-03-28"]);
    expect(ev[2].name).toBe("Wielkanoc");
    const cat = upcomingFeasts("catholic", "2026-12-06").map((f) => f.name);
    expect(cat).toContain("Objawienie Pańskie (Trzech Króli)");
    expect(cat).toContain("Środa Popielcowa");
    expect(upcomingFeasts("orthodox", "2026-12-06")).toEqual([]);
    // A feast today is too late to plan for.
    expect(upcomingFeasts("evangelical", "2026-12-25")[0].date).not.toBe("2026-12-25");
  });

  it("keeps publish_before only for a feast the planner was given", () => {
    const feasts = [{ name: "Wielkanoc", date: "2027-03-28" }];
    expect(checkPublishBefore({ id: "a", publish_before: "2027-03-28" }, feasts)).toEqual({
      id: "a",
      publish_before: "2027-03-28",
    });
    expect(checkPublishBefore({ id: "a", publish_before: "2027-04-01" }, feasts)).toEqual({
      id: "a",
    });
    expect(checkPublishBefore({ id: "a", publish_before: "2027-03-28" }, undefined)).toEqual({
      id: "a",
    });
    expect(checkPublishBefore({ id: "a" }, feasts)).toEqual({ id: "a" });
  });

  it("gives church sites today and the feasts, nobody else", () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const church = { industryCode: "church", timezone: "Europe/Warsaw" };
    expect(seasonalInput(church, {}, now)).toMatchObject({
      today: "2026-12-06",
      feasts: [{ date: "2026-12-25" }, { date: "2027-03-26" }, { date: "2027-03-28" }],
    });
    expect(seasonalInput({ industryCode: "trades" }, {}, now)).toEqual({});
    const orthodox = { industry: { preset_inputs: { value: { tradition: "orthodox" } } } };
    expect(seasonalInput(church, orthodox, now)).toEqual({});
  });

  const DAY = 86_400_000;
  const slotsAt = (...days) => days.map((d) => ({ at: d * DAY, fixed: false }));

  it("dates a seasonal topic in the latest free slot before its feast", () => {
    const slots = slotsAt(1, 5, 10, 15, 20, 30);
    const out = spreadTopics(
      slots,
      [
        { id: "x", group: null, at: null },
        { id: "easter", group: null, at: null, before: 21 * DAY },
      ],
      { maxPerGroup: 2, seasonMs: 14 * DAY },
    );
    expect(out.get("easter")).toBe(20 * DAY);
    expect(out.get("x")).toBe(1 * DAY);
  });

  it("takes a movable topic's slot when no slot in the window is free, else waits", () => {
    const slots = [
      { at: 10 * DAY, fixed: true, group: null },
      { at: 20 * DAY, fixed: false },
      { at: 30 * DAY, fixed: false },
    ];
    const out = spreadTopics(
      slots,
      [
        { id: "a", group: null, at: 20 * DAY },
        { id: "easter", group: null, at: null, before: 21 * DAY },
      ],
      { maxPerGroup: 2, seasonMs: 14 * DAY },
    );
    expect(out.get("easter")).toBe(20 * DAY);
    expect(out.get("a")).toBe(30 * DAY);
    // Window entirely on a fixed slot or past: stays in reserve.
    const none = spreadTopics(
      [{ at: 10 * DAY, fixed: true, group: null }, ...slotsAt(30)],
      [{ id: "easter", group: null, at: null, before: 12 * DAY }],
      { maxPerGroup: 2, seasonMs: 14 * DAY },
    );
    expect(none.has("easter")).toBe(false);
  });

  it("moves a dated seasonal topic that sits outside its window", () => {
    const out = spreadTopics(
      slotsAt(1, 15, 20),
      [{ id: "easter", group: null, at: 1 * DAY, before: 21 * DAY }],
      { maxPerGroup: 2, seasonMs: 14 * DAY },
    );
    expect(out.get("easter")).toBe(20 * DAY);
  });
});

describe("church profile by tradition (D103)", () => {
  const church = { industryCode: "church" };
  const brief = (inputs) => ({ industry: { preset_inputs: { value: inputs, source: "site" } } });

  it("sends the evangelical core to evangelical and unknown churches only", () => {
    expect(promptPresetsFor(church, brief({ tradition: "evangelical" }))).toEqual([
      "church-evangelical",
    ]);
    expect(promptPresetsFor(church, brief({}))).toEqual(["church-evangelical"]);
    expect(promptPresetsFor(church, null)).toEqual(["church-evangelical"]);
    expect(promptPresetsFor(church, brief({ tradition: "catholic" }))).toEqual([]);
    expect(promptPresetsFor(church, brief({ tradition: "lutheran_reformed" }))).toEqual([]);
    expect(promptPresetsFor(church, { tradition: "orthodox" })).toEqual([]);
    expect(
      promptPresetsFor({ industryCode: "trades" }, brief({ tradition: "evangelical" })),
    ).toEqual([]);
  });

  it("reads the inputs from the stored or the plain brief", () => {
    expect(
      churchInputs(
        brief({ statement_of_faith: " Wierzymy… ", tradition: "Catholic", charismatic: "true" }),
      ),
    ).toEqual({
      statement_of_faith: "Wierzymy…",
      tradition: "catholic",
      charismatic: "true",
    });
    expect(churchInputs({ industry: { preset_inputs: { tradition: "baptist" } } })).toEqual({
      statement_of_faith: null,
      tradition: "unknown",
      charismatic: null,
    });
  });
});
