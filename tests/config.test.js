import { describe, expect, it } from "vitest";
import { parseConfig } from "@/lib/config.js";

const valid = {
  APP_URL: "http://localhost:3100/",
  DATABASE_URL: "postgres://seo:seo@localhost:5432/seo",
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

  it("names every invalid or missing variable", () => {
    expect(() => parseConfig({ DATABASE_URL: "mysql://x" })).toThrow(/APP_URL[\s\S]*DATABASE_URL/);
  });
});
