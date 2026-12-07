// Revision requests (M5; D8, R10; docs/ux-plan.md 3.3): the customer asks
// the AI for changes in their own words.
//
//   request (in_review | approved) → one unit of the site's monthly quota,
//   status `revising`, approval window paused (approval_due_at cleared)
//     → revision run (content-writer, Sonnet, direct: the customer waits)
//       → mechanical fixes → version → lintArticle
//         passed → fact check (fact-checker, Haiku, its own job)
//                    no red flags → the version becomes current, back to
//                                   `in_review` with the window running again
//         failed → one targeted repair, then the revision fails
//   A failed revision gives the unit back and leaves the text as it was.
//
// R10: the customer can keep editing while the AI works. If the text changed
// since the request, the AI version waits in `pending_ai_version_id` and the
// customer applies or discards it; nothing replaces their text silently.
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import {
  articleRuns,
  articles,
  articleVersions,
  auditLog,
  revisionQuota,
  revisionRequests,
  sites,
  wpTerms,
} from "../../db/schema/index.js";
import { MODELS, runSkill } from "../ai/claude.js";
import { planLimits } from "../limits.js";
import { sendJob } from "../../jobs/producer.js";
import { QUEUES } from "../../jobs/queues.js";
import {
  BAD_JSON_FAILURE,
  checkFacts,
  CONTENT_ERRORS,
  errorOf,
  loadArticle,
  metaFor,
  skillArgs,
  storeReply,
  WriteError,
  writerInputOf,
} from "./writer.js";
import { ReviewError } from "./review.js";
import { resumeDue, REVIEW_GRACE_MS } from "./status.js";

export { resumeDue, REVIEW_GRACE_MS };
import { articleTitle, logEvent, logPersonEvent } from "../events.js";
import { finishTkRepair, tkFallback } from "./tk-repair.js";

export const REVISION_TEXT_MIN = 3;
export const REVISION_TEXT_MAX = 2000;
/** Targeted repairs after a revision fails a gate (then it fails). */
export const MAX_REVISION_FIXES = 1;
/** Statuses from which the customer can ask for changes. */
export const REVISABLE = ["in_review", "approved"];
const ACTIVE = ["queued", "running"];
/** An auto-publish article gets at least this long to read a revision. */
/** Steps shown while revising (docs/ux-plan.md section 4). */
export const REVISION_STEPS = ["read", "revise", "check", "ready"];

/** The quota month of `now` in the site's time zone, as `YYYY-MM-01`. */
export function periodOf(timezone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "Europe/Warsaw",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(now);
  const get = (type) => parts.find((p) => p.type === type).value;
  return `${get("year")}-${get("month")}-01`;
}

// ---------------------------------------------------------------------------
// Input

/** Fields of the writer's reply that a new self-review replaces. */
const DROP = new Set(["self_review", "quality_score", "revision_note"]);

/** A version in the content-writer's output shape (`revision.previous_article`). */
export function previousArticle(v, { category = null, tags = [] } = {}) {
  const w = v.writerOutput && typeof v.writerOutput === "object" ? v.writerOutput : {};
  const kept = Object.fromEntries(Object.entries(w).filter(([k]) => !DROP.has(k)));
  return {
    ...kept,
    status: "ok",
    title: v.title ?? "",
    slug: v.slug ?? "",
    meta_title: v.metaTitle ?? "",
    meta_description: v.metaDescription ?? "",
    excerpt: v.excerpt ?? "",
    author_wp_user_id: v.authorWpUserId ?? null,
    category: category ?? v.newCategoryName ?? w.category ?? null,
    tags: [...tags, ...(v.newTagNames ?? [])],
    body_markdown: v.bodyMarkdown ?? "",
    faq: Array.isArray(v.faq) ? v.faq : [],
    verse_refs: v.verseRefs ?? [],
    tk_flags: Array.isArray(v.tkFlags) ? v.tkFlags : [],
    word_count: v.wordCount ?? null,
  };
}

