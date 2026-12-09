// Writing, gates and recovery (M5; SCHEMA.md §6). After research the article
// is `writing` until it reaches the customer (`in_review`) or leaves the
// calendar (`failed`, `rejected_duplicate`):
//
//   write run (content-writer, Sonnet; Batch API when there is time, D33)
//     → mechanical fixes (fixes.js) → version → lintArticle
//       passed → fact check (fact-checker, Haiku, its own job)
//                  no red flags → featured image (image.js, Pixabay, its
//                                 own job) → gate passed → `in_review`
//                  red flags    → recovery
//       failed → recovery
//   recovery (D70): at most two more Sonnet calls per article. The first is
//   a full retry with the failures appended when lint failed (skills/README.md),
//   otherwise a targeted repair; the second is always a targeted repair
//   (smallest changes, only the remaining failures). Still failing → the
//   topic swaps out (swapOut below). The customer never sees failing text.
//
// Every step stores its exact input first (`article_runs`), so a retry or an
// expired Batch request is resubmitted from it and nothing is bought twice.
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, ne, notInArray } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  apiCalls,
  articleChecks,
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  calendarItems,
  customerSources,
  researchPacks,
  siteAuthors,
  sites,
  wpTerms,
} from "../../db/schema/index.js";
import { MODELS, runSkill, skillRequest } from "../ai/claude.js";
import { submitBatch } from "../ai/batch.js";
import { renderBrief } from "../brief/runs.js";
import { churchInputs, promptPresetsFor, valueOf } from "../brief/presets.js";
import { verseTextPlain } from "../bible/refs.js";
import { lintArticle } from "../gates.js";
import { lookupVersion, verseFailures } from "../bible/verses.js";
import { sitePages } from "../planning/runs.js";
import {
  materialForItem,
  materialLinkFailures,
  withMaterialLinks,
  writerMaterial,
} from "../planning/material.js";
import { supportLinkFailures, withSupportLinks } from "./support-links.js";
import { scheduleOf } from "../planning/schedule.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import { fold, keywordStems } from "../../../skills/content-writer/scripts/lint-article.mjs";
import { fixMechanical } from "./fixes.js";
import { chooseTerms, siteTermsInput } from "./terms.js";
import { applyEdits, EDIT_INSTRUCTION, isArticleJson, isEditReply } from "./edits.js";
import { pendingTopicCount, swapPartner } from "./handoff.js";
import { itemTitle, logEvent } from "../events.js";
import { markFailed } from "./failure.js";
import { resumeDue } from "./status.js";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export const WRITER_MAX_TOKENS = 32_000;
/** Sonnet calls after the first write: one retry or repair, then one repair (D70). */
export const MAX_FIX_CALLS = 2;
/** Batch submissions of one run (expired, canceled, server errors). */
export const MAX_SUBMITS = 3;
/** Batch only while the customer still gets the full approval window plus this. */
export const BATCH_SLACK_MS = 12 * HOUR;
const LINK_TARGETS = 15;
/** Writer replies that are the content's fault: recovery, not a job retry. */
export const CONTENT_ERRORS = new Set(["bad_json", "refusal", "max_tokens"]);

export const REPAIR_INSTRUCTION =
  "Make the smallest changes that fix each failure above and keep everything else word for " +
  "word. For a claim without a supporting source: remove it, or rewrite it so it says only " +
  "what its source says; never add a new source or URL. Return the complete corrected JSON " +
  "object for the same input.";
export const BAD_JSON_FAILURE =
  "The reply was not one valid JSON object. Return only the JSON object described in " +
  "references/output-format.md.";

export class WriteError extends Error {
  constructor(code, message = code, { permanent = true } = {}) {
    super(message);
    this.code = code;
    this.permanent = permanent;
  }
}

const customIdFor = (runId) => `ar-${runId}`;
const runIdFrom = (customId) => (customId?.startsWith("ar-") ? customId.slice(3) : null);

export async function loadArticle(db, articleId, { lock = false } = {}) {
  const q = db
    .select({ article: articles, site: sites, item: calendarItems })
    .from(articles)
    .innerJoin(sites, eq(sites.id, articles.siteId))
    .innerJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
    .where(eq(articles.id, articleId));
  const [row] = lock ? await q.for("update", { of: articles }) : await q;
  if (!row) throw new WriteError("no_article");
  return row;
}

export function metaFor(row, purpose, pgbossJobId) {
  return {
    purpose,
    customerId: row.site.customerId,
    siteId: row.site.id,
    articleId: row.article.id,
    calendarItemId: row.article.calendarItemId,
    pgbossJobId,
  };
}

// ---------------------------------------------------------------------------
// Input

/**
 * The site's own pages for internal links, most related to the topic first
 * (keyword stems in the title; newest first on a tie). `topic` is the
 * primary keyword when the page is one of our articles.
 */
