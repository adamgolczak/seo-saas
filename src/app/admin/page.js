import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArchiveSiteForm } from "@/components/app/archive-site-form.js";
import { ComplimentaryForm } from "@/components/app/complimentary-form.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { ResetLimitForm } from "@/components/app/reset-limit-form.js";
import { listCustomersForAdmin } from "@/lib/customers.js";
import { listSitesForAdmin } from "@/lib/sites.js";
import { requireAdmin } from "@/lib/session.js";

export default async function AdminPage() {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Customers />
        <Sites />
      </Suspense>
    </main>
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
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {rows.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-neutral-300 dark:border-neutral-700">
              <th className="py-2 pr-4">{t("customer")}</th>
              <th className="py-2 pr-4">{t("owner")}</th>
              <th className="py-2 pr-4">{t("access")}</th>
              <th className="py-2 pr-4">{t("until")}</th>
              <th className="py-2">{t("complimentary")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className="border-b border-neutral-200 align-top dark:border-neutral-800"
              >
                <td className="py-2 pr-4">{r.name}</td>
                <td className="py-2 pr-4">{r.owner_email}</td>
                <td className="py-2 pr-4">
                  {r.has_access ? t("yes") : t("no")} ({r.reason}
                  {r.past_due ? `, ${t("pastDue")}` : ""})
                </td>
                <td className="py-2 pr-4">
                  {r.access_until
                    ? format.dateTime(new Date(r.access_until), { dateStyle: "medium" })
                    : ""}
                </td>
                <td className="py-2">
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
      <h2 className="text-xl font-semibold">{t("sitesTitle")}</h2>
      {rows.length === 0 ? (
        <p className="text-muted">{t("sitesEmpty")}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-neutral-300 dark:border-neutral-700">
              <th className="py-2 pr-4">{t("site")}</th>
              <th className="py-2 pr-4">{t("customer")}</th>
              <th className="py-2 pr-4">{t("connection")}</th>
              <th className="py-2 pr-4">{t("lastCheckin")}</th>
              <th className="py-2 pr-4">{t("planLimit")}</th>
              <th className="py-2">{t("archive")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr
                key={s.id}
                className="border-b border-neutral-200 align-top dark:border-neutral-800"
              >
                <td className="py-2 pr-4">
                  {s.home_url_key ?? s.url}
                  <div className="text-muted text-xs">{s.id}</div>
                </td>
                <td className="py-2 pr-4">
                  {s.customer_name}
                  <div className="text-muted text-xs">{s.owner_email}</div>
                </td>
                <td className="py-2 pr-4">
                  <ConnectionBadge status={s.connection_status} />
                </td>
                <td className="py-2 pr-4">
                  {s.last_checkin_at
                    ? format.dateTime(new Date(s.last_checkin_at), {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })
                    : "—"}
                </td>
                <td className="py-2 pr-4">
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
                <td className="py-2">
                  <ArchiveSiteForm siteId={s.id} url={s.home_url_key ?? s.url} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
