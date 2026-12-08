// Hidden industry presets (skills/site-brief-builder/references/industry-presets.md,
// SCHEMA.md §3 B8). The site row owns them: AI detection can only switch a
// flag on, never off (only an admin does that), and every change is written
// to `audit_log`. The model's own `preset_flags` are replaced by these when
// the brief is rendered for a skill.
import { eq } from "drizzle-orm";
import { auditLog, sites } from "../../db/schema/index.js";

// brief preset flag → sites column
export const FLAG_COLUMNS = {
  force_manual_approval: "presetForceManualApproval",
  verse_placeholders: "presetVersePlaceholders",
  doctrinal_check: "presetDoctrinalCheck",
  no_medical_advice: "presetNoMedicalAdvice",
  no_individual_advice: "presetNoIndividualAdvice",
  allergen_caution: "presetAllergenCaution",
  local_seo: "presetLocalSeo",
};

// What each industry code switches on (the preset table), so a detected
// code is enough even if the model forgot a flag.
export const INDUSTRY_FLAGS = {
  general: [],
  trades: ["local_seo"],
  food: ["local_seo", "allergen_caution"],
  health: ["force_manual_approval", "no_medical_advice"],
  legal_finance: ["force_manual_approval", "no_individual_advice"],
  church: ["verse_placeholders", "force_manual_approval", "doctrinal_check"],
};

// Prompt presets (skills/presets/*.md, D62) the app appends to a skill's
// system prompt for a site's industry. Churches by tradition (D103): the
// evangelical core goes to evangelical churches and to those whose
// tradition isn't known yet (most customers are evangelical); catholic,
// orthodox and lutheran_reformed churches get none.
export const PROMPT_PRESETS = {
  church: ["church-evangelical"],
};
export const TRADITIONS = ["evangelical", "catholic", "orthodox", "lutheran_reformed", "unknown"];
const EVANGELICAL_PROFILE = new Set(["evangelical", "unknown"]);

export const valueOf = (x) =>
  x && typeof x === "object" && !Array.isArray(x) && "value" in x ? x.value : x;

/**
 * The church inputs of a brief (stored shape with `{value, source}` or a
 * plain object): `{ statement_of_faith, tradition, charismatic }`, each a
 * string or null; `tradition` is one of TRADITIONS ("unknown" when unset).
 */
export function churchInputs(brief) {
  const inputs = valueOf(brief?.industry?.preset_inputs) ?? {};
  const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const tradition = str(inputs.tradition)?.toLowerCase();
  const charismatic = str(inputs.charismatic)?.toLowerCase();
  return {
    statement_of_faith: str(inputs.statement_of_faith),
    tradition: TRADITIONS.includes(tradition) ? tradition : "unknown",
    charismatic: charismatic === "true" ? "true" : charismatic === "false" ? "false" : null,
  };
}

/**
 * Prompt preset names for a site (by its stored industry code and, for a
 * church, the tradition in `brief`, D103). `brief` may be the stored brief,
 * the brief a skill gets, or `{ tradition }`.
 */
export function promptPresetsFor(site, brief = null) {
  const names = PROMPT_PRESETS[site?.industryCode] ?? [];
  if (site?.industryCode !== "church") return names;
  const tradition =
    typeof brief?.tradition === "string" ? brief.tradition : churchInputs(brief).tradition;
  return EVANGELICAL_PROFILE.has(tradition) ? names : [];
}

/** Flags (brief names) the model's brief asks to switch on. */
export function detectedFlags(brief) {
  const code = brief?.industry?.code?.value;
  const on = new Set(INDUSTRY_FLAGS[code] ?? []);
  const flags = brief?.industry?.preset_flags ?? {};
  for (const name of Object.keys(FLAG_COLUMNS)) if (flags[name] === true) on.add(name);
  return on;
}

/** The site's preset flags in the brief's shape (what skills see). */
export function presetFlagsFromSite(site) {
  const out = {};
  for (const [name, col] of Object.entries(FLAG_COLUMNS)) if (site[col]) out[name] = true;
  if (site.presetVersePlaceholders) out.bible_translation = site.bibleTranslationCode ?? "UBG";
  return out;
}

/**
 * Switch on what the brief detected (never off) and set the industry code
 * when the site has none. Runs inside the caller's transaction with the site
 * row locked. Returns the updated site.
 *
 * `bible_translation_code` stays NULL until the UBG text is loaded (M6):
 * the column references `bible_translations`.
 */
export async function applyDetectedPresets(tx, site, brief, { briefRunId } = {}) {
  const changes = {};
  for (const name of detectedFlags(brief)) {
    const col = FLAG_COLUMNS[name];
    if (!site[col]) changes[col] = true;
  }
  // D140: an approval preset switching on sets the recommended defaults
  // (wait for approval of articles and topics); the customer may change them.
  if (changes.presetForceManualApproval) {
    changes.approvalMode = "always_manual";
    changes.topicApprovalRequired = true;
  }
  const code = brief?.industry?.code?.value;
  if (!site.industryCode && typeof code === "string" && code in INDUSTRY_FLAGS) {
    changes.industryCode = code;
  }
  if (!Object.keys(changes).length) return site;
  const [updated] = await tx.update(sites).set(changes).where(eq(sites.id, site.id)).returning();
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId: site.id,
    action: "site.presets_detected",
    data: { changes, brief_run_id: briefRunId ?? null },
  });
  return updated;
}
