// Company profile pages and status dots (D80, D81).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIELDS, SECTIONS } from "@/lib/brief/fields.js";
import {
  PROFILE_PAGES,
  briefView,
  fieldFor,
  fieldStatus,
  groupStatus,
  pageOfField,
} from "@/lib/brief/status.js";
import {
  NAV_GROUPS,
  PROFILE_PAGE_KEYS,
  navChildren,
  navDot,
  navDotLabel,
  navPages,
} from "@/components/shell/nav.js";

const GA = { gaStatus: "connected" };

const F = (value, source = "site", confidence = "high") => ({ value, source, confidence });

describe("profile pages", () => {
  it("every section except publishing is on exactly one page; nav uses the same keys", () => {
    const placed = PROFILE_PAGES.flatMap((p) => p.sections);
    expect(new Set(placed).size).toBe(placed.length);
    expect(
      SECTIONS.map((s) => s.key)
        .filter((k) => !placed.includes(k))
        .sort(),
    ).toEqual(["publishing"]);
    expect(PROFILE_PAGE_KEYS).toEqual(PROFILE_PAGES.map((p) => p.key));
    expect(pageOfField("business.name")).toBe("company");
    expect(pageOfField("tone.style")).toBe("tone");
    expect(pageOfField("publishing.approval")).toBe("overview");
  });

  it("question paths map to their field (or a parent field)", () => {
    expect(fieldFor("services.items[0].price")).toBe("services.items");
    expect(fieldFor("industry.preset_inputs.statement_of_faith")).toBe("industry.preset_inputs");
    expect(fieldFor("authors")).toBeNull();
  });
});

describe("status dots", () => {
  it("amber for a question, conflict or low confidence; grey when empty; else green", () => {
    expect(fieldStatus({ obj: F("Firma"), question: "Czy to dobra nazwa?" })).toBe("check");
    expect(fieldStatus({ obj: F("x"), conflicts: [{ values: ["a", "b"] }] })).toBe("check");
    expect(fieldStatus({ obj: F("x", "inferred", "low") })).toBe("check");
    expect(fieldStatus({ obj: F("x", "site", "medium") })).toBe("ok");
    expect(fieldStatus({ obj: F("x", "customer", "low") })).toBe("ok");
    expect(fieldStatus({ obj: F([], "missing", "low") })).toBe("empty");
    expect(fieldStatus({ obj: undefined })).toBe("empty");
  });

  it("pages: amber beats grey, grey only for empty main fields", () => {
    const brief = {
      business: {
        name: F("Firma Testowa"),
        summary: F("Pompy ciepła", "site", "low"),
        money_pages: F(["https://x.pl/uslugi"]),
        phone: F(null, "missing", "low"),
      },
      audience: { primary: F(null, "missing", "low"), problems: F(["koszty"]) },
      tone: {
        address_form: F("informal"),
        style: F("prosto"),
        say_dont_say: F([{ always: "my", never: "klient" }]),
      },
      questions: [{ field: "tone.style", question: "Jak piszecie?" }],
    };
    const v = briefView(brief);
    const page = (k) => v.pages.find((p) => p.key === k);
    expect(page("company")).toMatchObject({ status: "check", check: 1 });
    expect(page("audience")).toMatchObject({ status: "empty", check: 0, empty: 1 });
    expect(page("tone")).toMatchObject({ status: "check", check: 1 });
    expect(v.status).toBe("check");
    expect(v.questions[0]).toMatchObject({ target: "tone.style", page: "tone", hidden: false });
    // Secondary empty fields never turn a page grey.
    const company = v.sections.get("business");
    expect(company.fields.find((f) => f.field.path === "business.phone").status).toBe("empty");
  });

  it("a group with no main fields counts all of them (J.9: Publikacja)", () => {
    const row = (status, main = false) => ({ status, field: { main } });
    expect(groupStatus([row("empty")])).toBe("empty");
    expect(groupStatus([row("ok"), row("empty")])).toBe("empty");
    expect(groupStatus([row("ok")])).toBe("ok");
    // With a main field, empty secondary ones still don't count.
    expect(groupStatus([row("ok", true), row("empty")])).toBe("ok");
    expect(groupStatus([row("ok", true), row("check")])).toBe("check");
    expect(groupStatus([])).toBe("empty");
  });

  it("hides approval settings once the profile was approved", () => {
    const brief = { publishing: { approval: F("always_manual") } };
    const before = briefView(brief)
      .sections.get("publishing")
      .fields.map((f) => f.field.path);
    const after = briefView(brief, { settingsMoved: true })
      .sections.get("publishing")
      .fields.map((f) => f.field.path);
    expect(before).toContain("publishing.approval");
    expect(after).not.toContain("publishing.approval");
  });

  it("every registry field is reachable from the view", () => {
    const v = briefView({ industry: { preset_inputs: F({ statement_of_faith: "x" }) } });
    const shown = [...v.sections.values()].flatMap((s) => s.fields.map((f) => f.field.path));
    expect(shown.sort()).toEqual(FIELDS.map((f) => f.path).sort());
  });
});

