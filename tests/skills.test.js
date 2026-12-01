import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { loadSkill, SKILL_NAMES, SKILLS_DIR } from "@/lib/skills.js";

describe("loadSkill", () => {
  for (const name of SKILL_NAMES) {
    it(`loads ${name} verbatim: SKILL.md then every reference`, async () => {
      const dir = path.join(SKILLS_DIR, name);
      const skillMd = readFileSync(path.join(dir, "SKILL.md"), "utf8");
      const refs = readdirSync(path.join(dir, "references"))
        .filter((f) => f.endsWith(".md"))
        .sort();

      const skill = await loadSkill(name, { useCache: false });

      expect(skill.system.startsWith(skillMd)).toBe(true);
      expect(skill.references.map((r) => r.path)).toEqual(refs.map((f) => `references/${f}`));

      let cursor = skillMd.length;
      for (const f of refs) {
        const content = readFileSync(path.join(dir, "references", f), "utf8");
        const block = `<file path="references/${f}">\n${content}\n</file>`;
        const at = skill.system.indexOf(block, cursor);
        expect(at, `references/${f} included unchanged and in order`).toBeGreaterThan(-1);
        cursor = at + block.length;
      }
      expect(cursor).toBe(skill.system.length);
    });
  }

  it("rejects path traversal in skill names", async () => {
    await expect(loadSkill("../etc", { useCache: false })).rejects.toThrow("Invalid skill name");
  });
});
