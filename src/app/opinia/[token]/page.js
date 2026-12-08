// Review link (D108, D124): the article as the customer sees it in review
// (verses filled, credit line, image, FAQ), always the current version.
// The recipient leaves comments and, with "Może akceptować", approves.
// Public: the token is the key. A link that was stopped, replaced by a new
// one, expired (14 days) or whose article is published only says so.
import { Suspense } from "react";
import { connection } from "next/server";
import { headers } from "next/headers";
import { getFormatter, getTranslations } from "next-intl/server";
import { Card, Notice, PageSkeleton, Panel, Pill } from "@/components/ui.js";
import { ApproveForm, CommentForm, RefuseForm } from "@/components/review-link/public-forms.js";
import { findReviewLink, markViewed } from "@/lib/review-links.js";
import { getReview } from "@/lib/articles/review.js";
import { renderMarkdown } from "@/lib/articles/markdown.js";
import { previewHtml } from "@/lib/articles/wp-html.js";
import { siteLabel } from "@/lib/notify/send.js";
import { clientIp, hit, REVIEW_PAGE_LIMIT } from "@/lib/rate-limit.js";
import { toPublicUrl } from "@/lib/site-address.js";

export default async function ReviewLinkPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <ReviewLinkView params={params} />
    </Suspense>
  );
}