/** The content-writer input of a revision: the frozen write input + `revision`. */
async function revisionInput(db, article, base, customerRequest) {
  const [write] = await db
    .select({ input: articleRuns.input })
    .from(articleRuns)
    .where(and(eq(articleRuns.articleId, article.id), eq(articleRuns.kind, "write")))
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  if (!write?.input) throw new WriteError("no_write_input");
  const ids = [base.categoryWpTermId, ...(base.tagWpTermIds ?? [])].filter((x) => x != null);
  const terms = ids.length
    ? await db
        .select({ id: wpTerms.wpTermId, taxonomy: wpTerms.taxonomy, name: wpTerms.name })
        .from(wpTerms)
        .where(and(eq(wpTerms.siteId, article.siteId), inArray(wpTerms.wpTermId, ids)))
    : [];
  const name = (taxonomy, id) =>
    terms.find((t) => t.taxonomy === taxonomy && Number(t.id) === Number(id))?.name ?? null;
  return {
    ...write.input,
    revision: {
      previous_article: previousArticle(base, {
        category: base.categoryWpTermId != null ? name("category", base.categoryWpTermId) : null,
        tags: (base.tagWpTermIds ?? []).map((id) => name("post_tag", id)).filter(Boolean),
      }),
      customer_request: customerRequest,
    },
  };
}

// ---------------------------------------------------------------------------
// The customer's side

/**
 * Ask for changes to the version shown (`baseVersionId`). Takes one unit of
 * the site's monthly quota (D8) in the same transaction as the request;
 * refused with `quota` when none is left, `conflict` when the text changed.
 */
export async function requestRevision(
  { siteId, articleId, baseVersionId, text, userId },
  { now = new Date(), db = getDb(), send = sendJob, after } = {},
) {
  const request = String(text ?? "").trim();
  if (request.length < REVISION_TEXT_MIN) throw new ReviewError("empty_request");
  if (request.length > REVISION_TEXT_MAX) throw new ReviewError("too_long");
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ article: articles, site: sites })
      .from(articles)
      .innerJoin(sites, eq(sites.id, articles.siteId))
      .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)))
      .for("update", { of: articles });
    if (!row) throw new ReviewError("not_found");
    const a = row.article;
    if (!REVISABLE.includes(a.status)) throw new ReviewError("status");
    if (a.currentVersionId !== baseVersionId) throw new ReviewError("conflict");
    const [base] = await tx
      .select({ bodyFormat: articleVersions.bodyFormat })
      .from(articleVersions)
      .where(eq(articleVersions.id, baseVersionId));
    // The writer works on Markdown; an HTML body comes only from WordPress.
    if (base?.bodyFormat !== "markdown") throw new ReviewError("status");

    const periodMonth = periodOf(row.site.timezone, now);
    const { revisionsPerSiteMonth } = await planLimits(a.customerId, tx);
    await tx
      .insert(revisionQuota)
      .values({ siteId, periodMonth, allowed: revisionsPerSiteMonth })
      .onConflictDoUpdate({
        target: [revisionQuota.siteId, revisionQuota.periodMonth],
        // A plan change applies to this month too, never below what's used.
        set: { allowed: sql`greatest(excluded.allowed, ${revisionQuota.used})` },
      });
    const took = await tx
      .update(revisionQuota)
      .set({ used: sql`${revisionQuota.used} + 1` })
      .where(
        and(
          eq(revisionQuota.siteId, siteId),
          eq(revisionQuota.periodMonth, periodMonth),
          sql`${revisionQuota.used} < ${revisionQuota.allowed}`,
        ),
      )
      .returning({ used: revisionQuota.used });
    if (!took.length) throw new ReviewError("quota");

    const [req] = await tx
      .insert(revisionRequests)
      .values({
        articleId: a.id,
        siteId,
        requestedBy: userId,
        requestText: request,
        baseVersionId,
        periodMonth,
      })
      .returning();
    await tx
      .update(articles)
      .set({
        status: "revising",
        approvedVersionId: null,
        approvedBy: null,
        approvalDueAt: null,
        // A new request supersedes an AI version still waiting (R10).
        pendingAiVersionId: null,
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    await tx.insert(auditLog).values({
      actorKind: "user",
      actorUserId: userId,
      customerId: a.customerId,
      siteId,
      action: "article.revision_requested",
      data: { article: a.id, request: req.id, version: baseVersionId },
    });
    await logPersonEvent(tx, {
      siteId,
      articleId: a.id,
      code: "revision_requested",
      userId,
      params: {
        title: await articleTitle(tx, a),
        request: request.length > 160 ? `${request.slice(0, 157)}…` : request,
      },
      now,
    });
    await send(
      QUEUES.ARTICLE_REVISE,
      { articleId: a.id, requestId: req.id },
      { singletonKey: req.id },
      tx,
    );
    // E.g. a review comment marked as handled by this request (D108).
    if (after) await after(tx, req);
    return { requestId: req.id, used: took[0].used };
  });
}

