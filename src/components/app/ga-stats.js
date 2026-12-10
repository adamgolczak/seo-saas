// "Statystyki" (D176, L.1): GA4 numbers of one article, in the article
// screen's rail, with a link to its Analityka page (L.2). Without GA4 one quiet line with a link; nothing nags.
// Server component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Panel, ui } from "@/components/ui.js";
import { articleGaStats, change, duration } from "@/lib/google/ga-results.js";

const SPLIT = ["search", "direct", "ai", "other"];

export async function ArticleStatsPanel({ site, article }) {
  const t = await getTranslations("Analytics");
  const format = await getFormatter();
  const stats = await articleGaStats(site, article);
  const connections = `/app/sites/${site.id}/connections/analytics`;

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
        <Link href={`/app/sites/${site.id}/analytics/articles/${article.id}`} className={ui.link}>
          {t("stats.more")}
        </Link>
      </div>
    </Panel>
  );
}