export async function linkTargets(db, site, job) {
  const pages = await sitePages(db, site.id);
  const ours = await db
    .select({ url: articles.wpPermalink, job: articles.job })
    .from(articles)
    .where(and(eq(articles.siteId, site.id), isNotNull(articles.wpPermalink)));
  const topicOf = new Map(ours.map((a) => [a.url, a.job?.primary_keyword ?? null]));
  const stems = keywordStems(
    [job?.primary_keyword, ...(job?.secondary_keywords ?? []), job?.cluster]
      .filter((s) => typeof s === "string")
      .join(" "),
  );
  const score = (title) => {
    const toks = fold(title ?? "").split(/[^\p{L}\p{N}]+/u);
    return stems.filter((s) => toks.some((t) => t.startsWith(s))).length;
  };
  return pages
    .map((p, i) => ({ p, i, s: score(p.title) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, LINK_TARGETS)
    .map(({ p }) => ({ url: p.url, title: p.title, topic: topicOf.get(p.url) ?? null }));
}

/** The content-writer input (skills/content-writer/SKILL.md "Input"). */
async function writerInput(db, { article, site }) {
  const brief = await renderBrief(site.id, { versionId: article.briefVersionId }, db);
  if (!brief) throw new WriteError("no_brief");
  const [pack] = article.researchPackId
    ? await db.select().from(researchPacks).where(eq(researchPacks.id, article.researchPackId))
    : [];
  if (!pack) throw new WriteError("no_research");
  // An article from the customer's material (D78): its links go first in the
  // internal link targets, so lintArticle allows them and counts them.
  const material = await materialForItem(db, article.calendarItemId);
  let targets = article.internalLinkTargets;
  if (!targets) {
    targets = withSupportLinks(
      withMaterialLinks(await linkTargets(db, site, article.job), material, LINK_TARGETS),
      article.job,
      LINK_TARGETS,
    );
    // Frozen with the article: revisions and re-checks see the same list.
    await db
      .update(articles)
      .set({ internalLinkTargets: targets })
      .where(and(eq(articles.id, article.id), isNull(articles.internalLinkTargets)));
  }
  return {
    brief,
    job: article.job,
    research: { serp_notes: pack.serpNotes ?? "", sources: pack.sources },
    internal_link_targets: targets,
    site_terms: siteTermsInput(await siteTermRows(db, site.id), {
      onlyExisting: site.onlyOwnCategories,
    }),
    revision: null,
    material: writerMaterial(material),
  };
}

/** The content-writer input of a run (a fix run carries it in `writer_input`). */
export const writerInputOf = (run) =>
  run.kind === "write" || run.kind === "revision" ? run.input : run.input?.writer_input;

/** runSkill / skillRequest arguments for a write, revision or fix run. */
export function skillArgs(run, site) {
  const base = {
    skill: "content-writer",
    model: run.model ?? MODELS.writer,
    maxTokens: WRITER_MAX_TOKENS,
    presets: promptPresetsFor(site, writerInputOf(run)?.brief),
  };
  // First drafts at medium effort (D159): about 70% of output went to thinking at high.
  if (run.kind === "write") return { ...base, input: run.input, effort: "medium" };
  // A revision changes only what the customer asked for (SKILL.md "Revision mode").
  if (run.kind === "revision") return { ...base, input: run.input, effort: "medium" };
  return {
    ...base,
    input: run.input.writer_input,
    effort: "medium",
    retry: {
      previousText: run.input.previous_text,
      failures: run.input.failures,
      // A repair of a whole draft answers with edits (D134).
      instruction:
        run.input.mode !== "repair"
          ? undefined
          : run.input.edits
            ? EDIT_INSTRUCTION
            : REPAIR_INSTRUCTION,
    },
  };
}

/**
 * Batch (half price, up to 24 h) while the customer still gets the full
 * approval window after it; otherwise a direct call (D33). "Napisz teraz"
 * (D109) always takes the direct call, fixes included. The first article
 * (D125) always takes the batch (D136), unless its date is so close that a
 * batch could miss it.
 */
export function writeMode(article, site, now = new Date()) {
  if (article.instant === "write_now") return "sync";
  const left = new Date(article.publishAt).getTime() - now.getTime();
  if (article.instant === "first") return left >= DAY + BATCH_SLACK_MS ? "batch" : "sync";
  const { windowDays } = scheduleOf(site);
  return left >= windowDays * DAY + BATCH_SLACK_MS ? "batch" : "sync";
}

// ---------------------------------------------------------------------------
// The `article-write` job

/**
 * Dispatch the article's pending write or fix run: create the first write
 * run if there is none, then submit it to a batch or call the writer now.
 * `retrying`: this is a pg-boss retry, so a run left `running` by a crash of
 * this job is run again. Test seams: `sdk`, `send`, `now`.
 */
export async function writeArticle(
  articleId,
  { pgbossJobId, retrying = false, sdk, send = sendJob, now = new Date(), db = getDb() } = {},
) {
  const row = await loadArticle(db, articleId);
  if (row.article.status !== "writing") return { skipped: row.article.status };

  let [run] = await db
    .select()
    .from(articleRuns)
    .where(
      and(eq(articleRuns.articleId, articleId), inArray(articleRuns.kind, ["write", "lint_retry"])),
    )
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  if (!run) {
    const input = await writerInput(db, row);
    [run] = await db
      .insert(articleRuns)
      .values({ articleId, kind: "write", input, model: MODELS.writer })
      .returning();
  }
  if (run.status === "done" || run.status === "failed") return { skipped: "no_pending_run" };
  if (run.status === "running") {
    if (await inBatch(db, run)) return { skipped: "in_batch" };
    if (!retrying) return { skipped: "running" };
  }
  // Claim it: two jobs can't both dispatch the same run.
  const claimed = await db
    .update(articleRuns)
    .set({ status: "running", error: null })
    .where(and(eq(articleRuns.id, run.id), eq(articleRuns.status, run.status)))
    .returning({ id: articleRuns.id });
  if (!claimed.length) return { skipped: "claimed" };

  const args = skillArgs(run, row.site);
  const meta = metaFor(row, run.kind === "write" ? "write" : "lint_retry", pgbossJobId);
  const deps = { db, send, now };

  if (writeMode(row.article, row.site, now) === "batch") {
    const customId = customIdFor(run.id);
    try {
      // The run's link to its batch is stored with the batch (M5 review #14).
      await submitBatch([{ customId, params: await skillRequest(args), meta }], {
        sdk,
        db,
        onCreated: (tx, { apiCallIds }) =>
          tx
            .update(articleRuns)
            .set({ apiCallId: apiCallIds[customId] })
            .where(eq(articleRuns.id, run.id)),
      });
    } catch (err) {
      await db
        .update(articleRuns)
        .set({ status: "queued", error: `batch submit: ${err.message}` })
        .where(eq(articleRuns.id, run.id));
      throw err;
    }
    return { submitted: "batch", runId: run.id };
  }

  let reply;
  try {
    reply = await runSkill({ ...args, meta, sdk });
  } catch (err) {
    if (CONTENT_ERRORS.has(err.code)) {
      return acceptWriterResult(run.id, { error: errorOf(err), apiCallId: err.apiCallId }, deps);
    }
    await db
      .update(articleRuns)
      .set({
        status: err.permanent ? "failed" : "queued",
        error: `${err.code ?? "error"}: ${err.message}`,
      })
      .where(eq(articleRuns.id, run.id));
    throw err;
  }
  return acceptWriterResult(
    run.id,
    { json: reply.json, text: reply.text, apiCallId: reply.apiCallId },
    deps,
  );
}

export async function inBatch(db, run) {
  if (!run.apiCallId) return false;
  const [call] = await db.select().from(apiCalls).where(eq(apiCalls.id, run.apiCallId));
  return !!call?.providerBatchId && call.outcome === "pending";
}

export const errorOf = (err) => ({
  code: err.code,
  message: err.message,
  permanent: !!err.permanent,
  text: err.text,
});

// ---------------------------------------------------------------------------
// Results

/**
 * One finished batch request (from pollBatches). Content results go to
 * acceptWriterResult; expired, canceled and server errors are resubmitted
 * from the stored input (at most MAX_SUBMITS times); a 400 fails the article.
 */
export async function acceptBatchResult(
  out,
  { send = sendJob, now = new Date(), db = getDb() } = {},
) {
  const runId = runIdFrom(out.customId);
  if (!runId) return { skipped: "not_ours" };
  const deps = { db, send, now };
  if (!out.error || CONTENT_ERRORS.has(out.error.code)) {
    return acceptWriterResult(
      runId,
      out.error
        ? { error: out.error, apiCallId: out.apiCallId }
        : { json: out.json, text: out.text, apiCallId: out.apiCallId },
      deps,
    );
  }
  const [run] = await db.select().from(articleRuns).where(eq(articleRuns.id, runId));
  if (!run || run.status !== "running") return { skipped: "settled" };
  const error = `batch ${out.type}: ${out.error.code}: ${out.error.message}`;
  const [{ n }] = await db
    .select({ n: count() })
    .from(apiCalls)
    .where(eq(apiCalls.batchCustomId, out.customId));
  if (out.error.permanent || n >= MAX_SUBMITS) {
    await failArticle(run.articleId, error, {
      kind: out.error.permanent ? "permanent" : "outage",
      now,
      db,
    });
    return { outcome: "failed" };
  }
  await db.transaction(async (tx) => {
    await tx
      .update(articleRuns)
      .set({ status: "queued", error })
      .where(and(eq(articleRuns.id, run.id), eq(articleRuns.status, "running")));
    await send(QUEUES.ARTICLE_WRITE, { articleId: run.articleId }, {}, tx);
  });
  return { outcome: "resubmitted" };
}

/**
 * A writer reply arrived (direct call or batch): store it, fix, lint and move
 * on. `outcome`: `{ json, text, apiCallId }` or `{ error, apiCallId }`.
 * Idempotent: a run already done or failed is left alone.
 */
export async function acceptWriterResult(
  runId,
  outcome,
  { send = sendJob, now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const [run] = await tx
      .select()
      .from(articleRuns)
      .where(eq(articleRuns.id, runId))
      .for("update");
    if (!run || run.status === "done" || run.status === "failed") return { skipped: "settled" };
    const row = await loadArticle(tx, run.articleId, { lock: true });
    const deps = { send, now };
    if (row.article.status !== "writing") {
      await tx
        .update(articleRuns)
        .set({ status: "failed", error: `article is ${row.article.status}`, finishedAt: now })
        .where(eq(articleRuns.id, run.id));
      return { skipped: row.article.status };
    }
    const writer = writerInputOf(run);

    if (outcome.error) {
      await tx
        .update(articleRuns)
        .set({
          status: "failed",
          error: `${outcome.error.code}: ${outcome.error.message}`,
          output: outcome.error.text ? { raw: outcome.error.text } : null,
          apiCallId: outcome.apiCallId ?? run.apiCallId,
          finishedAt: now,
        })
        .where(eq(articleRuns.id, run.id));
      if (outcome.error.code === "bad_json") {
        return recover(
          tx,
          row,
          {
            cause: "lint",
            failures: [BAD_JSON_FAILURE],
            previousText: outcome.error.text,
            baseVersionId: run.baseVersionId,
            writer,
          },
          deps,
        );
      }
      return swapOut(tx, row, outcome.error.code, deps);
    }

    await tx
      .update(articleRuns)
      .set({
        status: "done",
        output: outcome.json,
        apiCallId: outcome.apiCallId ?? run.apiCallId,
        finishedAt: now,
      })
      .where(eq(articleRuns.id, run.id));

    let reply = outcome.json;
    // Repair as edits (D134): applied to the previous draft, then the same
    // fixes, lint and fact check as a whole reply.
    let editWarnings = [];
    if (run.input?.edits && isEditReply(reply)) {
      const done = applyEdits(JSON.parse(run.input.previous_text), reply.edits);
      reply = done.article;
      editWarnings = [
        `repair edits applied ${done.applied}/${outcome.json.edits.length}`,
        ...done.skipped.map((x) => `repair edit ${x.edit} skipped: ${x.reason}`),
      ];
    }
    if (reply?.status === "rejected_duplicate") {
      return swapOut(tx, row, "rejected_duplicate", deps, {
        status: "rejected_duplicate",
        duplicateOf: reply.duplicate_of ?? null,
      });
    }
    const { version, lint, fixed } = await storeReply(
      tx,
      row,
      run,
      reply,
      writer,
      {},
      {
        warnings: editWarnings,
      },
    );
    if (lint.ok) {
      await send(
        QUEUES.ARTICLE_FACT_CHECK,
        { articleId: row.article.id, versionId: version.id },
        { singletonKey: version.id },
        tx,
      );
      return { outcome: "lint_passed", versionId: version.id };
    }
    await tx
      .update(articleVersions)
      .set({ gateStatus: "blocked", gateUpdatedAt: now })
      .where(eq(articleVersions.id, version.id));
    return recover(
      tx,
      row,
      {
        cause: "lint",
        failures: lint.failures,
        previousText: JSON.stringify(fixed),
        baseVersionId: version.id,
        writer,
      },
      deps,
    );
  });
}

/**
 * A writer reply → mechanical fixes (fixes.js) → a new version with its lint
 * row. Lint failures don't block here: the caller recovers. `extra`: more
 * version columns (insertVersion).
 */
export async function storeReply(tx, row, run, reply, writer, extra = {}, { warnings = [] } = {}) {
  const ctx = {
    brief: writer.brief,
    job: writer.job,
    research: writer.research,
    internalLinkTargets: writer.internal_link_targets ?? [],
  };
  const { article: fixed, fixes } = fixMechanical(reply, ctx);
  const lint = lintArticle(fixed, ctx);
  // Material links (D78): an app check next to the unchanged lint gate, for
  // the writer's drafts and fixes. A customer's revision may move them.
  if (writer.material?.links?.length && !writer.revision) {
    const missing = materialLinkFailures(fixed, writer.material);
    if (missing.length) {
      lint.failures = [...lint.failures, ...missing];
      lint.ok = false;
    }
  }
  // Supported pages (D173): the same kind of check, for the planner's
  // `supports`. A customer's revision may move them too.
  if (writer.job?.supports?.length && !writer.revision) {
    const missing = supportLinkFailures(fixed, writer.job);
    if (missing.length) {
      lint.failures = [...lint.failures, ...missing];
      lint.ok = false;
    }
  }
  // Verses (M6): a well-formed reference UBG doesn't have is a failure like
  // any other, so the writer gets one retry with it named (D70, D106).
  const { failures: verseMissing } = await verseFailures(tx, writerShapeVersion(fixed), row.site);
  if (verseMissing.length) {
    lint.failures = [...lint.failures, ...verseMissing];
    lint.ok = false;
  }
  const version = await insertVersion(tx, row, run, fixed, lint, extra);
  await tx.insert(articleChecks).values({
    articleVersionId: version.id,
    kind: "lint",
    ok: lint.ok,
    blocking: !lint.ok,
    failures: lint.failures,
    warnings: [
      ...warnings,
      ...lint.warnings,
      ...fixes.map(
        (f) =>
          `auto-fix ${f.fix}${f.reason ? ` (${f.reason})` : ""}${f.url ? `: ${f.url}` : ""}${f.count ? ` x${f.count}` : ""}`,
      ),
    ],
    articleRunId: run.id,
  });
  return { version, lint, fixed };
}

/** A writer reply's text fields in a version's shape (bible/verses.js reads it). */
const writerShapeVersion = (a) => ({
  title: a?.title,
  metaTitle: a?.meta_title,
  metaDescription: a?.meta_description,
  excerpt: a?.excerpt,
  bodyFormat: "markdown",
  bodyMarkdown: a?.body_markdown,
  faq: a?.faq,
});

/** The site's live categories and tags (wp_terms). */
const siteTermRows = (db, siteId) =>
  db
    .select({
      taxonomy: wpTerms.taxonomy,
      id: wpTerms.wpTermId,
      name: wpTerms.name,
      slug: wpTerms.slug,
      postCount: wpTerms.postCount,
      description: wpTerms.description,
    })
    .from(wpTerms)
    .where(and(eq(wpTerms.siteId, siteId), isNull(wpTerms.removedAt)));

/** Names of categories deleted from the site (D142: never re-created by the AI). */
const removedCategoryNames = async (db, siteId) =>
  (
    await db
      .select({ name: wpTerms.name })
      .from(wpTerms)
      .where(
        and(
          eq(wpTerms.siteId, siteId),
          eq(wpTerms.taxonomy, "category"),
          isNotNull(wpTerms.removedAt),
        ),
      )
  ).map((r) => r.name);

/**
 * Category and tags by WordPress term ID when they exist, else as new names,
 * through the taxonomy guard (terms.js, D141).
 */
async function terms(tx, row, run, reply) {
  const { article, site, item } = row;
  const latest = await tx
    .select({
      articleId: articleVersions.articleId,
      clusterId: calendarItems.clusterId,
      categoryWpTermId: articleVersions.categoryWpTermId,
      newCategoryName: articleVersions.newCategoryName,
      newTagNames: articleVersions.newTagNames,
    })
    .from(articleVersions)
    .innerJoin(articles, eq(articles.id, articleVersions.articleId))
    .innerJoin(calendarItems, eq(calendarItems.id, articles.calendarItemId))
    .where(
      and(
        eq(articles.siteId, site.id),
        ne(articles.id, article.id),
        notInArray(articles.status, ["failed", "rejected_duplicate"]),
      ),
    )
    .orderBy(desc(articles.createdAt), desc(articleVersions.versionNo));
  const seen = new Set();
  const others = latest.filter((v) => !seen.has(v.articleId) && seen.add(v.articleId));
  let clusterSize = 0;
  if (item?.clusterId) {
    [{ n: clusterSize }] = await tx
      .select({ n: count() })
      .from(calendarItems)
      .where(and(eq(calendarItems.clusterId, item.clusterId), ne(calendarItems.status, "skipped")));
  }
  const [base] = run.baseVersionId
    ? await tx
        .select({ category: articleVersions.newCategoryName, tags: articleVersions.newTagNames })
        .from(articleVersions)
        .where(eq(articleVersions.id, run.baseVersionId))
    : [];
  return chooseTerms({
    reply,
    siteTerms: await siteTermRows(tx, site.id),
    others,
    clusterId: item?.clusterId ?? null,
    clusterSize: Number(clusterSize),
    defaultCategory: valueOf(writerInputOf(run)?.brief?.publishing?.default_category) ?? null,
    keep: base ?? {},
    strict: Boolean(site.onlyOwnCategories),
    removedCategories: await removedCategoryNames(tx, site.id),
  });
}

/** The writer's author when it is a linked author of the site, else the default. */
async function authorFor(tx, siteId, wanted) {
  const rows = await tx
    .select({ wpUserId: siteAuthors.wpUserId, isDefault: siteAuthors.isDefault })
    .from(siteAuthors)
    .where(
      and(
        eq(siteAuthors.siteId, siteId),
        eq(siteAuthors.active, true),
        isNotNull(siteAuthors.wpUserId),
      ),
    );
  const hit = rows.find((r) => Number(r.wpUserId) === Number(wanted));
  return hit?.wpUserId ?? rows.find((r) => r.isDefault)?.wpUserId ?? null;
}

const ORIGIN = { write: "ai_draft", lint_retry: "ai_lint_retry", revision: "ai_revision" };

/** A new AI version from a writer reply. `extra`: more columns (revisions). */
export async function insertVersion(tx, row, run, reply, lint, extra = {}) {
  const [last] = await tx
    .select({ n: articleVersions.versionNo })
    .from(articleVersions)
    .where(eq(articleVersions.articleId, row.article.id))
    .orderBy(desc(articleVersions.versionNo))
    .limit(1);
  const [version] = await tx
    .insert(articleVersions)
    .values({
      articleId: row.article.id,
      versionNo: (last?.n ?? 0) + 1,
      origin: run.revisionRequestId ? "ai_revision" : ORIGIN[run.kind],
      parentVersionId: run.baseVersionId,
      articleRunId: run.id,
      title:
        (typeof reply.title === "string" && reply.title.trim()) ||
        row.article.job?.suggested_title ||
        row.article.job?.primary_keyword,
      slug: reply.slug ?? null,
      metaTitle: reply.meta_title ?? null,
      metaDescription: reply.meta_description ?? null,
      excerpt: reply.excerpt ?? null,
      authorWpUserId: await authorFor(tx, row.site.id, reply.author_wp_user_id),
      faq: Array.isArray(reply.faq) ? reply.faq : [],
      ...(await terms(tx, row, run, reply)),
      bodyFormat: "markdown",
      bodyMarkdown: String(reply.body_markdown ?? ""),
      // The article as stored (after the mechanical fixes); the raw reply is
      // the run's output.
      writerOutput: reply,
      selfReview: reply.self_review ?? null,
      tkFlags: reply.tk_flags ?? [],
      verseRefs: (Array.isArray(reply.verse_refs) ? reply.verse_refs : []).map(String),
      wordCount: lint.word_count ?? null,
      revisionRequestId: run.revisionRequestId ?? null,
      ...extra,
    })
    .returning();
  return version;
}

// ---------------------------------------------------------------------------
// Recovery (D70)

/**
 * Queue the next fix call, or swap the topic out when the article already
 * had MAX_FIX_CALLS. `cause`: `lint` | `fact_check`.
 */
async function recover(tx, row, { cause, failures, previousText, baseVersionId, writer }, deps) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(articleRuns)
    .where(and(eq(articleRuns.articleId, row.article.id), eq(articleRuns.kind, "lint_retry")));
  if (n >= MAX_FIX_CALLS) return swapOut(tx, row, cause, deps);
  const mode = cause === "lint" && n === 0 ? "retry" : "repair";
  // Edits need a whole previous article to apply to (not a broken reply).
  const edits = mode === "repair" && isArticleJson(previousText ?? "");
  await tx.insert(articleRuns).values({
    articleId: row.article.id,
    kind: "lint_retry",
    baseVersionId: baseVersionId ?? null,
    model: MODELS.writer,
    input: {
      mode,
      cause,
      failures,
      previous_text: previousText ?? "",
      writer_input: writer,
      ...(edits ? { edits: true } : {}),
    },
  });
  await deps.send(QUEUES.ARTICLE_WRITE, { articleId: row.article.id }, {}, tx);
  return { outcome: mode, cause, failures };
}