async function lockPending(tx, siteId, articleId, versionId) {
  const [a] = await tx
    .select()
    .from(articles)
    .where(and(eq(articles.id, articleId), eq(articles.siteId, siteId)))
    .for("update");
  if (!a) throw new ReviewError("not_found");
  if (!a.pendingAiVersionId || a.pendingAiVersionId !== versionId) {
    throw new ReviewError("conflict");
  }
  if (!REVISABLE.includes(a.status)) throw new ReviewError("status");
  return a;
}

const userAudit = (tx, a, userId, action, data) =>
  tx.insert(auditLog).values({
    actorKind: "user",
    actorUserId: userId,
    customerId: a.customerId,
    siteId: a.siteId,
    action,
    data: { article: a.id, ...data },
  });

/**
 * Use the AI version that arrived after the customer's own edit (R10). It
 * replaces their text, so an approval of that text ends.
 */
export async function applyPendingVersion(
  { siteId, articleId, versionId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const a = await lockPending(tx, siteId, articleId, versionId);
    await tx
      .update(articles)
      .set({
        currentVersionId: versionId,
        pendingAiVersionId: null,
        status: "in_review",
        approvedVersionId: null,
        approvedBy: null,
        approvalDueAt:
          a.status === "approved"
            ? resumeDue({ publishAt: a.publishAt, manual: a.requiresManualApproval }, now)
            : a.approvalDueAt,
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    await userAudit(tx, a, userId, "article.ai_version_applied", {
      version: versionId,
      replaced: a.currentVersionId,
    });
    return { status: "in_review" };
  });
}

/** Keep the customer's text and drop the AI version that waited (R10). */
export async function discardPendingVersion(
  { siteId, articleId, versionId, userId },
  { now = new Date(), db = getDb() } = {},
) {
  return db.transaction(async (tx) => {
    const a = await lockPending(tx, siteId, articleId, versionId);
    await tx
      .update(articles)
      .set({ pendingAiVersionId: null, updatedAt: now })
      .where(eq(articles.id, a.id));
    await userAudit(tx, a, userId, "article.ai_version_discarded", { version: versionId });
    return { status: a.status };
  });
}

// ---------------------------------------------------------------------------
// The `article-revise` job

/**
 * Run the request's pending revision or repair run: create the revision run
 * the first time, then call the writer (directly; the customer waits).
 * `retrying`: a pg-boss retry, so a run left `running` by a crash runs again.
 */
export async function reviseArticle(
  requestId,
  { pgbossJobId, retrying = false, sdk, send = sendJob, now = new Date(), db = getDb() } = {},
) {
  const [req] = await db.select().from(revisionRequests).where(eq(revisionRequests.id, requestId));
  if (!req) throw new WriteError("no_request");
  if (!ACTIVE.includes(req.status)) return { skipped: req.status };
  const row = await loadArticle(db, req.articleId);
  if (row.article.status !== "revising") return { skipped: row.article.status };

  let [run] = await db
    .select()
    .from(articleRuns)
    .where(eq(articleRuns.revisionRequestId, req.id))
    .orderBy(desc(articleRuns.createdAt))
    .limit(1);
  if (!run) {
    const [base] = await db
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, req.baseVersionId));
    const input = await revisionInput(db, row.article, base, req.requestText);
    [run] = await db
      .insert(articleRuns)
      .values({
        articleId: req.articleId,
        kind: "revision",
        baseVersionId: req.baseVersionId,
        revisionRequestId: req.id,
        input,
        model: MODELS.writer,
      })
      .returning();
    await db
      .update(revisionRequests)
      .set({ status: "running" })
      .where(and(eq(revisionRequests.id, req.id), eq(revisionRequests.status, "queued")));
  }
  if (run.kind === "fact_check" || run.status === "done" || run.status === "failed") {
    return { skipped: "no_pending_run" };
  }
  if (run.status === "running" && !retrying) return { skipped: "running" };
  const claimed = await db
    .update(articleRuns)
    .set({ status: "running", error: null })
    .where(and(eq(articleRuns.id, run.id), eq(articleRuns.status, run.status)))
    .returning({ id: articleRuns.id });
  if (!claimed.length) return { skipped: "claimed" };

  const deps = { db, send, now };
  let reply;
  try {
    reply = await runSkill({
      ...skillArgs(run, row.site),
      meta: metaFor(row, "revision", pgbossJobId),
      sdk,
    });
  } catch (err) {
    if (CONTENT_ERRORS.has(err.code)) {
      return acceptRevisionResult(run.id, { error: errorOf(err), apiCallId: err.apiCallId }, deps);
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
  return acceptRevisionResult(
    run.id,
    { json: reply.json, text: reply.text, apiCallId: reply.apiCallId },
    deps,
  );
}

async function lockRequest(tx, id) {
  const [req] = await tx
    .select()
    .from(revisionRequests)
    .where(eq(revisionRequests.id, id))
    .for("update");
  return req && ACTIVE.includes(req.status) ? req : null;
}

/** A revision or repair reply: store it, fix, lint and move on. Idempotent. */
export async function acceptRevisionResult(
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
    const req = run.revisionRequestId ? await lockRequest(tx, run.revisionRequestId) : null;
    if (row.article.status !== "revising" || !req) {
      await tx
        .update(articleRuns)
        .set({ status: "failed", error: `article is ${row.article.status}`, finishedAt: now })
        .where(eq(articleRuns.id, run.id));
      return { skipped: row.article.status };
    }
    const deps = { send, now };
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
        return recoverRevision(
          tx,
          row,
          req,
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
      return endRevision(tx, row, req, outcome.error.code, deps);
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
    if (outcome.json?.status === "rejected_duplicate") {
      return endRevision(tx, row, req, "rejected_duplicate", deps);
    }
    // The photo stays: the writer doesn't pick images in a revision.
    const [base] = await tx
      .select({ featuredMediaId: articleVersions.featuredMediaId })
      .from(articleVersions)
      .where(eq(articleVersions.id, req.baseVersionId));
    const { version, lint, fixed } = await storeReply(tx, row, run, outcome.json, writer, {
      featuredMediaId: base?.featuredMediaId ?? null,
    });
    if (lint.ok) {
      await send(
        QUEUES.ARTICLE_FACT_CHECK,
        { articleId: row.article.id, versionId: version.id, revisionRequestId: req.id },
        { singletonKey: version.id },
        tx,
      );
      return { outcome: "lint_passed", versionId: version.id };
    }
    await tx
      .update(articleVersions)
      .set({ gateStatus: "blocked", gateUpdatedAt: now })
      .where(eq(articleVersions.id, version.id));
    return recoverRevision(
      tx,
      row,
      req,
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

/** One targeted repair of a failing revision, or the end of the revision. */
async function recoverRevision(
  tx,
  row,
  req,
  { cause, failures, previousText, baseVersionId, writer },
  deps,
) {
  const [{ n }] = await tx
    .select({ n: count() })
    .from(articleRuns)
    .where(and(eq(articleRuns.revisionRequestId, req.id), eq(articleRuns.kind, "lint_retry")));
  if (n >= MAX_REVISION_FIXES) return endRevision(tx, row, req, cause, deps);
  await tx.insert(articleRuns).values({
    articleId: row.article.id,
    kind: "lint_retry",
    baseVersionId: baseVersionId ?? null,
    revisionRequestId: req.id,
    model: MODELS.writer,
    input: {
      mode: "repair",
      cause,
      failures,
      previous_text: previousText ?? "",
      writer_input: writer,
    },
  });
  await deps.send(QUEUES.ARTICLE_REVISE, { articleId: row.article.id, requestId: req.id }, {}, tx);
  return { outcome: "repair", cause, failures };
}

/**
 * The revision failed: the unit goes back to the quota, the text stays as it
 * was and the article returns to review with its window running again.
 */
async function endRevision(tx, row, req, reason, { now = new Date() } = {}) {
  const { article, site } = row;
  await tx
    .update(revisionRequests)
    .set({ status: "failed", error: String(reason), finishedAt: now })
    .where(eq(revisionRequests.id, req.id));
  if (req.kind === "tk_repair") {
    // The app's own repair (D75): no quota to give back; remove the
    // sentences with markers from the original instead.
    await tx
      .update(articleRuns)
      .set({ status: "failed", error: `tk repair failed: ${reason}`, finishedAt: now })
      .where(and(eq(articleRuns.revisionRequestId, req.id), inArray(articleRuns.status, ACTIVE)));
    const [base] = await tx
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, req.baseVersionId));
    return tkFallback(tx, row, req, base, { now });
  }
  await tx
    .update(revisionQuota)
    .set({ used: sql`greatest(${revisionQuota.used} - 1, 0)` })
    .where(
      and(eq(revisionQuota.siteId, req.siteId), eq(revisionQuota.periodMonth, req.periodMonth)),
    );
  await tx
    .update(articleRuns)
    .set({ status: "failed", error: `revision failed: ${reason}`, finishedAt: now })
    .where(and(eq(articleRuns.revisionRequestId, req.id), inArray(articleRuns.status, ACTIVE)));
  await tx
    .update(articles)
    .set({
      status: "in_review",
      approvalDueAt: resumeDue(
        { publishAt: article.publishAt, manual: article.requiresManualApproval },
        now,
      ),
      updatedAt: now,
    })
    .where(and(eq(articles.id, article.id), eq(articles.status, "revising")));
  await logEvent(tx, {
    siteId: site.id,
    code: "revision_failed",
    articleId: article.id,
    params: { title: await articleTitle(tx, article) },
    at: now,
  });
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId: site.id,
    action: "article.revision_failed",
    data: { article: article.id, request: req.id, reason: String(reason) },
  });
  return { outcome: "revision_failed", reason };
}

