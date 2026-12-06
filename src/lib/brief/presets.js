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
// system prompt for a site's industry. Until M6 detects the church's
// tradition, every church site gets the evangelical core.
export const PROMPT_PRESETS = {
  church: ["church-evangelical"],
};

/** Prompt preset names for a site (by its stored industry code). */
export function promptPresetsFor(site) {
  return PROMPT_PRESETS[site?.industryCode] ?? [];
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
