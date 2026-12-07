// "Artykuł z Twoich materiałów" (D78, D79): the customer pastes notes or a
// transcript (or loads a .txt / .docx file) and lists up to 3 pages on their
// own site to link. The `material-topics` job asks the keyword planner
// (`mode: "material"`, Haiku) for 3 topics and buys the DataForSEO data for
// each phrase (as D51); the customer picks one or types their own title.
// The pick becomes a customer item on the calendar and runs the manual
// planner, which reuses the data already bought for that phrase. The writer
// then gets the material (content-writer "Material mode") and the links go
// first in its internal link targets, so they count towards the 3 to 5.
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { customerMaterials, sites } from "../../db/schema/index.js";
import { MODELS, runSkill } from "../ai/claude.js";
import { promptPresetsFor } from "../brief/presets.js";
import { marketFromBrief } from "../dataforseo/market.js";
import { researchSeed } from "../dataforseo/research.js";
import { fold } from "../gates.js";
import { LIMITS, lastLimitReset } from "../limits.js";
import { logEvent } from "../events.js";
import { logger } from "../logger.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { addCustomerTitle } from "./calendar.js";
import { MANUAL_KEYWORDS, placeWordsOf, plannerBrief, queueFor, sitePages } from "./runs.js";

const log = logger.child({ mod: "material" });

export const MATERIAL_MIN = 300; // shorter than this is a note, use "Dodaj własny temat"
export const MATERIAL_MAX = 60_000; // a long talk or sermon transcript
export const MATERIAL_NOTES_MAX = 2000;
export const MAX_LINKS = 3; // inside the writer's 3 to 5 internal links (lint)
export const LINK_DESC_MAX = 150;
export const FILE_MAX_BYTES = 2 * 1024 * 1024;
export const TOPICS = 3;
export const WORDS_MIN = 600;
export const WORDS_MAX = 1800;
/** Materials offered on the calendar page until picked or older than this. */
export const OPEN_DAYS = 30;
/** "Spróbuj ponownie" after a failed suggestion run, per material. */
export const MAX_RETRIES = 2;

export class MaterialError extends Error {
  /** `row`: the form's link row the error is about (0-based), for the field. */
  constructor(code, message = code, { permanent = true, row } = {}) {
    super(message);
    this.code = code;
    this.permanent = permanent;
    if (row !== undefined) this.row = row;
  }
}

const hostOf = (u) => {
  try {
    const url = new URL(u);
    if (!/^https?:$/.test(url.protocol)) return null;
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

/** Line ends unified, invisible junk removed, runs of blank lines shortened. */
export function cleanMaterialText(raw) {
  return String(raw ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F﻿]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Just "https://host/" (or "https://"): the form's pre-filled start of a link. */
const bareStart = (url) => {
  if (/^https?:\/\/?$/i.test(url)) return true;
  try {
    const u = new URL(url);
    return u.pathname === "/" && !u.search && !u.hash;
  } catch {
    return false;
  }
};

/**
 * The customer's links, checked: http(s), on the site's own domain (or a
 * subdomain of it), a short description, no duplicates, at most MAX_LINKS.
 * Rows with no description and no URL beyond the pre-filled
 * "https://host/" are ignored (rows left empty). Errors carry the row.
 */
export function cleanLinks(rows, siteUrl) {
  const site = hostOf(siteUrl);
  const out = [];
  const seen = new Set();
  for (const [row, r] of (Array.isArray(rows) ? rows : []).entries()) {
    const url = String(r?.url ?? "").trim();
    const description = String(r?.description ?? "")
      .replace(/\s+/g, " ")
      .trim();
    if (!description && (!url || bareStart(url))) continue;
    const host = hostOf(url);
    if (!host) throw new MaterialError("link_invalid", undefined, { row });
    if (!site || (host !== site && !host.endsWith(`.${site}`))) {
      throw new MaterialError("link_not_own_site", undefined, { row });
    }
    if (description.length < 3) throw new MaterialError("link_description", undefined, { row });
    const key = url.replace(/\/$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ url, description: description.slice(0, LINK_DESC_MAX) });
    if (out.length > MAX_LINKS) throw new MaterialError("too_many_links", undefined, { row });
  }
  return out;
}

/** Plain text of an uploaded .txt or .docx file (the customer sees it before sending). */
export async function fileToText({ name, type, bytes }) {
  if (!bytes?.length) throw new MaterialError("file_empty");
  if (bytes.length > FILE_MAX_BYTES) throw new MaterialError("file_too_big");
  const lower = String(name ?? "").toLowerCase();
  let text;
  if (lower.endsWith(".docx")) {
    const { default: mammoth } = await import("mammoth");
    try {
      ({ value: text } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) }));
    } catch {
      throw new MaterialError("file_unreadable");
    }
  } else if (lower.endsWith(".txt") || type === "text/plain") {
    text = new TextDecoder("utf-8").decode(bytes);
  } else {
    throw new MaterialError("file_type");
  }
  const clean = cleanMaterialText(text);
  if (!clean) throw new MaterialError("file_empty");
  return { text: clean.slice(0, MATERIAL_MAX), truncated: clean.length > MATERIAL_MAX };
}

