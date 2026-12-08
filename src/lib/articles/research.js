// Article research (job `article-research`): SERP → pages → source summary
// (Haiku, `skills/source-summarizer/`) → research pack for the writer.
//
// Idempotent in two stages so a retry never buys anything twice:
//   1. the summary run (`article_runs`, kind `summary`) is created with its
//      full input (SERP + page texts) before any AI call;
//   2. the AI step reuses that input; on success the pack is stored, the
//      article moves to `writing` and `article-write` is queued.
// The app keeps only key facts whose quote it finds in the page text
// (D53: "the claim must actually be on the fetched page").
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articleRuns,
  articles,
  calendarItems,
  customerSources,
  researchPacks,
  sites,
} from "../../db/schema/index.js";
import { MODELS, runSkill } from "../ai/claude.js";
import { renderBrief } from "../brief/runs.js";
import { marketFromBrief } from "../dataforseo/market.js";
import { serpForKeyword } from "../dataforseo/research.js";
import { snapshotFor } from "../planning/intent.js";
import { churchInputs } from "../brief/presets.js";
import { mergeTops, traditionQuery, withTraditionNote } from "./church-sources.js";
import { gatherPages } from "./pages.js";
import { siteAuth } from "../site-auth.js";
import { materialForItem } from "../planning/material.js";
import { markFailed } from "./failure.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";

/** The writer reuses the planner's SERP when it is at most this old. */
export const SERP_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SOURCES = 8;

export class ResearchError extends Error {
  constructor(code, message = code, { permanent = true } = {}) {
    super(message);
    this.code = code;
    this.permanent = permanent;
  }
}

const v = (f) => (f && typeof f === "object" && "value" in f ? f.value : f);
const list = (f) => (Array.isArray(v(f)) ? v(f).filter((x) => typeof x === "string") : []);

