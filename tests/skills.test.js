import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { loadPreset, loadSkill, systemPrompt, SKILL_NAMES, SKILLS_DIR } from "@/lib/skills.js";
import { PROMPT_PRESETS } from "@/lib/brief/presets.js";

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

describe("prompt presets (D62)", () => {
  it("every preset named in PROMPT_PRESETS exists and loads verbatim", async () => {
    for (const name of Object.values(PROMPT_PRESETS).flat()) {
      const content = readFileSync(path.join(SKILLS_DIR, "presets", `${name}.md`), "utf8");
      expect(await loadPreset(name, { useCache: false })).toBe(
        `<file path="presets/${name}.md">\n${content}\n</file>`,
      );
    }
  });

  it("systemPrompt appends presets after the skill's own files", async () => {
    const { system } = await loadSkill("keyword-planner");
    expect(await systemPrompt("keyword-planner")).toBe(system);
    const withPreset = await systemPrompt("keyword-planner", ["church-evangelical"]);
    expect(withPreset.startsWith(system)).toBe(true);
    expect(withPreset.endsWith("</file>")).toBe(true);
    expect(withPreset).toContain('<file path="presets/church-evangelical.md">');
  });

  it("rejects path traversal in preset names", async () => {
    await expect(loadPreset("../x", { useCache: false })).rejects.toThrow("Invalid preset name");
  });
});
