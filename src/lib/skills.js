// Loads the runtime AI prompts from skills/ exactly as written.
// System prompt = SKILL.md followed by every references/*.md (alphabetical).
// Files are concatenated verbatim; each reference is wrapped in a <file> tag
// with its relative path, because SKILL.md refers to them by that path.
// Never paraphrase or shorten these prompts in code.
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export const SKILLS_DIR = path.join(process.cwd(), "skills");
export const SKILL_NAMES = ["site-brief-builder", "keyword-planner", "content-writer"];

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
