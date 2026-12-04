// brief.search → DataForSEO location and language codes (skills/README.md:
// "Always pass the location and language from brief.search").
//
// DataForSEO Labs (keyword volumes, difficulty, intent) only supports whole
// countries; the SERP API also takes cities, so local businesses get the
// results people in their city see. Codes from the DataForSEO location lists
// (Labs CSV 2026-11-02, SERP CSV), checked 2026-12-04.
import { fold } from "../gates.js";
import serpCitiesPl from "./serp-cities-pl.json" with { type: "json" };

// Countries we sell in. Add a row (and check the codes in the docs) before
// opening a new market.
export const COUNTRIES = Object.freeze({
  PL: { locationCode: 2616, languages: ["pl"] },
});

// Polish city names whose DataForSEO name is the English one.
const CITY_ALIASES = { warszawa: "warsaw" };

let cities;
function cityTable() {
  if (cities) return cities;
  const { rows } = serpCitiesPl;
  const byName = new Map();
  for (const [code, city] of rows) {
    const key = fold(city);
    // Several villages share a name: ambiguous names fall back to the country.
    byName.set(key, byName.has(key) ? null : code);
  }
  cities = byName;
  return cities;
}

/** SERP location code for a Polish city name ("Poznań", "Warszawa"), or null. */
export function serpCityCode(name) {
  if (!name || typeof name !== "string") return null;
  const table = cityTable();
  const candidates = [name, name.split(/[,(/]| i | oraz /)[0]];
  for (const c of candidates) {
    let key = fold(c).replace(/\s+/g, " ").trim();
    key = CITY_ALIASES[key] ?? key;
    const code = table.get(key);
    if (code) return code;
  }
  return null;
}

const val = (field) =>
  field && typeof field === "object" && "value" in field ? field.value : field;

/**
 * The market of a rendered brief: `{ country, language, locationCode,
 * languageCode, serpLocationCode }`, or throws `MarketError` when the brief's
 * country or language isn't one we have data for.
 */
export function marketFromBrief(brief) {
  const country = String(val(brief?.search?.country) ?? "")
    .trim()
    .toUpperCase();
  const language = String(val(brief?.search?.language) ?? "")
    .trim()
    .toLowerCase();
  const row = COUNTRIES[country];
  if (!row) throw new MarketError("unsupported_country", country);
  if (!row.languages.includes(language)) throw new MarketError("unsupported_language", language);
  const scope = val(brief?.location?.scope);
  const local = scope === "local" || scope === "regional";
  const city = local ? serpCityCode(val(brief?.search?.location)) : null;
  return {
    country,
    language,
    locationCode: row.locationCode,
    languageCode: language,
    serpLocationCode: city ?? row.locationCode,
  };
}

export class MarketError extends Error {
  constructor(code, value) {
    super(`${code}: ${value || "(empty)"}`);
    this.code = code;
    this.permanent = true;
  }
}