/**
 * The topic leaves the calendar (D70 step 3, D30 style): the article ends
 * (`failed` or `rejected_duplicate`), its item is skipped
 * (`skip_reason = write_failed`), the next approved planner topic takes the
 * date (the handoff writes it within 10 minutes) and the topic goes back to
 * reserve as a new item with a `write_failed` warning, unless it already
 * failed once or duplicates an existing post. Content failures come here at
 * once; a broken API or config fails the article without moving topics
 * (failArticle), so an outage can't run through the whole calendar, and only
 * swaps out once automatic recovery gave up (recovery.js, `opts.kind`).
 */
export async function swapOut(tx, row, reason, { now = new Date() } = {}, opts = {}) {
  const status = opts.status ?? "failed";
  const kind = opts.kind ?? "content";
  const { article, site } = row;
  await tx
    .update(articles)
    .set({ status, failureKind: kind, failedAt: now, recoveryDueAt: null })
    .where(eq(articles.id, article.id));
  await tx
    .update(articleRuns)
    .set({ status: "failed", error: `swapped out: ${reason}`, finishedAt: now })
    .where(
      and(
        eq(articleRuns.articleId, article.id),
        inArray(articleRuns.status, ["queued", "running"]),
      ),
    );
  // Lock order everywhere in planning: site, then items.
  await tx.select({ id: sites.id }).from(sites).where(eq(sites.id, site.id)).for("update");
  const [item] = await tx
    .select()
    .from(calendarItems)
    .where(eq(calendarItems.id, article.calendarItemId))
    .for("update");
  let partner = null;
  let reserveId = null;
  if (item?.status === "handed_off") {
    partner = await swapPartner(tx, item);
    await tx
      .update(calendarItems)
      .set({ status: "skipped", skipReason: "write_failed", updatedAt: now })
      .where(eq(calendarItems.id, item.id));
    if (partner) {
      await tx
        .update(calendarItems)
        .set({
          scheduledPublishAt: item.scheduledPublishAt,
          writeStartAt: item.writeStartAt,
          updatedAt: now,
        })
        .where(eq(calendarItems.id, partner.id));
    }
    const failures = Number(item.job?.write_failures ?? 0) + 1;
    if (status !== "rejected_duplicate" && failures < 2) {
      reserveId = await toReserve(tx, item, { reason, failures, now });
    }
  }
  // Nothing approved could take the date, but topics wait for approval
  // (D130): the customer can fill it by approving one.
  const slot =
    item?.status === "handed_off" &&
    !partner &&
    item.scheduledPublishAt &&
    new Date(item.scheduledPublishAt) > now &&
    (await pendingTopicCount(tx, site.id)) > 0
      ? new Date(item.scheduledPublishAt).toISOString()
      : null;
  await logEvent(tx, {
    siteId: site.id,
    code: "article_swapped",
    articleId: article.id,
    calendarItemId: item?.id ?? null,
    params: {
      title: itemTitle(item ?? { job: article.job }),
      duplicate: status === "rejected_duplicate",
      technical: kind !== "content",
      written: partner ? itemTitle(partner) : null,
      toReserve: Boolean(reserveId),
      ...(slot ? { slot } : {}),
    },
    at: now,
  });
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId: site.id,
    action: "article.swapped_out",
    data: {
      article: article.id,
      reason,
      duplicate_of: opts.duplicateOf ?? null,
      written_instead: partner?.id ?? null,
      reserve: reserveId,
    },
  });
  return { outcome: "swapped_out", reason, partnerId: partner?.id ?? null, reserveId };
}

