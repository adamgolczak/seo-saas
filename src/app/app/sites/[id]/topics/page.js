// Mapa tematów (ux-plan §3.6, M5 step 6b): every cluster with its pillar,
// all its phrases (volume, difficulty, role), its topics and their stage,
// and the money page they support. Filter: all / with gaps. Then the
// planner's "Frazy dla Twoich stron".
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  kdBand,
  KdBadge,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  StateTag,
  ui,
} from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getTopicMap, listMoneyPagePhrases } from "@/lib/planning/topic-map.js";

const FILTERS = ["all", "gaps"];
const STATE_TONE = {
  published: "ok",
  approved: "ok",
  review: "check",
  writing: "progress",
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
  const none = tk("noData");
  const num = (v) => (v == null ? none : format.number(v, { useGrouping: "always" }));
  const date = (d) =>
    format.dateTime(d, { day: "numeric", month: "short", timeZone: site.timezone });
  const base = `/app/sites/${site.id}`;
  const counts = { all: map.length, gaps: map.filter((c) => c.gaps > 0).length };
  const shown = filter === "gaps" ? map.filter((c) => c.gaps > 0) : map;
  const pageLabel = (p) => p.title ?? p.url.replace(/^https?:\/\/(www\.)?/, "");

  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />
      {map.length ? (
        <nav className="border-line flex gap-1 overflow-x-auto border-b" aria-label={t("filter")}>
          {FILTERS.map((k) => (
            <Link
              key={k}
              href={k === "all" ? `${base}/topics` : `${base}/topics?filter=${k}`}
              aria-current={k === filter ? "page" : undefined}
              className={`-mb-px border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap ${
                k === filter
                  ? "border-accent text-ink font-semibold"
                  : "text-muted hover:text-ink border-transparent font-medium"
              }`}
            >
              {t(`filters.${k}`)}
              <span className="text-muted ml-1.5 text-xs tabular-nums">{counts[k]}</span>
            </Link>
          ))}
        </nav>
      ) : null}

      {!map.length ? <p className="text-muted">{t("empty")}</p> : null}
      {map.length && !shown.length ? <p className="text-muted">{t("noGaps")}</p> : null}

      {shown.map((c) => (
        <Panel
          key={c.id ?? "other"}
          title={c.name ?? t("other")}
          context={
            c.id
              ? [
                  c.pillarKeyword
                    ? t("pillar", {
                        keyword: c.pillarKeyword,
                        volume: num(c.pillarVolume),
                      })
                    : null,
                  t("total", { volume: num(c.totalVolume) }),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : null
          }
          actions={c.gaps ? <Pill tone="warn">{t("gaps", { count: c.gaps })}</Pill> : null}
        >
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
                    className="border-line flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-2 first:border-t-0"
                  >
                    <Link
                      href={`${base}/calendar/${tp.id}`}
                      className="hover:text-accent-hover min-w-0 flex-1 text-sm font-semibold underline-offset-2 hover:underline"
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

          {c.keywords.length ? (
            <div className="-mx-4 -mb-4 overflow-x-auto">
              {/* Fixed widths so every cluster box lines up its columns. */}
              <table className={`${ui.table} min-w-[40rem] table-fixed`}>
                <caption className="sr-only">
                  {t("keywordsCaption", { cluster: c.name ?? t("other") })}
                </caption>
                <colgroup>
                  <col />
                  <col className="w-40" />
                  <col className="w-44" />
                  <col className="w-40" />
                </colgroup>
                <thead>
                  <tr>
                    <th className={ui.th}>{tk("col.keyword")}</th>
                    <th className={`${ui.th} ${ui.num}`}>{tk("col.volume")}</th>
                    <th className={ui.th}>{tk("col.kd")}</th>
                    <th className={ui.th}>{tk("col.role")}</th>
                  </tr>
                </thead>
                <tbody>
                  {c.keywords.map((k) => {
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
                            {k.planned ? <Pill tone="ok">{t("plannedTag")}</Pill> : null}
                            {k.gap ? <Pill tone="warn">{t("gapTag")}</Pill> : null}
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
                            <span className="text-muted text-xs">{none}</span>
                          )}
                        </td>
                        <td className={`${ui.td} whitespace-nowrap`}>
                          {k.role ? tk(`role.${k.role}`) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </Panel>
      ))}

      {phrases.length ? (
        <Panel title={t("money.title")} context={t("money.lead")} padded={false}>
          <div className="overflow-x-auto">
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>{tk("col.keyword")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tk("col.volume")}</th>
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
