import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArchiveSiteForm } from "@/components/app/archive-site-form.js";
import { ComplimentaryForm } from "@/components/app/complimentary-form.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { ResetLimitForm } from "@/components/app/reset-limit-form.js";
import { listCustomersForAdmin } from "@/lib/customers.js";
import { listSitesForAdmin } from "@/lib/sites.js";
import { requireAdmin } from "@/lib/session.js";
import { PageSkeleton, ui } from "@/components/ui.js";

export default async function AdminPage() {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Customers />
        <Sites />
      </Suspense>
    </div>
  );
}

const ymdWarsaw = (d) =>
  d ? new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }) : null;

async function Customers() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await listCustomersForAdmin();
  return (
    <>
      <h1 className="page-title">{t("title")}</h1>
      {rows.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("owner")}</th>
                <th className={ui.th}>{t("access")}</th>
                <th className={ui.th}>{t("until")}</th>
                <th className={ui.th}>{t("complimentary")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={ui.td}>{r.name}</td>
                  <td className={ui.td}>{r.owner_email}</td>
                  <td className={ui.td}>
                    {r.has_access ? t("yes") : t("no")} ({r.reason}
                    {r.past_due ? `, ${t("pastDue")}` : ""})
                  </td>
                  <td className={ui.td}>
                    {r.access_until
                      ? format.dateTime(new Date(r.access_until), { dateStyle: "medium" })
                      : ""}
                  </td>
                  <td className={ui.td}>
                    <ComplimentaryForm
                      customerId={r.id}
                      until={ymdWarsaw(r.complimentary_until)}
                      note={r.complimentary_note}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** All non-archived sites; "Archiwizuj" frees a URL for its real owner (D43). */
async function Sites() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await listSitesForAdmin();
  return (
    <section className="grid gap-3">
      <h2 className="page-title mt-4">{t("sitesTitle")}</h2>
      {rows.length === 0 ? (
        <p className="text-muted">{t("sitesEmpty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("site")}</th>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("connection")}</th>
                <th className={ui.th}>{t("lastCheckin")}</th>
                <th className={ui.th}>{t("planLimit")}</th>
                <th className={ui.th}>{t("archive")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className={ui.td}>
                    {s.home_url_key ?? s.url}
                    <div className="text-muted text-xs">{s.id}</div>
                  </td>
                  <td className={ui.td}>
                    {s.customer_name}
                    <div className="text-muted text-xs">{s.owner_email}</div>
                  </td>
                  <td className={ui.td}>
                    <ConnectionBadge status={s.connection_status} />
                  </td>
                  <td className={ui.td}>
                    {s.last_checkin_at
                      ? format.dateTime(new Date(s.last_checkin_at), {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : "—"}
                  </td>
                  <td className={ui.td}>
                    <ResetLimitForm siteId={s.id} />
                    {s.last_limit_reset_at ? (
                      <div className="text-muted text-xs">
                        {t("lastReset", {
                          when: format.dateTime(new Date(s.last_limit_reset_at), {
                            dateStyle: "short",
                            timeStyle: "short",
                          }),
                        })}
                      </div>
                    ) : null}
                  </td>
                  <td className={ui.td}>
                    <ArchiveSiteForm siteId={s.id} url={s.home_url_key ?? s.url} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
