// Topic page "Dlaczego ten temat" (ux-plan §3.5, M5 step 5a). Opened from
// the calendar and the review rail. Everything shown comes from stored
// data; nothing here makes an external call.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check, ChevronLeft } from "lucide-react";
import {
  Dash,
  KdBadge,
  kdBand,
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  StateTag,
  ui,
} from "@/components/ui.js";
import { EditItem, ItemButtons, WriteNowButton } from "@/components/app/calendar-forms.js";
import { TopicSources } from "@/components/app/topic-sources.js";
import { InfoTip } from "@/components/app/info-tip.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getTopic, MAX_SOURCES } from "@/lib/planning/topic.js";
import { latestUsdPln, moneyFromUsd } from "@/lib/fx.js";
import { materialForItem } from "@/lib/planning/material.js";
import { getDb } from "@/db/index.js";
import { canWriteNow } from "@/lib/articles/handoff.js";
import { planLimits } from "@/lib/limits.js";
import { getAccess } from "@/lib/customers.js";
import { getConfig } from "@/lib/config.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("topic");

export default async function TopicPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Topic params={params} />
      </Suspense>
    </div>
  );
}

async function Topic({ params }) {
  const { id, itemId } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site || !/^[0-9a-f-]{36}$/.test(itemId)) notFound();
  const data = await getTopic(site.id, itemId);
  if (!data) notFound();
  const [material, limits, access, usdPln] = await Promise.all([
    materialForItem(getDb(), itemId),
    planLimits(customerId),
    getAccess(customerId),
    latestUsdPln(),
  ]);
  const cpc = moneyFromUsd(data.metrics.cpc, usdPln);
  const t = await getTranslations("Topic");
  const tm = await getTranslations("Material");
  const tc = await getTranslations("Calendar");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  const { item, metrics } = data;
  const customer = item.origin === "customer";
  const live = item.status === "scheduled" || item.status === "reserve";
  const num = (v) => format.number(v, { useGrouping: "always" });
  const kdLabel = (v) => (kdBand(v) ? tk(`kdBand.${kdBand(v)}`) : null);
  const tz = { timeZone: site.timezone };
  const when = item.scheduledPublishAt
    ? format.dateTime(item.scheduledPublishAt, {
        weekday: "short",
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
        ...tz,
      })
    : t("reserve");
  const calendarHref = `/app/sites/${site.id}/calendar`;
  // "Napisz teraz" (D109): Pro writes at once; Starter sees it locked.
  const writeNowShown =
    Boolean(site.activeBriefVersionId) &&
    Boolean(access?.hasAccess) &&
    getConfig().articlePipeline &&
    canWriteNow(item);

  const meta = [
    t(`origin.${item.origin}`),
    data.cluster
      ? `${t("cluster", { cluster: data.cluster })}${data.isPillar ? ` (${t("pillar")})` : ""}`
      : null,
    item.status === "scheduled" && item.writeStartAt
      ? t("writeStart", {
          date: format.dateTime(item.writeStartAt, { day: "numeric", month: "long", ...tz }),
        })
      : null,
  ].filter(Boolean);

  const actions = [];
  if (item.editable && live) {
    if (item.topicApproval === "pending") actions.push("approve", "reject");
    else if (item.status === "scheduled") actions.push("swap");
  }

  const b = (chunks) => <b className="font-semibold">{chunks}</b>;
  const reasonText = (r) => {
    if (r.code === "links") {
      return t.rich("why.links", {
        b,
        pages: format.list(
          r.pages.map((p) => `„${p}”`),
          { type: "conjunction" },
        ),
      });
    }
    return t.rich(`why.${r.code}`, {
      b,
      kd: r.kd,
      portals: r.portals,
      volume: r.volume != null ? num(r.volume) : "",
      group: r.group != null ? num(r.group) : "",
      topic: r.topic ?? "",
    });
  };

  const Metric = ({ label, info, children }) => (
    <div className="border-line grid min-w-[9rem] flex-1 content-start gap-1 border-b px-4 py-3 sm:border-r sm:border-b-0 sm:last:border-r-0">
      <dt className="text-muted flex items-center gap-0.5 text-xs">
        {label}
        {info ? (
          <InfoTip label={tk("info.label", { column: label })}>{tk(`info.${info}`)}</InfoTip>
        ) : null}
      </dt>
      <dd className="flex items-center gap-1.5 text-base font-semibold">{children}</dd>
    </div>
  );
  const noData = <Dash label={t("metrics.noData")} />;

  return (
    <>
      <nav aria-label={t("crumb")} className="text-muted text-small flex items-center gap-1">
        <Link href={calendarHref} className={`${ui.link} text-muted`}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          {t("crumb")}
        </Link>
        <span aria-hidden="true">›</span>
        <span>{when}</span>
      </nav>

      <PageHeader
        title={item.title}
        sub={meta.join(" · ")}
        actions={
          item.editable && live ? (
            <>
              <EditItem siteId={site.id} item={item} customer={customer} />
              {actions.length ? (
                <ItemButtons siteId={site.id} itemId={item.id} actions={actions} />
              ) : null}
              {writeNowShown ? (
                <WriteNowButton siteId={site.id} itemId={item.id} locked={!limits.instantWriting} />
              ) : null}
            </>
          ) : null
        }
      >
        {item.topicApproval === "pending" ? (
          <StateTag status="check">{tc("item.badge.pending")}</StateTag>
        ) : null}
        {!customer && item.customerEditedAt ? (
          <span className="text-muted text-xs">{tc("item.badge.edited")}</span>
        ) : null}
      </PageHeader>

      {data.article ? (
        <Notice>
          {t("written")}{" "}
          <Link
            href={`/app/sites/${site.id}/articles/${data.article.id}`}
            className="font-medium underline underline-offset-2"
          >
            {t("openArticle")}
          </Link>
        </Notice>
      ) : !item.editable && live ? (
        <Notice>{t("lockedNote")}</Notice>
      ) : null}

      <section aria-label={t("metrics.label")} className={ui.panel}>
        <dl className="flex flex-col sm:flex-row sm:flex-wrap">
          <Metric label={t("metrics.keyword")}>{metrics.keyword}</Metric>
          <Metric label={t("metrics.volume")} info="volume">
            {metrics.volume != null ? num(metrics.volume) : noData}
          </Metric>
          {metrics.groupVolume != null ? (
            <Metric label={t("metrics.group")}>
              {t("metrics.perMonth", { volume: num(metrics.groupVolume) })}
            </Metric>
          ) : null}
          <Metric label={t("metrics.kd")} info="kd">
            {metrics.kd != null ? (
              <KdBadge value={metrics.kd} label={kdLabel(metrics.kd)} />
            ) : (
              noData
            )}
          </Metric>
          <Metric label={t("metrics.intent")}>
            {metrics.intent && t.has(`intent.${metrics.intent}`)
              ? t(`intent.${metrics.intent}`)
              : noData}
          </Metric>
          <Metric label={t("metrics.cpc")} info={cpc?.currency === "USD" ? "cpcUsd" : "cpc"}>
            {cpc
              ? format.number(cpc.amount, { style: "currency", currency: cpc.currency })
              : noData}
          </Metric>
        </dl>
      </section>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="grid gap-5">
          <Panel title={t("why.title")} context={t("why.context")}>
            {data.reasons.length ? (
              <ul className="grid">
                {data.reasons.map((r) => (
                  <li
                    key={r.code}
                    className="border-line grid grid-cols-[1.25rem_1fr] gap-2 border-b py-2 text-sm last:border-b-0"
                  >
                    <Check
                      size={15}
                      strokeWidth={2.25}
                      aria-hidden="true"
                      className="text-ok mt-[3px]"
                    />
                    <span>{reasonText(r)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted text-sm">{t("why.none")}</p>
            )}
          </Panel>

          <Panel
            title={t("phrases.title")}
            context={tk("count", { count: data.phrases.length })}
            padded={false}
          >
            <div className="relative overflow-x-auto">
              <table className={ui.table}>
                <thead>
                  <tr>
                    <th scope="col" className={ui.th}>
                      {t("phrases.keyword")}
                    </th>
                    <th scope="col" className={ui.th}>
                      {t("phrases.role")}
                    </th>
                    <th scope="col" className={`${ui.th} ${ui.num}`}>
                      {t("phrases.volume")}
                    </th>
                    <th scope="col" className={ui.th}>
                      {t("phrases.kd")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.phrases.map((p) => (
                    <tr key={p.keyword}>
                      <td className={`${ui.td} font-medium`}>{p.keyword}</td>
                      <td className={`${ui.td} text-muted`}>{t(`phrases.${p.role}`)}</td>
                      <td className={`${ui.td} ${ui.num}`}>
                        {p.searchVolume != null ? num(p.searchVolume) : noData}
                      </td>
                      <td className={ui.td}>
                        <KdBadge value={p.keywordDifficulty} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>

        <div className="grid gap-5">
          <Panel
            title={t("serp.title")}
            context={
              data.serp
                ? t("serp.checked", {
                    date: format.dateTime(data.serp.fetchedAt, {
                      day: "numeric",
                      month: "short",
                      ...tz,
                    }),
                  })
                : null
            }
            padded={!data.serp?.top.length}
          >
            {data.serp?.top.length ? (
              <ol className="grid">
                {data.serp.top.map((r) => (
                  <li
                    key={`${r.position}-${r.url}`}
                    className="border-line grid grid-cols-[1.75rem_1fr_auto] items-start gap-2 border-b px-4 py-2.5 text-sm last:border-b-0"
                  >
                    <span className="text-muted tabular-nums">{r.position}</span>
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{r.domain ?? r.url}</span>
                      {r.title ? (
                        <span className="text-muted block truncate text-xs">{r.title}</span>
                      ) : null}
                    </span>
                    {r.type ? <Pill>{t(`serp.type.${r.type}`)}</Pill> : <span />}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-muted text-sm">{t("serp.none")}</p>
            )}
          </Panel>

          <Panel title={t("paa.title")} context={data.paa.length ? t("paa.context") : null}>
            {data.paa.length ? (
              <ul className="grid list-disc gap-1.5 pl-5 text-sm">
                {data.paa.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted text-sm">{t("paa.none")}</p>
            )}
          </Panel>

          {material ? (
            <Panel title={tm("material.title")}>
              <p className="text-muted text-sm">
                {tm(material.sourceMode === "only_mine" ? "material.onlyMine" : "material.mixed")}
              </p>
              {material.links?.length ? (
                <div className="grid gap-1">
                  <p className={ui.label}>{tm("material.links")}</p>
                  <ul className="grid gap-1 text-sm">
                    {material.links.map((l) => (
                      <li key={l.url} className="break-all">
                        {l.description}:{" "}
                        <a href={l.url} className={ui.link} target="_blank" rel="noreferrer">
                          {l.url}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <details className="text-sm">
                <summary className={`${ui.link} cursor-pointer`}>{tm("material.show")}</summary>
                <p className="mt-2 max-h-[32rem] overflow-y-auto whitespace-pre-line">
                  {material.text}
                </p>
              </details>
            </Panel>
          ) : null}

          <Panel title={t("notes.title")} context={t("notes.context")}>
            <p className="text-muted text-sm">{t("notes.lead")}</p>
            <div className="grid gap-1">
              <p className={ui.label}>{t("notes.label")}</p>
              <p className="text-sm whitespace-pre-line">{item.notes || t("notes.empty")}</p>
            </div>
            <TopicSources
              siteId={site.id}
              itemId={item.id}
              sources={data.sources}
              sourceMode={item.sourceMode}
              editable={item.editable && live}
              max={MAX_SOURCES}
            />
          </Panel>
        </div>
      </div>
    </>
  );
}
