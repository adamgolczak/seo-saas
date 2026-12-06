// Loads the runtime AI prompts from skills/ exactly as written.
// System prompt = SKILL.md followed by every references/*.md (alphabetical).
// Files are concatenated verbatim; each reference is wrapped in a <file> tag
// with its relative path, because SKILL.md refers to them by that path.
// Never paraphrase or shorten these prompts in code.
//
// Prompt presets (skills/presets/*.md, D62) are the one exception to "every
// reference": the app appends them only for the sites they are for (e.g.
// churches), after the skill's own files, wrapped the same way.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export const SKILLS_DIR = path.join(process.cwd(), "skills");
export const SKILL_NAMES = [
  "site-brief-builder",
  "keyword-planner",
  "source-summarizer",
  "content-writer",
  "fact-checker",
];

const cache = new Map();

export async function loadSkill(name, { skillsDir = SKILLS_DIR, useCache = true } = {}) {
  const key = `${skillsDir}::${name}`;
  if (useCache && cache.has(key)) return cache.get(key);

  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid skill name: ${name}`);
  // Read at runtime from the repo's skills/ folder (never bundled): tell
  // Turbopack not to trace this path, or it would ship the whole project.
  const dir = path.join(/* turbopackIgnore: true */ skillsDir, name);
  const skillMd = await readFile(path.join(dir, "SKILL.md"), "utf8");

  let refFiles = [];
  try {
    refFiles = (await readdir(path.join(dir, "references")))
      .filter((f) => f.endsWith(".md"))
      .sort();
  } catch (err) {
    if (err.code !== "ENOENT") throw err;
  }

  const references = [];
  for (const file of refFiles) {
    const rel = `references/${file}`;
    references.push({ path: rel, content: await readFile(path.join(dir, rel), "utf8") });
  }

  const system = [
    skillMd,
    ...references.map((r) => `<file path="${r.path}">\n${r.content}\n</file>`),
  ].join("\n\n");

  const skill = Object.freeze({ name, skillMd, references, system });
  if (useCache) cache.set(key, skill);
  return skill;
}

const presetCache = new Map();

/** A prompt preset file, wrapped as `<file path="presets/<name>.md">`. */
export async function loadPreset(name, { skillsDir = SKILLS_DIR, useCache = true } = {}) {
  const key = `${skillsDir}::${name}`;
  if (useCache && presetCache.has(key)) return presetCache.get(key);
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid preset name: ${name}`);
  const rel = `presets/${name}.md`;
  const content = await readFile(path.join(/* turbopackIgnore: true */ skillsDir, rel), "utf8");
  const block = `<file path="${rel}">\n${content}\n</file>`;
  if (useCache) presetCache.set(key, block);
  return block;
}

/** System prompt for a skill plus the given presets (in order). */
export async function systemPrompt(skillName, presets = []) {
  const { system } = await loadSkill(skillName);
  if (!presets.length) return system;
  const blocks = [];
  for (const name of presets) blocks.push(await loadPreset(name));
  return [system, ...blocks].join("\n\n");
}
