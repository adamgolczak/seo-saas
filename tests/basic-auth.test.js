import { describe, expect, it } from "vitest";
import { basicAuthOk, isBasicAuthExempt } from "../src/lib/basic-auth.js";

const header = (s) => "Basic " + btoa(s);

describe("basic auth", () => {
  it("is off without configured credentials", () => {
    expect(basicAuthOk(null, undefined)).toBe(true);
    expect(basicAuthOk(null, "")).toBe(true);
  });

  it("accepts only the exact login and password", () => {
    expect(basicAuthOk(header("seo:tool"), "seo:tool")).toBe(true);
    expect(basicAuthOk(header("seo:tools"), "seo:tool")).toBe(false);
    expect(basicAuthOk(header("seo:"), "seo:tool")).toBe(false);
    expect(basicAuthOk(null, "seo:tool")).toBe(false);
    expect(basicAuthOk("Bearer x", "seo:tool")).toBe(false);
    expect(basicAuthOk("Basic %%%", "seo:tool")).toBe(false);
  });

  it("leaves plugin and webhook routes open", () => {
    expect(isBasicAuthExempt("/api/plugin/v1/poll")).toBe(true);
    expect(isBasicAuthExempt("/api/plugin/download/x.zip")).toBe(true);
    expect(isBasicAuthExempt("/api/webhooks/polar")).toBe(true);
    expect(isBasicAuthExempt("/api/auth/sign-in/email")).toBe(false);
    expect(isBasicAuthExempt("/app")).toBe(false);
    expect(isBasicAuthExempt("/api/pluginx")).toBe(false);
  });
});
