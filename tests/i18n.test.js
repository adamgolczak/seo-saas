// Every locale file must have the same keys as Polish (the source locale).
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { LOCALES, DEFAULT_LOCALE } from "@/i18n/config.js";

const load = (l) =>
  JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), "utf8"));
const keys = (obj, prefix = "") =>
  Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );

describe("messages", () => {
  it("has a file for every locale", () => {
    const files = readdirSync(new URL("../messages/", import.meta.url));
    for (const l of LOCALES) expect(files).toContain(`${l}.json`);
  });

  it("all locales share the default locale's keys", () => {
    const base = keys(load(DEFAULT_LOCALE)).sort();
    for (const l of LOCALES) expect(keys(load(l)).sort()).toEqual(base);
  });
});