/** Today's suggestion runs for a site (since the last admin limit reset, D58). */
async function countToday(tx, siteId) {
  const since = await lastLimitReset(siteId, tx);
  const [{ n }] = await tx
    .select({ n: sql`count(*)::int` })
    .from(customerMaterials)
    .where(
      and(
        eq(customerMaterials.siteId, siteId),
        sql`${customerMaterials.createdAt} > now() - interval '1 day'`,
        since
          ? sql`${customerMaterials.createdAt} > ${new Date(since).toISOString()}::timestamptz`
          : undefined,
      ),
    );
  return n;
}

/**
 * "Dodaj artykuł z materiałów": store the material and queue the topic
 * suggestions. `date` "YYYY-MM-DD" or empty (checked again at the pick).
 */
export async function createMaterial(
  { siteId, userId, text, notes, links, date, sourceMode = "mixed" },
  db = getDb(),
) {
  const body = cleanMaterialText(text);
  if (body.length < MATERIAL_MIN) throw new MaterialError("material_short");
  if (body.length > MATERIAL_MAX) throw new MaterialError("material_long");
  if (!["mixed", "only_mine"].includes(sourceMode)) throw new MaterialError("bad_request");
  const wanted = date ? String(date) : null;
  if (wanted && !/^\d{4}-\d{2}-\d{2}$/.test(wanted)) throw new MaterialError("bad_request");
  const note =
    String(notes ?? "")
      .trim()
      .slice(0, MATERIAL_NOTES_MAX) || null;
  return db.transaction(async (tx) => {
    const [site] = await tx.select().from(sites).where(eq(sites.id, siteId)).for("update");
    if (!site) throw new MaterialError("bad_request");
    if (!site.activeBriefVersionId) throw new MaterialError("no_brief");
    const cleanedLinks = cleanLinks(links, site.url);
    if ((await countToday(tx, siteId)) >= LIMITS.materialsPerDay) {
      throw new MaterialError("too_many_today");
    }
    const [row] = await tx
      .insert(customerMaterials)
      .values({
        siteId,
        customerId: site.customerId,
        createdBy: userId ?? null,
        text: body,
        notes: note,
        links: cleanedLinks,
        sourceMode,
        wantedDate: wanted,
      })
      .returning();
    await sendJob(QUEUES.MATERIAL_TOPICS, { materialId: row.id }, { singletonKey: row.id }, tx);
    return row;
  });
}

/** Ask again after a failed suggestion run (counts against the daily cap). */
export async function retryMaterial({ siteId, materialId }, db = getDb()) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(customerMaterials)
      .where(and(eq(customerMaterials.id, materialId), eq(customerMaterials.siteId, siteId)))
      .for("update");
    if (!row || row.status !== "failed") throw new MaterialError("bad_request");
    const retries = Number(row.planner?.retries ?? 0);
    if (retries >= MAX_RETRIES) throw new MaterialError("too_many_retries");
    await tx
      .update(customerMaterials)
      .set({
        status: "suggesting",
        error: null,
        planner: { ...(row.planner ?? {}), retries: retries + 1 },
      })
      .where(eq(customerMaterials.id, row.id));
    await sendJob(QUEUES.MATERIAL_TOPICS, { materialId: row.id }, { singletonKey: row.id }, tx);
  });
}

