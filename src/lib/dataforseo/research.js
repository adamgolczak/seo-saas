// The DataForSEO data the keyword planner needs for one seed (D49 call set):
//
//   Labs keyword_suggestions/live → searches that contain the seed phrase,
//                              with volume, CPC, competition, difficulty and
//                              intent in one call ($0.012 + $0.00012/row)
//   Labs keyword_ideas/live  → only when suggestions return fewer than
//                              SUGGESTIONS_MIN rows; it matches by category,
//                              so rows sharing no topic word with the seed
//                              are dropped (D59)
//   SERP organic/live/advanced → top 10 and People Also Ask ($0.002)
//   AI keyword search volume  → only with DATAFORSEO_AI_VOLUME=1
//
// Separate difficulty, intent and Google Ads volume calls would repeat what
// the Labs calls already return (checked in the docs 2026-12-04). Suggestions
// endpoint and its item shape checked in the docs 2026-12-06: `keyword` is a
// single string, items have the same fields as keyword_ideas.
import { fold, queryKey } from "../gates.js";
import { getConfig } from "../config.js";
import { dfsLive } from "./client.js";

export const PATHS = Object.freeze({
  suggestions: "dataforseo_labs/google/keyword_suggestions/live",
  ideas: "dataforseo_labs/google/keyword_ideas/live",
  serp: "serp/google/organic/live/advanced",
  aiVolume: "ai_optimization/ai_keyword_data/keywords_search_volume/live",
});

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One Labs item → the planner's `keyword_data` row (missing stays null). */
export function ideaRow(item) {
  return {
    keyword: String(item?.keyword ?? "").trim(),
    search_volume: num(item?.keyword_info?.search_volume),
    ai_search_volume: null,
    keyword_difficulty: num(item?.keyword_properties?.keyword_difficulty),
    cpc: num(item?.keyword_info?.cpc),
    competition: item?.keyword_info?.competition_level ?? null,
    dfs_intent: item?.search_intent_info?.main_intent ?? null,
  };
}

/** Fewer phrase-matching rows than this and keyword_ideas fills in (D59). */
export const SUGGESTIONS_MIN = 10;

function addRows(seen, items) {
  for (const item of items) {
    const row = ideaRow(item);
    if (!row.keyword) continue;
    const key = fold(row.keyword);
    if (!seen.has(key)) seen.set(key, row);
  }
}

/** Searches containing the seed phrase, deduplicated by folded keyword. */
export async function keywordSuggestions({ seed, market, limit = 100, meta, aiVolume, opts }) {
  const task = {
    keyword: seed,
    location_code: market.locationCode,
    language_code: market.languageCode,
    limit,
    include_seed_keyword: true,
  };
  if (!aiVolume) task.filters = [["keyword_info.search_volume", ">", 0]];
  const result = await dfsLive(PATHS.suggestions, task, { ...meta, purpose: "keyword_data" }, opts);
  const seen = new Map();
  const seedData = result?.[0]?.seed_keyword_data;
  const seedHasVolume = num(seedData?.keyword_info?.search_volume) > 0;
  if (seedData?.keyword && (aiVolume || seedHasVolume)) addRows(seen, [seedData]);
  addRows(seen, result?.[0]?.items ?? []);
  return [...seen.values()];
}

/** First 4 letters of each word stem: "kościół" and "kościele" both give "kosc". */
const topicStems = (text, ignore) =>
  new Set(
    queryKey(text)
      .split(" ")
      .filter((s) => s.length >= 4)
      .map((s) => s.slice(0, 4))
      .filter((s) => !ignore.has(s)),
  );

/**
 * keyword_ideas rows that share a topic word with the seed. Place names
 * (`placeWords`, e.g. the brief's city) don't count: "okulista poznań" is
 * not about "pierwsza wizyta w kościele Poznań".
 */
export function relatedToSeed(seed, rows, placeWords = []) {
  const ignore = new Set();
  for (const p of placeWords) for (const s of topicStems(String(p ?? ""), new Set())) ignore.add(s);
  const seedStems = topicStems(seed, ignore);
  if (!seedStems.size) return [];
  return rows.filter((r) => [...topicStems(r.keyword, ignore)].some((s) => seedStems.has(s)));
}

