import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { KdBadge, kdBand, PageSkeleton, Panel, Pill, WorkProgress, ui } from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { ApproveControls, TkItem } from "@/components/app/review-actions.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getShellData } from "@/lib/shell.js";
import { getReview } from "@/lib/articles/review.js";
import { renderMarkdown } from "@/lib/articles/markdown.js";
import { PREP_STEPS, prepStep, WORKING } from "@/lib/articles/status.js";

export default async function ReviewPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-6xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Review params={params} />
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

async function Review({ params }) {
  const { id, articleId } = await params;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site || !/^[0-9a-f-]{36}$/.test(articleId)) notFound();
  const data = await getReview(site.id, articleId);
  if (!data) notFound();
  const t = await getTranslations("Review");
  const ta = await getTranslations("Articles");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  const shell = await getShellData();
  const usage = shell.sites.find((s) => s.id === site.id)?.usage;
  const { article, version, checks, image, author } = data;
  const job = article.job ?? {};
  const listHref = `/app/sites/${site.id}/articles`;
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
    <Link href={listHref} className={`${ui.link} text-muted`}>
      <ChevronLeft className="size-4" aria-hidden="true" />
      {t("back")}
    </Link>
  );

  // Not ready for the customer yet (or it never will be): no text shown.
  if (!version || ["researching", "writing", "needs_review"].includes(article.status)) {
    const failed = ["failed", "rejected_duplicate"].includes(article.status);
    return (
      <>
        <LiveRefresh active={WORKING.includes(article.status)} everyMs={30_000} />
        {back}
        <h1 className="page-title">
          {job.suggested_title ?? data.item.customerTitle ?? data.item.primaryKeyword}
        </h1>
        {failed ? (
          <Panel title={t("failedTitle")}>
            <p className="text-muted text-sm">{t("failedText")}</p>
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

  const markdown = version.bodyFormat === "markdown";
  const html = markdown ? renderMarkdown(version.bodyMarkdown) : version.bodyHtml;
  const faq = Array.isArray(version.faq) ? version.faq.filter((q) => q?.question && q?.answer) : [];
  const [tone, pillKey] = STATE_PILL[article.status] ?? ["neutral", "state.failed"];
  const revisionsLeft = usage ? Math.max(0, usage.revisionsAllowed - usage.revisions) : 0;
  const nextHref = data.nextInQueue[0] ? `${listHref}/${data.nextInQueue[0]}` : null;
  const tkHint = (note) =>
    data.tkNotes.find((f) => f?.note && note && f.note.toLowerCase().includes(note.toLowerCase()))
      ?.field_or_section ?? null;
  const editable = article.status === "in_review" || article.status === "approved";
  const snippetTitle = version.metaTitle || version.title;
  const snippetUrl = `${site.url.replace(/\/+$/, "")}/${version.slug ?? ""}`;

  return (
    <>
      <header className="grid gap-3">
        {back}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Pill tone={tone}>{ta(pillKey)}</Pill>
            <span className="text-muted text-xs">{date(article.publishAt)}</span>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <button type="button" className={ui.secondary} disabled title={t("editSoon")}>
              {t("edit")}
            </button>
            <button type="button" className={ui.secondary} disabled title={t("reviseSoon")}>
              {t("revise", { left: revisionsLeft, allowed: usage?.revisionsAllowed ?? 0 })}
            </button>
            <ApproveControls
              siteId={site.id}
              articleId={article.id}
              versionId={version.id}
              status={article.status}
              block={data.approvalBlock}
              nextHref={nextHref}
              listHref={listHref}
              nextPublish={null}
            />
          </div>
        </div>
      </header>

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <article className={`${ui.panel} grid gap-5 p-5 sm:p-8`}>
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
              {t("noImage")}
            </p>
          )}
          <div className="grid gap-2">
            <h1 className="text-ink text-2xl leading-tight font-semibold sm:text-[1.75rem]">
              {version.title}
            </h1>
            {author ? (
              <p className="text-muted text-sm">
                {t("byAuthor", { name: author.name })}
                {author.roleText ? ` · ${author.roleText}` : ""}
              </p>
            ) : null}
          </div>
          <div className="article-body" dangerouslySetInnerHTML={{ __html: html }} />
          {faq.length ? (
            <section className="grid gap-3">
              <h2 className="text-lg font-semibold">{t("faqTitle")}</h2>
              <dl className="grid gap-3">
                {faq.map((q) => (
                  <div key={q.question} className="grid gap-1">
                    <dt className="font-medium">{q.question}</dt>
                    <dd
                      className="article-body text-muted"
                      dangerouslySetInnerHTML={{ __html: renderMarkdown(q.answer) }}
                    />
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          {image?.pixabayPageUrl ? <p className="text-muted text-xs">{t("imageCredit")}</p> : null}
        </article>

        <aside className="grid gap-4">
          {data.tk.length ? (
            <Panel title={t("rail.quality")} className="border-warn/40">
              <p className="text-warn text-sm">{t("rail.tkIntro", { count: data.tk.length })}</p>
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
            <p className="text-muted text-xs">
              {article.status === "approved"
                ? t("rail.approvedAt", { date: date(article.publishAt) })
                : article.requiresManualApproval || !article.approvalDueAt
                  ? t("rail.manual")
                  : t("rail.auto", { date: date(article.approvalDueAt) })}
            </p>
          </Panel>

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
          </Panel>

          <Panel title={data.tk.length ? t("rail.passed") : t("rail.quality")}>
            <ul className="grid gap-1.5 text-sm">
              {checks.lint?.ok || version.origin === "customer_edit" ? (
                <li className="text-ok">✓ {t("rail.passedLint")}</li>
              ) : null}
              {checks.fact_check?.ok ? (
                <li className="text-ok">✓ {t("rail.passedFacts")}</li>
              ) : null}
              {image?.altText ? <li className="text-ok">✓ {t("rail.passedImage")}</li> : null}
            </ul>
          </Panel>

          <Panel title={t("rail.google")}>
            <div className="grid gap-0.5">
              <p className="text-muted truncate text-xs">{snippetUrl}</p>
              <p className="line-clamp-2 text-base leading-snug text-[#1a0dab]">{snippetTitle}</p>
              {version.metaDescription ? (
                <p className="text-muted line-clamp-3 text-[0.8125rem]">
                  {version.metaDescription}
                </p>
              ) : null}
            </div>
            <p className="text-muted text-xs">{t("rail.googleNote")}</p>
          </Panel>
        </aside>
      </div>
    </>
  );
}