/** A copy of the item in reserve (the old one stays with its article). */
async function toReserve(tx, item, { reason, failures, now }) {
  const [copy] = await tx
    .insert(calendarItems)
    .values({
      siteId: item.siteId,
      customerId: item.customerId,
      origin: item.origin,
      plannerItemId: item.plannerItemId,
      planRunId: item.planRunId,
      plannerJob: item.plannerJob,
      job: item.job ? { ...item.job, write_failures: failures } : null,
      primaryKeyword: item.primaryKeyword,
      primaryQueryKey: item.primaryQueryKey,
      clusterId: item.clusterId,
      customerTitle: item.customerTitle,
      customerKeyword: item.customerKeyword,
      notes: item.notes,
      customerEditedAt: item.customerEditedAt,
      sourceMode: item.sourceMode,
      topicApproval: item.topicApproval,
      topicApprovedBy: item.topicApprovedBy,
      topicApprovedAt: item.topicApprovedAt,
      status: "reserve",
      warnings: [
        ...(Array.isArray(item.warnings) ? item.warnings : []),
        { code: "write_failed", params: { reason, at: now.toISOString() } },
      ],
    })
    .returning({ id: calendarItems.id });
  const sources = await tx
    .select()
    .from(customerSources)
    .where(eq(customerSources.calendarItemId, item.id))
    .orderBy(asc(customerSources.position));
  if (sources.length) {
    await tx.insert(customerSources).values(
      sources.map((s) => ({
        calendarItemId: copy.id,
        position: s.position,
        kind: s.kind,
        url: s.url,
        text: s.text,
        title: s.title,
      })),
    );
  }
  return copy.id;
}