/** After the job's last retry or a permanent error (the job handler). */
export async function failRevision(requestId, error, { now = new Date(), db = getDb() } = {}) {
  return db.transaction(async (tx) => {
    const req = await lockRequest(tx, requestId);
    if (!req) return { skipped: "settled" };
    const row = await loadArticle(tx, req.articleId, { lock: true });
    return endRevision(tx, row, req, error, { now });
  });
}

/**
 * Both gates passed: the version becomes current if the text is still the
 * one the request started from, otherwise it waits for the customer (R10).
 * The writer can only raise the manual flag, never lower it (R8).
 */
async function finishRevision(tx, row, req, version, { now = new Date() } = {}) {
  if (req.kind === "tk_repair") return finishTkRepair(tx, row, req, version, { now });
  const { article, site } = row;
  await tx
    .update(articleVersions)
    .set({ gateStatus: "passed", gateUpdatedAt: now })
    .where(eq(articleVersions.id, version.id));
  const moved = await tx
    .update(articles)
    .set({ currentVersionId: version.id, pendingAiVersionId: null })
    .where(and(eq(articles.id, article.id), eq(articles.currentVersionId, req.baseVersionId)))
    .returning({ id: articles.id });
  const pending = moved.length === 0;
  const manual =
    article.requiresManualApproval || version.writerOutput?.requires_manual_approval === true;
  await tx
    .update(articles)
    .set({
      status: "in_review",
      approvedVersionId: null,
      approvedBy: null,
      requiresManualApproval: manual,
      approvalDueAt: resumeDue({ publishAt: article.publishAt, manual }, now),
      ...(pending ? { pendingAiVersionId: version.id } : {}),
      updatedAt: now,
    })
    .where(eq(articles.id, article.id));
  await tx
    .update(revisionRequests)
    .set({ status: "done", resultVersionId: version.id, finishedAt: now })
    .where(eq(revisionRequests.id, req.id));
  await tx.insert(auditLog).values({
    actorKind: "system",
    customerId: site.customerId,
    siteId: site.id,
    action: "article.revised",
    data: { article: article.id, request: req.id, version: version.id, pending },
  });
  await logEvent(tx, {
    siteId: site.id,
    code: "revision_done",
    articleId: article.id,
    params: { title: version.title, pending },
    at: now,
  });
  return { outcome: pending ? "pending" : "revised", versionId: version.id };
}

