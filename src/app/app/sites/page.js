import { Suspense } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, PageHeader, PageSkeleton, Panel } from "@/components/ui.js";
import { requireCustomer } from "@/lib/session.js";
import { listCustomerSites } from "@/lib/sites.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { AdminAddSiteForm } from "@/components/app/brief-forms.js";

export default async function SitesPage() {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Sites />
      </Suspense>
    </div>
  );
}

async function Sites() {
  const { user, customerId, access, scope } = await requireCustomer();
  const t = await getTranslations("Sites");
  const format = await getFormatter();
  const rows = await listCustomerSites(scope);
  return (
    <>
      <PageHeader title={t("title")} />
      {!access?.hasAccess ? <Notice tone="warn">{t("noAccess")}</Notice> : null}
      {rows.length ? (
        <ul className="border-line bg-surface divide-line divide-y rounded-lg border">
          {rows.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <div className="grid min-w-0 gap-0.5">
                <Link
                  href={`/app/sites/${s.id}`}
                  className="text-ink hover:text-accent-hover font-semibold underline-offset-4 hover:underline"
                >
                  {s.name}
                </Link>
                <span className="text-muted truncate text-xs">{s.url}</span>
              </div>
              <ConnectionBadge status={s.connectionStatus} />
              <span className="text-muted ml-auto text-xs">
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
      <Panel title={t("howTo.title")}>
        <ol className="grid list-decimal gap-2 pl-5">
          <li>
            {/* A file download from a route handler, not a page: plain <a>. */}
            <a
              href="/api/plugin/download/latest"
              download
              className="text-accent-hover decoration-accent/40 hover:decoration-accent underline underline-offset-4"
            >
              {t("howTo.download")}
            </a>
          </li>
          <li>{t("howTo.install")}</li>
          <li>{t("howTo.connect")}</li>
          <li>{t("howTo.confirm")}</li>
        </ol>
      </Panel>
      {user.role === "admin" && access?.hasAccess ? (
        <Panel title={t("adminAdd.title")} className="border-dashed">
          <p className="text-muted">{t("adminAdd.lead")}</p>
          <AdminAddSiteForm />
        </Panel>
      ) : null}
    </>
  );
}
