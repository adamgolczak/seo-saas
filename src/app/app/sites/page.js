import { Suspense } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { listCustomerSites } from "@/lib/sites.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { AdminAddSiteForm } from "@/components/app/brief-forms.js";

export default async function SitesPage() {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Sites />
      </Suspense>
    </main>
  );
}

async function Sites() {
  const { user, customerId, access } = await requireCustomer();
  const t = await getTranslations("Sites");
  const format = await getFormatter();
  const rows = await listCustomerSites(customerId);
  return (
    <>
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      {!access?.hasAccess ? <Notice tone="warn">{t("noAccess")}</Notice> : null}
      {rows.length ? (
        <ul className="grid gap-3">
          {rows.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center gap-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700"
            >
              <Link
                href={`/app/sites/${s.id}`}
                className="font-medium underline underline-offset-4"
              >
                {s.name}
              </Link>
              <span className="text-muted text-sm">{s.url}</span>
              <ConnectionBadge status={s.connectionStatus} />
              <span className="text-muted ml-auto text-sm">
                {s.lastCheckinAt
                  ? t("lastCheckin", { when: format.relativeTime(s.lastCheckinAt) })
                  : t("neverCheckedIn")}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted">{t("empty")}</p>
      )}
      <section className="grid gap-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700">
        <h2 className="text-lg font-semibold">{t("howTo.title")}</h2>
        <ol className="grid list-decimal gap-2 pl-5">
          <li>
            {/* A file download from a route handler, not a page: plain <a>. */}
            <a href="/api/plugin/download/latest" download className="underline underline-offset-4">
              {t("howTo.download")}
            </a>
          </li>
          <li>{t("howTo.install")}</li>
          <li>{t("howTo.connect")}</li>
          <li>{t("howTo.confirm")}</li>
        </ol>
      </section>
      {user.role === "admin" && access?.hasAccess ? (
        <section className="grid gap-3 rounded-md border border-dashed border-neutral-400 p-4 dark:border-neutral-600">
          <h2 className="text-lg font-semibold">{t("adminAdd.title")}</h2>
          <p className="text-muted text-sm">{t("adminAdd.lead")}</p>
          <AdminAddSiteForm />
        </section>
      ) : null}
    </>
  );
}
