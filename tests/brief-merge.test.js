// Brief merging (CLAUDE.md: customer values always win) and model-output repair.
import { describe, expect, it } from "vitest";
import { FIELDS, FIELD_BY_PATH, coerceValue, valueSchema } from "@/lib/brief/fields.js";
import {
  applyCustomerFields,
  briefForModel,
  getPath,
  guidelinesProposal,
  mergeFieldRun,
  needsReview,
  normalizeAiBrief,
  renderAppOwned,
  stripDrafts,
} from "@/lib/brief/merge.js";
import { detectedFlags, presetFlagsFromSite } from "@/lib/brief/presets.js";

const F = (value, source = "site", confidence = "high") => ({ value, source, confidence });

function aiReply(overrides = {}) {
  return {
    version: 1,
    site_url: "https://hydro.pl",
    language: "pl",
    search: { country: F("PL", "inferred"), language: F("pl", "inferred"), location: F("Poznań") },
    business: {
      name: F("Hydro-Serwis"),
      summary: F("Hydraulik w Poznaniu — awarie 24/7."),
      money_pages: F(["https://hydro.pl/kontakt/"]),
      phone: F("600 100 200"),
    },
    tone: { address_form: F("informal", "inferred", "medium") },
    experience: { wins: F([], "missing", "low") },
    industry: { code: F("trades", "inferred"), preset_flags: { local_seo: true } },
    authors: [
      { wp_user_id: 2, name: "Jan", expertise: F(["piece"], "inferred", "low"), is_default: true },
    ],
    questions: [
      { field: "tone.address_form", question: "Ty czy Pan/Pani?" },
      { field: "experience.stories", question: "Jakaś historia?" },
    ],
    conflicts: [
      { field: "business.phone", values: ["600 100 200", "601 000 000"], note: "dwa numery" },
    ],
    guidelines: "the model must not write this",
    ...overrides,
  };
}

describe("normalizeAiBrief", () => {
  it("fills every registry field, even ones the model left out", () => {
    const b = normalizeAiBrief(aiReply(), { siteUrl: "https://hydro.pl" });
    for (const f of FIELDS) {
      const obj = getPath(b, f.path);
      expect(obj, f.path).toMatchObject({
        source: expect.any(String),
        confidence: expect.any(String),
      });
    }
    expect(b.audience.primary).toEqual({ value: null, source: "missing", confidence: "low" });
    expect(b.topics.in_scope).toEqual({ value: [], source: "missing", confidence: "low" });
  });

  it("drops guidelines (customer-only, D46) and em dashes", () => {
    const b = normalizeAiBrief(aiReply(), { siteUrl: "https://hydro.pl" });
    expect(b.guidelines).toBeUndefined();
    expect(b.business.summary.value).toBe("Hydraulik w Poznaniu – awarie 24/7.");
  });

  it("never trusts the model's own 'customer' label", () => {
    const b = normalizeAiBrief(
      aiReply({ business: { name: { value: "Fake", source: "customer", confidence: "high" } } }),
    );
    expect(b.business.name).toMatchObject({ value: "Fake", source: "inferred" });
  });

  it("repairs wrong shapes or marks them missing", () => {
    const b = normalizeAiBrief(
      aiReply({
        topics: { in_scope: F("jeden temat"), out_of_scope: F(42) },
        publishing: { auto_after_days: F("12"), approval: F("sometimes") },
        location: { scope: F("Local") },
        goal: { cta_url: F("javascript:alert(1)") },
      }),
    );
    expect(b.topics.in_scope.value).toEqual(["jeden temat"]);
    expect(b.topics.out_of_scope.source).toBe("missing");
    expect(b.publishing.auto_after_days.value).toBe(7); // clamped to 1..7
    expect(b.publishing.approval.source).toBe("missing");
    expect(b.location.scope.value).toBe("local");
    expect(b.goal.cta_url.source).toBe("missing");
  });

  it("keeps at most 7 questions", () => {
    const qs = Array.from({ length: 10 }, (_, i) => ({ field: `x.${i}`, question: `Q${i}` }));
    expect(normalizeAiBrief(aiReply({ questions: qs })).questions).toHaveLength(7);
  });
});

