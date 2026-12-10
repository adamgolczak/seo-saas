// Słowa kluczowe (ux-plan §3.8, M5 step 6c): one filter row (role,
// intent, in the plan or not) scoping the scatter and the table below it;
// the table sorts by volume, difficulty and CPC. Skipped phrases stay
// visible in grey with their reason. From 3xl (1792px) the scatter moves to a sticky
// right sidebar (D129).
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowDown, ArrowUp, ArrowUpDown, Download } from "lucide-react";
import {
  Dash,
  EmptyState,
  kdBand,
  KdBadge,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  ui,
} from "@/components/ui.js";
import { KeywordChart } from "@/components/app/keyword-chart.js";
import { KeywordFilters } from "@/components/app/keyword-filters.js";
import { HeadTag, InfoTip, WithInfo } from "@/components/app/info-tip.js";
import { isHeadPhrase } from "@/lib/keyword-metrics.js";
import { latestUsdPln, moneyFromUsd } from "@/lib/fx.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listKeywordBank } from "@/lib/planning/calendar.js";
import {
  BANK_INTENTS,
  BANK_ROLES,
  chartRows,
  filterBank,
  ourKeysOf,
  parseBankQuery,
  phraseOverlaps,
  siteTopics,
  sortBank,
} from "@/lib/overview.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("keywords");

