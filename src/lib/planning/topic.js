// Topic page "Dlaczego ten temat" (ux-plan §3.5, M5 step 5a): why a
// calendar item was planned, built only from stored data (no AI call):
// the keyword bank, the D64 SERP snapshot, the brief and the site's pages.
// Also the customer's own sources for the item (D18).
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articles,
  calendarItems,
  customerSources,
  keywordClusters,
  keywords,
  planRuns,
  serpSnapshots,
  sites,
} from "../../db/schema/index.js";
import { fold, queryKey } from "../gates.js";
import { keywordStems } from "../../../skills/content-writer/scripts/lint-article.mjs";
import { renderBrief } from "../brief/runs.js";
import { sitePages } from "./runs.js";
import { CalendarError } from "./calendar.js";
import { knownKd } from "../keyword-metrics.js";
import { editable } from "./schedule.js";

export const MAX_SOURCES = 10;
export const SOURCE_TEXT_MAX = 20_000; // pages.js CUSTOMER_CHARS reads this much
export const SOURCE_TITLE_MAX = 200;
const MAX_REASONS = 5;
const LINK_PAGES = 2;

// ---------------------------------------------------------------------------
// Pure rules

// Big Polish portals and encyclopaedias (subdomains count). A short list
// kept in code; a result not on it gets no portal tag (never a guess).
export const PORTALS = [
  "onet.pl",
  "wp.pl",
  "interia.pl",
  "gazeta.pl",
  "o2.pl",
  "money.pl",
  "wyborcza.pl",
  "rp.pl",
  "tvn24.pl",
  "polsatnews.pl",
  "rmf24.pl",
  "businessinsider.com.pl",
  "bankier.pl",
  "natemat.pl",
  "wprost.pl",
  "newsweek.pl",
  "fakt.pl",
  "se.pl",
  "medonet.pl",
  "poradnikzdrowie.pl",
  "abczdrowie.pl",
  "mp.pl",
  "muratordom.pl",
  "deon.pl",
  "wikipedia.org",
  "allegro.pl",
  "ceneo.pl",
  "olx.pl",
  "youtube.com",
  "facebook.com",
];

const FORUM_MARKS = ["forum", "watek", "quora", "reddit"];

function urlParts(r) {
  try {
    const u = new URL(r?.url ?? "");
    let path = u.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // keep the encoded path
    }
    return { host: u.hostname.toLowerCase().replace(/^www\./, ""), path: fold(path) };
  } catch {
    return {
      host: String(r?.domain ?? "")
        .toLowerCase()
        .replace(/^www\./, ""),
      path: "",
    };
  }
}

/** Type tag of one top-10 result: "forum" | "portal" | "blog" | null. */
export function serpType(result) {
  const { host, path } = urlParts(result);
  const domain = fold(result?.domain ?? host);
  if (FORUM_MARKS.some((m) => domain.includes(m) || path.includes(m))) return "forum";
  if (PORTALS.some((p) => host === p || host.endsWith(`.${p}`))) return "portal";
  if (domain.includes("blog") || /^\/blog(\/|$)/.test(path)) return "blog";
  return null;
}

/** The in-scope topic of the brief this keyword belongs to, or null. */
export function profileTopic(inScope, { seed, words }) {
  const list = (inScope ?? []).filter((s) => typeof s === "string" && s.trim());
  if (seed) {
    const hit = list.find((s) => fold(s).trim() === fold(seed).trim());
    if (hit) return hit;
  }
  // Stems against whole words (Polish endings differ: "gazowe" / "gazowego").
  const toks = fold(words.join(" "))
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  const primaryStems = keywordStems(words[0] ?? "");
  let best = null;
  let bestHits = 0;
  for (const entry of list) {
    const stems = keywordStems(entry);
    if (!stems.length) continue;
    const hits = stems.filter((st) => toks.some((t) => t.startsWith(st))).length;
    // All the entry's words, or all but one of a longer entry (3+ words).
    const need = stems.length >= 3 ? stems.length - 1 : stems.length;
    // Or the whole primary phrase (2+ words) inside the entry.
    const entryToks = fold(entry)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    const inside =
      primaryStems.length >= 2 &&
      primaryStems.every((st) => entryToks.some((t) => t.startsWith(st)));
    if ((hits >= need || inside) && hits > bestHits) {
      best = entry;
      bestHits = hits;
    }
  }
  return best;
}