/**
 * After the last retry of a job or an error that will repeat (API key, a
 * 400): the article fails without moving topics and waits for automatic
 * recovery (failure.js, D92). `kind`: `outage` or `permanent`.
 */
export function failArticle(articleId, error, { kind = "outage", now, db = getDb() } = {}) {
  return markFailed(articleId, error, { kind, now, db });
}

// ---------------------------------------------------------------------------
// The `article-fact-check` job

/** The fact-checker input (skills/fact-checker/SKILL.md "Input"). */
async function factInput(db, { article, site }, version, writer) {
  const [pack] = await db
    .select()
    .from(researchPacks)
    .where(eq(researchPacks.id, article.researchPackId));
  const meta = new Map((pack?.serpRaw?.source_meta ?? []).map((m) => [m.id, m]));
  const pages = new Map((pack?.serpRaw?.pages ?? []).map((p) => [p.page_id, p]));
  const sources = (pack?.sources ?? []).map((s) => {
    const m = meta.get(s.id) ?? {};
    return {
      id: s.id,
      url: s.url,
      title: s.title,
      publication: m.publication ?? null,
      year: m.year ?? null,
      summary: s.summary,
      key_facts: s.key_facts,
      text: pages.get(m.page_id)?.text ?? "",
    };
  });
  // The customer's material (D78) is a source without a URL, like pasted text.
  if (writer?.material?.text) {
    sources.push({
      id: "material",
      url: null,
      title: "Materiał klienta",
      publication: null,
      year: null,
      summary: "",
      key_facts: [],
      text: writer.material.text,
    });
  }
  const b = writer?.brief ?? {};
  return {
    article: {
      title: version.title,
      meta_description: version.metaDescription,
      body_markdown: version.bodyMarkdown,
      faq: version.faq ?? [],
    },
    sources,
    brief: {
      business: b.business ?? null,
      services: b.services ?? null,
      location: b.location ?? null,
      goal: b.goal ?? null,
      brand: b.brand ?? null,
    },
    internal_link_targets: (writer?.internal_link_targets ?? []).map((t) => ({
      url: t.url,
      title: t.title,
    })),
    ...(await churchFactInput(db, site, version, b)),
  };
}

