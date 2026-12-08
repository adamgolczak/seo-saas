// [TK] repair at the auto-publish date (D74, D75). An auto-publish article
// whose time came with [TK: …] markers left (facts only the customer knows)
// is not held back:
//
//   1. Sonnet repair: a revision request of kind `tk_repair` (no quota, no
//      requester) runs through the normal revision path (revision.js: writer
//      in revision mode, fixes, lintArticle, fact check, one targeted repair).
//      Passed with no markers left → the version is approved by the system
//      and the publish sweep sends it within a minute.
//   2. Still markers left, or the repair failed its checks: the app removes
//      every sentence holding a marker (`resolveTk`, the same code as the
//      customer's "usuń zdanie"), runs lintArticle on the result and
//      publishes if it passes. Only sentences go, so nothing new needs a
//      fact check.
//   3. Even that fails: the article waits for the customer like on a manual
//      site (no approval window), with a "Dziennik pracy" entry asking them
//      to fill the gaps in. Approving after that publishes at once (D31).
//
// One repair per article. Manual-approval sites never get one: they wait for
// the customer anyway (D74). If the customer edits the text while the repair
// runs, their text stands and the article goes back to review.
import { and, desc, eq } from "drizzle-orm";
import {
  articleChecks,
  articles,
  articleVersions,
  auditLog,
  revisionRequests,
} from "../../db/schema/index.js";
import { lintArticle } from "../gates.js";
import { QUEUES } from "../../jobs/queues.js";
import { articleTitle, logEvent } from "../events.js";
import { countWords, findTk, resolveTk } from "./markdown.js";
import { COPY, lintContext, lintShape } from "./review.js";
import { manualApproval } from "../planning/schedule.js";
import { resumeDue } from "./status.js";

/** The `customer_request` the writer gets in revision mode. */
export const TK_REPAIR_REQUEST =
  "Before publishing, remove every [TK: ...] marker. Each one marks a fact only the business " +
  "knows and nobody has supplied. Write around it: drop or generalise the sentence so the " +
  "text reads naturally without that fact. Never invent the missing fact, a price, a number, " +
  "a name or a source. Remove the matching tk_flags entries. Change nothing else.";

const audit = (tx, a, action, data) =>
  tx.insert(auditLog).values({
    actorKind: "system",
    customerId: a.customerId,
    siteId: a.siteId,
    action,
    data: { article: a.id, ...data },
  });

const textOf = (v) => ({
  title: v.title,
  metaTitle: v.metaTitle,
  metaDescription: v.metaDescription,
  excerpt: v.excerpt,
  bodyFormat: v.bodyFormat,
  bodyMarkdown: v.bodyMarkdown,
  faq: v.faq,
});

/**
 * Start the repair (the caller holds the article's row lock and has checked
 * that the site auto-publishes). A second time, or for a WordPress HTML body
 * the writer can't edit, the article waits for the customer instead.
 * Returns the publish outcome: `tk_repair` or `tk_waiting`.
 */
export async function startTkRepair(tx, { article, site, version, now, send, periodOf }) {
  const [tried] = await tx
    .select({ id: revisionRequests.id })
    .from(revisionRequests)
    .where(and(eq(revisionRequests.articleId, article.id), eq(revisionRequests.kind, "tk_repair")))
    .limit(1);
  if (tried || version.bodyFormat !== "markdown") {
    await waitForCustomer(tx, article, now);
    return "tk_waiting";
  }
  const [req] = await tx
    .insert(revisionRequests)
    .values({
      articleId: article.id,
      siteId: site.id,
      kind: "tk_repair",
      requestedBy: null,
      requestText: TK_REPAIR_REQUEST,
      baseVersionId: version.id,
      periodMonth: periodOf(site.timezone, now),
    })
    .returning();
  await tx
    .update(articles)
    .set({
      status: "revising",
      approvedVersionId: null,
      approvedBy: null,
      approvalDueAt: null,
      pendingAiVersionId: null,
      updatedAt: now,
    })
    .where(eq(articles.id, article.id));
  await audit(tx, article, "article.tk_repair_started", { request: req.id, version: version.id });
  await send(
    QUEUES.ARTICLE_REVISE,
    { articleId: article.id, requestId: req.id },
    { singletonKey: req.id },
    tx,
  );
  return "tk_repair";
}

/** No automatic way out: review without an approval window, and say so. */
async function waitForCustomer(tx, article, now, requestId = null) {
  await tx
    .update(articles)
    .set({
      status: "in_review",
      approvedVersionId: null,
      approvedBy: null,
      approvalDueAt: null,
      updatedAt: now,
    })
    .where(eq(articles.id, article.id));
  if (requestId) {
    await tx
      .update(revisionRequests)
      .set({ status: "failed", error: "tk_left", finishedAt: now })
      .where(eq(revisionRequests.id, requestId));
  }
  await audit(tx, article, "article.tk_waiting", { request: requestId });
  await logEvent(tx, {
    siteId: article.siteId,
    code: "article_tk_waiting",
    articleId: article.id,
    params: { title: await articleTitle(tx, article) },
    at: now,
  });
  return { outcome: "tk_waiting" };
}

/**
 * Approve a version the app made (repair or fallback): the sweep publishes
 * it. On a site that switched to manual approval while the repair ran (or
 * an article flagged manual meanwhile) it waits for the customer instead,
 * with no window (M5 review #6).
 */
