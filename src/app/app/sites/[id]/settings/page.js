// Ustawienia (ux-plan §2): publishing days and hour (moved from the
// calendar), article approval mode and window, topic approval, who may get
// a review link (D122), the public and WordPress addresses (D137), the
// site's .htaccess login (D139), "Tylko moje kategorie" (D142).
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { PageHeader, PageSkeleton, Panel, TextLink } from "@/components/ui.js";
import { ApprovalForm, ScheduleForm } from "@/components/app/settings-forms.js";
import { ReviewLinkModeForm } from "@/components/app/review-link-forms.js";
import { planLimits } from "@/lib/limits.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, newestPost, siteHost } from "@/lib/sites.js";
import { isHeadless, postsFolder, postsSlash, toPublicUrl, wpHomeUrl } from "@/lib/site-address.js";
import {
  HeadlessCheckButton,
  PostsFolderForm,
  PublicUrlForm,
} from "@/components/app/address-forms.js";
import { SiteAuthForm } from "@/components/app/site-auth-forms.js";
import { OnlyOwnCategoriesForm } from "@/components/app/category-forms.js";
import { hasSiteAuth } from "@/lib/site-auth.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("settings");

export default async function SettingsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Settings params={params} />
      </Suspense>
    </div>
  );
}

async function Settings({ params }) {
  const { id } = await params;
  const { customerId, scope, isOwner } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Settings");
  const tr = await getTranslations("ReviewLinks");
  const { reviewLinks: linksAllowed } = await planLimits(customerId);
  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />

      {/* J.3 spacing: 48 between sections and in the gutter (32 on the phone). */}
      <div className="grid items-start gap-12 max-sm:gap-8 xl:grid-cols-2">
        <Panel title={t("schedule.title")}>
          <ScheduleForm
            siteId={site.id}
            days={site.publishDays}
            time={String(site.publishTime).slice(0, 5)}
          />
          <TextLink href={`/app/sites/${site.id}/calendar`} className="justify-self-start">
            {t("calendarLink")}
          </TextLink>
        </Panel>

        <Panel title={t("approval.title")}>
          <ApprovalForm
            siteId={site.id}
            approvalMode={site.approvalMode}
            autoAfterDays={site.autoAfterDays}
            topicApproval={site.topicApprovalRequired}
            recommendManual={site.presetForceManualApproval}
            industry={
              ["church", "health", "legal_finance"].includes(site.industryCode)
                ? site.industryCode
                : null
            }
          />
        </Panel>

        <Panel title={tr("mode.title")}>
          <p className="text-muted text-sm">{tr("mode.lead")}</p>
          {linksAllowed ? (
            <ReviewLinkModeForm siteId={site.id} mode={site.reviewLinkMode} />
          ) : (
            <p className="text-muted text-sm">{tr("locked")}</p>
          )}
        </Panel>

        <Panel id="kategorie" title={t("categories.title")}>
          <OnlyOwnCategoriesForm siteId={site.id} value={site.onlyOwnCategories} />
          <TextLink href={`/app/sites/${site.id}/categories`} className="justify-self-start">
            {t("categories.link")}
          </TextLink>
        </Panel>

        <AddressPanel site={site} />

        <SiteAuthPanel site={site} isOwner={isOwner} />
      </div>
    </>
  );
}

/** D139: HTTP password protection (.htaccess); the owner sets it. */
async function SiteAuthPanel({ site, isOwner }) {
  const t = await getTranslations("Settings.siteAuth");
  const user = hasSiteAuth(site) ? site.httpAuthUser : null;
  return (
    <Panel id="haslo" title={t("title")}>
      <p className="text-muted text-sm">{t("lead")}</p>
      {isOwner ? (
        <SiteAuthForm siteId={site.id} user={user} />
      ) : (
        <p className="text-sm">{user ? t("set", { user }) : t("none")}</p>
      )}
      {user ? <p className="text-warn text-xs">{t("seoNote")}</p> : null}
    </Panel>
  );
}

