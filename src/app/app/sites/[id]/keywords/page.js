// Słowa kluczowe (ux-plan §3.8, M5 step 6c): one filter row (role,
// intent, in the plan or not) scoping the scatter and the table below it;
// the table sorts by volume, difficulty and CPC. Skipped phrases stay
// visible in grey with their reason. From 3xl (1792px) the scatter moves to a sticky
// right sidebar (D129).
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { kdBand, KdBadge, PageHeader, PageSkeleton, Panel, Pill, ui } from "@/components/ui.js";
import { KeywordChart } from "@/components/app/keyword-chart.js";
import { KeywordFilters } from "@/components/app/keyword-filters.js";
import { InfoTip } from "@/components/app/info-tip.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listKeywordBank } from "@/lib/planning/calendar.js";
import {
  BANK_INTENTS,
  BANK_ROLES,
  filterBank,
  ourKeysOf,
  parseBankQuery,
  siteTopics,
  sortBank,
} from "@/lib/overview.js";

export default async function KeywordsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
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
  const [all, items] = await Promise.all([listKeywordBank(site.id), siteTopics(site.id)]);
  const ours = ourKeysOf(items);
  const filtered = filterBank(all, query, ours);
  const rows = sortBank(filtered, query);
  const format = await getFormatter();
  const none = t("noData");
  // Polish CLDR skips grouping below 10 000; DESIGN.md wants "1 300".
  const num = (v) => (v == null ? none : format.number(v, { useGrouping: "always" }));
  const money = (v) =>
    v == null ? none : format.number(Number(v), { style: "currency", currency: "USD" });

  const base = `/app/sites/${site.id}/keywords`;
  const href = (q) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v) sp.set(k, v);
    const s = sp.toString();
    return s ? `${base}?${s}` : base;
  };
  const filters = { q: query.q, role: query.role, intent: query.intent, plan: query.plan };
  const active = Object.values(filters).some(Boolean);
  const chartRows = filtered
    .filter((k) => !k.skipReason && !k.coveredByUrl && k.role !== "skip")
    .map((k) => ({
      id: k.id,
      keyword: k.keyword,
      searchVolume: k.searchVolume,
      keywordDifficulty: k.keywordDifficulty,
      ours: ours.has(k.queryKey),
    }));

  const sortProps = {
    query,
    sortHref: (sort, dir) => href({ ...filters, sort, dir }),
  };

  if (!all.length) {
    return (
      <>
        <PageHeader title={t("title")} sub={t("lead")} />
        <p className="text-muted">{t("empty")}</p>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />
      <KeywordFilters
        search={{
          name: "q",
          label: t("filters.q"),
          value: query.q,
          placeholder: t("filters.qPlaceholder"),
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

      {/* From 3xl (1792px) the chart sits in a sticky right sidebar next to the
          table (D129); below that it stays above the table. */}
      <div className="3xl:grid-cols-[minmax(0,1fr)_28rem] grid items-start gap-5">
        <aside className="3xl:sticky 3xl:top-[76px] 3xl:order-last">
          <Panel title={t("chartTitle")}>
            <KeywordChart rows={chartRows} height={340} />
          </Panel>
        </aside>

        <div className="min-w-0">
          {rows.length ? (
            <div className={`${ui.panel} overflow-x-auto`}>
              <table className={ui.table}>
                <caption className="text-muted border-line border-b px-4 py-3 text-left text-xs">
                  {t("count", { count: rows.length })}
                </caption>
                <thead>
                  <tr>
                    <th className={ui.th}>{t("col.keyword")}</th>
                    <SortHeader
                      col="volume"
                      label={t("col.volume")}
                      sortLabel={t("sortBy", { column: t("col.volume") })}
                      info={t("info.volume")}
                      infoLabel={t("info.label", { column: t("col.volume") })}
                      {...sortProps}
                    />
                    <SortHeader
                      col="kd"
                      label={t("col.kd")}
                      sortLabel={t("sortBy", { column: t("col.kd") })}
                      info={t("info.kd")}
                      infoLabel={t("info.label", { column: t("col.kd") })}
                      {...sortProps}
                    />
                    <SortHeader
                      col="cpc"
                      label={t("col.cpc")}
                      sortLabel={t("sortBy", { column: t("col.cpc") })}
                      info={t("info.cpc")}
                      infoLabel={t("info.label", { column: t("col.cpc") })}
                      {...sortProps}
                    />
                    <th className={ui.th}>{t("col.intent")}</th>
                    <th className={ui.th}>{t("col.role")}</th>
                    <th className={ui.th}>{t("col.cluster")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((k) => {
                    const band = kdBand(k.keywordDifficulty);
                    const skipped = Boolean(k.skipReason);
                    return (
                      <tr key={k.id} className={skipped ? "text-muted" : undefined}>
                        <td className={`${ui.td} min-w-56`}>
                          <span className="flex flex-wrap items-center gap-2">
                            <span className={skipped ? "" : "font-medium"}>{k.keyword}</span>
                            {ours.has(k.queryKey) ? (
                              <Pill tone="info">{t("plannedTag")}</Pill>
                            ) : null}
                          </span>
                          {k.coveredByUrl ? (
                            <span className="text-muted block text-xs">{t("covered")}</span>
                          ) : null}
                          {k.skipReason ? (
                            <span className="text-muted block text-xs">{k.skipReason}</span>
                          ) : null}
                        </td>
                        <td className={`${ui.td} ${ui.num}`}>{num(k.searchVolume)}</td>
                        <td className={`${ui.td} text-right whitespace-nowrap`}>
                          {band ? (
                            <KdBadge value={k.keywordDifficulty} label={t(`kdBand.${band}`)} />
                          ) : (
                            none
                          )}
                        </td>
                        <td className={`${ui.td} ${ui.num} whitespace-nowrap`}>{money(k.cpc)}</td>
                        <td className={`${ui.td} whitespace-nowrap`}>
                          {k.intent ? t(`intent.${k.intent}`) : none}
                        </td>
                        <td className={`${ui.td} whitespace-nowrap`}>
                          {k.role ? t(`role.${k.role}`) : "—"}
                        </td>
                        <td className={`${ui.td} min-w-40`}>{k.cluster ?? "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-muted">{t("noMatch")}</p>
          )}
        </div>
      </div>
    </>
  );
}

/** Sortable column header: link toggles desc → asc; aria-sort on the active one. */
function SortHeader({ col, label, query, sortHref, sortLabel, info, infoLabel }) {
  const on = query.sort === col;
  const dir = on && query.dir === "desc" ? "asc" : "desc";
  const Icon = !on ? ArrowUpDown : query.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      className={`${ui.th} ${ui.num}`}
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
