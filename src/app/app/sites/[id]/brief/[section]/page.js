// One page of the company profile (D80): Firma, Rynek, Klienci, Ton i
// styl or Tematy, with its sections' field cards. Approval stays on the
// overview ("Przegląd profilu").
import { Suspense } from "react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageSkeleton, StatusDot, ui } from "@/components/ui.js";
import { BriefSection } from "@/components/app/brief-section.js";
import { PROFILE_PAGES, PROFILE_PAGE_KEYS } from "@/lib/brief/status.js";
import { BriefHeader, loadBrief } from "../load.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("briefSection", async ({ params }) => {
  const { section } = await params;
  const tn = await getTranslations("Shell.nav.briefPages");
  return { section: tn.has(section) ? tn(section) : section };
});

export default async function BriefSectionPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <SectionPage params={params} />
      </Suspense>
    </div>
  );
}

async function SectionPage({ params }) {
  const { section: key } = await params;
  if (!PROFILE_PAGE_KEYS.includes(key)) notFound();
  const data = await loadBrief(params);
  const base = `/app/sites/${data.site.id}/brief`;
  if (!data.brief) redirect(base);
  const t = await getTranslations("Brief");
  const tn = await getTranslations("Shell.nav");
  const page = data.view.pages.find((p) => p.key === key);
  const at = PROFILE_PAGES.findIndex((p) => p.key === key);
  const prev = PROFILE_PAGES[at - 1] ?? null;
  const next = PROFILE_PAGES[at + 1] ?? null;
  const isDraft = data.version.status === "draft";

  return (
    <>
      <nav aria-label={t("crumb")} className="text-muted text-small -mb-5 flex items-center gap-1">
        <Link href={base} className={`${ui.link} text-muted`}>
          {t("title")}
        </Link>
        <ChevronRight size={14} strokeWidth={1.7} aria-hidden="true" />
        <span aria-current="page">{tn(`briefPages.${key}`)}</span>
      </nav>
      <BriefHeader data={data} title={tn(`briefPages.${key}`)} sub={t(`pages.${key}`)}>
        <span className="text-muted text-small inline-flex items-center gap-1.5">
          <StatusDot status={page.status} />
          {page.check ? t("overview.check", { count: page.check }) : t(`state.${page.status}`)}
        </span>
      </BriefHeader>

      {isDraft ? (
        <p className="bg-warn-soft text-ink rounded-md px-3 py-2 text-sm">
          {t("draftOnSection")}{" "}
          <Link href={base} className="font-medium underline underline-offset-2">
            {t("toOverview")}
          </Link>
        </p>
      ) : null}

      {/* Field cards; the sidebar sub-menu and prev/next lead to the other
          parts (F40: no second list of parts on the page). */}
      <div className={ui.sections}>
        {page.sections.length ? (
          page.sections.map((s) => (
            <BriefSection key={s.key} section={s} siteId={data.site.id} busy={data.busy} />
          ))
        ) : (
          <p className="text-muted">{t("pageEmpty")}</p>
        )}

        <nav
          aria-label={t("pagesNav")}
          className="flex flex-wrap items-center justify-between gap-3 pt-1"
        >
          <Link href={prev ? `${base}/${prev.key}` : base} className={`${ui.link} text-small`}>
            <ChevronLeft size={16} strokeWidth={1.7} aria-hidden="true" />
            {prev ? tn(`briefPages.${prev.key}`) : tn("briefOverview")}
          </Link>
          <Link href={next ? `${base}/${next.key}` : base} className={`${ui.link} text-small`}>
            {next ? t("next", { page: tn(`briefPages.${next.key}`) }) : t("toOverview")}
            <ChevronRight size={16} strokeWidth={1.7} aria-hidden="true" />
          </Link>
        </nav>
      </div>
    </>
  );
}
