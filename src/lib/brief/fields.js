// Every field object (F) of the brief that the review screen shows and the
// customer may edit (skills/site-brief-builder/references/brief-schema.md).
// This list is also the allow-list for `brief_customer_fields.json_path`
// (SCHEMA.md §4): whole field objects only, never a path inside an array.
//
// `main` fields are shown open on the review screen; the rest sit under
// "Więcej szczegółów" in their section. Labels live in messages/pl.json
// under Brief.fields.<path>.
import { z } from "zod";

const ENUMS = {
  price_positioning: ["budget", "mid", "premium"],
  scope: ["local", "regional", "national", "online"],
  address_form: ["formal", "informal", "impersonal"],
  person: ["we", "i", "impersonal"],
  sentence_length: ["short", "medium", "long"],
  primary_action: ["call", "booking", "form", "purchase", "visit", "newsletter"],
  approval: ["auto_after_days", "always_manual"],
};

const f = (path, type, extra = {}) => ({ path, type, ...extra });

/** Sections in screen order, each with its fields. */
export const SECTIONS = [
  {
    key: "business",
    fields: [
      f("business.name", "text", { main: true }),
      f("business.summary", "longtext", { main: true }),
      f("business.money_pages", "urls", { main: true }),
      f("business.phone", "text"),
      f("business.founded", "text"),
      f("business.price_positioning", "enum", { options: ENUMS.price_positioning }),
      f("business.will_not_do", "list"),
    ],
  },
  {
    key: "market",
    fields: [
      f("location.scope", "enum", { options: ENUMS.scope, main: true }),
      f("location.areas", "list", { main: true }),
      f("location.address", "text"),
      f("search.country", "country", { main: true }),
      f("search.language", "lang"),
      f("search.location", "text", { main: true }),
    ],
  },
  {
    key: "audience",
    fields: [
      f("audience.primary", "longtext", { main: true }),
      f("audience.problems", "list", { main: true }),
      f("audience.knowledge_level", "longtext"),
      f("audience.dislikes", "list"),
    ],
  },
  {
    key: "tone",
    fields: [
      f("tone.address_form", "enum", { options: ENUMS.address_form, main: true }),
      f("tone.style", "text", { main: true }),
      f("tone.say_dont_say", "items", {
        main: true,
        item: [
          { key: "always", type: "text" },
          { key: "never", type: "text" },
        ],
      }),
      f("tone.person", "enum", { options: ENUMS.person }),
      f("tone.sentence_length", "enum", { options: ENUMS.sentence_length }),
      f("tone.phrases_used", "list"),
      f("tone.phrases_avoided", "list"),
      f("tone.own_words", "list"),
      f("tone.sample_paragraph", "longtext"),
    ],
  },
  {
    key: "services",
    fields: [
      f("services.items", "items", {
        main: true,
        item: [
          { key: "name", type: "text" },
          { key: "description", type: "longtext" },
          { key: "price", type: "text" },
          { key: "includes", type: "list" },
        ],
      }),
      f("services.edge_cases", "list"),
      f("services.faq", "items", {
        item: [
          { key: "question", type: "text" },
          { key: "answer", type: "longtext" },
        ],
      }),
    ],
  },
  {
    key: "topics",
    fields: [
      f("topics.in_scope", "list", { main: true }),
      f("topics.out_of_scope", "list", { main: true }),
      f("topics.already_covered", "list"),
    ],
  },
  {
    key: "experience",
    fields: [
      f("experience.proof", "list", { main: true }),
      f("experience.stories", "items", {
        main: true,
        item: [
          { key: "title", type: "text" },
          { key: "text", type: "longtext" },
          { key: "topics", type: "list" },
        ],
      }),
      f("experience.wins", "list"),
      f("experience.origin_story", "longtext"),
      f("experience.opinions", "list"),
    ],
  },
  {
    key: "brand",
    fields: [
      f("brand.banned_phrases", "list"),
      f("brand.competitor_names_forbidden", "list"),
      f("brand.spellings", "list"),
      f("brand.regulated_claims", "list"),
      f("brand.formatting", "list"),
    ],
  },
  {
    key: "competitors",
    fields: [f("competitors.direct", "list"), f("competitors.notes", "longtext")],
  },
  {
    key: "goal",
    fields: [
      f("goal.primary_action", "enum", { options: ENUMS.primary_action, main: true }),
      f("goal.cta_url", "url", { main: true }),
      f("goal.cta_text", "text", { main: true }),
      f("goal.cta_outcome", "text"),
    ],
  },
  {
    key: "publishing",
    fields: [
      f("publishing.approval", "enum", { options: ENUMS.approval, main: true }),
      f("publishing.auto_after_days", "number", { min: 1, max: 7, main: true }),
      f("publishing.default_category", "text"),
    ],
  },
  {
    // Shown only when it has a value or a question asks for it (presets are
    // never named to the customer; only the inputs they need).
    key: "extra",
    fields: [f("industry.preset_inputs", "map", { main: true, onlyWhenRelevant: true })],
  },
];

