// Company profile split into pages (D80): which fields sit on which page,
// and the status dots (green = confirmed, amber = to check, grey = empty)
// computed from data the screens already use (confidence, questions,
// conflicts, empty fields). Pure: used by the profile pages and the shell.
import { FIELD_BY_PATH, SECTIONS, SETTINGS_FIELDS, isEmptyValue } from "./fields.js";
import { getPath } from "./merge.js";

// `publishing` stays on the overview (it moves to Ustawienia after the
// first approval). The URL segment of each page is its key.
export const PROFILE_PAGES = [
  { key: "company", sections: ["business", "services", "goal", "brand"] },
  { key: "market", sections: ["market", "competitors"] },
  { key: "audience", sections: ["audience"] },
  { key: "tone", sections: ["tone"] },
  { key: "topics", sections: ["topics", "experience", "extra"] },
];
export const PROFILE_PAGE_KEYS = PROFILE_PAGES.map((p) => p.key);

const SECTION_BY_KEY = new Map(SECTIONS.map((s) => [s.key, s]));
const PAGE_OF_SECTION = new Map(PROFILE_PAGES.flatMap((p) => p.sections.map((s) => [s, p.key])));

/** Overview ("overview") or section page key a field lives on. */
export function pageOfField(path) {
  const section = FIELD_BY_PATH.get(path)?.section;
  return PAGE_OF_SECTION.get(section) ?? "overview";
}

/** Registry field a question or conflict path belongs to (itself or a parent). */
export function fieldFor(path) {
  if (typeof path !== "string") return null;
  if (FIELD_BY_PATH.has(path)) return path;
  const parts = path.replace(/\[.*$/, "").split(".");
  if (FIELD_BY_PATH.has(parts.join("."))) return parts.join(".");
  while (parts.length > 1) {
    parts.pop();
    if (FIELD_BY_PATH.has(parts.join("."))) return parts.join(".");
  }
  return null;
}

/**
 * One field's dot: `check` (amber: an open question, a conflict, or a
 * low-confidence value the customer hasn't confirmed), `empty` (grey) or
 * `ok` (green). Medium confidence stays green: amber marks only what really
 * needs the customer (DESIGN.md "Warn means you").
 */
export function fieldStatus({ obj, question, conflicts = [] }) {
  if (question || conflicts.length) return "check";
  if (!obj || isEmptyValue(obj.value)) return "empty";
  return obj.source !== "customer" && (obj.confidence === "low" || !obj.confidence)
    ? "check"
    : "ok";
}

/**
 * A group's dot: amber if anything needs checking, grey if a main field is
 * empty. A group with no main fields (Publikacja) counts its own fields, so
 * its heading never says "Gotowe" over an empty one (J.9).
 */
export function groupStatus(fields) {
  if (fields.some((f) => f.status === "check")) return "check";
  const counted = fields.some((f) => f.field.main) ? fields.filter((f) => f.field.main) : fields;
  if (counted.some((f) => f.status === "empty")) return "empty";
  return fields.length ? "ok" : "empty";
}

/**
 * Everything the profile screens show, from a brief version's content.
 * `settingsMoved`: the site has an approved profile, so approval mode and
 * window live in Ustawienia and are hidden here.
 */
export function briefView(brief, { settingsMoved = false } = {}) {
  const questions = (brief?.questions ?? [])
    .filter((q) => q && typeof q.question === "string")
    .map((q) => ({ ...q, target: fieldFor(q.field) }));
  const questionFor = new Map();
  for (const q of questions)
    if (q.target && !questionFor.has(q.target)) questionFor.set(q.target, q.question);
  const conflictsFor = (path) =>
    (brief?.conflicts ?? []).filter((c) => fieldFor(c?.field) === path);

  // Preset inputs the model asked for get an empty slot to type into.
  const presetObj = getPath(brief ?? {}, "industry.preset_inputs") ?? {
    value: null,
    source: "missing",
    confidence: "low",
  };
  const askedKeys = questions
    .filter((q) => q.field?.startsWith?.("industry.preset_inputs."))
    .map((q) => q.field.split(".")[2]);
  // A church always gets its three slots, so an older profile can set the
  // tradition too (D103).
  const churchKeys =
    getPath(brief ?? {}, "industry.code")?.value === "church"
      ? ["statement_of_faith", "tradition", "charismatic"]
      : [];
  const presetValue = {
    ...Object.fromEntries([...churchKeys, ...askedKeys].map((k) => [k, ""])),
    ...(presetObj.value ?? {}),
  };
  const objFor = (path) =>
    path === "industry.preset_inputs"
      ? { ...presetObj, value: presetValue }
      : getPath(brief ?? {}, path);
  const inSettings = (path) => settingsMoved && SETTINGS_FIELDS.includes(path);
  const visible = (f) => !inSettings(f.path) && (!f.onlyWhenRelevant || !isEmptyValue(presetValue));

  const entry = (f) => {
    const obj = objFor(f.path);
    const question = questionFor.get(f.path) ?? null;
    const conflicts = conflictsFor(f.path);
    // A preset slot the model only asked about counts as empty, not as a value.
    const status =
      f.path === "industry.preset_inputs" &&
      !question &&
      Object.values(presetValue).every((v) => !String(v ?? "").trim())
        ? "empty"
        : fieldStatus({ obj, question, conflicts });
    return { field: f, obj, question, conflicts, status };
  };

  const sections = new Map();
  for (const s of SECTIONS) {
    const fields = s.fields.filter(visible).map((f) => entry({ ...f, section: s.key }));
    sections.set(s.key, { key: s.key, fields, status: groupStatus(fields) });
  }
  const pages = PROFILE_PAGES.map((p) => {
    const fields = p.sections.flatMap((k) => sections.get(k)?.fields ?? []);
    return {
      key: p.key,
      sections: p.sections.map((k) => sections.get(k)).filter((s) => s?.fields.length),
      status: groupStatus(fields),
      check: fields.filter((f) => f.status === "check").length,
      empty: fields.filter((f) => f.status === "empty" && f.field.main).length,
    };
  });

  return {
    questions: questions.map((q) => ({
      ...q,
      page: q.target ? pageOfField(q.target) : null,
      inSettings: q.target ? inSettings(q.target) : false,
      hidden: q.target ? !visible(FIELD_BY_PATH.get(q.target)) : false,
    })),
    sections,
    pages,
    status: groupStatus(pages.flatMap((p) => p.sections.flatMap((s) => s.fields))),
    check: pages.reduce((n, p) => n + p.check, 0),
  };
}

export { SECTION_BY_KEY };