/**
 * "Dlaczego ten temat": up to 5 reasons, each only when the data says so.
 * Returns [{ code, ...params }] in display order.
 */
export function topicReasons({ kd, volume, groupVolume, top, profile, checked, links }) {
  const out = [];
  // Difficulty 0 is "no estimate" (F13), not an easy phrase.
  const d = knownKd(kd);
  if (d != null && d < 30) out.push({ code: "easy", kd: Math.round(d) });
  if (top?.length >= 5) {
    const types = top.map(serpType);
    const small = types.filter((x) => x === "forum" || x === "blog").length;
    const portals = types.filter((x) => x === "portal").length;
    if (small * 2 >= top.length && portals <= 2) {
      out.push({ code: "serp_small", portals });
    }
  }
  if (volume != null && volume > 0) {
    out.push(
      groupVolume != null && groupVolume > volume
        ? { code: "demand_group", volume, group: groupVolume }
        : { code: "demand", volume },
    );
  }
  if (profile) out.push({ code: "profile", topic: profile });
  if (checked) out.push({ code: "no_clash" });
  if (links?.length) out.push({ code: "links", pages: links });
  return out.slice(0, MAX_REASONS);
}

/** "Kontakt • Kościół LifeHouse Poznań" → "Kontakt" (the site-name suffix). */
export function shortTitle(title) {
  const parts = String(title).split(/\s+[•|–—-]\s+/);
  return parts.length > 1 && parts[0].trim() ? parts[0].trim() : String(title).trim();
}

