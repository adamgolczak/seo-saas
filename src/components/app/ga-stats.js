// "Statystyki" (D176, L.1): GA4 numbers of one article, in the article
// screen's rail, and the ranking tab in Artykuły. Without GA4 one quiet line with a link; nothing nags.
// Server component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { EmptyState, Panel, ui } from "@/components/ui.js";
import { articleGaStats, change, duration, gaRanking } from "@/lib/google/ga-results.js";

const SPLIT = ["search", "direct", "ai", "other"];

export async function ArticleStatsPanel({ site, article }) {
  const t = await getTranslations("Analytics");
  const format = await getFormatter();
  const stats = await articleGaStats(site, article);
  const connections = `/app/sites/${site.id}/connections/google`;

  if (stats.state !== "ready") {
    const line = {
      locked: [t("stats.locked"), null],
      none: [t("stats.connectLine"), t("stats.connectLink")],
      setup: [t("stats.setup"), t("stats.setupLink")],
      syncing: [t("stats.syncing"), null],
      unpublished: [t("stats.unpublished"), null],
    }[stats.state] ?? [t("stats.syncing"), null];
    return (
      <Panel title={t("stats.title")}>
        <p className="text-muted text-sm">
          {line[0]}{" "}
          {line[1] ? (
            <Link href={connections} className={ui.link}>
              {line[1]}
            </Link>
          ) : null}
        </p>
      </Panel>
    );
  }

  const { last28, prev28, since } = stats;
  const pct = change(last28.views, prev28?.views);
  const total = SPLIT.reduce((n, k) => n + last28.split[k], 0);
  const day = (d) => format.dateTime(new Date(d), { day: "numeric", month: "long" });

  return (
    <Panel title={t("stats.title")}>
      <div className="grid gap-3 text-sm">
        <p className="text-muted text-xs">{t("stats.last28")}</p>
        <dl className="grid gap-2">
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("stats.views")}</dt>
            <dd className="text-right font-medium tabular-nums">{format.number(last28.views)}</dd>
          </div>
          <p className="text-muted -mt-1.5 text-right text-xs">
            {pct == null
              ? t("stats.noPrev")
              : t("stats.vsPrev", { sign: pct > 0 ? "+" : "", value: `${pct}%` })}
          </p>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("stats.users")}</dt>
            <dd className="text-right tabular-nums">{format.number(last28.users)}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-muted">{t("stats.time")}</dt>
            <dd className="text-right tabular-nums">{duration(last28.perUser)}</dd>
          </div>
          {stats.keyEventsUsed ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted">{t("stats.keyEvents")}</dt>
              <dd className="text-right tabular-nums">{format.number(last28.keyEvents)}</dd>
            </div>
          ) : null}
        </dl>
        {total > 0 ? (
          <div className="grid gap-1.5">
            <p className="text-muted text-xs">{t("stats.sources")}</p>
            <ul className="grid gap-1">
              {SPLIT.filter((k) => last28.split[k] > 0).map((k) => (
                <li key={k} className="flex justify-between gap-3">
                  <span>{t(`stats.split.${k}`)}</span>
                  <span className="text-muted tabular-nums">
                    {format.number(last28.split[k] / total, { style: "percent" })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted">{t("stats.none")}</p>
        )}
        {since ? (
          <p className="text-sm">{t("stats.since", { views: format.number(since.views) })}</p>
        ) : null}
        {stats.dataThrough ? (
          <p className="text-muted text-xs">{t("stats.note", { date: day(stats.dataThrough) })}</p>
        ) : null}
      </div>
    </Panel>
  );
}

/**
 * Artykuły → "Statystyki" (D176): our published articles ranked by views in
 * the last 28 days, so the customer sees which topics work.
 */
export async function StatsTab({ site }) {
  const t = await getTranslations("Analytics");
  const format = await getFormatter();
  const data = await gaRanking(site);
  if (data.state !== "ready") {
    return (
      <p className="text-muted text-sm">
        {data.state === "setup" ? (
          <>
            {t("stats.setup")}{" "}
            <Link href={`/app/sites/${site.id}/connections/google`} className={ui.link}>
              {t("stats.setupLink")}
            </Link>
          </>
        ) : (
          t("stats.syncing")
        )}
      </p>
    );
  }
  const day = (d) => format.dateTime(new Date(d), { day: "numeric", month: "long" });
  const pctText = (p) => (p == null ? "—" : `${p > 0 ? "+" : ""}${p}%`);
  return (
    <div className="grid gap-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold">{t("ranking.title")}</h2>
        <p className="text-muted max-w-3xl text-sm">
          {t("ranking.lead", { date: data.dataThrough ? day(data.dataThrough) : "—" })}
          {data.oursShare != null && data.rows.length
            ? ` ${t("ranking.share", { share: format.number(data.oursShare, { style: "percent", maximumFractionDigits: 1 }) })}`
            : ""}
        </p>
      </div>
      {data.rows.length === 0 ? (
        <EmptyState>{t("ranking.empty")}</EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${ui.table} table-stack min-w-[48rem]`}>
            <thead>
              <tr>
                <th className={ui.th}>{t("ranking.article")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.views")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.change")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.users")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.time")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.search")}</th>
                {data.keyEventsUsed ? (
                  <th className={`${ui.th} ${ui.num}`}>{t("ranking.keyEvents")}</th>
                ) : null}
                <th className={`${ui.th} ${ui.num}`}>{t("ranking.since")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => {
                const l = r.last28;
                const searchShare = l.views ? l.split.search / l.views : null;
                return (
                  <tr key={r.id}>
                    <td className={ui.td}>
                      <div className="grid gap-0.5">
                        <Link
                          href={`/app/sites/${site.id}/articles/${r.id}`}
                          className="font-medium hover:underline"
                        >
                          {r.title}
                        </Link>
                        <a
                          href={r.url}
                          target="_blank"
                          rel="noopener"
                          className="text-muted text-xs break-all hover:underline"
                        >
                          {r.url}
                        </a>
                      </div>
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.views")}>
                      {format.number(l.views)}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.change")}>
                      {r.prev28 ? pctText(change(l.views, r.prev28.views)) : t("ranking.new")}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.users")}>
                      {format.number(l.users)}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.time")}>
                      {l.users ? duration(l.perUser) : "—"}
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.search")}>
                      {searchShare == null ? "—" : format.number(searchShare, { style: "percent" })}
                    </td>
                    {data.keyEventsUsed ? (
                      <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.keyEvents")}>
                        {format.number(l.keyEvents)}
                      </td>
                    ) : null}
                    <td className={`${ui.td} ${ui.num}`} data-label={t("ranking.since")}>
                      {r.since ? format.number(r.since.views) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
