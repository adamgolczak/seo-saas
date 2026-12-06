// Helpers for keyword-planning tests: a site with an approved brief, a fake
// DataForSEO research step and a fake keyword planner that answers by mode.
import { eq } from "drizzle-orm";
import { briefVersions, sites } from "@/db/schema/index.js";
import { approveVersion } from "@/lib/brief/runs.js";
import { normalizeAiBrief } from "@/lib/brief/merge.js";
import { createSite } from "@/lib/sites.js";
import { customerWithAccess } from "./plugin.js";
import { getDb } from "./db.js";

const f = (value) => ({ value, source: "site", confidence: "high" });

let n = 0;

/** Customer with access + site with an approved Polish brief (local, Poznań). */
export async function plannedSite({ site: siteValues = {} } = {}) {
  n += 1;
  const c = await customerWithAccess();
  const url = `https://firma${n}-${Date.now()}.pl`;
  const site = await createSite({ customerId: c.customerId, url, userId: c.user.id });
  if (Object.keys(siteValues).length) {
    await getDb().update(sites).set(siteValues).where(eq(sites.id, site.id));
  }
  const content = normalizeAiBrief(
    {
      search: { country: f("PL"), language: f("pl"), location: f("Poznań") },
      location: { scope: f("local"), areas: f(["Poznań"]) },
      topics: { in_scope: f(["piece gazowe", "serwis pieców"]) },
    },
    { siteUrl: url, language: "pl" },
  );
  const [v] = await getDb()
    .insert(briefVersions)
    .values({ siteId: site.id, versionNo: 1, origin: "ai_full", content, status: "draft" })
    .returning();
  await approveVersion({ siteId: site.id, versionId: v.id, userId: c.user.id });
  const [fresh] = await getDb().select().from(sites).where(eq(sites.id, site.id));
  return { ...c, site: fresh };
}

export const KEYWORDS = [
  { keyword: "przegląd pieca gazowego", search_volume: 590, keyword_difficulty: 18, cpc: 1.2 },
  { keyword: "jak często serwis pieca", search_volume: 90, keyword_difficulty: 10, cpc: null },
  { keyword: "wymiana pieca gazowego koszt", search_volume: 320, keyword_difficulty: 22, cpc: 2.5 },
  {
    keyword: "piec kondensacyjny czy tradycyjny",
    search_volume: 210,
    keyword_difficulty: 15,
    cpc: 0.8,
  },
  { keyword: "awaria pieca gazowego", search_volume: 140, keyword_difficulty: 12, cpc: 1.1 },
  { keyword: "hydraulik poznań cena", search_volume: 70, keyword_difficulty: 30, cpc: 3.4 },
].map((k) => ({ ai_search_volume: null, competition: "LOW", dfs_intent: "informational", ...k }));

export const PAA = [
  "Jak często trzeba robić przegląd pieca gazowego?",
  "Ile kosztuje przegląd pieca?",
  "Czy przegląd pieca jest obowiązkowy?",
];

/** Fake researchSeed: returns fixed data, records calls. */
export function fakeResearch(data = {}) {
  const calls = [];
  const research = async (args) => {
    calls.push(args);
    return {
      keyword_data: (data.keyword_data ?? KEYWORDS).map((k) => ({ ...k })),
      paa_questions: data.paa_questions ?? PAA,
      serp_top: data.serp_top ?? [
        { position: 1, url: "https://example.pl/a", domain: "example.pl", title: "A" },
      ],
    };
  };
  return { research, calls };
}

/**
 * Fake SERP fetch for the D64 same-intent check. `tops` maps a keyword to
 * its result URLs; any other keyword gets 10 URLs of its own (no overlap).
 */
export function fakeSerp(tops = {}) {
  const calls = [];
  const serp = async ({ keyword }) => {
    calls.push(keyword);
    const urls =
      tops[keyword] ?? Array.from({ length: 10 }, (_, i) => `https://r${i}.pl/${slug(keyword)}`);
    return {
      top: urls.map((url, i) => ({
        position: i + 1,
        url,
        domain: new URL(url).hostname,
        title: url,
      })),
      paa: [],
    };
  };
  return { serp, calls };
}

const slug = (s) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** A plan that passes checkPlan for `input`, with `primaries` as jobs. */
export function validPlan(input, primaries, { title } = {}) {
  const data = new Map(input.keyword_data.map((k) => [k.keyword, k]));
  const row = (kw, role) => {
    const d = data.get(kw) ?? {};
    return {
      keyword: kw,
      variants: [],
      intent: "informational",
      role,
      priority: 1,
      search_volume: d.search_volume ?? null,
      ai_search_volume: d.ai_search_volume ?? null,
      keyword_difficulty: d.keyword_difficulty ?? null,
      cpc: d.cpc ?? null,
      covered_by: null,
      skip_reason: null,
    };
  };
  return {
    status: "ok",
    seed: input.seed,
    data_market: input.data_market,
    summary: {
      fetched: input.keyword_data.length,
      dropped_filtered: 0,
      dropped_duplicates: 0,
      new_in_bank: primaries.length,
      queued: primaries.length,
      note: "Test.",
    },
    clusters: primaries.map((p) => ({
      name: `klaster ${p}`,
      pillar_keyword: p,
      attach_to_existing: null,
      keywords: [row(p, "primary")],
    })),
    money_page_opportunities: [],
    new_items: primaries.map((p) => {
      const d = data.get(p) ?? {};
      return {
        id: slug(p),
        primary_keyword: p,
        intent: "informational",
        cluster: `klaster ${p}`,
        is_pillar: true,
        search_volume: d.search_volume ?? null,
        keyword_difficulty: d.keyword_difficulty ?? null,
        secondary_keywords: ["a b", "c d"],
        fan_out_cluster: ["e", "f", "g", "h"],
        paa_questions: input.paa_questions.slice(0, 2),
        suggested_title: title ?? `${p[0].toUpperCase()}${p.slice(1)}: poradnik`,
        suggested_slug: slug(p),
        target_word_count: 1200,
        notes: "",
      };
    }),
  };
}

/**
 * Fake Anthropic SDK. `reply(input, params, callNo)` returns the object the
 * model "writes" (or a string for raw text).
 */
export function fakePlanner(reply) {
  const sent = [];
  const sdk = {
    messages: {
      stream: (params) => {
        sent.push(params);
        const input = JSON.parse(params.messages[0].content);
        const out = reply(input, params, sent.length);
        return {
          finalMessage: async () => ({
            id: `msg_${sent.length}`,
            model: params.model,
            stop_reason: "end_turn",
            usage: { input_tokens: 15_000, output_tokens: 8_000 },
            content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out) }],
          }),
        };
      },
    },
  };
  return { sdk, sent };
}
