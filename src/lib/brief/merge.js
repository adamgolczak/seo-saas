// Deterministic brief merging (SCHEMA.md §4, CLAUDE.md "customer values
// always win"). Pure functions, no database:
//
//   model output → normalizeAiBrief() → (field run: mergeFieldRun())
//     → applyCustomerFields() → renderAppOwned() → stored version
//
// applyCustomerFields() runs last on every path that produces a version, so
// whatever the model returned, a field the customer set holds the
// customer's value with source "customer". Only the app writes "customer":
// the model's own "customer" labels are downgraded to "inferred".
import {
  CONFIDENCES,
  FIELDS,
  FIELD_BY_PATH,
  SOURCES,
  coerceValue,
  emptyValue,
  isEmptyValue,
} from "./fields.js";

export function getPath(obj, path) {
  return path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

export function setPath(obj, path, value) {
  const keys = path.split(".");
  let o = obj;
  for (const k of keys.slice(0, -1)) {
    if (o[k] == null || typeof o[k] !== "object" || Array.isArray(o[k])) o[k] = {};
    o = o[k];
  }
  o[keys.at(-1)] = value;
}

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** Brief rule: no em dash in any value; the Polish spaced half-dash is fine. */
export function stripEmDashes(v) {
  if (typeof v === "string") return v.replace(/\s*—\s*/g, " – ");
  if (Array.isArray(v)) return v.map(stripEmDashes);
  if (v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, stripEmDashes(x)]));
  }
  return v;
}

const missing = (field) => ({ value: emptyValue(field), source: "missing", confidence: "low" });

/** Normalise one model-returned field object for this registry field. */
export function normalizeField(field, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("value" in raw)) {
    return missing(field);
  }
  let source = SOURCES.includes(raw.source) ? raw.source : "inferred";
  if (source === "customer") source = "inferred"; // only the app sets "customer"
  const confidence = CONFIDENCES.includes(raw.confidence) ? raw.confidence : "low";
  const coerced = coerceValue(field, raw.value);
  if (!coerced.ok) return missing(field);
  const out = { value: coerced.value, source, confidence };
  if (typeof raw.evidence === "string" && raw.evidence.trim()) {
    out.evidence = raw.evidence.trim().slice(0, 500);
  }
  if (source === "missing" || isEmptyValue(out.value)) {
    return { ...out, value: emptyValue(field), source: "missing", confidence: "low" };
  }
  return out;
}

const arr = (v) => (Array.isArray(v) ? v : []);
const s = (v, max) => (typeof v === "string" ? v.slice(0, max) : null);

/**
 * Turn the model's reply into a brief the app can store: every registry
 * field present and well-formed, the non-field parts sanitised, and the
 * customer-only `guidelines` key dropped (D46). `proposed_guidelines` is the
 * model's draft for the customer (D57): stored, shown as a suggestion, never
 * sent to a skill (see stripDrafts).
 */
export function normalizeAiBrief(raw, { siteUrl, language = "pl" } = {}) {
  const input = stripEmDashes(raw && typeof raw === "object" ? raw : {});
  const brief = {
    version: 1,
    site_url: siteUrl ?? s(input.site_url, 2000),
    language: s(input.language, 10) || language,
  };
  for (const field of FIELDS)
    setPath(brief, field.path, normalizeField(field, getPath(input, field.path)));

  const industry = input.industry && typeof input.industry === "object" ? input.industry : {};
  const code = industry.code;
  brief.industry.code =
    code && typeof code === "object" && typeof code.value === "string"
      ? {
          value: code.value.slice(0, 40),
          source:
            SOURCES.includes(code.source) && code.source !== "customer" ? code.source : "inferred",
          confidence: CONFIDENCES.includes(code.confidence) ? code.confidence : "low",
        }
      : { value: "general", source: "inferred", confidence: "low" };
  brief.industry.preset_flags =
    industry.preset_flags &&
    typeof industry.preset_flags === "object" &&
    !Array.isArray(industry.preset_flags)
      ? industry.preset_flags
      : {};

  brief.authors = arr(input.authors)
    .filter((a) => a && Number.isInteger(Number(a.wp_user_id)))
    .slice(0, 50)
    .map((a) => ({
      wp_user_id: Number(a.wp_user_id),
      name: s(a.name, 250) ?? "",
      role: s(a.role, 250),
      expertise: normalizeField({ type: "list" }, a.expertise),
      style_notes: normalizeField({ type: "longtext" }, a.style_notes),
      is_default: a.is_default === true,
    }));
  brief.skipped_users = arr(input.skipped_users)
    .filter((u) => u && Number.isInteger(Number(u.id)))
    .slice(0, 100)
    .map((u) => ({ id: Number(u.id), reason: s(u.reason, 300) }));
  brief.site_findings = arr(input.site_findings)
    .filter((x) => x && typeof x.finding === "string")
    .slice(0, 20)
    .map((x) => ({ finding: x.finding.slice(0, 500), url: s(x.url, 2000) }));
  brief.conflicts = arr(input.conflicts)
    .filter((x) => x && typeof x.field === "string")
    .slice(0, 20)
    .map((x) => ({
      field: x.field.slice(0, 100),
      values: arr(x.values)
        .slice(0, 10)
        .map((v) => (typeof v === "string" ? v : JSON.stringify(v))),
      note: s(x.note, 1000),
    }));
  brief.questions = arr(input.questions)
    .filter((q) => q && typeof q.field === "string" && typeof q.question === "string")
    .slice(0, 7)
    .map((q) => ({ field: q.field.slice(0, 100), question: q.question.slice(0, 500) }));
  const proposal =
    typeof input.proposed_guidelines === "string" ? input.proposed_guidelines.trim() : "";
  brief.proposed_guidelines = proposal ? proposal.slice(0, 1000) : null;
  return brief;
}

