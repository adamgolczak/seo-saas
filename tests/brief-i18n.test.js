// Every brief field, section, enum value and item field has a Polish label.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FIELDS, SECTIONS } from "@/lib/brief/fields.js";
import { getPath } from "@/lib/brief/merge.js";

const pl = JSON.parse(readFileSync(new URL("../messages/pl.json", import.meta.url), "utf8"));
const label = (key) => getPath(pl, key);

describe("brief labels", () => {
  it("covers sections, fields, enum options and item fields", () => {
    const missing = [];
    for (const s of SECTIONS)
      if (!label(`Brief.sections.${s.key}`)) missing.push(`sections.${s.key}`);
    for (const f of FIELDS) {
      if (typeof label(`Brief.fields.${f.path}`) !== "string") missing.push(`fields.${f.path}`);
      for (const o of f.options ?? []) {
        const key = `Brief.enums.${f.path.split(".").at(-1)}.${o}`;
        if (!label(key)) missing.push(key);
      }
      for (const sub of f.item ?? [])
        if (!label(`Brief.itemFields.${sub.key}`)) missing.push(`itemFields.${sub.key}`);
    }
    expect(missing).toEqual([]);
  });

  it("has a message for every crawl finding code", () => {
    for (const code of ["no_schema", "sitemap_missing", "sitemap_html", "home_noindex"]) {
      expect(label(`Brief.findings.${code}`)).toBeTruthy();
    }
  });
});
