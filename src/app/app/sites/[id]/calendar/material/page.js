// "Dodaj artykuł z materiałów" (D78, D79): notes, a transcript or a file,
// links to put in the article, date, "Tylko mój materiał".
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Notice, PageHeader, PageSkeleton, Panel, TextLink } from "@/components/ui.js";
import { MaterialForm } from "@/components/app/material-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getAccess } from "@/lib/customers.js";
import { minCustomerDate } from "@/lib/planning/schedule.js";
import { MATERIAL_MAX, MATERIAL_MIN, MAX_LINKS } from "@/lib/planning/material.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("material");

export default async function NewMaterialPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <NewMaterial params={params} />
      </Suspense>
    </div>
  );
}

async function NewMaterial({ params }) {
  const { id } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Material");
  const tc = await getTranslations("Calendar");
  const access = await getAccess(customerId);
  const hasBrief = Boolean(site.activeBriefVersionId);
  return (
    <>
      <PageHeader
        title={t("title")}
        sub={t("lead")}
        actions={<TextLink href={`/app/sites/${site.id}/calendar`}>{t("back")}</TextLink>}
      />
      {!hasBrief ? (
        <Notice tone="warn">
          {tc("needsBrief")}{" "}
          <TextLink href={`/app/sites/${site.id}/brief`}>{tc("openBrief")}</TextLink>
        </Notice>
      ) : !access?.hasAccess ? (
        <Notice tone="warn">{tc("noAccess")}</Notice>
      ) : (
        <MaterialForm
          siteId={site.id}
          siteUrl={site.url}
          minDate={minCustomerDate(site)}
          min={MATERIAL_MIN}
          max={MATERIAL_MAX}
          maxLinks={MAX_LINKS}
          verses={Boolean(site.presetVersePlaceholders)}
        />
      )}
    </>
  );
}
