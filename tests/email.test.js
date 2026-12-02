import { describe, expect, it } from "vitest";
import { renderEmail } from "@/jobs/handlers/email-send.js";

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

  it("rejects unknown kinds", () => {
    expect(() => renderEmail("nope", { name: "a", url: "b" })).toThrow(/unknown email kind/);
  });
});