/**
 * Church sites (M6, D104): the exact text of each placeholder (`verses`)
 * and what the church believes (`doctrine`, with the doctrinal-check preset).
 */
async function churchFactInput(db, site, version, brief) {
  const out = {};
  if (site?.presetVersePlaceholders) {
    const { verses, translation } = await lookupVersion(db, version, site);
    out.verses = [...verses].map(([ref, v]) => ({
      ref,
      text: `${verseTextPlain(v.text)} (${v.refPl} ${translation})`,
    }));
  }
  if (site?.presetDoctrinalCheck) {
    const c = churchInputs(brief);
    out.doctrine = {
      statement_of_faith: c.statement_of_faith,
      guidelines:
        typeof brief?.guidelines === "string" && brief.guidelines.trim() ? brief.guidelines : null,
      tradition: c.tradition,
    };
  }
  return out;
}

/**
 * The fact checker's reply → blocking failures (one line per red flag, with
 * the claim) and style notes. A reply without `claims` and `red_flags`
 * arrays is malformed (the job retries).
 */
export function readFactCheck(reply) {
  if (!Array.isArray(reply?.claims) || !Array.isArray(reply?.red_flags)) {
    throw Object.assign(new Error("fact check reply without claims or red_flags"), {
      code: "bad_json",
    });
  }
  const claims = new Map(reply.claims.map((c) => [c?.id, c]));
  const failures = reply.red_flags.map((f) => {
    const c = claims.get(f?.claim_id);
    const where = c?.section ? ` [${c.section}]` : "";
    const note = f?.note ? ` (${f.note})` : "";
    return `fact check ${f?.code ?? "red_flag"}${where}: "${c?.claim ?? f?.claim_id}"${note}`;
  });
  const notes = (Array.isArray(reply.style_notes) ? reply.style_notes : []).map(
    (n) => `${n?.section ? `${n.section}: ` : ""}${n?.note ?? ""}`,
  );
  return { ok: failures.length === 0, failures, notes };
}

