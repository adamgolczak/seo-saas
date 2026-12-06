import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { kdBand, KdBadge, PageHeader, PageSkeleton, ui } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listKeywordBank } from "@/lib/planning/calendar.js";

export default async function KeywordsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-5xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Keywords params={params} />
      </Suspense>
    </div>
  );
}

async function Keywords({ params }) {
  const { id } = await params;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Keywords");
  const rows = await listKeywordBank(site.id);
  const format = await getFormatter();
  const none = t("noData");
  // Polish CLDR skips grouping below 10 000; DESIGN.md wants "1 300".
  const num = (v) => (v == null ? none : format.number(v, { useGrouping: "always" }));
  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />
      {rows.length ? (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <caption className="text-muted border-line border-b px-4 py-3 text-left text-xs">
              {t("count", { count: rows.length })}
            </caption>
            <thead>
              <tr>
                <th className={ui.th}>{t("col.keyword")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("col.volume")}</th>
                <th className={ui.th}>{t("col.kd")}</th>
                <th className={ui.th}>{t("col.intent")}</th>
                <th className={ui.th}>{t("col.role")}</th>
                <th className={`${ui.th} ${ui.num}`}>{t("col.priority")}</th>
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
                      <span className={skipped ? "" : "font-medium"}>{k.keyword}</span>
                      {k.coveredByUrl ? (
                        <span className="text-muted block text-xs">{t("covered")}</span>
                      ) : null}
                      {k.skipReason ? (
                        <span className="text-muted block text-xs">{k.skipReason}</span>
                      ) : null}
                    </td>
                    <td className={`${ui.td} ${ui.num}`}>{num(k.searchVolume)}</td>
                    <td className={`${ui.td} whitespace-nowrap`}>
                      {band ? (
                        <KdBadge value={k.keywordDifficulty} label={t(`kdBand.${band}`)} />
                      ) : (
                        none
                      )}
                    </td>
                    <td className={`${ui.td} whitespace-nowrap`}>
                      {k.intent ? t(`intent.${k.intent}`) : none}
                    </td>
                    <td className={`${ui.td} whitespace-nowrap`}>
                      {k.role ? t(`role.${k.role}`) : "—"}
                    </td>
                    <td className={`${ui.td} ${ui.num}`}>{k.priority ?? "—"}</td>
                    <td className={ui.td}>{k.cluster ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted">{t("empty")}</p>
      )}
    </>
  );
}
