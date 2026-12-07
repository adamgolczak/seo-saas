// Ustawienia (ux-plan §2): publishing days and hour (moved from the
// calendar), article approval mode and window, topic approval.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader, PageSkeleton, Panel, TextLink } from "@/components/ui.js";
import { ApprovalForm, ScheduleForm } from "@/components/app/settings-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";

export default async function SettingsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Settings params={params} />
      </Suspense>
    </div>
  );
}

async function Settings({ params }) {
  const { id } = await params;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Settings");
  return (
    <>
      <PageHeader title={t("title")} sub={t("lead")} />

      <div className="grid items-start gap-5 xl:grid-cols-2">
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
          {site.presetForceManualApproval ? (
            <p className="text-sm">{t("approval.forced")}</p>
          ) : (
            <ApprovalForm
              siteId={site.id}
              approvalMode={site.approvalMode}
              autoAfterDays={site.autoAfterDays}
              topicApproval={site.topicApprovalRequired}
            />
          )}
        </Panel>
      </div>
    </>
  );
}