/** Whitespace, quotes and dashes folded, for finding a quote in page text. */
export function foldForMatch(s) {
  return String(s ?? "")
    .normalize("NFKC")
    .replace(/[“”„‟«»"]/g, '"')
    .replace(/[‘’‚‛']/g, "'")
    .replace(/[‐-―−]/g, "-")
    .replace(/ /g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * The summarizer's reply → the writer's `research` ({serp_notes, sources})
 * plus what was dropped. A key fact survives only when its quote is in the
 * page text; a research source survives only with at least one fact; a
 * customer source is kept even without facts (the customer chose it).
 */
export function buildPack(reply, pages) {
  const byId = new Map(pages.map((p) => [p.page_id, p]));
  const dropped = [];
  const used = new Set();
  const kept = [];
  for (const s of Array.isArray(reply?.sources) ? reply.sources : []) {
    const page = byId.get(s?.page_id);
    if (!page) {
      dropped.push({ page_id: s?.page_id ?? null, reason: "unknown_page" });
      continue;
    }
    if (used.has(page.page_id)) continue;
    used.add(page.page_id);
    const text = foldForMatch(page.text);
    const facts = [];
    for (const f of Array.isArray(s.key_facts) ? s.key_facts : []) {
      const quote = foldForMatch(f?.quote);
      if (
        typeof f?.fact === "string" &&
        f.fact.trim() &&
        quote.length >= 8 &&
        text.includes(quote)
      ) {
        facts.push(f.fact.trim());
      } else {
        dropped.push({ page_id: page.page_id, reason: "quote_not_found", fact: f?.fact ?? null });
      }
    }
    const customer = page.origin.startsWith("customer");
    if (!facts.length && !customer) {
      dropped.push({ page_id: page.page_id, reason: "no_facts" });
      continue;
    }
    kept.push({
      customer,
      rank: Number(s.rank) || 4,
      source: {
        url: page.url, // always the URL the app fetched, never the model's copy
        title: (typeof s.title === "string" && s.title.trim()) || page.title || page.url,
        summary: typeof s.summary === "string" ? s.summary.trim() : "",
        key_facts: facts.slice(0, 8),
      },
      meta: {
        page_id: page.page_id,
        origin: page.origin,
        publication: s.publication ?? null,
        year: Number.isInteger(s.year) ? s.year : null,
      },
    });
  }
  kept.sort((a, b) => Number(b.customer) - Number(a.customer) || a.rank - b.rank);
  const top = kept.slice(0, MAX_SOURCES);
  for (const k of kept.slice(MAX_SOURCES)) {
    dropped.push({ page_id: k.meta.page_id, reason: "over_limit" });
  }
  const sources = top.map((k, i) => ({ id: `s${i + 1}`, ...k.source }));
  return {
    research: {
      serp_notes: typeof reply?.serp_notes === "string" ? reply.serp_notes.trim() : "",
      sources,
    },
    sourceMeta: top.map((k, i) => ({ id: `s${i + 1}`, ...k.meta })),
    dropped,
    rejected: Array.isArray(reply?.rejected) ? reply.rejected : [],
  };
}

async function loadArticle(db, articleId) {
  const [row] = await db
    .select({ article: articles, site: sites, item: calendarItems })
    .from(articles)
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .innerJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
    .where(eq(articles.id, articleId));
  if (!row) throw new ResearchError("no_article");
  return row;
}

/** A church site whose brief says evangelical (D132). */
function evangelical(site, brief) {
  return site?.industryCode === "church" && churchInputs(brief).tradition === "evangelical";
}

/** Stage 1: SERP and pages, stored as the summary run's input. */
async function prepare(db, { article, site, item }, { pgbossJobId, serp, request }) {
  const brief = await renderBrief(site.id, {}, db);
  if (!brief) throw new ResearchError("no_brief");
  let market;
  try {
    market = marketFromBrief(brief);
  } catch (err) {
    throw new ResearchError(err.code ?? "market", err.message);
  }
  const job = article.job ?? {};
  const keyword = job.primary_keyword ?? item.primaryKeyword;
  if (!keyword) throw new ResearchError("no_keyword");
  const meta = {
    customerId: site.customerId,
    siteId: site.id,
    articleId: article.id,
    calendarItemId: item.id,
    pgbossJobId,
  };

  const snap = await snapshotFor(db, {
    site,
    keyword,
    market,
    meta,
    serp: serp ?? serpForKeyword,
    maxAgeMs: SERP_MAX_AGE_MS,
  });
  // An evangelical church also reads a SERP with a tradition qualifier:
  // Polish faith queries return almost only Catholic pages (D132).
  let top = snap.top;
  if (evangelical(site, brief)) {
    const extra = await snapshotFor(db, {
      site,
      keyword: traditionQuery(keyword),
      market,
      meta,
      serp: serp ?? serpForKeyword,
      maxAgeMs: SERP_MAX_AGE_MS,
    });
    top = mergeTops(snap.top, extra.top);
  }
  const customer = await db
    .select()
    .from(customerSources)
    .where(eq(customerSources.calendarItemId, item.id))
    .orderBy(asc(customerSources.position));
  const forbidden = [...list(brief.brand?.competitor_names_forbidden)];
  // Pages that couldn't be read are visible in api_calls (purpose page_fetch).
  const { pages } = await gatherPages({
    top,
    customer,
    sourceMode: item.sourceMode,
    siteUrl: site.url,
    forbidden,
    meta,
    request,
    auth: siteAuth(site), // D139: the customer's own pages behind .htaccess
  });
  // An article from the customer's material (D78) has its main source in
  // the material itself: "Tylko mój materiał" may come with no pages at all.
  const material = await materialForItem(db, item.id);
  if (!pages.length && item.sourceMode === "only_mine" && !material) {
    throw new ResearchError("no_customer_sources", "none of the customer's sources could be read");
  }

  const input = {
    topic: {
      primary_keyword: keyword,
      title: job.suggested_title ?? item.customerTitle ?? null,
      intent: job.intent ?? null,
      secondary_keywords: job.secondary_keywords ?? [],
      paa_questions: job.paa_questions?.length ? job.paa_questions : (snap.paa ?? []),
      notes: job.notes ?? null,
    },
    site: {
      language: market.language,
      country: market.country,
      business_name: v(brief.business?.name) ?? site.name ?? null,
      domain: site.url,
      competitor_names_forbidden: forbidden,
      competitors: list(brief.competitors?.direct),
    },
    source_mode: item.sourceMode,
    serp: top,
    pages,
  };
  const [run] = await db
    .insert(articleRuns)
    .values({ articleId: article.id, kind: "summary", input, model: MODELS.summarizer })
    .returning();
  return { run };
}

/**
 * Research one article. Returns `{ sources, dropped }` when the pack is
 * stored, `{ skipped: reason }` when the article is past research.
 * `sdk`, `serp`, `request` and `send` are test seams.
 */
export async function researchArticle(
  articleId,
  { pgbossJobId, sdk, serp, request, send = sendJob, db = getDb() } = {},
) {
  const row = await loadArticle(db, articleId);
  if (row.article.status !== "researching") return { skipped: row.article.status };

  // Reuse a summary run that already holds its input (a retry).
  let [run] = await db
    .select()
    .from(articleRuns)
    .where(and(eq(articleRuns.articleId, articleId), eq(articleRuns.kind, "summary")))
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  if (!run || run.status === "done" || run.status === "failed" || !run.input) {
    ({ run } = await prepare(db, row, { pgbossJobId, serp, request }));
  }

  await db
    .update(articleRuns)
    .set({ status: "running", error: null })
    .where(eq(articleRuns.id, run.id));
  const { site, article } = row;
  let reply;
  try {
    reply = await runSkill({
      skill: "source-summarizer",
      input: run.input,
      model: MODELS.summarizer,
      effort: "medium",
      maxTokens: 32_000,
      sdk,
      meta: {
        purpose: "summary",
        customerId: site.customerId,
        siteId: site.id,
        articleId: article.id,
        calendarItemId: article.calendarItemId,
        pgbossJobId,
      },
    });
  } catch (err) {
    await db
      .update(articleRuns)
      .set({
        status: err.permanent ? "failed" : "queued",
        error: `${err.code ?? "error"}: ${err.message}`,
        apiCallId: err.apiCallId ?? null,
        output: err.text ? { raw: err.text } : null,
        finishedAt: err.permanent ? new Date() : null,
      })
      .where(eq(articleRuns.id, run.id));
    throw err;
  }

  const pack = buildPack(reply.json, run.input.pages);
  if (evangelical(site, await renderBrief(site.id, {}, db))) {
    pack.research.serp_notes = withTraditionNote(pack.research.serp_notes, pack.research.sources);
  }
  if (
    !pack.research.sources.length &&
    run.input.source_mode === "only_mine" &&
    !(await materialForItem(db, row.item.id))
  ) {
    throw new ResearchError("no_usable_customer_sources");
  }
  const serpRaw = {
    top: run.input.serp,
    pages: run.input.pages,
    source_meta: pack.sourceMeta,
    rejected: pack.rejected,
    dropped: pack.dropped,
  };
  await db.transaction(async (tx) => {
    const [stored] = await tx
      .insert(researchPacks)
      .values({
        articleId: article.id,
        sourceMode: run.input.source_mode,
        serpNotes: pack.research.serp_notes,
        sources: pack.research.sources,
        serpRaw,
      })
      .returning({ id: researchPacks.id });
    await tx
      .update(articleRuns)
      .set({
        status: "done",
        output: reply.json,
        apiCallId: reply.apiCallId,
        finishedAt: new Date(),
      })
      .where(eq(articleRuns.id, run.id));
    // Compare-and-set on the status: a concurrent run can't store twice.
    const moved = await tx
      .update(articles)
      .set({ researchPackId: stored.id, status: "writing" })
      .where(and(eq(articles.id, article.id), eq(articles.status, "researching")))
      .returning({ id: articles.id });
    if (!moved.length) throw new ResearchError("status_changed");
    await send(QUEUES.ARTICLE_WRITE, { articleId: article.id }, {}, tx);
  });
  return { sources: pack.research.sources.length, dropped: pack.dropped.length };
}

/**
 * After the last retry or a permanent error: the article fails without
 * moving topics and waits for automatic recovery (failure.js, D92).
 */
export function failResearch(articleId, error, { kind = "outage", now, db = getDb() } = {}) {
  return markFailed(articleId, error, { kind, from: ["researching"], now, db });
}
