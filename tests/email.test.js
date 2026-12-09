import { describe, expect, it } from "vitest";
import { renderEmail, undeliverableAddress } from "@/jobs/handlers/email-send.js";

describe("renderEmail", () => {
  it("renders the verification email in Polish with the link", () => {
    const e = renderEmail("verify_email", { name: "Anna", url: "https://app.test/v?token=a&b=1" });
    expect(e.subject).toBe("Potwierdź adres e-mail");
    expect(e.text).toContain("Dzień dobry, Anna!");
    expect(e.text).toContain("https://app.test/v?token=a&b=1");
    expect(e.html).toContain('href="https://app.test/v?token=a&amp;b=1"');
  });

  it("escapes user-controlled names in HTML", () => {
    const e = renderEmail("reset_password", { name: "<b>x</b>", url: "https://a.test" });
    expect(e.html).not.toContain("<b>x</b>");
    expect(e.html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("renders the team invitation without a name, with or without sites (D108)", () => {
    const params = { inviter: "Anna Nowak", url: "https://a.test/zaproszenie/x", days: 7 };
    const withSites = renderEmail("team_invite", { ...params, hasSites: "yes", sites: "firma.pl" });
    expect(withSites.subject).toBe("Anna Nowak zaprasza Cię do Artykułów SEO");
    expect(withSites.text).toContain("Dzień dobry!");
    expect(withSites.text).toContain("nad artykułami dla firma.pl.");
    expect(withSites.text).toContain("Link działa 7 dni");
    const none = renderEmail("team_invite", { ...params, hasSites: "no", sites: "" });
    expect(none.text).toContain("nad artykułami. Razem");
  });

  it("rejects unknown kinds", () => {
    expect(() => renderEmail("nope", { name: "a", url: "b" })).toThrow(/unknown email kind/);
  });
});

describe("undeliverableAddress", () => {
  it("flags reserved test domains only", () => {
    for (const a of [
      "a@example.com",
      "a@EXAMPLE.org",
      "a@mail.example.net",
      "a@x.test",
      "a@foo.invalid",
      "a@localhost",
      "a@example.com.",
    ])
      expect(undeliverableAddress(a)).toBe(true);
    for (const a of [
      "a@gmail.com",
      "a@myexample.com",
      "a@example.com.pl",
      "a@testy.pl",
      "a@podbijseo.pl",
    ])
      expect(undeliverableAddress(a)).toBe(false);
  });
});
