#!/usr/bin/env node
// Validates keyword-planner output against the data it was given.
// Catches invented numbers, duplicate or cannibalising primaries, and malformed jobs.
//
// Module:  import { checkPlan } from "./check-plan.mjs";
//          const { ok, failures, warnings } = checkPlan(plan, input);
// CLI:     node check-plan.mjs plan.json input.json   (exit 0 OK, 1 FAIL, 2 bad input)
//          input.json is the same object sent to the skill (keyword_data, queue, settings, ...)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const STOPWORDS = new Set([
  "w", "we", "na", "do", "z", "ze", "i", "a", "o", "od", "po", "przy", "dla", "jak",
  "co", "czy", "ile", "sie", "to", "jest", "nie", "za", "pod", "u", "oraz", "lub",
  "how", "to", "for", "in", "the", "a", "an", "of", "your", "what", "is", "and", "or",
]);

export function fold(s) {
  return String(s ?? "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l").trim();
}

// Same query regardless of inflection and word order: sorted set of word stems.
export function queryKey(keyword) {
  const stems = fold(keyword).split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !STOPWORDS.has(w))
    .map((w) => (w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 3))));
  return [...new Set(stems)].sort().join(" ");
}

const NUMERIC = ["search_volume", "ai_search_volume", "keyword_difficulty", "cpc"];
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export function checkPlan(plan, input = {}) {
  const failures = [];
  const warnings = [];
  if (plan.status === "wrong_market") return { ok: true, failures, warnings: ["wrong market, nothing planned"] };
  if (plan.status !== "ok") failures.push(`unknown status "${plan.status}"`);

  const data = new Map((input.keyword_data ?? []).map((k) => [fold(k.keyword), k]));
  const max = input.settings?.max_new_items ?? 4;

  // 1. Numbers must come from the input data, never invented
  const rows = [
    ...(plan.clusters ?? []).flatMap((c) => c.keywords ?? []),
    ...(plan.money_page_opportunities ?? []),
    ...(plan.new_items ?? []).map((i) => ({ ...i, keyword: i.primary_keyword })),
  ];
  for (const row of rows) {
    const src = data.get(fold(row.keyword));
    for (const f of NUMERIC) {
      if (!(f in row) || row[f] === null || row[f] === undefined) continue;
      if (!src) { failures.push(`"${row.keyword}" has ${f} but is not in keyword_data`); break; }
      if (src[f] !== row[f]) failures.push(`"${row.keyword}" ${f}=${row[f]} does not match data (${src[f] ?? "null"})`);
    }
  }

  // 2. Jobs: count, shape, no duplicates, no cannibalisation of the queue
  const items = plan.new_items ?? [];
  if (items.length > max) failures.push(`${items.length} new items (max ${max})`);
  const queueKeys = new Map((input.queue ?? []).map((q) => [queryKey(q.primary_keyword), q]));
  const queueIds = new Set((input.queue ?? []).map((q) => q.id));
  const seen = new Map();
  const primaries = new Set((plan.clusters ?? []).flatMap((c) => c.keywords ?? [])
    .filter((k) => k.role === "primary").map((k) => fold(k.keyword)));
  // Phrases at positions 11 to 20 (Search Console): their page already ranks.
  const near = input.near_first_page ?? [];
  const nearKeys = new Map(near.map((n) => [queryKey(n.query), n.query]));
  const nearExact = new Set(near.map((n) => `${fold(n.query)}\n${n.page}`));

  for (const it of items) {
    const name = it.primary_keyword ?? "(missing)";
    const key = queryKey(name);
    if (queueKeys.has(key)) failures.push(`"${name}" cannibalises queued/published "${queueKeys.get(key).primary_keyword}"`);
    if (seen.has(key)) failures.push(`"${name}" duplicates "${seen.get(key)}" in the same plan`);
    seen.set(key, name);
    if (!primaries.has(fold(name))) failures.push(`"${name}" is not tagged role "primary" in clusters`);
    if (!["informational", "commercial"].includes(it.intent)) failures.push(`"${name}" intent "${it.intent}" is not a blog intent`);
    if (!SLUG.test(it.id ?? "") || !SLUG.test(it.suggested_slug ?? "")) failures.push(`"${name}" id/slug must be lowercase ASCII with hyphens`);
    if (queueIds.has(it.id)) failures.push(`"${name}" id "${it.id}" already in queue`);
    for (const kw of [name, ...(it.secondary_keywords ?? [])]) {
      const hit = nearKeys.get(queryKey(kw));
      if (hit) failures.push(`"${name}" uses "${kw}", the same query as near-first-page phrase "${hit}" (its page already ranks)`);
    }
    if (it.supports !== undefined) {
      if (!Array.isArray(it.supports) || it.supports.length < 1 || it.supports.length > 2) {
        failures.push(`"${name}" supports must be 1 or 2 entries from near_first_page`);
      } else {
        for (const sp of it.supports) {
          if (!nearExact.has(`${fold(sp?.query)}\n${sp?.page}`)) {
            failures.push(`"${name}" supports "${sp?.query}" (${sp?.page}) not copied from near_first_page`);
          }
        }
      }
    }
    const sec = it.secondary_keywords?.length ?? 0;
    const fan = it.fan_out_cluster?.length ?? 0;
    const paa = it.paa_questions?.length ?? 0;
    if (sec < 2 || sec > 5) failures.push(`"${name}" has ${sec} secondary keywords (2 to 5)`);
    if (fan < 4 || fan > 8) failures.push(`"${name}" has ${fan} fan-out items (4 to 8)`);
    if (paa > 6) failures.push(`"${name}" has ${paa} PAA questions (max 6)`);
    const inputPaa = new Set((input.paa_questions ?? []).map(fold));
    for (const q of it.paa_questions ?? []) {
      if (inputPaa.size && !inputPaa.has(fold(q))) failures.push(`"${name}" PAA question not from input: "${q}"`);
    }
    const titleKey = queryKey(it.suggested_title ?? "");
    if (!key.split(" ").every((s) => titleKey.split(" ").some((t) => t.startsWith(s) || s.startsWith(t)))) {
      failures.push(`"${name}" keyword missing from suggested_title`);
    }
    const wc = Number(it.target_word_count);
    if (!(wc >= 600 && wc <= 2500)) failures.push(`"${name}" target_word_count ${it.target_word_count} (600 to 2500)`);
  }

  // 3. Hygiene
  const text = JSON.stringify(plan);
  if (text.includes("\u2014")) failures.push("em dash found in plan");
  if (!items.length) warnings.push("no new items queued");

  return { ok: failures.length === 0, failures, warnings };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [planPath, inputPath] = process.argv.slice(2);
  if (!planPath) { console.error("Usage: node check-plan.mjs plan.json [input.json]"); process.exit(2); }
  try {
    const plan = JSON.parse(readFileSync(planPath, "utf8"));
    const input = inputPath ? JSON.parse(readFileSync(inputPath, "utf8")) : {};
    const result = checkPlan(plan, input);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 1);
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(2);
  }
}