async function approveRepaired(tx, row, version, now, how) {
  const { article, site } = row;
  const manual = article.requiresManualApproval || manualApproval(site);
  await tx
    .update(articles)
    .set({
      currentVersionId: version.id,
      pendingAiVersionId: null,
      ...(manual
        ? {
            status: "in_review",
            approvedVersionId: null,
            approvedBy: null,
            requiresManualApproval: true,
          }
        : { status: "approved", approvedVersionId: version.id, approvedBy: "system" }),
      approvalDueAt: null,
      updatedAt: now,
    })
    .where(eq(articles.id, article.id));
  await audit(tx, article, "article.tk_repaired", { version: version.id, how, manual });
  await logEvent(tx, {
    siteId: article.siteId,
    code: "article_tk_repaired",
    articleId: article.id,
    params: { title: version.title, approved: !manual },
    at: now,
  });
  return { outcome: manual ? "tk_repaired_manual" : "tk_repaired", how, versionId: version.id };
}

/**
 * The repair's version passed lint and the fact check (from revision.js).
 * No markers left → approved; markers left → the sentence fallback. The
 * article waits for approval when it or its site is manual (D140: the
 * writer's own flag only mirrors the preset and no longer counts).
 */
export async function finishTkRepair(tx, row, req, version, { now = new Date() } = {}) {
  const { article } = row;
  await tx
    .update(articleVersions)
    .set({ gateStatus: "passed", gateUpdatedAt: now })
    .where(eq(articleVersions.id, version.id));
  await tx
    .update(revisionRequests)
    .set({ status: "done", resultVersionId: version.id, finishedAt: now })
    .where(eq(revisionRequests.id, req.id));
  if (article.currentVersionId !== req.baseVersionId) return customerEdited(tx, article, now);
  if (findTk(textOf(version)).length) return tkFallback(tx, row, req, version, { now });
  if (article.requiresManualApproval || manualApproval(row.site)) {
    await tx
      .update(articles)
      .set({
        currentVersionId: version.id,
        status: "in_review",
        requiresManualApproval: true,
        approvalDueAt: null,
        updatedAt: now,
      })
      .where(eq(articles.id, article.id));
    await logEvent(tx, {
      siteId: article.siteId,
      code: "article_tk_repaired",
      articleId: article.id,
      params: { title: version.title, approved: false },
      at: now,
    });
    return { outcome: "tk_repaired_manual", versionId: version.id };
  }
  return approveRepaired(tx, row, version, now, "ai");
}

/** The customer changed the text while the repair ran: theirs stands. */
async function customerEdited(tx, article, now) {
  await tx
    .update(articles)
    .set({
      status: "in_review",
      // Their text gets the usual 24 h to finish (M5 review #9).
      approvalDueAt: resumeDue(
        { publishAt: article.publishAt, manual: article.requiresManualApproval },
        now,
      ),
      updatedAt: now,
    })
    .where(eq(articles.id, article.id));
  return { outcome: "customer_edited" };
}

/**
 * Step 2 (D75): remove the sentences that still hold markers from `from`
 * (the repair's version, or the original when the repair failed), lint the
 * result and approve it, or wait for the customer.
 */
export async function tkFallback(tx, row, req, from, { now = new Date() } = {}) {
  const { article } = row;
  if (article.currentVersionId !== req.baseVersionId) return customerEdited(tx, article, now);
  if (from.bodyFormat !== "markdown") return waitForCustomer(tx, article, now, req.id);

  let next = { ...from };
  for (const { raw } of findTk(textOf(next))) next = { ...next, ...resolveTk(next, raw, null) };
  if (findTk(textOf(next)).length || !String(next.bodyMarkdown ?? "").trim()) {
    return waitForCustomer(tx, article, now, req.id);
  }
  const lint = lintArticle(lintShape(next), await lintContext(tx, article));
  if (!lint.ok) {
    await audit(tx, article, "article.tk_fallback_failed", { failures: lint.failures });
    return waitForCustomer(tx, article, now, req.id);
  }

  const [last] = await tx
    .select({ n: articleVersions.versionNo })
    .from(articleVersions)
    .where(eq(articleVersions.articleId, article.id))
    .orderBy(desc(articleVersions.versionNo))
    .limit(1);
  const values = Object.fromEntries(COPY.map((k) => [k, next[k]]));
  const [version] = await tx
    .insert(articleVersions)
    .values({
      ...values,
      tkFlags: [],
      articleId: article.id,
      versionNo: (last?.n ?? 0) + 1,
      origin: "ai_revision",
      parentVersionId: from.id,
      baseVersionId: req.baseVersionId,
      revisionRequestId: req.id,
      verseRefs: from.verseRefs ?? [],
      wordCount: countWords(next.bodyMarkdown),
      gateStatus: "passed",
      gateUpdatedAt: now,
    })
    .returning();
  await tx.insert(articleChecks).values({
    articleVersionId: version.id,
    kind: "lint",
    ok: true,
    blocking: false,
    failures: [],
    warnings: lint.warnings,
  });
  await tx
    .update(revisionRequests)
    .set({ status: "done", resultVersionId: version.id, finishedAt: now })
    .where(eq(revisionRequests.id, req.id));
  return approveRepaired(tx, row, version, now, "sentences_removed");
}