/**
 * "Usuń": the material leaves the list and its text, notes and links are
 * erased (the form promises that, F15). The row stays for the cost records;
 * never on a used one (the article was written from it).
 */
export async function discardMaterial({ siteId, materialId }, db = getDb()) {
  const moved = await db
    .update(customerMaterials)
    .set({ status: "discarded", text: "", notes: null, links: [] })
    .where(
      and(
        eq(customerMaterials.id, materialId),
        eq(customerMaterials.siteId, siteId),
        inArray(customerMaterials.status, ["suggesting", "ready", "failed"]),
      ),
    )
    .returning({ id: customerMaterials.id });
  if (!moved.length) throw new MaterialError("bad_request");
}

// ---------------------------------------------------------------------------
// The `material-topics` job

const str = (v, max) =>
  typeof v === "string"
    ? v
        .replace(/\s*—\s*/g, " – ")
        .trim()
        .slice(0, max)
    : "";

/**
 * The planner's material-mode reply → up to 3 topics, or failures for one
 * retry. Phrases are 2 to 8 words; the word count is held to 600–1800.
 */
export function readMaterialTopics(reply) {
  const failures = [];
  const topics = [];
  const seen = new Set();
  const raw = Array.isArray(reply?.topics) ? reply.topics : null;
  if (!raw) return { topics, failures: ['reply needs a "topics" array'] };
  for (const [i, t] of raw.entries()) {
    const keyword = str(t?.primary_keyword, 100);
    const title = str(t?.title, 200);
    const words = keyword.split(/\s+/).filter(Boolean).length;
    if (words < 2 || words > 8) {
      failures.push(`topics[${i}].primary_keyword must be a 2 to 8 word search phrase`);
      continue;
    }
    if (title.length < 3) {
      failures.push(`topics[${i}].title missing`);
      continue;
    }
    if (seen.has(fold(keyword))) continue;
    seen.add(fold(keyword));
    const wc = Math.round(Number(t?.target_word_count));
    topics.push({
      primary_keyword: keyword,
      title,
      angle: str(t?.angle, 600),
      target_word_count: Number.isFinite(wc) ? Math.min(WORDS_MAX, Math.max(WORDS_MIN, wc)) : 1000,
      clash: str(t?.clash, 300) || null,
    });
  }
  if (!topics.length && !failures.length) failures.push("no topics returned");
  if (topics.length > TOPICS) topics.length = TOPICS;
  if (topics.length < TOPICS && !failures.length) {
    failures.push(`return exactly ${TOPICS} topics with different phrases`);
  }
  return { topics, failures };
}

async function loadMaterial(db, materialId) {
  const [row] = await db
    .select({ material: customerMaterials, site: sites })
    .from(customerMaterials)
    .innerJoin(sites, eq(sites.id, customerMaterials.siteId))
    .where(eq(customerMaterials.id, materialId));
  return row ?? null;
}

async function askPlanner({ material, site, brief, sdk, pgbossJobId, db }) {
  const input = {
    mode: "material",
    brief,
    material: { text: material.text, notes: material.notes },
    queue: await queueFor(db, site.id),
    site_pages: await sitePages(db, site.id),
  };
  const meta = {
    purpose: "material_topics",
    customerId: site.customerId,
    siteId: site.id,
    pgbossJobId,
  };
  let retry = null;
  let last = null;
  // Haiku, and once more with the problems listed (same model: the task is
  // small; a second miss is a job retry).
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    let reply;
    try {
      reply = await runSkill({
        skill: "keyword-planner",
        input,
        model: MODELS.planner,
        effort: "medium",
        maxTokens: 8000,
        presets: promptPresetsFor(site, input?.brief),
        retry,
        sdk,
        meta,
      });
    } catch (err) {
      if (err.code !== "bad_json") throw err;
      last = { failures: ["reply was not valid JSON"] };
      retry = { previousText: err.text ?? "", failures: last.failures };
      continue;
    }
    const read = readMaterialTopics(reply.json);
    // Fewer than 3 good topics after the retry is still something to offer.
    if (!read.failures.length || (attempt === 2 && read.topics.length)) {
      return { topics: read.topics, apiCallId: reply.apiCallId };
    }
    last = read;
    retry = { previousText: reply.text, failures: read.failures };
  }
  // Two misses in a row: no job retry (each would ask twice more); the
  // customer can try again or type their own title.
  throw new MaterialError("bad_topics", `planner reply rejected: ${last?.failures?.join("; ")}`);
}