/**
 * Parts of a stored brief no skill may read: the guidelines draft is used
 * only once the customer accepts it into `guidelines` (D57).
 */
export function stripDrafts(brief) {
  if (!brief) return brief;
  const out = clone(brief);
  delete out.proposed_guidelines;
  return out;
}

/** Show the draft only while it says something the saved guidelines don't. */
export function guidelinesProposal(brief, guidelines) {
  const p = typeof brief?.proposed_guidelines === "string" ? brief.proposed_guidelines.trim() : "";
  if (!p) return null;
  const norm = (v) =>
    String(v ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  return norm(guidelines).includes(norm(p)) ? null : p;
}

/** Does a question or conflict path concern this field path (or a child of it)? */
const concerns = (qPath, fieldPath) =>
  qPath === fieldPath || qPath.startsWith(`${fieldPath}.`) || qPath.startsWith(`${fieldPath}[`);

/**
 * `field:<path>` run: keep `base` exactly, take only that field (and the
 * questions and conflicts about it) from the model's brief.
 */
export function mergeFieldRun(base, aiBrief, path) {
  const out = clone(base);
  if (path === "authors") {
    out.authors = clone(aiBrief.authors);
    out.skipped_users = clone(aiBrief.skipped_users);
  } else {
    setPath(out, path, clone(getPath(aiBrief, path)));
  }
  const keepOld = (list) => arr(list).filter((x) => !concerns(x.field, path));
  const takeNew = (list) => arr(list).filter((x) => concerns(x.field, path));
  out.questions = [...keepOld(base.questions), ...takeNew(aiBrief.questions)].slice(0, 7);
  out.conflicts = [...keepOld(base.conflicts), ...takeNew(aiBrief.conflicts)];
  return out;
}

/**
 * Customer values always win. `rows` are `brief_customer_fields`
 * ({ jsonPath, value }); paths outside the registry are ignored. Questions
 * and conflicts about a customer-set field are dropped: the customer answered.
 */
export function applyCustomerFields(brief, rows) {
  const out = clone(brief);
  const answered = [];
  for (const row of rows) {
    if (!FIELD_BY_PATH.has(row.jsonPath)) continue;
    setPath(out, row.jsonPath, { value: clone(row.value), source: "customer", confidence: "high" });
    answered.push(row.jsonPath);
  }
  const open = (x) => !answered.some((p) => concerns(x.field, p));
  out.questions = arr(out.questions).filter(open);
  out.conflicts = arr(out.conflicts).filter(open);
  return out;
}

/**
 * App-owned parts, rendered over whatever the model said: the customer's
 * guidelines (D19, D46) and the preset flags from the site row (SCHEMA.md
 * B8). Authors are rendered from `site_authors` when a skill is called.
 */
export function renderAppOwned(brief, { guidelines = null, presetFlags } = {}) {
  const out = clone(brief);
  out.guidelines = guidelines && guidelines.trim() ? guidelines : null;
  if (presetFlags) {
    out.industry = { ...out.industry, preset_flags: presetFlags };
  }
  return out;
}

/** Highlight on the review screen: anything not site/customer with high confidence. */
export function needsReview(fieldObj) {
  if (!fieldObj) return true;
  return !(["site", "customer"].includes(fieldObj.source) && fieldObj.confidence === "high");
}

/** The brief as sent back to the model in `existing_brief` (no guidelines, no draft). */
export function briefForModel(brief) {
  if (!brief) return null;
  const out = stripDrafts(brief);
  delete out.guidelines;
  return out;
}
