// Shared by the profile overview and its section pages (D80): the site,
// the newest profile version, the running job and the screen's view model,
// plus the header every profile page starts with.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Notice, PageHeader, TextLink, WorkProgress } from "@/components/ui.js";
import { failedOnPassword } from "@/lib/site-auth.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { FIELD_BY_PATH } from "@/lib/brief/fields.js";
import { ACTIVE_STATUSES, getLatestRun, getLatestVersion } from "@/lib/brief/runs.js";
import { briefView } from "@/lib/brief/status.js";
import { briefProgress, progressProps } from "@/lib/progress.js";

export async function loadBrief(params) {
  const { id } = await params;
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const [version, run] = await Promise.all([getLatestVersion(site.id), getLatestRun(site.id)]);
  const busy = Boolean(run && ACTIVE_STATUSES.includes(run.status));
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const brief = version?.content ?? null;
  return {
    user,
    site,
    version,
    run,
    busy,
    brief,
    canStart: connected || user.role === "admin",
    view: brief ? briefView(brief, { settingsMoved: Boolean(site.activeBriefVersionId) }) : null,
  };
}

/** Title, the running job's progress or its failure, and live refresh. */
export async function BriefHeader({ data, title, sub, children }) {
  const t = await getTranslations("Brief");
  const tp = await getTranslations("Progress");
  const { run, busy, user, site } = data;
  const runPath = run?.request?.startsWith("field:") ? run.request.slice(6) : null;
  return (
    <>
      <LiveRefresh active={busy} />
      <PageHeader title={title} sub={sub}>
        {children}
      </PageHeader>
      {busy ? (
        <WorkProgress
          title={
            runPath
              ? t("run.field", {
                  field: FIELD_BY_PATH.has(runPath) ? t(`fields.${runPath}`) : t("authorsLink"),
                })
              : t("run.working")
          }
          away={tp("away")}
          {...progressProps(tp, briefProgress(run), run.updatedAt)}
        />
      ) : failedOnPassword(run) ? (
        <Notice tone="error">
          {t("run.password")}{" "}
          <TextLink href={`/app/sites/${site.id}/settings#haslo`}>{t("run.passwordLink")}</TextLink>
        </Notice>
      ) : run?.status === "failed" ? (
        <Notice tone="error">
          {t("run.failed")}
          {user.role === "admin" && run.error
            ? ` ${t("run.failedDetail", { error: run.error })}`
            : ""}
        </Notice>
      ) : null}
    </>
  );
}