/** The phrase's own row in the bought data (volume and difficulty), if any. */
export function seedRow(phrase, data) {
  const key = fold(phrase);
  return (data?.keyword_data ?? []).find((r) => fold(r.keyword) === key) ?? null;
}

/**
 * `material-topics` job: planner (stored), then DataForSEO for each phrase
 * (stored after each), then `ready`.
 */
export async function suggestTopics(
  materialId,
  { pgbossJobId, sdk, research = researchSeed, db = getDb() } = {},
) {
  const row = await loadMaterial(db, materialId);
  if (!row || row.material.status !== "suggesting") return { skipped: row?.material.status };
  const { material, site } = row;
  const brief = await plannerBrief(site.id, db);
  let suggestions = material.suggestions;
  if (!Array.isArray(suggestions) || !suggestions.length) {
    const out = await askPlanner({ material, site, brief, sdk, pgbossJobId, db });
    suggestions = out.topics;
    await db
      .update(customerMaterials)
      .set({ suggestions, planner: { ...(material.planner ?? {}), api_call_id: out.apiCallId } })
      .where(eq(customerMaterials.id, material.id));
  }
  const market = marketFromBrief(brief);
  for (const [i, s] of suggestions.entries()) {
    if (s.research) continue;
    const data = await research({
      seed: s.primary_keyword,
      market,
      limit: MANUAL_KEYWORDS,
      placeWords: placeWordsOf(brief),
      meta: { customerId: site.customerId, siteId: site.id, pgbossJobId },
    });
    const own = seedRow(s.primary_keyword, data);
    suggestions = suggestions.map((x, j) =>
      j === i
        ? {
            ...x,
            research: data,
            search_volume: own?.search_volume ?? null,
            keyword_difficulty: own?.keyword_difficulty ?? null,
          }
        : x,
    );
    await db
      .update(customerMaterials)
      .set({ suggestions })
      .where(eq(customerMaterials.id, material.id));
  }
  // "Możesz zamknąć tę stronę" (F3): the event e-mails the customer that the
  // topics are ready, unless the run was slow (the slow notice e-mails then).
  await db.transaction(async (tx) => {
    const moved = await tx
      .update(customerMaterials)
      .set({ status: "ready", error: null })
      .where(and(eq(customerMaterials.id, material.id), eq(customerMaterials.status, "suggesting")))
      .returning({ id: customerMaterials.id });
    if (moved.length) {
      await logEvent(tx, {
        siteId: site.id,
        code: "material_ready",
        params: { materialId: material.id, topics: suggestions.length },
      });
    }
  });
  log.info("material topics ready", { materialId, topics: suggestions.length });
  return { topics: suggestions.length };
}

/** After the last retry: the customer can try again or type their own title. */
export async function failMaterial(materialId, error, db = getDb()) {
  await db
    .update(customerMaterials)
    .set({ status: "failed", error: String(error).slice(0, 2000) })
    .where(and(eq(customerMaterials.id, materialId), eq(customerMaterials.status, "suggesting")));
}

// ---------------------------------------------------------------------------
// The pick

/**
 * What the customer picked: a suggestion by `index`, or their own `title`
 * (with an optional keyword). Returns the `pick` stored on the material and
 * the calendar item's title and keyword.
 */
export function pickOf(material, { index, title, keyword }) {
  if (index !== null && index !== undefined && index !== "") {
    const i = Number(index);
    const s = Array.isArray(material.suggestions) ? material.suggestions[i] : null;
    if (!Number.isInteger(i) || !s) throw new MaterialError("bad_request");
    return {
      index: i,
      title: s.title,
      keyword: s.primary_keyword,
      angle: s.angle ?? null,
      target_word_count: s.target_word_count ?? null,
    };
  }
  const own = String(title ?? "").trim();
  if (own.length < 3) throw new MaterialError("title_required");
  return {
    index: null,
    title: own.slice(0, 200),
    keyword:
      String(keyword ?? "")
        .trim()
        .slice(0, 100) || null,
    angle: null,
    target_word_count: null,
  };
}

/**
 * Put the picked topic on the calendar as the customer's own item (D17
 * rules: approved, date or next free slot, clash warnings). The caller
 * starts the manual planner afterwards (startManualRun).
 */
