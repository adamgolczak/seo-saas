import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import {
  KdBadge,
  kdBand,
  Notice,
  PageSkeleton,
  Skeleton,
  Panel,
  Pill,
  WorkProgress,
  ui,
  Checked,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { IndexCheckButton } from "@/components/app/index-check-button.js";
import { ReviewLinksPanel } from "@/components/app/review-links-panel.js";
import { ArticleStatsPanel } from "@/components/app/ga-stats.js";
import { lintMessage } from "@/lib/articles/lint-messages.js";
import { entityFindings } from "@/lib/articles/wp-html.js";
import {
  ApproveControls,
  PendingVersionActions,
  RevisionRequest,
  TkItem,
} from "@/components/app/review-actions.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, siteHost } from "@/lib/sites.js";
import { nextPublication, siteTopics } from "@/lib/overview.js";
import { getShellData } from "@/lib/shell.js";
import { EDITABLE, endedStateOf, getReview } from "@/lib/articles/review.js";
import { periodOf, REVISABLE, REVISION_STEPS, revisionState } from "@/lib/articles/revision.js";
import { renderMarkdown } from "@/lib/articles/markdown.js";
import { lookupVersion } from "@/lib/bible/verses.js";
import { getDb } from "@/db/index.js";
import { previewHtml } from "@/lib/articles/wp-html.js";
import { PREP_STEPS, prepStep, WORKING } from "@/lib/articles/status.js";
import { postUrlPattern } from "@/lib/site-address.js";
import { NotPublishingNotice, sitePublishes } from "@/components/app/connection-notice.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("article");

export default async function ReviewPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Review params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const STATE_PILL = {
  in_review: ["warn", "tabs.review"],
  approved: ["ok", "state.approved"],
  publishing: ["info", "state.publishing"],
  published: ["ok", "state.published"],
  unpublished: ["neutral", "state.unpublished"],
  revising: ["info", "state.revising"],
};

async function Review({ params, searchParams }) {
  const { id, articleId } = await params;
  const { v: view } = await searchParams;
  const { user, customerId, scope } = await requireCustomer();
  const isAdmin = user.role === "admin";
  const site = await getCustomerSite(scope, id);
  if (!site || !/^[0-9a-f-]{36}$/.test(articleId)) notFound();
  const data = await getReview(site.id, articleId);
  if (!data) notFound();
  const t = await getTranslations("Review");
  const ta = await getTranslations("Articles");
  const tk = await getTranslations("Keywords");
  const tl = await getTranslations("Editor.lint");
  const format = await getFormatter();
  const shell = await getShellData();
  const usage = shell.sites.find((s) => s.id === site.id)?.usage;
  const { article, version, checks, image, author } = data;
  // Read from the shown text itself, so versions saved before this check
  // existed get it too (F1).
  const entities = entityFindings(version).map(lintMessage);
  const job = article.job ?? {};
  const listHref = `/app/sites/${site.id}/articles`;
  // Back to the tab the article is listed in (D158: posts from WordPress).
  const backHref = article.origin === "wordpress" ? `${listHref}?tab=wordpress` : listHref;
  const date = (d) =>
    format.dateTime(d, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: site.timezone,
    });

  const back = (
    <Link href={backHref} className={`${ui.link} text-muted`}>
      <ChevronLeft className="size-4" aria-hidden="true" />
      {t("back")}
    </Link>
  );

  // Not ready for the customer yet (or it never will be): no text shown.
  if (!version || ["researching", "writing", "needs_review"].includes(article.status)) {
    const failed = ["failed", "rejected_duplicate"].includes(article.status);
    const ended = failed ? await endedStateOf(article) : null;
    return (
      <>
        <LiveRefresh active={WORKING.includes(article.status)} everyMs={30_000} />
        {back}
        <h1 className="page-title">
          {job.suggested_title ?? data.item.customerTitle ?? data.item.primaryKeyword}
        </h1>
        {failed && article.recoveryDueAt ? (
          <Panel title={t("delayedTitle")}>
            <p className="text-muted text-sm">{t("delayedText")}</p>
          </Panel>
        ) : failed ? (
          <Panel title={t("failedTitle")}>
            <p className="text-muted text-sm">
              {/* The customer hears the outcome; why our checks failed is
                  the admin's (J.1, F3). A duplicate is a fact about their site. */}
              {isAdmin || article.status === "rejected_duplicate" ? (
                <>
                  {t(
                    article.failureKind && article.failureKind !== "content"
                      ? "failedWhyTechnical"
                      : article.status === "rejected_duplicate"
                        ? "failedWhyDuplicate"
                        : "failedWhy",
                  )}{" "}
                </>
              ) : null}
              {t(`failedNext.${ended ?? "quality"}`)}
            </p>
            {ended === "needsTopic" ? (
              <Link href={`/app/sites/${id}/calendar`} className={`${ui.primary} mt-3 w-fit`}>
                {t("failedPickTopic")}
              </Link>
            ) : null}
          </Panel>
        ) : (
          <WorkProgress
            title={t("preparingTitle")}
            away={t("preparingAway")}
            steps={PREP_STEPS.map((s) => ta(`steps.${s}`))}
            current={prepStep(article.status, Boolean(version))}
          />
        )}
      </>
    );
  }

  const rev = await revisionState(article);
  // "Porównaj" (R10): the AI version that waits, read-only.
  const showPending = view === "pending" && Boolean(rev.pending);
  const shown = showPending ? rev.pending : version;
  const revising = article.status === "revising";
  // The app's own [TK] repair at the publish date (D74): not the customer's request.
  const tkRepair = rev.active?.kind === "tk_repair";
  const markdown = shown.bodyFormat === "markdown";
  // Verses show their UBG text (M6); the waiting AI version has its own.
  const verseOpts = showPending
    ? await lookupVersion(getDb(), shown, null)
    : { verses: data.verses, translation: data.translation };
  const html = markdown
    ? renderMarkdown(shown.bodyMarkdown, verseOpts)
    : previewHtml(shown.bodyHtml);
  const faq = Array.isArray(shown.faq) ? shown.faq.filter((q) => q?.question && q?.answer) : [];
  const [tone, pillKey] = STATE_PILL[article.status] ?? ["neutral", "state.failed"];
  const revisionsLeft = usage ? Math.max(0, usage.revisionsAllowed - usage.revisions) : 0;
  const nextHref = data.nextInQueue[0] ? `${listHref}/${data.nextInQueue[0]}` : null;
  const tkHint = (note) =>
    data.tkNotes.find((f) => f?.note && note && f.note.toLowerCase().includes(note.toLowerCase()))
      ?.field_or_section ?? null;
  const editable = EDITABLE.includes(article.status) && !showPending;
  const snippetTitle = shown.metaTitle || shown.title;
  const snippetUrl = postUrlPattern(site).replace("{slug}", shown.slug ?? "");
  const [year, month] = periodOf(site.timezone).split("-").map(Number);
  const renewsOn = format.dateTime(new Date(Date.UTC(year, month, 1, 12)), {
    day: "numeric",
    month: "long",
    timeZone: site.timezone,
  });
  const reviseReason = !REVISABLE.includes(article.status)
    ? "status"
    : revisionsLeft === 0
      ? "quota"
      : null;
  const reviewHref = `${listHref}/${article.id}`;
  // The phone's sticky decision bar (F30) while the article waits for the customer.
  const decisionBar = article.status === "in_review" && !showPending;
  // Where and when an approved article goes live (J.1, F31).
  const host = siteHost(site.url);
  const publishes = sitePublishes(site);
  const goesLive = !publishes
    ? t("goesLiveBlocked")
    : article.publishAt && new Date(article.publishAt) > new Date()
      ? t("goesLive", {
          host,
          day: format.dateTime(article.publishAt, {
            weekday: "long",
            day: "numeric",
            month: "long",
            timeZone: site.timezone,
          }),
          time: format.dateTime(article.publishAt, {
            hour: "2-digit",
            minute: "2-digit",
            timeZone: site.timezone,
          }),
        })
      : t("goesLiveSoon", { host });
  const next = ["in_review", "approved"].includes(article.status)
    ? nextPublication(await siteTopics(site.id))
    : null;
  const nextPublish = next
    ? format.dateTime(next.at, {
        weekday: "short",
        day: "numeric",
        month: "short",
        timeZone: site.timezone,
      })
    : null;
  // D145: the credited author approves this text, not the customer.
  const consentWaiting =
    data.consent.needed &&
    !data.consent.given &&
    ["in_review", "approved"].includes(article.status) &&
    !showPending;
  // Indexing check (D10): refresh while one is due within 15 minutes.
  const indexing = data.indexing;
  const indexSoon = Boolean(indexing?.soon);
  const revisionNote =
    shown.origin === "ai_revision" && typeof shown.writerOutput?.revision_note === "string"
      ? shown.writerOutput.revision_note.trim()
      : "";

  return (
    <>
      <LiveRefresh
        active={revising || Boolean(data.update && !data.update.block) || indexSoon}
        everyMs={revising ? 5_000 : indexSoon && !data.update ? 30_000 : 10_000}
      />
      <header className="grid gap-3">
        {back}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Pill tone={tone}>{ta(pillKey)}</Pill>
            <span className="text-muted text-xs">{date(article.publishAt)}</span>
          </div>
          {/* Phone (F30, docs/ux-plan.md 3.3): while a decision waits the
              actions are a sticky bottom bar, Zatwierdź full width on top,
              Edytuj and Poproś o zmiany below it. */}
          <div
            className={
              decisionBar
                ? "max-sm:bg-surface flex flex-wrap items-start gap-2 max-sm:fixed max-sm:inset-x-0 max-sm:bottom-0 max-sm:z-30 max-sm:grid max-sm:grid-cols-2 max-sm:items-stretch max-sm:px-5 max-sm:pt-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-sm:shadow-[0_-4px_12px_rgba(15,23,41,.06)]"
                : "flex flex-wrap items-start gap-2"
            }
          >
            {EDITABLE.includes(article.status) ? (
              <Link
                href={`${reviewHref}/edit`}
                className={`${ui.secondary} ${decisionBar ? "max-sm:w-full" : ""}`}
              >
                {/* The customer wrote a WordPress post: plain "Edytuj" (F22). */}
                {article.origin === "wordpress" ? t("editOwn") : t("edit")}
              </Link>
            ) : null}
            {REVISABLE.includes(article.status) || revising ? (
              <RevisionRequest
                siteId={site.id}
                articleId={article.id}
                versionId={version.id}
                left={revisionsLeft}
                allowed={usage?.revisionsAllowed ?? 0}
                reason={reviseReason}
                renewsOn={renewsOn}
                bar={decisionBar}
              />
            ) : null}
            {showPending ? null : (
              <ApproveControls
                siteId={site.id}
                articleId={article.id}
                versionId={version.id}
                status={article.status}
                block={consentWaiting ? "author_consent" : data.approvalBlock}
                nextHref={nextHref}
                listHref={listHref}
                nextPublish={nextPublish}
                goesLive={goesLive}
                bar={decisionBar}
              />
            )}
          </div>
        </div>
      </header>

      {revising && tkRepair ? (
        <WorkProgress
          title={t("revision.tkTitle")}
          away={t("revision.tkAway")}
          steps={REVISION_STEPS.map((s) => t(`revision.steps.${s}`))}
          current={rev.active?.step ?? 0}
        />
      ) : revising ? (
        <section className="grid gap-2">
          <WorkProgress
            title={t("revision.workingTitle")}
            away={t("revision.workingAway")}
            steps={REVISION_STEPS.map((s) => t(`revision.steps.${s}`))}
            current={rev.active?.step ?? 0}
          />
          {rev.active?.requestText ? (
            <p className="text-muted text-sm">
              {t("revision.yourRequest")} <q className="text-ink">{rev.active.requestText}</q>
            </p>
          ) : null}
          <p className="text-muted text-xs">
            {article.requiresManualApproval ? t("revision.manual") : t("revision.paused")}
          </p>
        </section>
      ) : null}

      {rev.pending && !revising ? (
        <Notice tone="warn" bodyClassName="grid gap-2">
          <p>{showPending ? t("pending.viewing") : t("pending.text")}</p>
          <div className="flex flex-wrap items-center gap-3">
            {showPending ? (
              <Link href={reviewHref} className={`${ui.link} text-xs`}>
                {t("pending.back")}
              </Link>
            ) : (
              <Link href={`${reviewHref}?v=pending`} className={`${ui.link} text-xs`}>
                {t("pending.compare")}
              </Link>
            )}
            <PendingVersionActions
              siteId={site.id}
              articleId={article.id}
              versionId={rev.pending.id}
            />
          </div>
        </Notice>
      ) : null}

      {rev.failed && article.status === "in_review" && !rev.pending ? (
        <Notice tone="warn">
          {rev.failed.kind === "tk_repair" ? t("revision.tkWaiting") : t("revision.failed")}
        </Notice>
      ) : null}
      {revisionNote ? <Notice>{t("revision.note", { note: revisionNote })}</Notice> : null}
      {consentWaiting ? (
        <Notice tone="warn" bodyClassName="grid gap-1">
          {data.consent.refusal ? (
            <>
              <p className="font-semibold">
                {t("consent.refusedTitle", { name: data.consent.authorName ?? "" })}
              </p>
              <blockquote className="border-warn/50 border-l-2 pl-3 whitespace-pre-line">
                {data.consent.refusal.reason}
              </blockquote>
              <p>{t("consent.refusedBody")}</p>
            </>
          ) : (
            <>
              <p className="font-semibold">
                {t("consent.title", { name: data.consent.authorName ?? "" })}
              </p>
              <p>{t("consent.body")}</p>
            </>
          )}
          {editable ? (
            <Link href={`${reviewHref}/edit`} className={`${ui.link} justify-self-start`}>
              {t("consent.changeAuthor")}
            </Link>
          ) : null}
        </Notice>
      ) : null}
      {data.wpEdit && !showPending ? (
        <Notice>
          {t("wpEdited", { date: date(data.wpEdit.at) })}
          {data.wpEdit.unsent ? ` ${t("wpEditedUnsent")}` : ""}
        </Notice>
      ) : null}
      {data.update ? (
        <Notice tone={data.update.block ? "warn" : "info"}>
          {data.update.block
            ? t("update.blocked")
            : data.update.retrying
              ? t("update.retrying")
              : t("update.sending")}
        </Notice>
      ) : null}

      <div className="3xl:grid-cols-[minmax(0,1fr)_41rem] grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <article className={`${ui.panel} grid gap-5 p-5 sm:p-10`}>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file
            <img
              src={`/app/sites/${site.id}/media/${image.id}`}
              alt={image.altText ?? ""}
              width={image.width ?? undefined}
              height={image.height ?? undefined}
              className="aspect-[1.91/1] w-full rounded-md object-cover"
            />
          ) : (
            <p className="text-muted border-line rounded-md border border-dashed p-4 text-sm">
              {shown.wpFeaturedMediaId ? t("wpImage") : t("noImage")}
            </p>
          )}
          <div className="grid gap-2">
            <h1 className="article-title">{shown.title}</h1>
            {author ? (
              <p className="text-muted text-sm">
                {t("byAuthor", { name: author.name })}
                {author.roleText ? ` · ${author.roleText}` : ""}
              </p>
            ) : null}
          </div>
          <div className="article-body" dangerouslySetInnerHTML={{ __html: html }} />
          {data.credit && !showPending ? <p className="text-muted text-xs">{data.credit}</p> : null}
          {faq.length ? (
            <section className="article-faq">
              <h2>{t("faqTitle")}</h2>
              <dl>
                {faq.map((q) => (
                  <div key={q.question}>
                    <dt>{q.question}</dt>
                    <dd
                      className="article-body"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(q.answer, verseOpts) }}
                    />
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          {image?.pixabayPageUrl ? <p className="text-muted text-xs">{t("imageCredit")}</p> : null}
          {/* F12: the decision where the read ends, on desktop (the phone
              has its bottom bar). Same controls as the header. */}
          {!showPending && ["in_review", "approved"].includes(article.status) ? (
            <footer className="border-line flex flex-wrap items-start justify-between gap-4 border-t pt-6 max-sm:hidden">
              <h2 className="text-base font-semibold">
                {article.status === "approved" ? t("end.approved") : t("end.title")}
              </h2>
              <div className="flex flex-wrap items-start gap-2">
                {EDITABLE.includes(article.status) ? (
                  <Link href={`${reviewHref}/edit`} className={ui.secondary}>
                    {t("edit")}
                  </Link>
                ) : null}
                {REVISABLE.includes(article.status) ? (
                  <RevisionRequest
                    siteId={site.id}
                    articleId={article.id}
                    versionId={version.id}
                    left={revisionsLeft}
                    allowed={usage?.revisionsAllowed ?? 0}
                    reason={reviseReason}
                    renewsOn={renewsOn}
                    up
                  />
                ) : null}
                <ApproveControls
                  siteId={site.id}
                  articleId={article.id}
                  versionId={version.id}
                  status={article.status}
                  block={consentWaiting ? "author_consent" : data.approvalBlock}
                  nextHref={nextHref}
                  listHref={listHref}
                  nextPublish={nextPublish}
                  goesLive={goesLive}
                />
              </div>
            </footer>
          ) : null}
        </article>

        {/* Ultrawide: the rail flows into two columns. */}
        <aside className="3xl:block 3xl:columns-2 3xl:gap-8 3xl:[&>*]:mb-6 [&>section:not(:first-child)]:border-line-soft grid gap-5 lg:pt-1 [&>*]:break-inside-avoid [&>section:not(:first-child)]:border-t [&>section:not(:first-child)]:pt-5">
          {data.tk.length && !showPending ? (
            <Panel
              title={t("rail.quality")}
              boxed
              className="border-warn-line bg-warn-subtle !border-t"
            >
              <p className="text-sm">{t("rail.tkIntro", { count: data.tk.length })}</p>
              <ul className="grid gap-3">
                {data.tk.map((m) => (
                  <TkItem
                    key={m.raw}
                    siteId={site.id}
                    articleId={article.id}
                    versionId={version.id}
                    raw={m.raw}
                    note={m.note}
                    hint={tkHint(m.note)}
                    disabled={!editable}
                  />
                ))}
              </ul>
            </Panel>
          ) : null}

          {/* Not for a post the customer wrote in WordPress: there is no
              author review to send (F23). */}
          {showPending || article.origin === "wordpress" ? null : (
            <ReviewLinksPanel site={site} articleId={article.id} versionId={version.id} />
          )}

          <Panel title={t("rail.publish")}>
            <dl className="grid gap-2 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">{t("rail.publishAt")}</dt>
                <dd className="text-right font-medium">{date(article.publishAt)}</dd>
              </div>
              {author ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t("rail.author")}</dt>
                  <dd className="text-right">{author.name}</dd>
                </div>
              ) : null}
            </dl>
            {!publishes && !["published", "unpublished"].includes(article.status) ? (
              <NotPublishingNotice site={site} />
            ) : (
              <p className="text-muted text-xs">
                {article.status === "published"
                  ? t("rail.published")
                  : article.status === "unpublished"
                    ? t("rail.unpublished")
                    : consentWaiting
                      ? t("rail.consent", { date: date(article.publishAt) })
                      : article.status === "approved"
                        ? t("rail.approvedAt", { date: date(article.publishAt) })
                        : article.requiresManualApproval || !article.approvalDueAt
                          ? t("rail.manual")
                          : t("rail.auto", { date: date(article.approvalDueAt) })}
              </p>
            )}
            {article.status === "published" && /^https?:\/\//i.test(data.publicUrl ?? "") ? (
              <a
                href={data.publicUrl}
                target="_blank"
                rel="noopener"
                className={`${ui.link} justify-self-start`}
              >
                {t("rail.viewPost")}
              </a>
            ) : null}
          </Panel>

          {/* A post taken over from WordPress (D158) has no topic or phrase. */}
          {article.origin === "wordpress" ? null : (
            <Panel title={t("rail.keyword")}>
              <dl className="grid gap-2 text-sm">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t("rail.phrase")}</dt>
                  <dd className="text-right font-medium">{job.primary_keyword ?? "—"}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">{t("rail.volume")}</dt>
                  <dd className="text-right tabular-nums">
                    {job.search_volume != null ? format.number(job.search_volume) : "—"}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-muted">{t("rail.kd")}</dt>
                  <dd>
                    <KdBadge
                      value={job.keyword_difficulty}
                      label={
                        kdBand(job.keyword_difficulty)
                          ? tk(`kdBand.${kdBand(job.keyword_difficulty)}`)
                          : null
                      }
                    />
                  </dd>
                </div>
                {job.intent && tk.has(`intent.${job.intent}`) ? (
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">{t("rail.intent")}</dt>
                    <dd className="text-right">{tk(`intent.${job.intent}`)}</dd>
                  </div>
                ) : null}
              </dl>
              <Link
                href={`/app/sites/${site.id}/calendar/${article.calendarItemId}`}
                className={`${ui.link} justify-self-start`}
              >
                {t("rail.why")}
              </Link>
            </Panel>
          )}

          <Panel title={data.tk.length ? t("rail.passed") : t("rail.quality")}>
            <ul className="grid gap-1.5 text-sm">
              {/* Code shown instead of a character ("&ndash;") is the one
                  warning that shows here: readers see it on the site (F1). */}
              {entities.length ? (
                entities.map((m) => (
                  <li key={m.values.entity} className="text-warn">
                    {tl("entity", m.values)}
                  </li>
                ))
              ) : checks.lint?.ok ||
                ["customer_edit", "wordpress_import"].includes(version.origin) ? (
                <Checked as="li">{t("rail.passedLint")}</Checked>
              ) : null}
              {checks.fact_check?.ok ? <Checked as="li">{t("rail.passedFacts")}</Checked> : null}
              {image?.altText ? <Checked as="li">{t("rail.passedImage")}</Checked> : null}
            </ul>
          </Panel>

          {/* GA4 readers (D176). Its own Suspense: a slow GA query must not
              hold back the review screen (T14). */}
          <Suspense fallback={<Skeleton className="h-24 w-full" />}>
            <ArticleStatsPanel site={site} article={article} />
          </Suspense>

          <Panel title={t("rail.google")}>
            {indexing ? (
              <div className="grid gap-1.5 text-sm">
                {indexing.state === "ok" ? (
                  <>
                    <Checked>{t("indexing.ok")}</Checked>
                    <p className="text-muted text-xs">
                      {t("indexing.okNote", { date: date(indexing.checkedAt) })}
                    </p>
                  </>
                ) : indexing.state === "problem" ? (
                  <>
                    <p className="text-bad font-medium">{t("indexing.problemTitle")}</p>
                    <ul className="grid list-disc gap-1 pl-4">
                      {indexing.problems.map((p) => (
                        <li key={p.code}>
                          {t.has(`indexing.problems.${p.code}`)
                            ? t(`indexing.problems.${p.code}`, {
                                status: p.status ?? "",
                                url: p.url ?? "",
                              })
                            : p.code}
                        </li>
                      ))}
                    </ul>
                    <p className="text-muted text-xs">
                      {t("indexing.problemNote", { date: date(indexing.checkedAt) })}
                    </p>
                    <IndexCheckButton siteId={site.id} articleId={article.id} />
                  </>
                ) : indexing.state === "pending" ? (
                  <p className="text-muted">{t("indexing.pending")}</p>
                ) : (
                  <>
                    <p className="text-muted">{t("indexing.none")}</p>
                    <IndexCheckButton siteId={site.id} articleId={article.id} first />
                  </>
                )}
              </div>
            ) : null}
            <div className="grid gap-0.5">
              <p className="text-muted truncate text-xs">{snippetUrl}</p>
              <p className="line-clamp-2 text-base leading-snug text-[#1a0dab]">{snippetTitle}</p>
              {shown.metaDescription ? (
                <p className="text-muted text-small line-clamp-3">{shown.metaDescription}</p>
              ) : null}
            </div>
            <p className="text-muted text-xs">{t("rail.googleNote")}</p>
          </Panel>
        </aside>
      </div>
      {/* Room under the article for the phone's decision bar. */}
      {decisionBar ? <div aria-hidden="true" className="h-28 sm:hidden" /> : null}
    </>
  );
}