/** Keyword ideas for one seed, deduplicated by folded keyword. */
export async function keywordIdeas({ seed, market, limit = 100, meta, aiVolume, opts }) {
  const task = {
    keywords: [seed],
    location_code: market.locationCode,
    language_code: market.languageCode,
    limit,
  };
  // We pay per returned row; rows with no Google volume are only worth
  // having when AI volume could still give them demand.
  if (!aiVolume) task.filters = [["keyword_info.search_volume", ">", 0]];
  const result = await dfsLive(PATHS.ideas, task, { ...meta, purpose: "keyword_data" }, opts);
  const seen = new Map();
  addRows(seen, result?.[0]?.items ?? []);
  return [...seen.values()];
}

/**
 * Keyword rows for one seed: phrase matches first, then (when too few)
 * keyword ideas that share a topic word with the seed.
 */
export async function keywordRows({ seed, market, limit, meta, aiVolume, placeWords, opts }) {
  const rows = await keywordSuggestions({ seed, market, limit, meta, aiVolume, opts });
  if (rows.length >= SUGGESTIONS_MIN) return rows;
  const ideas = await keywordIdeas({ seed, market, limit, meta, aiVolume, opts });
  const seen = new Map(rows.map((r) => [fold(r.keyword), r]));
  for (const r of relatedToSeed(seed, ideas, placeWords)) {
    if (!seen.has(fold(r.keyword))) seen.set(fold(r.keyword), r);
  }
  return [...seen.values()].slice(0, limit);
}

// Live SERP with resolve_goto_urls: max turnaround 260 s per the docs.
const SERP_TIMEOUT_MS = 280_000;

/** People Also Ask questions and the organic top 10 from one SERP result. */
export function parseSerp(result) {
  const items = result?.[0]?.items ?? [];
  const paa = [];
  const top = [];
  for (const it of items) {
    if (it?.type === "people_also_ask") {
      for (const el of it.items ?? []) {
        const q = typeof el?.title === "string" ? el.title.trim() : "";
        if (q && !paa.some((p) => fold(p) === fold(q))) paa.push(q);
      }
    } else if (it?.type === "organic" && top.length < 10 && it.url) {
      top.push({
        position: it.rank_group ?? top.length + 1,
        url: it.url,
        domain: it.domain ?? null,
        title: it.title ?? null,
      });
    }
  }
  return { paa, top };
}

export async function serpForKeyword({ keyword, market, meta, opts }) {
  const result = await dfsLive(
    PATHS.serp,
    {
      keyword,
      location_code: market.serpLocationCode,
      language_code: market.languageCode,
      depth: 10,
      device: "desktop",
      // Google returns google.com/goto redirect links since August 2026;
      // this makes DataForSEO follow them (no extra cost, up to +40 s, docs
      // checked 2026-12-06). Unresolved ones stay goto links (D64).
      resolve_goto_urls: true,
    },
    { ...meta, purpose: "serp" },
    { timeoutMs: SERP_TIMEOUT_MS, ...opts },
  );
  return parseSerp(result);
}

/** AI search volume per folded keyword (only when switched on). */
export async function aiVolumes({ keywords, market, meta, opts }) {
  if (!keywords.length) return new Map();
  const result = await dfsLive(
    PATHS.aiVolume,
    {
      keywords: keywords.slice(0, 1000),
      location_code: market.locationCode,
      language_code: market.languageCode,
    },
    { ...meta, purpose: "keyword_data" },
    opts,
  );
  const out = new Map();
  for (const it of result?.[0]?.items ?? []) {
    out.set(fold(it.keyword), num(it.ai_search_volume));
  }
  return out;
}

/**
 * Everything plan mode needs for one seed: `{ keyword_data, paa_questions,
 * serp_top }`. `limit` = keyword rows to buy (100 for plan runs, 50 for a
 * customer's own title, D51). `placeWords`: the brief's city and areas.
 */
export async function researchSeed({ seed, market, limit = 100, placeWords = [], meta, opts }) {
  const aiVolume = getConfig().dataforseo.aiVolume;
  const keywordData = await keywordRows({ seed, market, limit, meta, aiVolume, placeWords, opts });
  const serp = await serpForKeyword({ keyword: seed, market, meta, opts });
  if (aiVolume) {
    const ai = await aiVolumes({ keywords: keywordData.map((k) => k.keyword), market, meta, opts });
    for (const row of keywordData) row.ai_search_volume = ai.get(fold(row.keyword)) ?? null;
  }
  return { keyword_data: keywordData, paa_questions: serp.paa, serp_top: serp.top };
}