export async function pickTopic(
  { siteId, materialId, index, title, keyword, date, userId },
  db = getDb(),
) {
  const material = await getMaterial(siteId, materialId, db);
  if (!material) throw new MaterialError("bad_request");
  if (!["ready", "failed"].includes(material.status)) throw new MaterialError("material_gone");
  const pick = pickOf(material, { index, title, keyword });
  return addCustomerTitle(
    {
      siteId,
      userId,
      title: pick.title,
      keyword: pick.keyword,
      notes: material.notes,
      date: date || null,
      sourceMode: material.sourceMode,
      material: { id: material.id, pick },
    },
    db,
  );
}

/** The material behind a calendar item (picked), or null. */
export async function materialForItem(db, calendarItemId) {
  if (!calendarItemId) return null;
  const [row] = await db
    .select()
    .from(customerMaterials)
    .where(eq(customerMaterials.calendarItemId, calendarItemId));
  return row ?? null;
}

/**
 * The manual planner's extras for an item made from material: the picked
 * topic's angle (for choosing secondaries), the word count,
 * and the DataForSEO data already bought for the picked phrase.
 */
export function manualExtras(material, seed) {
  if (!material) return null;
  const pick = material.pick ?? {};
  const s = Number.isInteger(pick.index) ? material.suggestions?.[pick.index] : null;
  return {
    // The customer's own notes are already the item's notes.
    notes: pick.angle ?? null,
    target_word_count: pick.target_word_count ?? null,
    research: s?.research && fold(s.primary_keyword) === fold(seed ?? "") ? s.research : null,
  };
}

/** The writer's `material` (content-writer "Input"). */
export function writerMaterial(material) {
  if (!material) return null;
  return {
    text: material.text,
    links: (material.links ?? []).map((l) => ({ url: l.url, description: l.description })),
    only_material: material.sourceMode === "only_mine",
  };
}

/** The material's links first in the internal link targets, then the rest. */
export function withMaterialLinks(targets, material, max) {
  const links = (material?.links ?? []).map((l) => ({
    url: l.url,
    title: l.description,
    topic: null,
  }));
  const keys = new Set(links.map((l) => l.url.replace(/\/$/, "")));
  const rest = (targets ?? []).filter((t) => !keys.has(String(t.url).replace(/\/$/, "")));
  return [...links, ...rest].slice(0, Math.max(max, links.length));
}

/**
 * App check next to lintArticle (which stays unchanged): every material
 * link appears exactly once in the body. Failures read like lint failures,
 * so the D70 recovery can hand them to the writer.
 */
export function materialLinkFailures(article, material) {
  const failures = [];
  const body = String(article?.body_markdown ?? "");
  const urls = [...body.matchAll(/\[[^\]]+\]\(([^)\s]+)\)/g)].map((m) => m[1].replace(/\/$/, ""));
  for (const l of material?.links ?? []) {
    const key = l.url.replace(/\/$/, "");
    const n = urls.filter((u) => u === key).length;
    if (n === 0) failures.push(`material link missing (link it once): ${l.url}`);
    else if (n > 1) failures.push(`material link used ${n} times (once only): ${l.url}`);
  }
  return failures;
}

// ---------------------------------------------------------------------------
// Reads for the UI

export async function getMaterial(siteId, materialId, db = getDb()) {
  const [row] = await db
    .select()
    .from(customerMaterials)
    .where(and(eq(customerMaterials.id, materialId), eq(customerMaterials.siteId, siteId)));
  return row ?? null;
}

/** Materials still waiting for a pick (shown on the calendar page). */
export async function openMaterials(siteId, db = getDb()) {
  return db
    .select({
      id: customerMaterials.id,
      status: customerMaterials.status,
      text: sql`left(${customerMaterials.text}, 160)`,
      createdAt: customerMaterials.createdAt,
    })
    .from(customerMaterials)
    .where(
      and(
        eq(customerMaterials.siteId, siteId),
        inArray(customerMaterials.status, ["suggesting", "ready", "failed"]),
        sql`${customerMaterials.createdAt} > now() - make_interval(days => ${OPEN_DAYS})`,
      ),
    )
    .orderBy(desc(customerMaterials.createdAt))
    .limit(10);
}
