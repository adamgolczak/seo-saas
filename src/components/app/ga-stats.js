// "Statystyki" (D176, L.1): GA4 numbers of one article, in the article
// screen's rail, with a link to its Analityka page (L.2). Without GA4 one quiet line with a link; nothing nags.
// Server component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import { clock, pctDelta } from "@/components/app/analytics-ui.js";
import { articleGaStats, change } from "@/lib/google/ga-results.js";
import { CHANNELS, groupChannels } from "@/lib/google/ga-analytics.js";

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
        {/* The link on its own line: its 44px phone height would
            double a line of text (F25). */}
        <div className="grid justify-items-start gap-1">
          <p className="text-muted text-sm">{line[0]}</p>
          {line[1] ? (
            <Link href={connections} className={ui.link}>
              {line[1]}
            </Link>
          ) : null}
        </div>
      </Panel>
    );
  }

  const { last28, prev28, since } = stats;
  const c = pctDelta(change(last28.views, prev28?.views));
  // Same channel groups and conversions (visits that started here) as the
  // article's Analityka page (S2, S16).
  const channels = groupChannels(last28.channels);
  const total = CHANNELS.reduce((n, g) => n + channels[g], 0);
  const day = (d) => format.dateTime(new Date(d), { day: "numeric", month: "long" });
  const row = (label, value, extra = null) => (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="flex items-baseline gap-2 text-right font-medium tabular-nums">
        {extra}
        {value}
      </dd>
    </div>
  );

  return (
    <Panel title={t("stats.title")} context={t("stats.last28")}>
      <div className="grid gap-4 text-sm">
        <dl className="grid gap-2">
          {row(
            t("stats.views"),
            format.number(last28.views, { useGrouping: "always" }),
            c && !c.flat ? <Delta c={c} className="text-small" /> : null,
          )}
          {row(t("stats.users"), format.number(last28.users, { useGrouping: "always" }))}
          {row(t("stats.time"), last28.users ? clock(last28.perUser) : "—")}
          {stats.keyEventsUsed
            ? row(
                t("stats.conversions"),
                format.number(last28.landingKeyEvents, { useGrouping: "always" }),
              )
            : null}
        </dl>
        {total > 0 ? (
          <div className="grid gap-2">
            <p className="text-muted">{t("stats.sources")}</p>
            <ul className="grid gap-1.5">
              {CHANNELS.filter((g) => channels[g] > 0).map((g) => (
                <li key={g} className="flex justify-between gap-3">
                  <span>{t(`subpages.channels.${g}`)}</span>
                  <span className="text-muted tabular-nums">
                    {format.number(channels[g] / total, { style: "percent" })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted">{t("stats.none")}</p>
        )}
        {since ? (
          <p>
            {t("stats.since", { views: format.number(since.views, { useGrouping: "always" }) })}
          </p>
        ) : null}
        <div className="grid gap-1">
          {article.origin !== "wordpress" ? (
            <Link
              href={`/app/sites/${site.id}/analytics/articles/${article.id}`}
              className={ui.link}
            >
              {t("stats.more")}
            </Link>
          ) : null}
          {stats.dataThrough ? (
            <p className="text-muted text-small">
              {t("stats.note", { date: day(stats.dataThrough) })}
            </p>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}
