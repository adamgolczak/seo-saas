// Authors screen (M3): who signs the articles, what each author knows,
// optional style notes, and the default author. On Pro also where the
// author's review link goes and whether they may approve through it (D108).
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Plus } from "lucide-react";
import { ButtonLink, EmptyState, PageHeader, PageSkeleton, ui } from "@/components/ui.js";
import { AuthorForm } from "@/components/app/brief-forms.js";
import { AuthorReviewForm } from "@/components/app/review-link-forms.js";
import { planLimits } from "@/lib/limits.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { listAuthorCandidates, listSiteAuthors } from "@/lib/brief/runs.js";

export default async function AuthorsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-8">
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
  const [authors, candidates] = await Promise.all([
    listSiteAuthors(site.id),
    listAuthorCandidates(site.id),
  ]);
  // Review links (D108): the author's e-mail and "Może akceptować", Pro only.
  const { reviewLinks: linksAllowed } = await planLimits(customerId);
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const wpError = (code) =>
    t.has(`wpErrors.${code}`) ? t(`wpErrors.${code}`) : t("wpErrors.other", { code });
  const empty = authors.length === 0;
  const newHref = `/app/sites/${site.id}/authors/new`;
  const addLabel = (
    <>
      <Plus className="size-4" aria-hidden="true" />
      {t("addButton")}
    </>
  );

  return (
    <>
      <LiveRefresh active={authors.some((a) => a.wpState === "creating")} />
      <PageHeader
        title={t("title")}
        sub={`${t("lead")} ${linksAllowed ? t("leadReview") : t("leadReviewPro")}`}
        actions={
          // Adding is its own page (D153); outline once authors exist.
          connected && !empty ? <ButtonLink href={newHref}>{addLabel}</ButtonLink> : null
        }
      />
      <ConnectFirstNotice site={site}>{t("new.connectFirst")}</ConnectFirstNotice>

      {empty ? (
        // No authors yet: one filled button, the only thing to do here (J.3).
        connected ? (
          <EmptyState
            action={
              <ButtonLink href={newHref} variant="primary">
                {addLabel}
              </ButtonLink>
            }
          >
            {t(candidates.length ? "none" : "noneNew")}
          </EmptyState>
        ) : null
      ) : (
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
              {linksAllowed && a.wpUserId ? <AuthorReviewForm siteId={site.id} author={a} /> : null}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