/** Check one lint-passed version; pass it to the customer or recover. */
export function factCheckArticle(articleId, versionId, opts = {}) {
  return checkFacts(
    articleId,
    versionId,
    {
      status: "writing",
      onPass: async (tx, locked, version, { send }) => {
        await send(
          QUEUES.ARTICLE_IMAGE,
          { articleId, versionId: version.id },
          { singletonKey: version.id },
          tx,
        );
        return { outcome: "fact_check_passed", versionId: version.id };
      },
      onFail: (tx, locked, version, failures, writer, deps) =>
        recover(
          tx,
          locked,
          {
            cause: "fact_check",
            failures,
            previousText: JSON.stringify(version.writerOutput),
            baseVersionId: version.id,
            writer,
          },
          deps,
        ),
    },
    opts,
  );
}

/**
 * The fact check of one version while the article is `status` (writing, or
 * revising for a revision). Stores the run and the check row, then hands
 * over: `onPass(tx, locked, version, deps)` or, with red flags (the version
 * is then blocked), `onFail(tx, locked, version, failures, writer, deps)`.
 */
export async function checkFacts(
  articleId,
  versionId,
  { status, onPass, onFail },
  { pgbossJobId, sdk, send = sendJob, now = new Date(), db = getDb() } = {},
) {
  const row = await loadArticle(db, articleId);
  if (row.article.status !== status) return { skipped: row.article.status };
  const [version] = await db
    .select()
    .from(articleVersions)
    .where(and(eq(articleVersions.id, versionId), eq(articleVersions.articleId, articleId)));
  if (!version) throw new WriteError("no_version");
  const [writerRun] = await db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.id, version.articleRunId));
  const writer = writerRun ? writerInputOf(writerRun) : null;

  let [run] = await db
    .select()
    .from(articleRuns)
    .where(and(eq(articleRuns.kind, "fact_check"), eq(articleRuns.baseVersionId, versionId)))
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  if (run && (run.status === "done" || run.status === "failed")) return { skipped: run.status };
  if (!run) {
    [run] = await db
      .insert(articleRuns)
      .values({
        articleId,
        kind: "fact_check",
        baseVersionId: versionId,
        input: await factInput(db, row, version, writer),
        model: MODELS.factCheck,
      })
      .returning();
  }
  await db
    .update(articleRuns)
    .set({ status: "running", error: null })
    .where(eq(articleRuns.id, run.id));

  let reply;
  let result;
  try {
    reply = await runSkill({
      skill: "fact-checker",
      input: run.input,
      // The church profile is part of `doctrine` (SKILL.md "Input", D104).
      presets: run.input?.doctrine
        ? promptPresetsFor(row.site, { tradition: run.input.doctrine.tradition })
        : [],
      model: MODELS.factCheck,
      effort: "medium",
      maxTokens: 32_000,
      sdk,
      meta: metaFor(row, "fact_check", pgbossJobId),
    });
    result = readFactCheck(reply.json);
  } catch (err) {
    await db
      .update(articleRuns)
      .set({
        status: err.permanent ? "failed" : "queued",
        error: `${err.code ?? "error"}: ${err.message}`,
        output: err.text ? { raw: err.text } : (reply?.json ?? null),
        apiCallId: err.apiCallId ?? reply?.apiCallId ?? null,
        finishedAt: err.permanent ? now : null,
      })
      .where(eq(articleRuns.id, run.id));
    throw err;
  }

  return db.transaction(async (tx) => {
    const locked = await loadArticle(tx, articleId, { lock: true });
    await tx
      .update(articleRuns)
      .set({ status: "done", output: reply.json, apiCallId: reply.apiCallId, finishedAt: now })
      .where(eq(articleRuns.id, run.id));
    if (locked.article.status !== status) return { skipped: locked.article.status };
    await tx.insert(articleChecks).values({
      articleVersionId: version.id,
      kind: "fact_check",
      ok: result.ok,
      blocking: !result.ok,
      failures: result.failures,
      warnings: result.notes,
      articleRunId: run.id,
    });
    if (result.ok) return onPass(tx, locked, version, { send, now });
    await tx
      .update(articleVersions)
      .set({ gateStatus: "blocked", gateUpdatedAt: now })
      .where(eq(articleVersions.id, version.id));
    return onFail(tx, locked, version, result.failures, writer, { send, now });
  });
}

