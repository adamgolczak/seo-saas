// Authors screen (M3): who signs the articles, what each author knows,
// optional style notes, and the default author. On Pro also where the
// author's review link goes and whether they may approve through it (D108).
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { AddAuthorButton, AuthorForm, NewAuthorForm } from "@/components/app/brief-forms.js";
import { AuthorReviewForm } from "@/components/app/review-link-forms.js";
import { planLimits } from "@/lib/limits.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getLatestVersion, listAuthorCandidates, listSiteAuthors } from "@/lib/brief/runs.js";

export default async function AuthorsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Authors params={params} />
      </Suspense>
    </div>
  );
}

const box = ui.box;

async function Authors({ params }) {
  const { id } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Authors");
  const [authors, candidates, version] = await Promise.all([
    listSiteAuthors(site.id),
    listAuthorCandidates(site.id),
    getLatestVersion(site.id),
  ]);
  // Review links (D108): the author's e-mail and "Może akceptować", Pro only.
  const { reviewLinks: linksAllowed } = await planLimits(customerId);
  const skipped = version?.content?.skipped_users ?? [];
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const wpError = (code) =>
    t.has(`wpErrors.${code}`) ? t(`wpErrors.${code}`) : t("wpErrors.other", { code });
  const empty = authors.length === 0;
  // Not connected: the notice says why, no dead form (F32).
  const newPanel = connected ? (
    <Panel title={t("new.title")}>
      <p className="text-muted text-sm">{t("new.lead")}</p>
      <NewAuthorForm siteId={site.id} reviewLinks={linksAllowed} />
    </Panel>
  ) : null;
  const candidatesPanel = candidates.length ? (
    <Panel title={t("add.title")}>
      <ul className="grid gap-2">
        {candidates.map((c) => (
          <li key={c.wpUserId} className="flex flex-wrap items-center gap-3">
            <span>
              {c.displayName} <span className="text-muted text-sm">({c.roles.join(", ")})</span>
            </span>
            <AddAuthorButton siteId={site.id} wpUserId={c.wpUserId} />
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
  ) : null;

  return (
    <>
      <LiveRefresh active={authors.some((a) => a.wpState === "creating")} />
      <PageHeader
        title={t("title")}
        sub={`${t("lead")} ${linksAllowed ? t("leadReview") : t("leadReviewPro")}`}
      />
      <ConnectFirstNotice site={site}>{t("new.connectFirst")}</ConnectFirstNotice>

      {empty ? (
        // No authors yet (J.7 follow-up, D152): the forms are the page, one
        // readable column; existing WordPress users first (one click).
        <div className={`${ui.sections} max-w-3xl`}>
          {connected ? (
            <p className="text-muted">{t(candidates.length ? "none" : "noneNew")}</p>
          ) : null}
          {candidatesPanel}
          {newPanel}
        </div>
      ) : (
        <div className="grid items-start gap-12 xl:grid-cols-[minmax(0,1fr)_24rem]">
          <div className="grid min-w-0 gap-5">
            {authors.map((a) => (
              <section key={a.id} className={`${box} ${a.active ? "" : "opacity-70"}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="panel-title">{a.name}</h2>
                  {a.isDefault ? (
                    <span className="border-ok text-ok rounded-full border px-2 py-0.5 text-xs">
                      {t("isDefault")}
                    </span>
                  ) : null}
                  {!a.active ? (
                    <span className="border-line rounded-full border px-2 py-0.5 text-xs">
                      {t("inactive")}
                    </span>
                  ) : null}
                  {linksAllowed && a.consentRequired ? (
                    <span className="border-line rounded-full border px-2 py-0.5 text-xs">
                      {t("consentBadge")}
                    </span>
                  ) : null}
                </div>
                {a.wpState === "creating" ? <p className="text-sm">{t("creating")}</p> : null}
                {a.wpState === "failed" ? (
                  <p className="text-bad text-sm">{t("failed", { reason: wpError(a.wpError) })}</p>
                ) : null}
                {a.wpState === "ok" && a.wpError ? (
                  <p className="text-bad text-sm">{t("bioFailed")}</p>
                ) : null}
                {a.expertiseSource === "ai" ? (
                  <p className="text-warn text-sm">{t("aiFilled")}</p>
                ) : null}
                <AuthorForm siteId={site.id} author={a} />
                {linksAllowed && a.wpUserId ? (
                  <AuthorReviewForm siteId={site.id} author={a} />
                ) : null}
              </section>
            ))}
          </div>
          <div className="grid min-w-0 gap-12">
            {candidatesPanel}
            {newPanel}
          </div>
        </div>
      )}
    </>
  );
}
