import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  KdBadge,
  kdBand,
  PageHeader,
  PageSkeleton,
  StateTag,
  ProgressSteps,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getShellData } from "@/lib/shell.js";
import { listSiteArticles } from "@/lib/articles/review.js";
import { PREP_STEPS, prepStep, TABS, WORKING } from "@/lib/articles/status.js";

export default async function ArticlesPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Articles params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Articles({ params, searchParams }) {
  const { id } = await params;
  const { tab: tabParam } = await searchParams;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Articles");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  const [lists, shell] = await Promise.all([listSiteArticles(site.id), getShellData()]);
  const usage = shell.sites.find((s) => s.id === site.id)?.usage;
  // Default tab: what waits for the customer, else what we are working on.
  const tab = TABS.includes(tabParam)
    ? tabParam
    : (TABS.find((k) => lists[k].length && k !== "published") ?? "review");
  const rows = lists[tab];
  const working = [...lists.preparing, ...lists.scheduled].some((r) => WORKING.includes(r.status));
  const date = (d) =>
    format.dateTime(d, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: site.timezone,
    });
  const href = (path) => `/app/sites/${site.id}${path}`;

  function State({ r }) {
    if (r.status === "in_review") {
      return r.tkCount ? (
        <StateTag status="check">{t("state.tk", { count: r.tkCount })}</StateTag>
      ) : (
        <StateTag status="ok">{t("state.allPassed")}</StateTag>
      );
    }
    if (r.status === "researching" || r.status === "writing") {
      return (
        <ProgressSteps
          className="min-w-44"
          steps={PREP_STEPS.map((s) => t(`steps.${s}`))}
          current={prepStep(r.status, r.hasVersion)}
          note={
            r.instant
              ? t(r.instant === "first" ? "readyFirst" : "readyInstant")
              : r.readyBy
                ? t("readyBy", { date: date(r.readyBy) })
                : null
          }
        />
      );
    }
    // A failed article that is gone for good (D130): say what happens to
    // its date; amber only when the customer can fill it.
    if (r.ended === "needsTopic") {
      return (
        <div className="grid justify-items-start gap-1">
          <StateTag status="check">{t("state.needsTopic")}</StateTag>
          <Link
            href={href("/calendar")}
            className="text-accent-hover pl-3.5 text-xs underline-offset-2 hover:underline"
          >
            {t("state.needsTopicLink")}
          </Link>
        </div>
      );
    }
    if (r.ended) return <StateTag status="empty">{t(`state.ended.${r.ended}`)}</StateTag>;
    const map = {
      revising: ["progress", "revising"],
      needs_review: ["progress", "needsReview"],
      failed: ["empty", "failed"],
      rejected_duplicate: ["empty", "failed"],
      approved: ["ok", "approved"],
      publishing: ["progress", "publishing"],
      published: ["ok", "published"],
      unpublished: ["empty", "unpublished"],
    };
    const [tone, key] = r.delayed
      ? ["progress", "delayed"]
      : (map[r.status] ?? ["empty", "failed"]);
    const pill = <StateTag status={tone}>{t(`state.${key}`)}</StateTag>;
    // Indexing check (D10) under a live article.
    const idx = r.indexing && r.indexing !== "none" ? r.indexing : null;
    if (!idx) return pill;
    const color = { ok: "text-ok", problem: "text-bad", pending: "text-muted" }[idx];
    return (
      <div className="grid justify-items-start gap-1">
        {pill}
        <span className={`${color} pl-3.5 text-xs`}>{t(`indexing.${idx}`)}</span>
      </div>
    );
  }

  return (
    <>
      <LiveRefresh active={working} everyMs={30_000} />
      <PageHeader
        title={t("title")}
        sub={usage ? t("sub", { used: usage.revisions, allowed: usage.revisionsAllowed }) : null}
        actions={
          <Link href={href("/calendar")} className={ui.secondary}>
            {t("addTopic")}
          </Link>
        }
      />
      <nav className="border-line flex gap-1 overflow-x-auto border-b" aria-label={t("title")}>
        {TABS.map((k) => (
          <Link
            key={k}
            href={href(`/articles?tab=${k}`)}
            aria-current={k === tab ? "page" : undefined}
            className={`-mb-px border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap ${
              k === tab
                ? "border-accent text-ink font-semibold"
                : "text-muted hover:text-ink border-transparent font-medium"
            }`}
          >
            {t(`tabs.${k}`)}
            <span className="text-muted ml-1.5 text-xs tabular-nums">{lists[k].length}</span>
          </Link>
        ))}
      </nav>
      {rows.length === 0 ? (
        <p className="text-muted">{t(`empty.${tab}`)}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={`${ui.th} w-[38%]`}>{t("col.article")}</th>
                <th className={ui.th}>{t("col.keyword")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("col.volume")}</th>
                <th className={ui.th}>{t("col.kd")}</th>
                <th className={ui.th}>{t("col.state")}</th>
                <th className={ui.th}>{t("col.publish")}</th>
                <th className={ui.th}>
                  <span className="sr-only">{t("open")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={ui.td}>
                    <Link
                      href={href(`/articles/${r.id}`)}
                      className="hover:text-accent-hover font-semibold"
                    >
                      {r.title}
                    </Link>
                    {r.authorName || r.wordCount ? (
                      <div className="text-muted text-xs">
                        {[r.authorName, r.wordCount ? t("words", { count: r.wordCount }) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    ) : null}
                  </td>
                  <td className={ui.td}>{r.keyword ?? "—"}</td>
                  <td className={`${ui.td} ${ui.num}`}>
                    {r.volume != null ? format.number(r.volume) : "—"}
                  </td>
                  <td className={ui.td}>
                    <KdBadge
                      value={r.difficulty}
                      label={kdBand(r.difficulty) ? tk(`kdBand.${kdBand(r.difficulty)}`) : null}
                    />
                  </td>
                  <td className={ui.td}>
                    <State r={r} />
                  </td>
                  <td className={`${ui.td} whitespace-nowrap`}>
                    {date(r.publishAt)}
                    {r.status === "in_review" && r.autoPublishAt ? (
                      <div className="text-muted max-w-56 text-xs whitespace-normal">
                        {t("autoPublish", { date: date(r.autoPublishAt) })}
                      </div>
                    ) : null}
                  </td>
                  <td className={`${ui.td} text-right`}>
                    {r.status === "published" && r.permalink ? (
                      <a href={r.permalink} target="_blank" rel="noreferrer" className={ui.small}>
                        {t("onSite")}
                      </a>
                    ) : r.status === "in_review" ? (
                      <Link href={href(`/articles/${r.id}`)} className={ui.primary}>
                        {t("open")}
                      </Link>
                    ) : (
                      <Link href={href(`/articles/${r.id}`)} className={ui.small}>
                        {t("view")}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