/**
 * Both gates passed (and the image step is done): the version becomes current and the article goes to
 * the customer's review. Auto-approval sites publish at `publish_at` unless
 * the customer acts (the approval window, D33); manual sites never do.
 * The writer can only raise the manual flag, never lower it (R8).
 */
export async function passToCustomer(tx, { article }, version, now) {
  await tx
    .update(articleVersions)
    .set({ gateStatus: "passed", gateUpdatedAt: now })
    .where(eq(articleVersions.id, version.id));
  // D140: the site's setting decides (set at handoff, raised when the
  // customer switches to manual); the writer's own flag only mirrors the
  // preset, which the customer may override.
  const manual = article.requiresManualApproval;
  const moved = await tx
    .update(articles)
    .set({
      status: "in_review",
      currentVersionId: version.id,
      requiresManualApproval: manual,
      // At least 24 h to read it, even when it arrives late (D94, M5 review #5).
      approvalDueAt: resumeDue({ publishAt: article.publishAt, manual }, now),
    })
    .where(
      and(
        eq(articles.id, article.id),
        eq(articles.status, "writing"),
        isNull(articles.currentVersionId),
      ),
    )
    .returning({ id: articles.id });
  if (!moved.length) throw new WriteError("status_changed");
  await logEvent(tx, {
    siteId: article.siteId,
    code: "article_ready",
    articleId: article.id,
    params: {
      title: version.title,
      manual,
      dueAt: manual || !article.publishAt ? null : new Date(article.publishAt).toISOString(),
    },
    at: now,
  });
  return { outcome: "in_review", versionId: version.id };
}
