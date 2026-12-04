import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { TextLink } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listKeywordBank } from "@/lib/planning/calendar.js";

export default async function KeywordsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-5xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Keywords params={params} />
      </Suspense>
    </main>
  );
}

async function Keywords({ params }) {
  const { id } = await params;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Keywords");
  const rows = await listKeywordBank(site.id);
  const none = t("noData");
  const th = "px-2 py-1 text-left font-medium";
  const td = "px-2 py-1 align-top";
  return (
    <>
      <p>
        <TextLink href={`/app/sites/${site.id}/calendar`}>{t("back")}</TextLink>
      </p>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p className="text-sm">{t("lead")}</p>
      {rows.length ? (
        <>
          <p className="text-muted text-sm">{t("count", { count: rows.length })}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-neutral-300 dark:border-neutral-700">
                <tr>
                  <th className={th}>{t("col.keyword")}</th>
                  <th className={th}>{t("col.volume")}</th>
                  <th className={th}>{t("col.kd")}</th>
                  <th className={th}>{t("col.intent")}</th>
                  <th className={th}>{t("col.role")}</th>
                  <th className={th}>{t("col.priority")}</th>
                  <th className={th}>{t("col.cluster")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.id} className="border-b border-neutral-200 dark:border-neutral-800">
                    <td className={td}>
                      {k.keyword}
                      {k.coveredByUrl ? (
                        <span className="text-muted block text-xs">{t("covered")}</span>
                      ) : null}
                      {k.skipReason ? (
                        <span className="text-muted block text-xs">{k.skipReason}</span>
                      ) : null}
                    </td>
                    <td className={td}>{k.searchVolume ?? none}</td>
                    <td className={td}>{k.keywordDifficulty ?? none}</td>
                    <td className={td}>{k.intent ? t(`intent.${k.intent}`) : none}</td>
                    <td className={td}>{k.role ? t(`role.${k.role}`) : "—"}</td>
                    <td className={td}>{k.priority ?? "—"}</td>
                    <td className={td}>{k.cluster ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="text-muted text-sm">{t("empty")}</p>
      )}
    </>
  );
}
