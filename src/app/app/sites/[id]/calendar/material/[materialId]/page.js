// One material (D78): topics being suggested → pick one (or an own title).
// Once picked it is a calendar item; this page sends the customer there.
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  TextLink,
  WorkProgress,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import {
  DiscardMaterialButton,
  PickTopicForm,
  RetryMaterialButton,
} from "@/components/app/material-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getMaterial } from "@/lib/planning/material.js";
import { minCustomerDate } from "@/lib/planning/schedule.js";
import { materialProgress, progressProps } from "@/lib/progress.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("materialItem");

export default async function MaterialPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Material params={params} />
      </Suspense>
    </div>
  );
}

/** The first words of the material, so pages of different materials differ (F10). */
function snippetOf(text, max = 60) {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, "")}…`;
}

async function Material({ params }) {
  const { id, materialId } = await params;
  const { customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site || !/^[0-9a-f-]{36}$/.test(materialId)) notFound();
  const material = await getMaterial(site.id, materialId);
  if (!material || material.status === "discarded") notFound();
  const calendarHref = `/app/sites/${site.id}/calendar`;
  if (material.status === "used") redirect(`${calendarHref}/${material.calendarItemId}`);
  const t = await getTranslations("Material");
  const tp = await getTranslations("Progress");
  const format = await getFormatter();
  const suggesting = material.status === "suggesting";
  // Only topics whose phrase data arrived are offered (all of them once ready).
  const suggestions =
    material.status === "ready" && Array.isArray(material.suggestions) ? material.suggestions : [];

  return (
    <>
      <LiveRefresh active={suggesting} />
      <PageHeader
        title={t("title")}
        sub={t("sub", {
          date: format.dateTime(new Date(material.createdAt), {
            day: "numeric",
            month: "long",
            hour: "2-digit",
            minute: "2-digit",
            timeZone: site.timezone,
          }),
          snippet: snippetOf(material.text),
          state: t(`state.${material.status}`),
        })}
        actions={<TextLink href={calendarHref}>{t("back")}</TextLink>}
      />
      <div className="grid items-start gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="grid min-w-0 gap-5">
          {suggesting ? (
            <WorkProgress
              title={t("work.title")}
              away={tp("away")}
              {...progressProps(tp, materialProgress(material), material.updatedAt)}
            />
          ) : null}
          {material.status === "failed" ? (
            <Notice tone="warn" bodyClassName="grid gap-2">
              <p className="font-semibold">{t("failed.title")}</p>
              <p>{t("failed.lead")}</p>
              <RetryMaterialButton siteId={site.id} materialId={material.id} />
            </Notice>
          ) : null}
          {!suggesting ? (
            <Panel title={t("pick.title")}>
              {suggestions.length ? <p className="text-muted text-sm">{t("pick.lead")}</p> : null}
              <PickTopicForm
                siteId={site.id}
                materialId={material.id}
                suggestions={suggestions.map((s) => ({
                  primary_keyword: s.primary_keyword,
                  title: s.title,
                  angle: s.angle,
                  target_word_count: s.target_word_count,
                  clash: s.clash,
                  search_volume: s.search_volume ?? null,
                  keyword_difficulty: s.keyword_difficulty ?? null,
                }))}
                minDate={minCustomerDate(site)}
                wantedDate={material.wantedDate}
              />
            </Panel>
          ) : null}
        </div>
        <Panel title={t("material.title")}>
          <p className="text-muted text-sm">
            {t(material.sourceMode === "only_mine" ? "material.onlyMine" : "material.mixed")}
          </p>
          {material.links?.length ? (
            <ul className="grid gap-1 text-sm">
              {material.links.map((l) => (
                <li key={l.url} className="break-all">
                  {l.description}: <span className="text-muted">{l.url}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <details className="text-sm">
            <summary className="text-accent-hover cursor-pointer font-medium">
              {t("material.show")}
            </summary>
            <p className="mt-2 max-h-[32rem] overflow-y-auto whitespace-pre-line">
              {material.text}
            </p>
          </details>
          <DiscardMaterialButton siteId={site.id} materialId={material.id} />
        </Panel>
      </div>
    </>
  );
}
