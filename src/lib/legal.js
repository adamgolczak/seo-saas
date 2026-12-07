// Terms, privacy policy and their acceptance (step 8 of "Road to manual
// testers", D116). The texts live per locale in messages/<locale>.json →
// `Legal`; this file holds the version, the operator's details (env) and
// the sub-processor list, so the policy and /admin read the same data.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { legalAcceptances } from "../db/schema/index.js";
import { getConfig } from "./config.js";

/**
 * Version of the terms + privacy policy pair. Bump it when either text
 * changes in substance: every login is asked once more (the "Akceptuję"
 * screen). Shown on both pages as "Wersja z …".
 */
export const LEGAL_VERSION = "2026-12-07";

/** Fields of `config.legal` the pages need; empty ones are listed in /admin. */
export const LEGAL_FIELDS = ["companyName", "address", "nip", "email", "hosting"];

/** The operator's details for the pages; `null` where the env var is empty. */
export function legalDetails(config = getConfig()) {
  return Object.fromEntries(LEGAL_FIELDS.map((k) => [k, config.legal?.[k] || null]));
}

/** Env-backed fields still empty (shown as a warning in /admin). */
export function missingLegalDetails(config = getConfig()) {
  const d = legalDetails(config);
  return LEGAL_FIELDS.filter((k) => !d[k]);
}

/**
 * Who gets personal data, for the privacy policy (facts checked on the
 * providers' official pages 2026-12-07; `MILESTONES.md` step 8 has the
 * sources). `key` points to the text in `Legal.subprocessors.<key>`; the
 * VPS host comes from LEGAL_HOSTING. Pixabay is not here: it only gets
 * search words for images, no personal data.
 */
export const SUBPROCESSORS = Object.freeze([
  "hosting",
  "anthropic",
  "dataforseo",
  "resend",
  "polar",
]);

/** Has this login accepted the current version? */
export async function hasAcceptedLegal(userId, db = getDb()) {
  const [row] = await db
    .select({ id: legalAcceptances.id })
    .from(legalAcceptances)
    .where(and(eq(legalAcceptances.userId, userId), eq(legalAcceptances.version, LEGAL_VERSION)))
    .limit(1);
  return Boolean(row);
}

/** Store an acceptance of the current version (again = no-op). */
export async function recordLegalAcceptance(
  { userId, source, ipAddress = null, userAgent = null },
  db = getDb(),
) {
  await db
    .insert(legalAcceptances)
    .values({
      userId,
      version: LEGAL_VERSION,
      source,
      ipAddress: ipAddress ? String(ipAddress).slice(0, 100) : null,
      userAgent: userAgent ? String(userAgent).slice(0, 500) : null,
    })
    .onConflictDoNothing();
}

/** First address from x-forwarded-for / x-real-ip, or null. */
export function clientIp(h) {
  const fwd = h?.get?.("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim() || null;
  return h?.get?.("x-real-ip") || null;
}