describe("applyCustomerFields: customer values always win", () => {
  const rows = [
    { jsonPath: "business.name", value: "Hydro-Serwis Kowalski" },
    { jsonPath: "tone.address_form", value: "formal" },
    { jsonPath: "location.areas", value: ["Poznań", "Swarzędz"] },
  ];

  it("overwrites whatever the model returned, with source customer", () => {
    const ai = normalizeAiBrief(aiReply({ business: { name: F("Inna nazwa") } }));
    const b = applyCustomerFields(ai, rows);
    expect(b.business.name).toEqual({
      value: "Hydro-Serwis Kowalski",
      source: "customer",
      confidence: "high",
    });
    expect(b.tone.address_form.value).toBe("formal");
    expect(b.location.areas.value).toEqual(["Poznań", "Swarzędz"]);
  });

  it("survives a full re-run, a field run and a field run on that very field", () => {
    const base = applyCustomerFields(normalizeAiBrief(aiReply()), rows);
    // full re-run: model ignores the customer's answer
    const full = applyCustomerFields(
      normalizeAiBrief(aiReply({ business: { name: F("AI") } })),
      rows,
    );
    expect(full.business.name.value).toBe("Hydro-Serwis Kowalski");
    // field run on another field
    const ai = normalizeAiBrief(aiReply({ business: { name: F("AI"), summary: F("Nowe") } }));
    const field = applyCustomerFields(mergeFieldRun(base, ai, "business.summary"), rows);
    expect(field.business.summary.value).toBe("Nowe");
    expect(field.business.name.value).toBe("Hydro-Serwis Kowalski");
    // a field run on a customer field still loses to the customer row
    // (startBriefRun deletes the row first when the customer asks for it)
    const same = applyCustomerFields(mergeFieldRun(base, ai, "business.name"), rows);
    expect(same.business.name.value).toBe("Hydro-Serwis Kowalski");
  });

  it("drops questions and conflicts the customer has answered", () => {
    const b = applyCustomerFields(normalizeAiBrief(aiReply()), [
      ...rows,
      { jsonPath: "business.phone", value: "600 100 200" },
    ]);
    expect(b.questions.map((q) => q.field)).toEqual(["experience.stories"]);
    expect(b.conflicts).toEqual([]);
  });

  it("ignores paths outside the allow-list", () => {
    const ai = normalizeAiBrief(aiReply());
    const b = applyCustomerFields(ai, [
      { jsonPath: "industry.preset_flags", value: {} },
      { jsonPath: "services.items.0.price", value: "1 zł" },
    ]);
    expect(b.industry.preset_flags).toEqual({ local_seo: true });
    expect(b.services.items).toEqual(ai.services.items);
  });
});

describe("mergeFieldRun", () => {
  it("changes only the requested field and its questions", () => {
    const base = normalizeAiBrief(aiReply());
    const ai = normalizeAiBrief(
      aiReply({
        business: { name: F("Zmienione"), summary: F("Nowy opis") },
        questions: [
          { field: "business.summary", question: "Doprecyzuj?" },
          { field: "business.name", question: "?" },
        ],
      }),
    );
    const out = mergeFieldRun(base, ai, "business.summary");
    expect(out.business.summary.value).toBe("Nowy opis");
    expect(out.business.name.value).toBe("Hydro-Serwis");
    expect(out.questions.map((q) => q.field)).toEqual([
      "tone.address_form",
      "experience.stories",
      "business.summary",
    ]);
  });
});

