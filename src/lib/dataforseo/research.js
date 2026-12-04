// The DataForSEO data the keyword planner needs for one seed (D49 call set):
//
//   Labs keyword_ideas/live  → keyword, volume, CPC, competition, difficulty
//                              and intent in one call ($0.012 + $0.00012/row)
//   SERP organic/live/advanced → top 10 and People Also Ask ($0.002)
//   AI keyword search volume  → only with DATAFORSEO_AI_VOLUME=1
//
// Separate difficulty, intent and Google Ads volume calls would repeat what
// keyword_ideas already returns (checked in the docs 2026-12-04).
import { fold } from "../gates.js";
import { getConfig } from "../config.js";
import { dfsLive } from "./client.js";

export const PATHS = Object.freeze({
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
  for (const item of result?.[0]?.items ?? []) {
    const row = ideaRow(item);
    if (!row.keyword) continue;
    const key = fold(row.keyword);
    if (!seen.has(key)) seen.set(key, row);
  }
  return [...seen.values()];
}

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
    },
    { ...meta, purpose: "serp" },
    opts,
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
 * customer's own title, D51).
 */
export async function researchSeed({ seed, market, limit = 100, meta, opts }) {
  const aiVolume = getConfig().dataforseo.aiVolume;
  const keywordData = await keywordIdeas({ seed, market, limit, meta, aiVolume, opts });
  const serp = await serpForKeyword({ keyword: seed, market, meta, opts });
  if (aiVolume) {
    const ai = await aiVolumes({ keywords: keywordData.map((k) => k.keyword), market, meta, opts });
    for (const row of keywordData) row.ai_search_volume = ai.get(fold(row.keyword)) ?? null;
  }
  return { keyword_data: keywordData, paa_questions: serp.paa, serp_top: serp.top };
}
