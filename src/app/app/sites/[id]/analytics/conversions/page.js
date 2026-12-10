// Analityka → Konwersje (L.2, D179): what people do after reading,
// counted for visits that started on an article (GA4 `landingPage`), even
// when the form was sent later on another page. Two layers: the customer's
// key events (imported ones, without a page or source, are not counted)
// and actions found without any setup from the clicked link (phone,
// e-mail, maps, social, sign-up forms) plus form starts and downloads.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { EmptyState, KpiStrip, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { Delta } from "@/components/app/results-chart.js";
import {
  AnalyticsGate,
  AnalyticsHeader,
  ArticleTitle,
  BarList,
  Note,
  askedScope,
  numbers,
  periodText,
  scoped,
  vsText,
} from "@/components/app/analytics-ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  CONVERSION_MIN_SESSIONS,
  KNOWN_EVENTS,
  getConversions,
  sourceLabel,
  topKinds,
} from "@/lib/google/ga-analytics.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("analyticsConversions");

export default async function ConversionsPage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Conversions params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Conversions({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const data = await getConversions(site, sp?.period, await askedScope(sp));
  const gate = await AnalyticsGate({ site, data, page: "conversions" });
  if (gate) return gate;

  const t = scoped(await getTranslations("Analytics.subpages"), data.scope);
  const tc = scoped(await getTranslations("Analytics.subpages.conversions"), data.scope);
  const { num, dec } = await numbers();
  const { period, events, actions } = data;
  const vs = await vsText(period);
  const when = await periodText(period);
  const eventLabel = (name) => (KNOWN_EVENTS.includes(name) ? t(`events.${name}`) : name);
  const hasKey = events.length > 0;
  const hasActions = actions.total > 0;
  const header = <AnalyticsHeader site={site} data={data} page="conversions" />;

  if (!hasKey && !hasActions) {
    return (
      <>
        {header}
        <EmptyState title={tc("empty.title")}>{tc("empty.text")}</EmptyState>
      </>
    );
  }

  const keyDelta =
    data.prevKey != null && data.prevKey !== data.keyTotal
      ? {
          text: num(Math.abs(data.keyTotal - data.prevKey)),
          good: data.keyTotal > data.prevKey,
          up: data.keyTotal > data.prevKey,
        }
      : null;
  const isSite = data.scope === "site";
  // On the whole site (D181) one count per event: the site's.
  const topEvent = events.find((e) => e.counted && (isSite ? e.site : e.ours) > 0);
  const kinds = topKinds(actions.byKind);
  const per100 = data.sessions ? ((data.keyTotal + actions.total) / data.sessions) * 100 : null;

  const sourceName = (source) =>
    source === "(direct)"
      ? tc("sources.direct")
      : source === "(not set)"
        ? tc("sources.unknown")
        : sourceLabel(source);

  return (
    <>
      {header}
      <KpiStrip
        label={tc("kpiLabel")}
        items={[
          ...(hasKey
            ? [
                {
                  key: "key",
                  label: tc("kpi.key"),
                  value: num(data.keyTotal),
                  sub: (
                    <span className="inline-flex flex-wrap items-center gap-x-1.5">
                      {keyDelta ? <Delta c={keyDelta} /> : null}
                      <span>{topEvent ? eventLabel(topEvent.name) : (vs ?? when)}</span>
                    </span>
                  ),
                },
              ]
            : []),
          {
            key: "actions",
            label: tc("kpi.actions"),
            value: num(actions.total),
            sub: kinds.length
              ? kinds
                  .slice(0, 3)
                  .map(([k]) => t(`actions.${k}`).toLowerCase())
                  .join(", ")
              : tc("kpi.actionsNone"),
          },
          {
            key: "rate",
            label: tc("kpi.rate"),
            value: per100 == null ? "—" : dec(per100),
            sub: tc("kpi.rateSub", { n: num(data.sessions) }),
          },
          {
            key: "best",
            label: tc("kpi.best"),
            value: data.best ? num(data.best.keyEvents + data.best.actions) : "—",
            // A unit and the page's name (S11), not a bare number.
            sub: data.best
              ? tc("kpi.bestSub", {
                  count: data.best.keyEvents + data.best.actions,
                  title: data.best.title,
                })
              : tc("kpi.bestNone", { min: CONVERSION_MIN_SESSIONS }),
          },
        ]}
      />

      {hasKey ? (
        <Panel id="key-events" title={tc("key.title")} context={tc("key.context")}>
          <table className={`${ui.table} table-stack stack-grid`}>
            <thead>
              <tr>
                <th className={ui.th}>{tc("key.event")}</th>
                {isSite ? null : <th className={`${ui.th} ${ui.num}`}>{tc("key.ours")}</th>}
                <th className={`${ui.th} ${ui.num}`}>{tc("key.site")}</th>
                <th className={ui.th}>{tc("key.counted")}</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.name}>
                  <td className={ui.td} data-cell="main">
                    {/* The GA code ("generate_lead") only on hover, for
                        whoever set it up (F13). */}
                    <span
                      className="font-medium"
                      title={KNOWN_EVENTS.includes(e.name) ? e.name : undefined}
                    >
                      {eventLabel(e.name)}
                    </span>
                  </td>
                  {isSite ? null : (
                    <td className={`${ui.td} ${ui.num} font-medium`} data-label={tc("key.ours")}>
                      {e.counted ? num(e.ours) : <span className="text-muted">—</span>}
                    </td>
                  )}
                  <td
                    className={`${ui.td} ${ui.num} ${isSite ? "font-medium" : ""}`}
                    data-label={tc("key.site")}
                  >
                    {num(e.site)}
                  </td>
                  <td className={ui.td} data-label={tc("key.counted")}>
                    {e.counted ? (
                      tc("key.yes")
                    ) : (
                      <span className="text-muted">{tc("key.imported")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {events.some((e) => !e.counted) ? <Note>{tc("key.importedNote")}</Note> : null}
        </Panel>
      ) : null}

      <Panel id="actions" title={tc("actions.title")} context={tc("actions.context")}>
        {hasActions ? (
          <BarList
            wide
            label={tc("actions.title")}
            items={kinds.map(([k, n]) => ({
              key: k,
              label: t(`actions.${k}`),
              note: tc(`actions.notes.${k}`),
              value: n,
              display: num(n),
            }))}
          />
        ) : (
          <p className="text-muted text-sm">{tc("actions.empty")}</p>
        )}
        <Note>{tc("actions.note")}</Note>
      </Panel>

      <Panel
        id="articles"
        title={tc("articles.title")}
        context={tc("articles.context", { min: CONVERSION_MIN_SESSIONS })}
      >
        {data.rows.length ? (
          <div className="relative overflow-x-auto">
            <table className={`${ui.table} table-stack stack-grid min-w-[44rem]`}>
              <thead>
                <tr>
                  <th className={ui.th}>{tc("articles.article")}</th>
                  <th className={`${ui.th} ${ui.num}`}>{tc("articles.sessions")}</th>
                  {hasKey ? <th className={`${ui.th} ${ui.num}`}>{tc("articles.key")}</th> : null}
                  <th className={`${ui.th} ${ui.num}`}>{tc("articles.actions")}</th>
                  <th className={ui.th}>{tc("articles.top")}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((a) => (
                  <tr key={a.id}>
                    <td className={`${ui.td} max-w-[24rem]`} data-cell="main">
                      <ArticleTitle siteId={site.id} article={a} />
                    </td>
                    <td className={`${ui.td} ${ui.num}`} data-label={tc("articles.sessions")}>
                      {num(a.sessions)}
                    </td>
                    {hasKey ? (
                      <td
                        className={`${ui.td} ${ui.num} font-medium`}
                        data-label={tc("articles.key")}
                      >
                        {a.keyEvents ? num(a.keyEvents) : <span className="text-muted">0</span>}
                      </td>
                    ) : null}
                    <td className={`${ui.td} ${ui.num}`} data-label={tc("articles.actions")}>
                      {a.actions ? num(a.actions) : <span className="text-muted">0</span>}
                    </td>
                    <td className={ui.td} data-label={tc("articles.top")}>
                      {a.top.length ? (
                        a.top
                          .map((k, i) => (i ? t(`actions.${k}`).toLowerCase() : t(`actions.${k}`)))
                          .join(", ")
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-muted text-sm">
            {tc("articles.empty", { min: CONVERSION_MIN_SESSIONS })}
          </p>
        )}
      </Panel>

      {hasKey && data.sources.length ? (
        <Panel id="sources" title={tc("sources.title")} context={tc("sources.context")}>
          {/* One source is a sentence, not a chart of one bar (S11). */}
          {data.sources.length === 1 ? (
            <p className="text-sm">
              {tc("sources.single", {
                source: sourceName(data.sources[0].source),
                n: num(data.sources[0].n),
              })}
            </p>
          ) : (
            <BarList
              label={tc("sources.title")}
              items={data.sources.slice(0, 8).map((s) => ({
                key: s.source,
                label: sourceName(s.source),
                value: s.n,
                display: num(s.n),
              }))}
            />
          )}
        </Panel>
      ) : null}

      <Note>{tc("howCounted")}</Note>
    </>
  );
}
