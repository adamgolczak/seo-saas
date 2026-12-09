// "Dodaj autora" (D153): its own page, opened from the author list. Existing
// WordPress users first (one click each), then a new WordPress account.
// After either, the action goes back to the list.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { PageHeader, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { AddAuthorButton, NewAuthorForm } from "@/components/app/brief-forms.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { planLimits } from "@/lib/limits.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getLatestVersion, listAuthorCandidates } from "@/lib/brief/runs.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("authorNew");

export default async function NewAuthorPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <NewAuthor params={params} />
      </Suspense>
    </div>
  );
}

async function NewAuthor({ params }) {
  const { id } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Authors");
  const [candidates, version, { reviewLinks }] = await Promise.all([
    listAuthorCandidates(site.id),
    getLatestVersion(site.id),
    planLimits(customerId),
  ]);
  const skipped = version?.content?.skipped_users ?? [];
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const listHref = `/app/sites/${site.id}/authors`;

  return (
    <>
      <nav aria-label={t("title")} className="text-small">
        <Link href={listHref} className={`${ui.link} text-muted`}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          {t("title")}
        </Link>
      </nav>
      <PageHeader title={t("newPage.title")} sub={t("newPage.lead")} />
      <ConnectFirstNotice site={site}>{t("new.connectFirst")}</ConnectFirstNotice>

      {connected ? (
        <div className={ui.sections}>
          {candidates.length ? (
            <Panel title={t("newPage.fromWp")}>
              <p className="text-muted text-sm">{t("newPage.fromWpLead")}</p>
              <ul className="grid gap-3">
                {candidates.map((c) => (
                  <li key={c.wpUserId} className="flex flex-wrap items-center gap-3">
                    <span>
                      {c.displayName}{" "}
                      <span className="text-muted text-sm">({c.roles.join(", ")})</span>
                    </span>
                    <AddAuthorButton siteId={site.id} wpUserId={c.wpUserId} back />
                  </li>
                ))}
              </ul>
              {skipped.length ? (
                <details>
                  <summary className="cursor-pointer text-sm">{t("skipped")}</summary>
                  <ul className="text-muted grid list-disc gap-1 pl-5 text-sm">
                    {skipped.map((s) => (
                      <li key={s.id}>
                        #{s.id}: {s.reason}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </Panel>
          ) : null}

          <Panel title={t(candidates.length ? "newPage.newAccount" : "new.title")}>
            <p className="text-muted text-sm">{t("new.lead")}</p>
            <NewAuthorForm siteId={site.id} reviewLinks={reviewLinks} back />
          </Panel>
        </div>
      ) : null}
    </>
  );
}
