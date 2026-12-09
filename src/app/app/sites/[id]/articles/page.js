import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  ButtonLink,
  Dash,
  EmptyState,
  KdBadge,
  kdBand,
  PageHeader,
  PageSkeleton,
  StateTag,
  ProgressSteps,
  TabNav,
  TextLink,
  ui,
} from "@/components/ui.js";
import { Download } from "lucide-react";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { AddTopicPanel } from "@/components/app/calendar-forms.js";
import { minCustomerDate } from "@/lib/planning/schedule.js";
import { WithInfo } from "@/components/app/info-tip.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getShellData } from "@/lib/shell.js";
import { listSiteArticles } from "@/lib/articles/review.js";
import { firstWaiting } from "@/lib/waiting.js";
import { PREP_STEPS, prepStep, TABS, WORKING } from "@/lib/articles/status.js";
import { ADOPT_PLUGIN_VERSION, adoptSupported, wordpressPosts } from "@/lib/articles/adopt.js";
import { AdoptButton } from "@/components/app/adopt-forms.js";
import { StatsTab } from "@/components/app/ga-stats.js";
import { gaState } from "@/lib/google/ga-results.js";
import { NotPublishingNotice, sitePublishes } from "@/components/app/connection-notice.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("articles");

const sameMinute = (a, b) =>
  a && b && Math.floor(new Date(a).getTime() / 60000) === Math.floor(new Date(b).getTime() / 60000);