/** D137: the public address (editable once connected) and WordPress's (from the plugin). */
async function AddressPanel({ site }) {
  const t = await getTranslations("Settings.address");
  if (!site.homeUrlKey) {
    return (
      <Panel title={t("title")}>
        <p className="text-muted text-sm">{t("notConnected")}</p>
      </Panel>
    );
  }
  const headless = isHeadless(site);
  const wp = wpHomeUrl(site);
  const fields = (
    <>
      <PublicUrlForm siteId={site.id} url={site.url} />
      <div className="grid gap-1 text-sm">
        <span className="font-medium">{t("wp")}</span>
        <span className="break-all">{wp}</span>
        <span className="text-muted text-xs">{t("wpHint")}</span>
      </div>
    </>
  );
  return (
    <Panel title={t("title")}>
      <p className="text-muted text-sm">{t("lead")}</p>
      {headless ? (
        <>
          <p className="text-sm">{t("headless", { wp: siteHost(wp), pub: siteHost(site.url) })}</p>
          {fields}
          <PostsFolder site={site} />
          <HeadlessResult site={site} />
          {/* One plain sentence; the REST field names are for whoever
              builds the front (F20). */}
          <div className="grid gap-1.5">
            <p className="text-muted text-xs">{t("note")}</p>
            <details className="text-muted text-xs">
              <summary className="text-ink w-fit cursor-pointer font-medium">
                {t("specialists")}
              </summary>
              <p className="mt-1.5">{t("noteTech")}</p>
            </details>
          </div>
        </>
      ) : (
        <details className="grid gap-3">
          <summary className="cursor-pointer text-sm font-medium">{t("toggle")}</summary>
          <div className="mt-3 grid gap-3">{fields}</div>
        </details>
      )}
    </Panel>
  );
}

/** D156: where the public site serves articles, with a preview on a real slug. */
async function PostsFolder({ site }) {
  const t = await getTranslations("Settings.address.posts");
  const post = await newestPost(site.id);
  const slug = post?.slug ? safeDecode(post.slug) : t("exampleSlug");
  const base = site.url.replace(/\/+$/, "");
  const samePath = post?.permalink
    ? toPublicUrl({ ...site, postsPath: "" }, post.permalink)
    : `${base}/${slug}/`;
  const detected = site.headlessCheck?.postsPathDetected?.postsPath;
  const state =
    site.postsPath == null ? "notSet" : detected === site.postsPath ? "detected" : "set";
  const known = site.postsPath || detected;
  return (
    <div className="border-line grid gap-2 border-t pt-3">
      <PostsFolderForm
        key={site.postsPath ?? ""}
        siteId={site.id}
        base={base}
        folder={postsFolder(site.postsPath)}
        slash={postsSlash(known)}
        slug={slug}
        samePath={samePath}
        state={state}
      />
    </div>
  );
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

async function HeadlessResult({ site }) {
  const t = await getTranslations("Settings.address.check");
  const format = await getFormatter();
  const r = site.headlessCheck;
  const problems = Array.isArray(r?.problems) ? r.problems : [];
  return (
    <div className="border-line grid gap-2 border-t pt-3">
      <h3 className="text-sm font-semibold">{t("title")}</h3>
      {!r ? (
        <p className="text-muted text-sm">{t("never")}</p>
      ) : (
        <>
          {problems.length ? (
            <ul className="grid list-disc gap-1.5 pl-5 text-sm">
              {problems.map((code) => (
                <li key={code} className="text-warn">
                  {t(`problems.${code}`, { wp: siteHost(r.wp?.url ?? "") })}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ok text-sm">{t("ok")}</p>
          )}
          <p className="text-muted text-xs">
            {t("pages", { pub: r.public?.url ?? "", wp: r.wp?.url ?? "" })}{" "}
            {site.headlessCheckedAt
              ? t("at", {
                  date: format.dateTime(site.headlessCheckedAt, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  }),
                })
              : null}
          </p>
        </>
      )}
      <HeadlessCheckButton siteId={site.id} />
    </div>
  );
}
