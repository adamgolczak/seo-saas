// HTTP password protection (.htaccess, D139): the Basic auth header goes
// only to the site's own hosts, and the form input is checked.
import { describe, expect, it } from "vitest";
import { encryptSecret } from "@/lib/plugin/secrets.js";
import {
  authHeaders,
  failedOnPassword,
  hasSiteAuth,
  parseSiteAuth,
  siteAuth,
} from "@/lib/site-auth.js";

function site(values = {}) {
  const { ciphertext, keyId } = encryptSecret("password");
  return {
    url: "https://lifehouse.com.pl",
    homeUrlKey: "wp.lifehouse.com.pl",
    httpAuthUser: "lifehouse",
    httpAuthCiphertext: ciphertext,
    httpAuthKeyId: keyId,
    ...values,
  };
}

describe("site auth", () => {
  it("sends Basic auth to the public and WordPress hosts only", () => {
    const auth = siteAuth(site());
    const expected = `Basic ${Buffer.from("lifehouse:password").toString("base64")}`;
    expect(authHeaders(auth, "https://lifehouse.com.pl/blog/x")).toEqual({
      authorization: expected,
    });
    expect(authHeaders(auth, "https://www.lifehouse.com.pl/")).toEqual({ authorization: expected });
    expect(authHeaders(auth, "https://wp.lifehouse.com.pl/wp-cron.php")).toEqual({
      authorization: expected,
    });
    expect(authHeaders(auth, "https://evil.example/")).toEqual({});
    expect(authHeaders(auth, "https://lifehouse.com.pl.evil.example/")).toEqual({});
    expect(authHeaders(null, "https://lifehouse.com.pl/")).toEqual({});
  });

  it("is off without a stored login", () => {
    const s = site({ httpAuthUser: null, httpAuthCiphertext: null, httpAuthKeyId: null });
    expect(hasSiteAuth(s)).toBe(false);
    expect(siteAuth(s)).toBeNull();
  });

  it("checks the form", () => {
    expect(parseSiteAuth({ user: " lifehouse ", password: "p" })).toEqual({
      login: "lifehouse",
      pass: "p",
    });
    expect(() => parseSiteAuth({ user: "", password: "p" })).toThrow("missing");
    expect(() => parseSiteAuth({ user: "a:b", password: "p" })).toThrow("colon");
    expect(() => parseSiteAuth({ user: "a", password: "x".repeat(201) })).toThrow("too_long");
  });

  it("recognises a profile run stopped by the password", () => {
    expect(failedOnPassword({ status: "failed", error: "homepage returned 401" })).toBe(true);
    expect(failedOnPassword({ status: "failed", error: "homepage returned 500" })).toBe(false);
    expect(failedOnPassword({ status: "done", error: null })).toBe(false);
  });
});