describe("app-owned parts", () => {
  it("renders guidelines and preset flags over the model's", () => {
    const b = renderAppOwned(
      normalizeAiBrief(
        aiReply({ industry: { code: F("church"), preset_flags: { verse_placeholders: false } } }),
      ),
      {
        guidelines: "  Nie piszemy o konkurencji. ",
        presetFlags: { force_manual_approval: true },
      },
    );
    expect(b.guidelines).toBe("  Nie piszemy o konkurencji. ");
    expect(b.industry.preset_flags).toEqual({ force_manual_approval: true });
    expect(briefForModel(b).guidelines).toBeUndefined();
  });

  it("keeps the AI's guidelines draft for the review screen only (D57)", () => {
    const b = normalizeAiBrief(
      aiReply({ proposed_guidelines: "  Piszemy głównie o Biblii — linkujemy do podstron. " }),
    );
    expect(b.proposed_guidelines).toBe("Piszemy głównie o Biblii – linkujemy do podstron.");
    expect(normalizeAiBrief(aiReply({ proposed_guidelines: " " })).proposed_guidelines).toBeNull();
    expect(normalizeAiBrief(aiReply({ proposed_guidelines: 3 })).proposed_guidelines).toBeNull();
    // Never reaches a skill, neither as guidelines nor as the draft.
    expect(stripDrafts(b)).not.toHaveProperty("proposed_guidelines");
    expect(briefForModel(b)).not.toHaveProperty("proposed_guidelines");
    expect(renderAppOwned(b, {}).guidelines).toBeNull();
    // A field run keeps the stored draft.
    const field = mergeFieldRun(b, normalizeAiBrief(aiReply()), "business.summary");
    expect(field.proposed_guidelines).toBe(b.proposed_guidelines);
  });

  it("shows the draft only while the saved guidelines don't contain it", () => {
    const b = { proposed_guidelines: "Piszemy o Biblii." };
    expect(guidelinesProposal(b, null)).toBe("Piszemy o Biblii.");
    expect(guidelinesProposal(b, "Nie wspominamy o konkurencji.")).toBe("Piszemy o Biblii.");
    expect(guidelinesProposal(b, "Nie wspominamy o konkurencji.\npiszemy  o Biblii.")).toBeNull();
    expect(guidelinesProposal({ proposed_guidelines: null }, null)).toBeNull();
    expect(guidelinesProposal(undefined, null)).toBeNull();
  });

  it("detects preset flags from the industry code and switches nothing off", () => {
    const b = normalizeAiBrief(aiReply({ industry: { code: F("church"), preset_flags: {} } }));
    expect([...detectedFlags(b)].sort()).toEqual([
      "doctrinal_check",
      "force_manual_approval",
      "verse_placeholders",
    ]);
    expect(
      presetFlagsFromSite({ presetVersePlaceholders: true, presetForceManualApproval: true }),
    ).toEqual({
      force_manual_approval: true,
      verse_placeholders: true,
      bible_translation: "UBG",
    });
  });

  it("highlights everything but high-confidence site or customer values", () => {
    expect(needsReview(F("x"))).toBe(false);
    expect(needsReview(F("x", "customer"))).toBe(false);
    expect(needsReview(F("x", "site", "medium"))).toBe(true);
    expect(needsReview(F("x", "inferred"))).toBe(true);
    expect(needsReview(undefined)).toBe(true);
  });
});

describe("customer value validation", () => {
  it("accepts valid values and rejects bad ones per type", () => {
    const ok = (path, v) => valueSchema(FIELD_BY_PATH.get(path)).safeParse(v).success;
    expect(ok("tone.address_form", "formal")).toBe(true);
    expect(ok("tone.address_form", "casual")).toBe(false);
    expect(ok("publishing.auto_after_days", 3)).toBe(true);
    expect(ok("publishing.auto_after_days", 9)).toBe(false);
    expect(ok("business.money_pages", ["https://hydro.pl/kontakt/"])).toBe(true);
    expect(ok("business.money_pages", ["ftp://x"])).toBe(false);
    expect(
      ok("services.items", [
        { name: "Awaria", description: null, price: "od 150 zł", includes: [] },
      ]),
    ).toBe(true);
    expect(ok("search.country", "pl")).toBe(true);
    expect(coerceValue(FIELD_BY_PATH.get("search.country"), "pl").value).toBe("PL");
  });
});
