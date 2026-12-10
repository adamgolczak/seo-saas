// Mapa tematów (ux-plan §3.6, M5 step 6b): every cluster as a folded row
// (F25) with its pillar, all its phrases (volume, difficulty, role), its
// topics and their stage, and the money page they support. Filter: all /
// with gaps. Then the planner's "Frazy dla Twoich stron".
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import {
  Dash,
  EmptyState,
  kdBand,
  KdBadge,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  StateTag,
  TabNav,
  ui,
} from "@/components/ui.js";
import { OpenFromHash } from "@/components/app/open-from-hash.js";
import { HeadTag, WithInfo } from "@/components/app/info-tip.js";
import { isHeadPhrase } from "@/lib/keyword-metrics.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { clusterAnchor, getTopicMap, listMoneyPagePhrases } from "@/lib/planning/topic-map.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("topics");

const FILTERS = ["all", "gaps"];
// Phrases we skip or the customer's pages already cover.
const skipped = (k) => Boolean(k.skipReason || k.coveredByUrl) || k.role === "skip";
// Out of scope: no topics and nothing left to write about (F25).
const outOfScope = (c) => c.id && !c.topics.length && c.keywords.every(skipped);
// No amber here (F4): what waits for the customer is counted in Artykuły
// and Kalendarz, the map only shows where each topic is.
const STATE_TONE = {
  published: "ok",
  approved: "ok",
  review: "progress",
  writing: "progress",
  pending: "progress",
  planned: "progress",
  reserve: "empty",
  unpublished: "bad",
};