/** Site pages worth linking to: money pages first, then pages on the topic. */
export function relatedPages(pages, { moneyPages, words }) {
  const norm = (u) =>
    String(u ?? "")
      .replace(/[#?].*$/, "")
      .replace(/\/$/, "");
  const money = new Set((moneyPages ?? []).map(norm));
  const stems = keywordStems(words.join(" "));
  const score = (title) => {
    const toks = fold(title ?? "").split(/[^\p{L}\p{N}]+/u);
    return stems.filter((s) => toks.some((t) => t.startsWith(s))).length;
  };
  const withTitle = pages.filter((p) => p.title && p.url);
  const first = withTitle.filter((p) => money.has(norm(p.url)));
  const rest = withTitle
    .filter((p) => !money.has(norm(p.url)))
    .map((p, i) => ({ p, i, s: score(p.title) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.p);
  return [...first, ...rest]
    .slice(0, LINK_PAGES)
    .map((p) => ({ url: p.url, title: shortTitle(p.title) }));
}

// ---------------------------------------------------------------------------
// Read

const value = (f) => (f && typeof f === "object" && "value" in f ? f.value : f);
const strings = (a) => (Array.isArray(a) ? a.filter((s) => typeof s === "string" && s.trim()) : []);

/** Everything the topic page shows, or null when the item isn't the site's. */
export async function getTopic(siteId, itemId, db = getDb()) {
  const [row] = await db
    .select({
      item: calendarItems,
      cluster: keywordClusters.name,
      pillar: keywordClusters.pillarKeyword,
      seed: planRuns.seed,
    })
    .from(calendarItems)
    .leftJoin(keywordClusters, eq(keywordClusters.id, calendarItems.clusterId))
    .leftJoin(planRuns, eq(planRuns.id, calendarItems.planRunId))
    .where(and(eq(calendarItems.id, itemId), eq(calendarItems.siteId, siteId)));
  if (!row) return null;
  const { item } = row;
  const job = item.job ?? {};
  const [site] = await db.select().from(sites).where(eq(sites.id, siteId));

  const primary = job.primary_keyword ?? item.primaryKeyword;
  const secondary = strings(job.secondary_keywords).filter((k) => fold(k) !== fold(primary));
  const keyOf = new Map([primary, ...secondary].map((k) => [k, queryKey(k)]));
  const bank = await db
    .select()
    .from(keywords)
    .where(and(eq(keywords.siteId, siteId), inArray(keywords.queryKey, [...keyOf.values()])));
  const byKey = new Map(bank.map((k) => [k.queryKey, k]));
  const phrases = [primary, ...secondary].map((k, i) => {
    const b = byKey.get(keyOf.get(k));
    return {
      keyword: b?.keyword ?? k,
      role: i === 0 ? "primary" : "secondary",
      searchVolume: b?.searchVolume ?? (i === 0 ? (job.search_volume ?? null) : null),
      keywordDifficulty:
        b?.keywordDifficulty ?? (i === 0 ? (job.keyword_difficulty ?? null) : null),
    };
  });
  const main = byKey.get(keyOf.get(primary));
  const volume = phrases[0].searchVolume;
  const known = phrases.filter((p) => p.searchVolume != null);
  const groupVolume =
    known.length > 1 ? known.reduce((sum, p) => sum + Number(p.searchVolume), 0) : null;

  // The newest snapshot of the primary (any market: one site has one).
  const [snap] = await db
    .select()
    .from(serpSnapshots)
    .where(and(eq(serpSnapshots.siteId, siteId), eq(serpSnapshots.queryKey, keyOf.get(primary))))
    .orderBy(desc(serpSnapshots.fetchedAt))
    .limit(1);
  const top = (snap?.top ?? []).map((r) => ({ ...r, type: serpType(r) }));

  const brief = site?.activeBriefVersionId ? await renderBrief(siteId, {}, db) : null;
  const words = [primary, ...secondary, job.cluster ?? row.cluster ?? ""].filter(Boolean);
  const profile = profileTopic(strings(value(brief?.topics?.in_scope)), {
    seed: row.seed,
    words,
  });
  const links = relatedPages(await sitePages(db, siteId), {
    moneyPages: strings(value(brief?.business?.money_pages)),
    words,
  });
  // D64: the snapshot exists, so the same-intent check ran; own titles that
  // failed it carry a warning instead of being dropped.
  const clash = (item.warnings ?? []).some((w) => ["same_intent", "serp_covered"].includes(w.code));
  const reasons = topicReasons({
    kd: phrases[0].keywordDifficulty,
    volume,
    groupVolume,
    top,
    profile,
    checked: Boolean(snap) && !clash,
    links: links.map((l) => l.title),
  });

  const sources = await db
    .select()
    .from(customerSources)
    .where(eq(customerSources.calendarItemId, item.id))
    .orderBy(asc(customerSources.position));
  const [article] = await db
    .select({ id: articles.id, status: articles.status })
    .from(articles)
    .where(eq(articles.calendarItemId, item.id))
    .limit(1);

  return {
    item: {
      ...item,
      title: item.customerTitle ?? job.suggested_title ?? item.primaryKeyword,
      editable: editable(item),
    },
    cluster: row.cluster ?? job.cluster ?? null,
    isPillar: Boolean(job.is_pillar),
    metrics: {
      keyword: phrases[0].keyword,
      volume,
      groupVolume,
      kd: phrases[0].keywordDifficulty,
      intent: job.intent ?? main?.intent ?? null,
      cpc: main?.cpc != null ? Number(main.cpc) : null,
    },
    reasons,
    phrases,
    serp: snap ? { top, fetchedAt: snap.fetchedAt } : null,
    paa: strings(job.paa_questions).length ? strings(job.paa_questions) : strings(snap?.paa),
    sources: sources.map((s) => ({
      id: s.id,
      kind: s.kind,
      url: s.url,
      title: s.title,
      text: s.text,
    })),
    article: article ?? null,
  };
}

// ---------------------------------------------------------------------------
// Own sources (D18)

async function lockEditable(tx, siteId, itemId) {
  const [item] = await tx
    .select()
    .from(calendarItems)
    .where(and(eq(calendarItems.id, itemId), eq(calendarItems.siteId, siteId)))
    .for("update");
  if (!item) throw new CalendarError("no_item");
  if (!editable(item)) throw new CalendarError("locked");
  return item;
}

function cleanUrl(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || s.length > 2000) return null;
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** Add one source: `{ kind: "url", url }` or `{ kind: "text", text }`, optional title. */
export async function addSource({ siteId, itemId, kind, url, text, title }, db = getDb()) {
  const clean = {
    kind,
    title:
      typeof title === "string" && title.trim() ? title.trim().slice(0, SOURCE_TITLE_MAX) : null,
    url: null,
    text: null,
  };
  if (kind === "url") {
    clean.url = cleanUrl(url);
    if (!clean.url) throw new CalendarError("bad_url");
  } else if (kind === "text") {
    const t = typeof text === "string" ? text.trim() : "";
    if (t.length < 50) throw new CalendarError("text_short");
    if (t.length > SOURCE_TEXT_MAX) throw new CalendarError("text_long");
    clean.text = t;
  } else {
    throw new CalendarError("bad_request");
  }
  return db.transaction(async (tx) => {
    const item = await lockEditable(tx, siteId, itemId);
    const rows = await tx
      .select({ position: customerSources.position, url: customerSources.url })
      .from(customerSources)
      .where(eq(customerSources.calendarItemId, item.id));
    if (rows.length >= MAX_SOURCES) throw new CalendarError("too_many_sources");
    if (clean.url && rows.some((r) => r.url === clean.url)) throw new CalendarError("duplicate");
    // Positions 1..10 keep the order of adding; after removals the last
    // free one is reused.
    const used = new Set(rows.map((r) => r.position));
    let position = Math.max(0, ...used) + 1;
    if (position > MAX_SOURCES)
      position = Array.from({ length: MAX_SOURCES }, (_, i) => i + 1).find((p) => !used.has(p));
    const [row] = await tx
      .insert(customerSources)
      .values({ calendarItemId: item.id, position, ...clean })
      .returning();
    await tx
      .update(calendarItems)
      .set({ updatedAt: new Date() })
      .where(eq(calendarItems.id, item.id));
    return row;
  });
}

export async function removeSource({ siteId, itemId, sourceId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const item = await lockEditable(tx, siteId, itemId);
    const gone = await tx
      .delete(customerSources)
      .where(and(eq(customerSources.id, sourceId), eq(customerSources.calendarItemId, item.id)))
      .returning({ id: customerSources.id });
    if (!gone.length) throw new CalendarError("no_source");
    // "Only my sources" with none left would fail the research step.
    const [left] = await tx
      .select({ id: customerSources.id })
      .from(customerSources)
      .where(eq(customerSources.calendarItemId, item.id))
      .limit(1);
    const set = { updatedAt: new Date() };
    if (!left && item.sourceMode === "only_mine") set.sourceMode = "mixed";
    await tx.update(calendarItems).set(set).where(eq(calendarItems.id, item.id));
  });
}

/** "Tylko moje źródła" (only_mine) needs at least one source. */
export async function setSourceMode({ siteId, itemId, sourceMode }, db = getDb()) {
  if (!["mixed", "only_mine"].includes(sourceMode)) throw new CalendarError("bad_request");
  return db.transaction(async (tx) => {
    const item = await lockEditable(tx, siteId, itemId);
    if (sourceMode === "only_mine") {
      const [one] = await tx
        .select({ id: customerSources.id })
        .from(customerSources)
        .where(eq(customerSources.calendarItemId, item.id))
        .limit(1);
      if (!one) throw new CalendarError("no_sources");
    }
    await tx
      .update(calendarItems)
      .set({ sourceMode, updatedAt: new Date() })
      .where(eq(calendarItems.id, item.id));
  });
}