/** The fact check of a revision's version (the `article-fact-check` job). */
export function factCheckRevision(articleId, versionId, requestId, opts = {}) {
  return checkFacts(
    articleId,
    versionId,
    {
      status: "revising",
      onPass: async (tx, locked, version, deps) => {
        const req = await lockRequest(tx, requestId);
        if (!req) return { skipped: "settled" };
        return finishRevision(tx, locked, req, version, deps);
      },
      onFail: async (tx, locked, version, failures, writer, deps) => {
        const req = await lockRequest(tx, requestId);
        if (!req) return { skipped: "settled" };
        return recoverRevision(
          tx,
          locked,
          req,
          {
            cause: "fact_check",
            failures,
            previousText: JSON.stringify(version.writerOutput),
            baseVersionId: version.id,
            writer,
          },
          deps,
        );
      },
    },
    opts,
  );
}

// ---------------------------------------------------------------------------
// What the review screen shows

/**
 * The article's revision state: the active request with its step, the last
 * request when it failed, and the AI version waiting for the customer (R10).
 */
export async function revisionState(article, db = getDb()) {
  const [last] = await db
    .select()
    .from(revisionRequests)
    .where(eq(revisionRequests.articleId, article.id))
    .orderBy(desc(revisionRequests.createdAt))
    .limit(1);
  let step = null;
  if (last && ACTIVE.includes(last.status)) {
    const runs = await db
      .select({ kind: articleRuns.kind, status: articleRuns.status })
      .from(articleRuns)
      .where(eq(articleRuns.revisionRequestId, last.id))
      .orderBy(desc(articleRuns.createdAt));
    const writing = runs.find((r) => r.kind !== "fact_check");
    if (last.status === "queued" || !writing) step = 0;
    else step = writing.status === "done" ? 2 : 1;
  }
  let pending = null;
  if (article.pendingAiVersionId) {
    [pending] = await db
      .select()
      .from(articleVersions)
      .where(eq(articleVersions.id, article.pendingAiVersionId));
  }
  return {
    active: step == null ? null : { ...last, step },
    failed: last?.status === "failed" ? last : null,
    pending: pending ?? null,
  };
}