export default async function KeywordsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-6">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Keywords params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Keywords({ params, searchParams }) {
  const { id } = await params;
  const query = parseBankQuery(await searchParams);
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Keywords");
  const [all, items, usdPln] = await Promise.all([
    listKeywordBank(site.id),
    siteTopics(site.id),
    latestUsdPln(),
  ]);
  const ours = ourKeysOf(items);
  // Phrases two live topics aim at (J.7, D151): a quiet note, not a warning.
  const shared = phraseOverlaps(items).byKey;
  const filtered = filterBank(all, query, ours);
  const rows = sortBank(filtered, query);
  const format = await getFormatter();
  const none = <Dash label={t("noData")} />;
  // Polish CLDR skips grouping below 10 000; DESIGN.md wants "1 300".
  const num = (v) => (v == null ? none : format.number(v, { useGrouping: "always" }));
  // CPC in złoty at the NBP rate (D151); USD only until the first rate is stored.
  const money = (v) => {
    const m = moneyFromUsd(v, usdPln);
    return m ? format.number(m.amount, { style: "currency", currency: m.currency }) : none;
  };
  const cpcInfo = t(usdPln ? "info.cpc" : "info.cpcUsd");

  const base = `/app/sites/${site.id}/keywords`;
  const href = (q) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) sp.set(k, v);
    const s = sp.toString();
    return s ? `${base}?${s}` : base;
  };
  const filters = { q: query.q, role: query.role, intent: query.intent, plan: query.plan };
  const active = Object.values(filters).some(Boolean);
  const chart = chartRows(filtered, ours);
  // Search hint from the site's own bank (F39): its most searched phrase in
  // the plan (else any open one), neither skipped nor very general.
  const open = all.filter(
    (k) => !k.skipReason && k.role !== "skip" && !isHeadPhrase(k.searchVolume),
  );
  const top = (list) =>
    list.reduce(
      (best, k) => (Number(k.searchVolume ?? 0) > Number(best?.searchVolume ?? -1) ? k : best),
      null,
    );
  const example = top(open.filter((k) => ours.has(k.queryKey))) ?? top(open);
  const what = (key) => (
    <WithInfo text={t(`col.${key}`)} label={t("info.what", { column: t(`col.${key}`) })}>
      {t(`info.${key}`)}
    </WithInfo>
  );

  const exportHref = (() => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filters, sort: query.sort, dir: query.dir }))
      if (v) sp.set(k, v);
    const qs = sp.toString();
    return `${base}/export${qs ? `?${qs}` : ""}`;
  })();
  const exportButton = (
    <a href={exportHref} download className={ui.secondary} aria-label={t("exportLabel")}>
      <Download className="size-4" aria-hidden="true" />
      {t("export")}
    </a>
  );

  const sortProps = {
    query,
    sortHref: (sort, dir) => href({ ...filters, sort, dir }),
  };

  if (!all.length) {
    return (
      <>
        <PageHeader title={t("title")} sub={t("lead")} />
        <EmptyState>{t("empty")}</EmptyState>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} actions={exportButton} />
      <div className="flex flex-wrap items-end justify-between gap-3">
        <KeywordFilters
          search={{
            name: "q",
            label: t("filters.q"),
            value: query.q,
            placeholder: example
              ? t("filters.qPlaceholder", { keyword: example.keyword })
              : t("filters.qPlaceholderNone"),
          }}
          fields={[
            {
              name: "role",
              label: t("filters.role"),
              value: query.role,
              options: BANK_ROLES.map((r) => ({ value: r, label: t(`role.${r}`) })),
            },
            {
              name: "intent",
              label: t("filters.intent"),
              value: query.intent,
              options: BANK_INTENTS.map((i) => ({ value: i, label: t(`intent.${i}`) })),
            },
            {
              name: "plan",
              label: t("filters.plan"),
              value: query.plan,
              options: [
                { value: "yes", label: t("filters.planYes") },
                { value: "no", label: t("filters.planNo") },
              ],
            },
          ]}
          keep={{ sort: query.sort, dir: query.dir }}
          active={active}
          resetHref={href({ sort: query.sort, dir: query.dir })}
          text={{
            label: t("filters.label"),
            all: t("filters.all"),
            apply: t("filters.apply"),
            reset: t("filters.reset"),
          }}
        />
        <p className="text-muted text-small pb-2">{t("count", { count: rows.length })}</p>
      </div>

      {/* From 3xl (1792px) the chart sits in a sticky right sidebar next to the
          table (D129); below that it follows the table (direction A: the
          table is what this page is for). */}
      <div className="3xl:grid-cols-[minmax(0,1fr)_28rem] grid items-start gap-8">
        <aside className="3xl:sticky 3xl:top-[76px] order-last">
          <Panel title={t("chartTitle")}>
            <KeywordChart rows={chart} height={340} />
          </Panel>
        </aside>

        <div className="grid min-w-0 gap-6">
          {rows.length ? (
            <>
              <BankTable
                rows={active ? rows : rows.filter((k) => !k.skipReason)}
                caption={t("count", { count: rows.length })}
              />
              {!active && rows.some((k) => k.skipReason) ? (
                <details className="group grid gap-3">
                  <summary className="text-muted hover:text-ink w-fit cursor-pointer text-sm font-medium">
                    {t("skippedTitle", { count: rows.filter((k) => k.skipReason).length })}
                  </summary>
                  <div className="mt-3">
                    <BankTable rows={rows.filter((k) => k.skipReason)} />
                  </div>
                </details>
              ) : null}
            </>
          ) : (
            <EmptyState>{t("noMatch")}</EmptyState>
          )}
        </div>
      </div>
    </>
  );

  function BankTable({ rows: list, caption }) {
    const td = `${ui.td} py-2.5`;
    // Sticky header from 1024px: the table then needs no scroll box of its own.
    const th = `${ui.th} lg:sticky lg:top-14 lg:z-10`;
    return (
      <div className="relative overflow-x-auto lg:overflow-visible">
        <table className={`${ui.table} table-stack min-w-[48rem]`}>
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <thead>
            <tr>
              <th className={th}>
                <WithInfo
                  text={t("col.keywordCluster")}
                  label={t("info.what", { column: t("col.cluster") })}
                >
                  {t("info.cluster")}
                </WithInfo>
              </th>
              <SortHeader
                col="volume"
                label={t("col.volume")}
                sortLabel={t("sortBy", { column: t("col.volume") })}
                info={t("info.volume")}
                infoLabel={t("info.label", { column: t("col.volume") })}
                className={th}
                {...sortProps}
              />
              <SortHeader
                col="kd"
                label={t("col.kd")}
                sortLabel={t("sortBy", { column: t("col.kd") })}
                info={t("info.kd")}
                infoLabel={t("info.label", { column: t("col.kd") })}
                className={th}
                {...sortProps}
              />
              <SortHeader
                col="cpc"
                label={t("col.cpc")}
                sortLabel={t("sortBy", { column: t("col.cpc") })}
                info={cpcInfo}
                infoLabel={t("info.label", { column: t("col.cpc") })}
                className={th}
                {...sortProps}
              />
              <th className={th}>{what("intent")}</th>
              <th className={th}>{what("role")}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((k) => {
              const band = kdBand(k.keywordDifficulty);
              const skipped = Boolean(k.skipReason);
              return (
                <tr key={k.id} className={skipped ? "text-muted" : undefined}>
                  <td className={`${td} min-w-56`} data-cell="main">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={skipped ? "" : "font-medium"}>{k.keyword}</span>
                      {ours.has(k.queryKey) ? <Pill tone="info">{t("plannedTag")}</Pill> : null}
                      {shared.has(k.queryKey) ? (
                        <HeadTag
                          text={t("sharedTag", { count: shared.get(k.queryKey).topics.length })}
                          label={t("sharedTagLabel")}
                        >
                          {t("info.shared")}{" "}
                          {t("sharedIn", {
                            titles: shared
                              .get(k.queryKey)
                              .topics.map((x) => `„${x.title}”`)
                              .join(", "),
                          })}
                        </HeadTag>
                      ) : null}
                      {!skipped && isHeadPhrase(k.searchVolume) ? (
                        <HeadTag text={t("headTag")} label={t("headTagLabel")}>
                          {t("info.head")}
                        </HeadTag>
                      ) : null}
                    </span>
                    {/* Grupa under the phrase (F8, DESIGN.md "fraza · grupa"):
                        the table fits 1280 without a scroll. */}
                    {k.cluster ? (
                      <span className="text-muted block text-xs">{k.cluster}</span>
                    ) : null}
                    {k.coveredByUrl ? (
                      <span className="text-muted block text-xs">{t("covered")}</span>
                    ) : null}
                    {k.skipReason ? (
                      <span className="text-muted block text-xs">{k.skipReason}</span>
                    ) : null}
                  </td>
                  <td className={`${td} ${ui.num}`} data-label={t("col.volume")}>
                    {num(k.searchVolume)}
                  </td>
                  <td className={`${td} text-right whitespace-nowrap`}>
                    {band ? (
                      <KdBadge value={k.keywordDifficulty} label={t(`kdBand.${band}`)} />
                    ) : (
                      none
                    )}
                  </td>
                  <td
                    className={`${td} ${ui.num} whitespace-nowrap max-sm:hidden`}
                    data-label={t("col.cpc")}
                  >
                    {money(k.cpc)}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    {k.intent ? t(`intent.${k.intent}`) : none}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    {k.role ? t(`role.${k.role}`) : <Dash />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
}

/** Sortable column header: link toggles desc → asc; aria-sort on the active one. */
function SortHeader({ col, label, query, sortHref, sortLabel, info, infoLabel, className }) {
  const on = query.sort === col;
  const dir = on && query.dir === "desc" ? "asc" : "desc";
  const Icon = !on ? ArrowUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      className={`${className ?? ui.th} ${ui.num}`}
      aria-sort={on ? (query.dir === "asc" ? "ascending" : "descending") : undefined}
    >
      <Link
        href={sortHref(col, dir)}
        scroll={false}
        className="hover:text-ink inline-flex items-center gap-1 underline-offset-2 hover:underline"
        aria-label={sortLabel}
      >
        {label}
        <Icon className={`size-3.5 ${on ? "text-ink" : ""}`} aria-hidden="true" />
      </Link>
      {info ? (
        <span className="ml-0.5">
          <InfoTip label={infoLabel}>{info}</InfoTip>
        </span>
      ) : null}
    </th>
  );
}
