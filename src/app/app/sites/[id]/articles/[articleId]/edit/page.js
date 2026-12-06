import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { Notice, PageSkeleton, Panel, Pill, ui } from "@/components/ui.js";
import { ArticleEditor, RestoreVersion } from "@/components/app/article-editor.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getEditor, versionAuthor } from "@/lib/articles/editor.js";
import { lintMessages } from "@/lib/articles/lint-messages.js";
import { renderMarkdown } from "@/lib/articles/markdown.js";

export default async function EditPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-6xl content-start gap-4">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Edit params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

const UUID = /^[0-9a-f-]{36}$/;

async function Edit({ params, searchParams }) {
  const { id, articleId } = await params;
  const { v } = await searchParams;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site || !UUID.test(articleId)) notFound();
  const data = await getEditor(site.id, articleId, {
    versionId: typeof v === "string" && UUID.test(v) ? v : null,
  });
  if (!data) notFound();
  const t = await getTranslations("Editor");
  const ta = await getTranslations("Articles");
  const format = await getFormatter();
  const { article, version, image, options } = data;
  const reviewHref = `/app/sites/${site.id}/articles/${article.id}`;
  const editHref = `${reviewHref}/edit`;
  const when = (d) =>
    format.dateTime(d, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: site.timezone,
    });
  const author = options.authors.find((a) => a.id === version.authorWpUserId);

  const versionsPanel = (
    <Panel title={t("versions.title")}>
      <ol className="grid gap-1.5 text-sm">
        {data.versions.map((row) => {
          const isCurrent = row.id === article.currentVersionId;
          const isShown = row.id === version.id;
          return (
            <li key={row.id} className="flex items-baseline justify-between gap-2">
              <span className={isShown ? "font-semibold" : ""}>
                {t("versions.item", { no: row.versionNo })}
                <span className="text-muted">
                  {" · "}
                  {t(`versions.by.${versionAuthor(row.origin)}`)} · {when(row.createdAt)}
                </span>
                {row.gateStatus === "blocked" ? (
                  <span className="text-bad text-xs"> · {t("versions.blocked")}</span>
                ) : null}
              </span>
              {isCurrent ? (
                <span className="text-muted shrink-0 text-xs">{t("versions.current")}</span>
              ) : isShown ? null : (
                <Link href={`${editHref}?v=${row.id}`} className={`${ui.link} shrink-0 text-xs`}>
                  {t("versions.open")}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </Panel>
  );

  const imagePanel = (
    <Panel title={t("image.title")}>
      {image ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- private, auth-checked file */}
          <img
            src={`/app/sites/${site.id}/media/${image.id}`}
            alt={image.altText ?? ""}
            width={image.width ?? undefined}
            height={image.height ?? undefined}
            className="aspect-[1.91/1] w-full rounded-md object-cover"
          />
          <p className="text-muted text-xs">
            {image.altText ? t("image.alt", { alt: image.altText }) : t("image.noAlt")}
          </p>
        </>
      ) : (
        <p className="text-muted text-sm">{t("image.none")}</p>
      )}
      <p className="text-muted text-xs">{t("image.changeSoon")}</p>
    </Panel>
  );

  const header = (
    <header className="grid gap-3">
      <Link href={reviewHref} className={`${ui.link} text-muted`}>
        <ChevronLeft className="size-4" aria-hidden="true" />
        {t("back")}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="page-title">{t("title")}</h1>
        <Pill tone="neutral">{t("versions.item", { no: version.versionNo })}</Pill>
      </div>
    </header>
  );

  // An older version: read-only, with "Przywróć jako nową wersję".
  if (!data.current) {
    const html =
      version.bodyFormat === "markdown" ? renderMarkdown(version.bodyMarkdown) : version.bodyHtml;
    const faq = Array.isArray(version.faq) ? version.faq.filter((q) => q?.question) : [];
    return (
      <>
        {header}
        <div className="bg-warn-soft grid gap-2 rounded-md px-4 py-3 text-sm" role="status">
          <p className="text-ink">
            {t("versions.viewing", { no: version.versionNo, date: when(version.createdAt) })}
          </p>
          <Link href={editHref} className={`${ui.link} text-xs`}>
            {t("versions.backToCurrent")}
          </Link>
        </div>
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_21rem]">
          <article className={`${ui.panel} grid gap-5 p-5 sm:p-8`}>
            <h2 className="text-ink text-2xl leading-tight font-semibold">{version.title}</h2>
            <div className="article-body" dangerouslySetInnerHTML={{ __html: html ?? "" }} />
            {faq.length ? (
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
            ) : null}
          </article>
          <aside className="grid gap-4">
            {data.canEdit ? (
              <Panel>
                <RestoreVersion
                  siteId={site.id}
                  articleId={article.id}
                  baseVersionId={article.currentVersionId}
                  versionId={version.id}
                />
              </Panel>
            ) : null}
            {versionsPanel}
          </aside>
        </div>
      </>
    );
  }

  const editable = data.editable;
  return (
    <>
      {header}
      {editable ? null : (
        <Notice tone="warn">
          {t("readOnly", {
            status: ta.has(`state.${article.status}`)
              ? ta(`state.${article.status}`)
              : article.status,
          })}
        </Notice>
      )}
      <ArticleEditor
        key={article.id}
        siteId={site.id}
        articleId={article.id}
        siteUrl={site.url}
        status={article.status}
        editable={editable}
        version={{
          id: version.id,
          title: version.title,
          slug: version.slug,
          metaTitle: version.metaTitle,
          metaDescription: version.metaDescription,
          excerpt: version.excerpt,
          bodyFormat: version.bodyFormat,
          bodyMarkdown: version.bodyFormat === "markdown" ? version.bodyMarkdown : null,
          faq: version.faq,
          categoryWpTermId: version.categoryWpTermId,
          newCategoryName: version.newCategoryName,
          tagWpTermIds: version.tagWpTermIds,
          newTagNames: version.newTagNames,
          authorWpUserId: version.authorWpUserId,
        }}
        lockedHtml={version.bodyFormat === "markdown" ? null : version.bodyHtml}
        lint={data.lint ? lintMessages(data.lint) : null}
        options={options}
        authorName={author?.name ?? null}
        reviewHref={reviewHref}
        rail={
          <>
            {imagePanel}
            {versionsPanel}
          </>
        }
      />
    </>
  );
}