export default async function ArticlesPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-6">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Articles params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Articles({ params, searchParams }) {
  const { id } = await params;
  const { tab: tabParam } = await searchParams;
  const { user, scope } = await requireCustomer();
  const isAdmin = user.role === "admin";
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Articles");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  // D158: posts written outside the app, once WordPress was connected.
  const showWp = Boolean(site.homeUrlKey);
  const [lists, shell, wpList, ga] = await Promise.all([
    listSiteArticles(site.id, { withEnded: isAdmin }),
    getShellData(),
    showWp ? wordpressPosts(site) : [],
    gaState(site),
  ]);
  // D176: the GA4 ranking, once GA4 is being connected (Pro); no tab otherwise.
  const showStats = ["ready", "syncing", "setup"].includes(ga.state);
  const shellSite = shell.sites.find((s) => s.id === site.id);
  const usage = shellSite?.usage;
  // No article yet because topics wait for approval (J.1): say so, not "nothing waits".
  const topicsFirst =
    shellSite?.waiting?.topics && !shellSite.waiting.articles
      ? firstWaiting(shellSite.waiting)
      : null;
  // Default tab: what waits for the customer, else what we are working on.
  const tab =
    TABS.includes(tabParam) ||
    (showWp && tabParam === "wordpress") ||
    (showStats && tabParam === "stats")
      ? tabParam
      : (TABS.find((k) => lists[k].length && k !== "published") ?? "review");
  const rows = tab === "wordpress" || tab === "stats" ? [] : lists[tab];
  const publishes = sitePublishes(site);
  // D154: articles wait to go live on a site that can't take them.
  const blocked =
    !publishes &&
    [...lists.review, ...lists.scheduled].some((r) => ["in_review", "approved"].includes(r.status));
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
          className="min-w-40"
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
          <span className="text-muted pl-3.5 text-xs">{t("state.adminOnly")}</span>
        </div>
      );
    }
    if (r.ended) {
      // Only admins get here (J.1): the customer sees the topic in Kalendarz.
      return (
        <div className="grid justify-items-start gap-1">
          <StateTag status="empty">{t(`state.ended.${r.ended}`)}</StateTag>
          <span className="text-muted pl-3.5 text-xs">{t("state.adminOnly")}</span>
        </div>
      );
    }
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
          <>
            {/* All tabs in one file (J.7, D151); outline, like every header extra. */}
            {TABS.some((k) => lists[k].length) ? (
              <a
                href={href("/articles/export")}
                download
                className={ui.secondary}
                aria-label={t("exportLabel")}
              >
                <Download className="size-4" aria-hidden="true" />
                {t("export")}
              </a>
            ) : null}
            {/* The same side panel as in Kalendarz (F21), not a trip there. */}
            {site.activeBriefVersionId ? (
              <AddTopicPanel siteId={site.id} minDate={minCustomerDate(site)} />
            ) : null}
          </>
        }
      />
      {blocked ? <NotPublishingNotice site={site} /> : null}
      <TabNav
        label={t("title")}
        current={tab}
        items={[
          ...TABS.map((k) => ({
            key: k,
            href: href(`/articles?tab=${k}`),
            label: t(`tabs.${k}`),
            count: lists[k].length,
            attention: k === "review",
          })),
          ...(showWp
            ? [
                {
                  key: "wordpress",
                  href: href("/articles?tab=wordpress"),
                  label: t("tabs.wordpress"),
                  count: wpList.length,
                },
              ]
            : []),
          ...(showStats
            ? [{ key: "stats", href: href("/articles?tab=stats"), label: t("tabs.stats") }]
            : []),
        ]}
      />
      {tab === "stats" ? (
        <StatsTab site={site} />
      ) : tab === "wordpress" ? (
        <WordpressTab site={site} posts={wpList} />
      ) : rows.length === 0 ? (
        topicsFirst && (tab === "review" || tab === "preparing") ? (
          <EmptyState
            action={
              <ButtonLink href={href(topicsFirst.path)} variant="primary">
                {t("empty.topicsAction", { count: topicsFirst.count })}
              </ButtonLink>
            }
          >
            {t("empty.topicsFirst", { count: topicsFirst.count })}
          </EmptyState>
        ) : (
          <EmptyState>{t(`empty.${tab}`)}</EmptyState>
        )
      ) : (
        <div className="overflow-x-auto">
          <table className={`${ui.table} table-stack min-w-[48rem]`}>
            <thead>
              <tr>
                <th className={ui.th}>{t("col.article")}</th>
                <th className={ui.th}>{t("col.keyword")}</th>
                {/* Wraps after the slash (J.7): the column holds short numbers,
                    so the phrase column gets the room. */}
                <th className={`${ui.th} ${ui.num} whitespace-normal!`}>
                  <WithInfo
                    text={<span>{t("col.volume").replace("/", "/\u200B")}</span>}
                    label={tk("info.label", { column: t("col.volume") })}
                  >
                    {tk("info.volume")}
                  </WithInfo>
                </th>
                <th className={ui.th}>
                  <WithInfo text={t("col.kd")} label={tk("info.label", { column: t("col.kd") })}>
                    {tk("info.kd")}
                  </WithInfo>
                </th>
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
                  <td className={`${ui.td} min-w-[11rem]`} data-cell="main">
                    <div className="grid gap-1">
                      <Link
                        href={href(`/articles/${r.id}`)}
                        className="hover:text-accent-hover font-medium underline-offset-4 hover:underline"
                      >
                        {r.title}
                      </Link>
                      {r.authorName || r.wordCount ? (
                        <p className="text-muted text-small">
                          {[r.authorName, r.wordCount ? t("words", { count: r.wordCount }) : null]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>
                  </td>
                  {/* Target phrase as its own column (J.7, F33): an SEO
                      reader scans it, so it isn't a muted line any more. */}
                  <td
                    className={`${ui.td} max-w-[12rem] min-w-[9rem]`}
                    data-label={t("col.keyword")}
                  >
                    {r.keyword ?? <Dash />}
                  </td>
                  <td className={`${ui.td} ${ui.num}`} data-label={t("col.volume")}>
                    {r.volume != null ? (
                      format.number(r.volume, { useGrouping: "always" })
                    ) : (
                      <Dash />
                    )}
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
                  <td className={`${ui.td} whitespace-nowrap max-sm:basis-full`}>
                    <span className="inline-block first-letter:uppercase">{date(r.publishAt)}</span>
                    {!publishes && ["in_review", "approved"].includes(r.status) ? (
                      // D154: no promise while WordPress isn't connected.
                      <div className="text-warn max-w-56 text-xs whitespace-normal">
                        {t("notPublishing")}
                      </div>
                    ) : r.status === "in_review" && r.autoPublishAt ? (
                      <div className="text-muted max-w-56 text-xs whitespace-normal">
                        {/* The date is right above: say it again only if it differs. */}
                        {sameMinute(r.autoPublishAt, r.publishAt)
                          ? t("autoPublishSame")
                          : t("autoPublish", { date: date(r.autoPublishAt) })}
                      </div>
                    ) : null}
                  </td>
                  <td className={`${ui.td} text-right`} data-cell="actions">
                    {r.status === "published" && r.permalink ? (
                      <a href={r.permalink} target="_blank" rel="noreferrer" className={ui.small}>
                        {t("onSite")}
                      </a>
                    ) : r.status === "in_review" ? (
                      // Outline like every row action (J.3); the filled
                      // button lives in the header ("Przejrzyj artykuły").
                      <Link href={href(`/articles/${r.id}`)} className={ui.small}>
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

/** D158: the site's published posts the app didn't write, to take over and edit. */
async function WordpressTab({ site, posts }) {
  const t = await getTranslations("Articles.wordpress");
  const format = await getFormatter();
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const supported = adoptSupported(site);
  const day = (d) =>
    d ? format.dateTime(d, { day: "numeric", month: "short", year: "numeric" }) : "—";
  return (
    <div className="grid gap-4">
      <p className="text-muted max-w-3xl text-sm">{t("lead")}</p>
      {connected && !supported ? (
        <p className="text-warn text-sm" role="status">
          {t("pluginOld", { version: ADOPT_PLUGIN_VERSION, current: site.pluginVersion ?? "?" })}{" "}
          <TextLink href={`/app/sites/${site.id}/connections/wordpress`}>
            {t("pluginOldLink")}
          </TextLink>
        </p>
      ) : null}
      {posts.length === 0 ? (
        <EmptyState>{t("empty")}</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${ui.table} table-stack min-w-[40rem]`}>
            <thead>
              <tr>
                <th className={ui.th}>{t("col.title")}</th>
                <th className={ui.th}>{t("col.modified")}</th>
                <th className={ui.th}>
                  <span className="sr-only">{t("col.actions")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {posts.map((p) => (
                <tr key={p.wpPostId}>
                  <td className={ui.td}>
                    <div className="grid gap-0.5">
                      <span className="font-medium">{p.title || p.slug || t("untitled")}</span>
                      {p.url ? (
                        <a
                          href={p.url}
                          target="_blank"
                          rel="noopener"
                          className="text-muted text-xs break-all hover:underline"
                        >
                          {p.url}
                        </a>
                      ) : null}
                    </div>
                  </td>
                  <td className={`${ui.td} whitespace-nowrap`} data-label={t("col.modified")}>
                    {day(p.modifiedGmt)}
                  </td>
                  <td className={`${ui.td} text-right`}>
                    {p.state === "adopted" ? (
                      <Link
                        href={`/app/sites/${site.id}/articles/${p.articleId}/edit`}
                        className={ui.small}
                      >
                        {t("edit")}
                      </Link>
                    ) : connected && supported ? (
                      <AdoptButton
                        siteId={site.id}
                        wpPostId={p.wpPostId}
                        waiting={p.state === "adopting"}
                        failed={p.state === "failed" ? p.error || "generic" : null}
                        title={p.title || p.slug || ""}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
