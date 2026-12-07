import { describe, expect, it } from "vitest";
import { parseConfig } from "@/lib/config.js";

const valid = {
  APP_URL: "http://localhost:3100/",
  DATABASE_URL: "postgres://seo:seo@localhost:5432/seo",
  BETTER_AUTH_SECRET: "x".repeat(32),
};

describe("parseConfig", () => {
  it("parses valid env and applies defaults", () => {
    const c = parseConfig(valid);
    expect(c.appUrl).toBe("http://localhost:3100");
    expect(c.databaseUrl).toBe(valid.DATABASE_URL);
    expect(c.logLevel).toBe("info");
    expect(c.env).toBe("development");
    expect(Object.isFrozen(c)).toBe(true);
  });

  it("article pipeline is off and the help link hidden unless set", () => {
    expect(parseConfig(valid).articlePipeline).toBe(false);
    expect(parseConfig({ ...valid, ARTICLE_PIPELINE: "1" }).articlePipeline).toBe(true);
    expect(parseConfig({ ...valid, SUPPORT_EMAIL: "" }).supportEmail).toBeUndefined();
    expect(parseConfig({ ...valid, SUPPORT_EMAIL: "pomoc@firma.pl" }).supportEmail).toBe(
      "pomoc@firma.pl",
    );
    expect(() => parseConfig({ ...valid, SUPPORT_EMAIL: "nope" })).toThrow(/SUPPORT_EMAIL/);
  });

  it("names every invalid or missing variable", () => {
    expect(() => parseConfig({ DATABASE_URL: "mysql://x" })).toThrow(/APP_URL[\s\S]*DATABASE_URL/);
  });
});

describe("parseConfig in production", () => {
  it("requires email and Polar settings", () => {
    expect(() => parseConfig({ ...valid, NODE_ENV: "production" })).toThrow(
      /RESEND_API_KEY[\s\S]*EMAIL_FROM[\s\S]*POLAR_ACCESS_TOKEN[\s\S]*POLAR_WEBHOOK_SECRET[\s\S]*POLAR_PRODUCT_ID/,
    );
  });
  it("requires the legal details for the terms and privacy policy", () => {
    expect(() => parseConfig({ ...valid, NODE_ENV: "production" })).toThrow(
      /LEGAL_COMPANY_NAME[\s\S]*LEGAL_ADDRESS[\s\S]*LEGAL_NIP[\s\S]*LEGAL_EMAIL[\s\S]*LEGAL_HOSTING/,
    );
  });
  it("falls back to SUPPORT_EMAIL for the legal e-mail", () => {
    const c = parseConfig({ ...valid, SUPPORT_EMAIL: "pomoc@example.com" });
    expect(c.legal.email).toBe("pomoc@example.com");
  });
  it("rejects a short auth secret", () => {
    expect(() => parseConfig({ ...valid, BETTER_AUTH_SECRET: "short" })).toThrow(
      /BETTER_AUTH_SECRET/,
    );
  });
});