export default async function TopicsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Topics params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Topics({ params, searchParams }) {
  const { id } = await params;
  const { filter: raw } = await searchParams;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const filter = FILTERS.includes(raw) ? raw : "all";
  const [map, phrases] = await Promise.all([getTopicMap(site.id), listMoneyPagePhrases(site.id)]);
  const t = await getTranslations("TopicMap");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  const none = <Dash label={tk("noData")} />;
  const num = (v) => (v == null ? none : format.number(v, { useGrouping: "always" }));
  // Inside a sentence (a message argument) the value must be text.
  const numText = (v) => (v == null ? "—" : format.number(v, { useGrouping: "always" }));
  const date = (d) =>
    format.dateTime(d, { day: "numeric", month: "short", timeZone: site.timezone });
  const base = `/app/sites/${site.id}`;
  const counts = { all: map.length, gaps: map.filter((c) => c.gaps > 0).length };
  const shown = filter === "gaps" ? map.filter((c) => c.gaps > 0) : map;
  const pageLabel = (p) => p.title ?? p.url.replace(/^https?:\/\/(www\.)?/, "");
  const inScope = shown.filter((c) => !outOfScope(c));
  const scopeless = shown.filter(outOfScope);
  const rowProps = { base, t, tk, num, numText, none, date, pageLabel };

  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />
      {map.length ? (
        <TabNav
          label={t("filter")}
          current={filter}
          items={FILTERS.map((k) => ({
            key: k,
            href: k === "all" ? `${base}/topics` : `${base}/topics?filter=${k}`,
            label: t(`filters.${k}`),
            count: counts[k],
          }))}
        />
      ) : null}

      {!map.length ? <EmptyState>{t("empty")}</EmptyState> : null}
      {map.length && !shown.length ? <EmptyState>{t("noGaps")}</EmptyState> : null}

      {shown.length ? (
        <ul className="border-line grid border-b">
          {inScope.map((c) => (
            <ClusterRow key={c.id ?? "other"} c={c} {...rowProps} />
          ))}
          {scopeless.length ? (
            <li className="border-line border-t">
              <details className="group/scope">
                <summary className="text-muted hover:bg-ground hover:text-ink flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-md px-2 py-3 text-sm [&::-webkit-details-marker]:hidden">
                  <ChevronRight
                    size={16}
                    aria-hidden="true"
                    className="flex-none transition-transform group-open/scope:rotate-90"
                  />
                  {t("outOfScope", { count: scopeless.length })}
                </summary>
                <ul className="grid pl-7">
                  {scopeless.map((c) => (
                    <ClusterRow key={c.id} c={c} {...rowProps} />
                  ))}
                </ul>
              </details>
            </li>
          ) : null}
        </ul>
      ) : null}
      <OpenFromHash />

      {phrases.length ? (
        <Panel
          title={t("money.title")}
          context={t("money.lead")}
          padded={false}
          className="border-line border-t pt-6"
        >
          <div className="relative overflow-x-auto">
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>{tk("col.keyword")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{seoTh(tk, "volume", "label")}</th>
                  <th className={ui.th}>{t("money.page")}</th>
                </tr>
              </thead>
              <tbody>
                {phrases.map((p) => (
                  <tr key={p.id}>
                    <td className={`${ui.td} min-w-56`}>
                      <span className="font-medium">{p.keyword}</span>
                      {p.note ? <span className="text-muted block text-xs">{p.note}</span> : null}
                    </td>
                    <td className={`${ui.td} ${ui.num}`}>{num(p.searchVolume)}</td>
                    <td className={`${ui.td} max-w-72 truncate`}>
                      <a
                        href={p.moneyPage}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-hover underline-offset-2 hover:underline"
                      >
                        {p.moneyPage.replace(/^https?:\/\/(www\.)?/, "")}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : null}
    </>
  );
}

/**
 * One cluster as a folded row (F25): name, pillar, volume, topic count and
 * gaps in the summary; topics, the money page and the phrases inside.
 * Phrases we skip or the customer's pages already cover fold once more.
 * Opens by itself when the URL names it (links from Przegląd).
 */
function ClusterRow({ c, base, t, tk, num, numText, none, date, pageLabel }) {
  const name = c.name ?? t("other");
  const context = [
    c.pillarKeyword
      ? t("pillar", { keyword: c.pillarKeyword, volume: numText(c.pillarVolume) })
      : null,
    t("total", { volume: numText(c.totalVolume) }),
  ].filter(Boolean);
  const inPlan = c.keywords.filter((k) => !skipped(k));
  const outOfPlan = c.keywords.filter(skipped);
  return (
    <li className="border-line border-t">
      <details id={clusterAnchor(c.id)} className="group scroll-mt-20">
        <summary className="hover:bg-ground flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-md px-2 py-3 [&::-webkit-details-marker]:hidden">
          <ChevronRight
            size={16}
            aria-hidden="true"
            className="text-muted flex-none transition-transform group-open:rotate-90"
          />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="font-medium break-words">{name}</span>
            {c.id ? <span className="text-muted text-small">{context.join(" · ")}</span> : null}
          </span>
          {c.gaps ? <Pill>{t("gaps", { count: c.gaps })}</Pill> : null}
          <span className="text-muted text-small whitespace-nowrap tabular-nums max-sm:hidden">
            {t("topicsCount", { count: c.topics.length })}
          </span>
        </summary>
        <div className="grid gap-4 pt-1 pr-2 pb-6 pl-9">
          {c.moneyPage ? (
            <p className="text-sm">
              {t("moneyPage")}{" "}
              <a
                href={c.moneyPage.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent-hover font-medium underline-offset-2 hover:underline"
              >
                {pageLabel(c.moneyPage)}
              </a>
            </p>
          ) : null}

          <div className="grid gap-1.5">
            <h3 className={ui.label}>{t("topicsHeading", { count: c.topics.length })}</h3>
            {c.topics.length ? (
              <ul className="grid">
                {c.topics.map((tp) => (
                  <li
                    key={tp.id}
                    className="border-line-soft flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0"
                  >
                    <Link
                      href={`${base}/calendar/${tp.id}`}
                      className="hover:text-accent-hover min-w-0 flex-1 text-sm font-medium underline-offset-2 hover:underline"
                    >
                      {tp.title}
                    </Link>
                    <StateTag status={STATE_TONE[tp.state]}>{t(`state.${tp.state}`)}</StateTag>
                    {tp.at && tp.state !== "reserve" ? (
                      <span className="text-muted text-xs tabular-nums">{date(tp.at)}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted text-sm">{t("noTopics")}</p>
            )}
          </div>

          {inPlan.length ? (
            <KeywordTable
              rows={inPlan}
              caption={t("keywordsCaption", { cluster: name })}
              {...{ t, tk, num, none }}
            />
          ) : null}
          {outOfPlan.length ? (
            <details className="group/skipped">
              <summary className={`${ui.link} w-fit cursor-pointer text-sm`}>
                {t("skippedPhrases", { count: outOfPlan.length })}
              </summary>
              <div className="pt-2">
                <KeywordTable
                  rows={outOfPlan}
                  caption={t("skippedCaption", { cluster: name })}
                  {...{ t, tk, num, none }}
                />
              </div>
            </details>
          ) : null}
        </div>
      </details>
    </li>
  );
}

function KeywordTable({ rows, caption, t, tk, num, none }) {
  return (
    <div className="relative overflow-x-auto">
      {/* Fixed widths so every cluster lines up its columns. */}
      <table className={`${ui.table} min-w-[40rem] table-fixed`}>
        <caption className="sr-only">{caption}</caption>
        <colgroup>
          <col />
          <col className="w-40" />
          <col className="w-44" />
          <col className="w-40" />
        </colgroup>
        <thead>
          <tr>
            <th className={ui.th}>{tk("col.keyword")}</th>
            <th className={`${ui.th} ${ui.num}`}>{seoTh(tk, "volume", "label")}</th>
            <th className={ui.th}>{seoTh(tk, "kd", "label")}</th>
            <th className={ui.th}>{seoTh(tk, "role", "what")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((k) => {
            const band = kdBand(k.keywordDifficulty);
            const muted = Boolean(k.skipReason || k.coveredByUrl) || k.role === "skip";
            return (
              <tr key={k.id} className={muted ? "text-muted" : undefined}>
                <td className={ui.td}>
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={muted ? "break-words" : "font-medium break-words"}>
                      {k.keyword}
                    </span>
                    {k.pillar ? <Pill tone="info">{t("pillarTag")}</Pill> : null}
                    {k.planned ? <Pill tone="info">{t("plannedTag")}</Pill> : null}
                    {/* A gap is our work, not the customer's: neutral (F24). */}
                    {k.gap ? <Pill>{t("gapTag")}</Pill> : null}
                    {!muted && isHeadPhrase(k.searchVolume) ? (
                      <HeadTag text={tk("headTag")} label={tk("headTagLabel")}>
                        {tk("info.head")}
                      </HeadTag>
                    ) : null}
                  </span>
                  {k.coveredByUrl ? (
                    <span className="text-muted block text-xs">{tk("covered")}</span>
                  ) : null}
                  {k.skipReason ? (
                    <span className="text-muted block text-xs">{k.skipReason}</span>
                  ) : null}
                </td>
                <td className={`${ui.td} ${ui.num}`}>{num(k.searchVolume)}</td>
                <td className={`${ui.td} whitespace-nowrap`}>
                  {band ? (
                    <KdBadge value={k.keywordDifficulty} label={tk(`kdBand.${band}`)} />
                  ) : (
                    none
                  )}
                </td>
                <td className={`${ui.td} whitespace-nowrap`}>
                  {k.role ? tk(`role.${k.role}`) : <Dash />}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Column header with its (i) (F12). `labelKey`: "label" for numbers, "what" for terms. */
function seoTh(tk, key, labelKey) {
  return (
    <WithInfo text={tk(`col.${key}`)} label={tk(`info.${labelKey}`, { column: tk(`col.${key}`) })}>
      {tk(`info.${key}`)}
    </WithInfo>
  );
}