async function ReviewLinkView({ params }) {
  await connection(); // the link's state is read per request, never prerendered
  const { token } = await params;
  const t = await getTranslations("ReviewLink");
  const format = await getFormatter();
  if (!hit(`review-page:${clientIp(await headers())}`, REVIEW_PAGE_LIMIT)) {
    return (
      <Card title={t("tooFastTitle")}>
        <p>{t("tooFast")}</p>
      </Card>
    );
  }
  const found = await findReviewLink(token);
  if (!found || found.state === "revoked" || found.state === "off") {
    return (
      <Card title={t("invalidTitle")}>
        <p>{t("invalid")}</p>
      </Card>
    );
  }
  if (found.state === "expired") {
    return (
      <Card title={t("expiredTitle")}>
        <p>{t("expired")}</p>
      </Card>
    );
  }
  if (found.state === "closed") {
    const live = ["publishing", "published"].includes(found.article.status);
    return (
      <Card title={live ? t("publishedTitle") : t("closedTitle")}>
        <p>{live ? t("published") : t("closed")}</p>
        {live && /^https?:\/\//i.test(found.article.wpPermalink ?? "") ? (
          <a
            href={toPublicUrl(found.site, found.article.wpPermalink)}
            rel="noreferrer"
            className="text-accent-hover"
          >
            {t("viewPost")}
          </a>
        ) : null}
      </Card>
    );
  }

  const { link, site } = found;
  const data = await getReview(site.id, found.article.id);
  const version = data?.version;
  if (!version) {
    return (
      <Card title={t("closedTitle")}>
        <p>{t("closed")}</p>
      </Card>
    );
  }
  await markViewed(link.id);
  const { article, image, author } = data;
  const date = (d) =>
    format.dateTime(d, { day: "numeric", month: "long", year: "numeric", timeZone: site.timezone });
  const html =
    version.bodyFormat === "markdown"
      ? renderMarkdown(version.bodyMarkdown, {
          verses: data.verses,
          translation: data.translation,
        })
      : previewHtml(version.bodyHtml);
  const faq = Array.isArray(version.faq) ? version.faq.filter((q) => q?.question && q?.answer) : [];
  // D145: an author whose consent is needed approves even a text the
  // customer approved earlier; until then it isn't "approved" for them.
  const approved = article.status === "approved" && !found.consentPending;
  const revising = article.status === "revising";
  const canApproveNow =
    found.canApprove && !(found.consentPending ? data.textBlock : data.approvalBlock);

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="grid min-w-0 gap-4">
        <header className="grid gap-1">
          <p className="text-muted text-sm">{t("site", { site: siteLabel(site) })}</p>
          <h1 className="page-title">{t("title", { name: link.name })}</h1>
          <p className="text-muted text-sm">{t("lead", { date: date(link.expiresAt) })}</p>
        </header>
        {revising ? <Notice>{t("revising")}</Notice> : null}
        {approved ? (
          <Notice tone="ok">{found.approvedHere ? t("approvedByYou") : t("approved")}</Notice>
        ) : null}

        <article className="border-line bg-surface grid gap-5 rounded-lg border p-5 sm:p-8">
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element -- token-checked file
            <img
              src={`/opinia/${token}/obraz`}
              alt={image.altText ?? ""}
              width={image.width ?? undefined}
              height={image.height ?? undefined}
              className="aspect-[1.91/1] w-full rounded-md object-cover"
            />
          ) : null}
          <div className="grid gap-2">
            <h2 className="text-ink text-2xl leading-tight font-semibold sm:text-[1.75rem]">
              {version.title}
            </h2>
            {author ? (
              <p className="text-muted text-sm">
                {t("byAuthor", { name: author.name })}
                {author.roleText ? ` · ${author.roleText}` : ""}
              </p>
            ) : null}
          </div>
          <div className="article-body" dangerouslySetInnerHTML={{ __html: html }} />
          {data.credit ? <p className="text-muted text-xs">{data.credit}</p> : null}
          {faq.length ? (
            <section className="grid gap-3">
              <h3 className="text-lg font-semibold">{t("faqTitle")}</h3>
              <dl className="grid gap-3">
                {faq.map((q) => (
                  <div key={q.question} className="grid gap-1">
                    <dt className="font-medium">{q.question}</dt>
                    <dd
                      className="article-body text-muted"
                      dangerouslySetInnerHTML={{
                        __html: renderMarkdown(q.answer, {
                          verses: data.verses,
                          translation: data.translation,
                        }),
                      }}
                    />
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
          {image?.pixabayPageUrl ? <p className="text-muted text-xs">{t("imageCredit")}</p> : null}
        </article>
      </div>

      <aside className="grid gap-4 lg:sticky lg:top-6">
        {found.canApprove && !approved ? (
          <Panel title={t("approve.title")}>
            {canApproveNow ? (
              <>
                {found.refusedHere ? <Notice tone="warn">{t("refuse.done")}</Notice> : null}
                <p className="text-muted text-sm">
                  {found.consentPending ? t("approve.consentText") : t("approve.text")}
                </p>
                <ApproveForm token={token} versionId={version.id} />
                {found.consentPending && !found.refusedHere ? (
                  <RefuseForm token={token} versionId={version.id} />
                ) : null}
              </>
            ) : (
              <p className="text-muted text-sm">
                {t(`approve.blocked.${found.consentPending ? data.textBlock : data.approvalBlock}`)}
              </p>
            )}
          </Panel>
        ) : null}

        <Panel title={t("comment.title")}>
          <p className="text-muted text-sm">{t("comment.text")}</p>
          <CommentForm token={token} versionId={version.id} />
        </Panel>

        {found.comments.length ? (
          <Panel title={t("yours.title")}>
            <ul className="grid gap-3">
              {found.comments
                .slice()
                .reverse()
                .map((c) => (
                  <li key={c.id} className="grid gap-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted text-xs">
                        {format.dateTime(c.createdAt, {
                          day: "numeric",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: site.timezone,
                        })}
                      </span>
                      {c.refusal ? <Pill tone="warn">{t("yours.refusal")}</Pill> : null}
                      <Pill tone={c.handledKind ? "ok" : "neutral"}>
                        {t(`yours.state.${c.handledKind ?? "waiting"}`)}
                      </Pill>
                    </div>
                    <p className="text-sm whitespace-pre-line">{c.body}</p>
                  </li>
                ))}
            </ul>
          </Panel>
        ) : null}
      </aside>
    </div>
  );
}