describe("sidebar dots", () => {
  it("connection and profile dots", () => {
    expect(navDot("connection", { connectionStatus: "connected" })).toBe("ok");
    expect(navDot("connection", { connectionStatus: "stale" })).toBe("check");
    expect(navDot("connection", { connectionStatus: "disconnected" })).toBe("bad");
    expect(navDot("connection", { connectionStatus: "pending" })).toBe("check");
    // D175: Google green when connected, amber when it waits for the
    // customer, no dot when never connected, disconnected or in progress.
    expect(navDot("google", { googleStatus: "connected" })).toBe("ok");
    expect(navDot("google", { googleStatus: "reconnect" })).toBe("check");
    expect(navDot("google", { googleStatus: "failed" })).toBe("check");
    for (const s of [null, "authorizing", "locating", "verifying", "disconnected"]) {
      expect(navDot("google", { googleStatus: s })).toBe(null);
    }
    // Połączenia shows the worse of the two, with the label of its cause.
    const both = (connectionStatus, googleStatus) => ({ connectionStatus, googleStatus });
    expect(navDot("connections", both("connected", "reconnect"))).toBe("check");
    expect(navDotLabel("connections", both("connected", "reconnect"), "check")).toBe(
      "googleDot.check",
    );
    expect(navDot("connections", both("disconnected", "reconnect"))).toBe("bad");
    expect(navDot("connections", both("connected", null))).toBe("ok");
    expect(navDot("connections", both("stale", "failed"))).toBe("check");
    expect(navDotLabel("connections", both("stale", "failed"), "check")).toBe(
      "connectionDot.check",
    );
    // Google Analytics has its own dot (L.1); "choose" waits for the customer.
    expect(navDot("ga", { gaStatus: "connected" })).toBe("ok");
    for (const s of ["choose", "reconnect", "failed"]) {
      expect(navDot("ga", { gaStatus: s })).toBe("check");
    }
    for (const s of [null, "authorizing", "locating", "disconnected"]) {
      expect(navDot("ga", { gaStatus: s })).toBe(null);
    }
    const three = { connectionStatus: "connected", googleStatus: "connected", gaStatus: "choose" };
    expect(navDot("connections", three)).toBe("check");
    expect(navDotLabel("connections", three, "check")).toBe("googleDot.check");
    expect(navDot("profile", { profile: null })).toBe("empty");
    expect(navDot("profile", { profile: { draft: true, status: "ok" } })).toBe("check");
    // Approved: done, even with optional fields left (F4).
    expect(navDot("profile", { profile: { draft: false, status: "check" } })).toBe("ok");
    expect(navDot("profile.tone", { profile: { pages: { tone: "ok" } } })).toBe("ok");
  });

  it("search lists each page once, sub-pages included", () => {
    const paths = navPages().map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(
      expect.arrayContaining([
        "/brief",
        "/brief/tone",
        "/connections/wordpress",
        "/connections/search-console",
        "/connections/analytics",
      ]),
    );
    const sources = navPages(GA).find((p) => p.path === "/analytics/sources");
    expect(sources.parent).toBe("analytics");
    expect(navPages().find((p) => p.path === "/results").parent).toBe(null);
  });

  it("Analityka's sub-pages only once Google Analytics is connected", () => {
    const analytics = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === "analytics");
    expect(navChildren(analytics, { gaStatus: null })).toBe(null);
    expect(navChildren(analytics, { gaStatus: "choose" })).toBe(null);
    expect(navChildren(analytics, GA).length).toBe(6);
    const without = navPages({ gaStatus: "none" }).map((p) => p.path);
    expect(without).toContain("/analytics");
    expect(without.some((p) => p.startsWith("/analytics/"))).toBe(false);
    expect(navPages(GA).map((p) => p.path)).toContain("/analytics/conversions");
  });

  it("search sections: the heading exists in the copy and its anchor on the page", () => {
    const messages = JSON.parse(readFileSync("messages/pl.json", "utf8"));
    const pages = navPages(GA).filter((p) => p.sections);
    expect(pages.length).toBeGreaterThan(5);
    for (const p of pages) {
      const file = `src/app/app/sites/[id]${p.path}/page.js`;
      const code = readFileSync(file, "utf8");
      for (const s of p.sections) {
        const text = s.label.split(".").reduce((o, k) => o?.[k], messages);
        expect(typeof text, s.label).toBe("string");
        expect(code, `${file} #${s.id}`).toContain(`id="${s.id}"`);
      }
    }
  });
});