/** Edited in Ustawienia once the profile is approved (copied to the site). */
export const SETTINGS_FIELDS = ["publishing.approval", "publishing.auto_after_days"];

export const FIELDS = SECTIONS.flatMap((s) => s.fields.map((x) => ({ ...x, section: s.key })));
export const FIELD_BY_PATH = new Map(FIELDS.map((x) => [x.path, x]));

/** Paths the AI may be asked to rebuild alone (`field:<path>`), plus authors. */
export function isRegeneratable(path) {
  return FIELD_BY_PATH.has(path);
}

export const SOURCES = ["site", "customer", "inferred", "missing"];
export const CONFIDENCES = ["high", "medium", "low"];

// ---------------------------------------------------------------------------
// Value schemas. `strict` validates what a customer typed; `coerce` repairs
// what the model returned (wrong shape → null, so the field shows as missing).

const str = (max) => z.string().trim().max(max);
const httpUrl = z
  .string()
  .trim()
  .max(2000)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "url");

const LIST_MAX = 60;
const ITEMS_MAX = 40;

function itemSchema(item) {
  const shape = {};
  for (const sub of item) {
    shape[sub.key] =
      sub.type === "list"
        ? z.array(str(300)).max(LIST_MAX)
        : sub.type === "longtext"
          ? str(5000).nullable()
          : str(500).nullable();
  }
  return z.object(shape);
}

/** zod schema for a field's `value` as a customer may set it (null allowed). */
export function valueSchema(field) {
  switch (field.type) {
    case "text":
      return str(500).nullable();
    case "longtext":
      return str(5000).nullable();
    case "enum":
      return z.enum(field.options).nullable();
    case "list":
      return z.array(str(300)).max(LIST_MAX);
    case "urls":
      return z.array(httpUrl).max(30);
    case "url":
      return httpUrl.nullable();
    case "number":
      return z.number().int().min(field.min).max(field.max).nullable();
    case "country":
      return z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .transform((v) => v.toUpperCase())
        .nullable();
    case "lang":
      return z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .transform((v) => v.toLowerCase())
        .nullable();
    case "items":
      return z.array(itemSchema(field.item)).max(ITEMS_MAX);
    case "map":
      return z.record(z.string().regex(/^[a-z0-9_]{1,60}$/), str(10000)).nullable();
    default:
      throw new Error(`unknown field type ${field.type}`);
  }
}

const isEmptyValue = (v) =>
  v === null ||
  v === undefined ||
  (typeof v === "string" && v.trim() === "") ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);

export { isEmptyValue };

const asList = (v) =>
  Array.isArray(v)
    ? v.map((x) => (typeof x === "string" ? x : x == null ? "" : JSON.stringify(x)))
    : typeof v === "string" && v.trim()
      ? [v]
      : [];

/**
 * Best-effort repair of a model-returned value for this field. Returns
 * { ok: true, value } or { ok: false } when it can't be made to fit.
 */
export function coerceValue(field, raw) {
  let v = raw;
  if (field.type === "list" || field.type === "urls") v = asList(v).filter((x) => x.trim());
  if ((field.type === "text" || field.type === "longtext") && Array.isArray(v)) v = v.join(", ");
  if (field.type === "number" && typeof v === "string" && /^\d+$/.test(v.trim())) v = Number(v);
  if (field.type === "number" && typeof v === "number") {
    v = Math.min(field.max, Math.max(field.min, Math.round(v)));
  }
  if (field.type === "enum" && typeof v === "string") v = v.trim().toLowerCase();
  if (field.type === "items") {
    v = Array.isArray(v)
      ? v
          .filter((x) => x && typeof x === "object" && !Array.isArray(x))
          .map((x) => {
            const out = {};
            for (const sub of field.item) {
              out[sub.key] =
                sub.type === "list"
                  ? asList(x[sub.key])
                  : x[sub.key] == null
                    ? null
                    : String(x[sub.key]);
            }
            return out;
          })
      : [];
  }
  if (field.type === "map" && v && typeof v === "object" && !Array.isArray(v)) {
    v = Object.fromEntries(
      Object.entries(v)
        .filter(([k, x]) => /^[a-z0-9_]{1,60}$/.test(k) && x != null)
        .map(([k, x]) => [k, String(x)]),
    );
  }
  if (field.type === "urls") {
    v = v.filter((u) => httpUrl.safeParse(u).success);
  }
  // Over-long model output is cut rather than dropped.
  const cut = (s, n) => (typeof s === "string" && s.length > n ? s.slice(0, n) : s);
  if (field.type === "text") v = cut(v, 500);
  if (field.type === "longtext") v = cut(v, 5000);
  if (Array.isArray(v) && field.type !== "items") v = v.slice(0, LIST_MAX).map((x) => cut(x, 300));
  if (field.type === "items") v = v.slice(0, ITEMS_MAX);

  const parsed = valueSchema(field).safeParse(v ?? (field.type === "list" ? [] : null));
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false };
}

/** The empty value of a field (what "missing" looks like). */
export function emptyValue(field) {
  return ["list", "urls", "items"].includes(field.type) ? [] : null;
}
