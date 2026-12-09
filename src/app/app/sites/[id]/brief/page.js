// "Profil firmy" → "Przegląd profilu" (M3, split into pages in D80): the
// state of every part of the profile, all open AI questions in one list
// (each links to its field), guidelines and the approve button. The
// fields themselves live on the section pages (./[section]).
import { Suspense } from "react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { PageSkeleton, Panel, StatusDot, TextLink, ui } from "@/components/ui.js";
import { BriefSection } from "@/components/app/brief-section.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { ApproveButton, GuidelinesForm, StartBriefButton } from "@/components/app/brief-forms.js";
import { guidelinesProposal } from "@/lib/brief/merge.js";
import { BriefHeader, loadBrief } from "./load.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("brief");

export default async function BriefPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Overview params={params} />
      </Suspense>
    </div>
  );
}

async function Overview({ params }) {
  const data = await loadBrief(params);
  const { site, version, run, busy, brief, view, canStart } = data;
  const t = await getTranslations("Brief");
  const tn = await getTranslations("Shell.nav.briefPages");
  const format = await getFormatter();
  const base = `/app/sites/${site.id}/brief`;
  const header = <BriefHeader data={data} title={t("title")} sub={site.name} />;

  if (!brief) {
    return (
      <>
        {header}
        {!busy ? <p>{t("empty")}</p> : null}
        {!busy && canStart ? (
          <StartBriefButton siteId={site.id} label={t(run ? "refresh" : "start")} />
        ) : null}
        {!busy && !canStart ? (
          <ConnectFirstNotice site={site}>{t("connectFirstLead")}</ConnectFirstNotice>
        ) : null}
      </>
    );
  }

  const isDraft = version.status === "draft";
  // F40: an approved profile says how much is optional, not "to check".
  const openFields = view.check + view.pages.reduce((n, p) => n + p.empty, 0);
  const findings = brief.site_findings ?? [];
  const publishing = view.sections.get("publishing");

  // Where "Odpowiedz" takes the customer for each question.
  const answerHref = (q) => {
    if (q.inSettings) return { href: `/app/sites/${site.id}/settings`, label: t("settingsLink") };
    if (q.target && !q.hidden)
      return {
        href: q.page === "overview" ? `#f-${q.target}` : `${base}/${q.page}#f-${q.target}`,
        label: t("questions.goTo"),
      };
    if (q.field?.startsWith?.("authors"))
      return { href: `/app/sites/${site.id}/authors`, label: t("authorsLink") };
    return null;
  };
  const whereLabel = (q) => {
    if (!q.target || q.hidden) return null;
    const field = t(`fields.${q.target}`);
    return q.page && q.page !== "overview" ? `${tn(q.page)} · ${field}` : field;
  };

  return (
    <>
      {header}
      <p className="text-muted text-small -mt-6">
        {t("versionInfo", {
          no: version.versionNo,
          when: format.dateTime(version.createdAt, { dateStyle: "medium", timeStyle: "short" }),
        })}{" "}
        ·{" "}
        {version.status === "approved" && openFields
          ? t("approvedOpen", { count: openFields })
          : t(`status.${version.status}`)}
      </p>

      {isDraft ? (
        <section className="bg-warn-soft grid justify-items-start gap-3 rounded-lg p-4">
          <p className="text-ink">
            {site.activeBriefVersionId ? t("newDraftNotice") : t("draftNotice")}
          </p>
          <ApproveButton siteId={site.id} versionId={version.id} />
        </section>
      ) : null}

      {/* One column (F40): questions first, then the parts with their
          counts; the sidebar sub-menu is the other way between parts. */}
      <div className={ui.sections}>
        {view.questions.length ? (
          <Panel
            title={t("questions.title")}
            context={t("questions.count", { count: view.questions.length })}
            padded={false}
          >
            <p className="text-muted text-sm">{t("questions.lead")}</p>
            <ol className="divide-line grid divide-y">
              {view.questions.map((q, i) => {
                const go = answerHref(q);
                const where = whereLabel(q);
                return (
                  <li key={i} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 py-3">
                    <span className="text-muted pt-px text-sm tabular-nums">{i + 1}.</span>
                    <div className="grid gap-1">
                      <p className="text-sm leading-relaxed">{q.question}</p>
                      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {where ? <span className="text-muted">{where}</span> : null}
                        {go ? (
                          <Link href={go.href} className={`${ui.link} text-small`}>
                            {go.label}
                          </Link>
                        ) : null}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Panel>
        ) : null}

        <Panel title={t("overview.sectionsTitle")} padded={false}>
          <ul className="divide-line grid divide-y">
            {view.pages.map((p) => (
              <li key={p.key}>
                <Link href={`${base}/${p.key}`} className="group flex items-center gap-3 py-3">
                  <StatusDot status={p.status} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="group-hover:text-accent-hover font-medium transition-colors">
                      {tn(p.key)}
                    </span>
                    <span className={`text-xs ${p.check ? "text-warn font-medium" : "text-muted"}`}>
                      {p.check
                        ? t("overview.check", { count: p.check })
                        : p.empty
                          ? t("overview.empty", { count: p.empty })
                          : t("state.ok")}
                    </span>
                  </span>
                  <ChevronRight
                    size={16}
                    strokeWidth={1.7}
                    aria-hidden="true"
                    className="text-muted group-hover:text-accent flex-none transition-colors"
                  />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel title={t("guidelines.title")}>
          <p className="text-muted text-sm">{t("guidelines.lead")}</p>
          <GuidelinesForm
            siteId={site.id}
            value={site.guidelines}
            proposal={guidelinesProposal(brief, site.guidelines)}
          />
        </Panel>

        {publishing?.fields.length ? (
          <BriefSection section={publishing} siteId={site.id} busy={busy}>
            {site.activeBriefVersionId ? (
              <p className="text-muted text-sm">
                {t("approvalInSettings")}{" "}
                <TextLink href={`/app/sites/${site.id}/settings`}>{t("settingsLink")}</TextLink>
              </p>
            ) : null}
          </BriefSection>
        ) : null}

        {findings.length ? (
          <Panel title={t("findings.title")}>
            <ul className="grid list-disc gap-1.5 pl-5 text-sm">
              {findings.map((f, i) => (
                <li key={i}>
                  {f.code && t.has(`findings.${f.code}`) ? t(`findings.${f.code}`) : f.finding}
                </li>
              ))}
            </ul>
          </Panel>
        ) : null}

        <div className="grid justify-items-start gap-2">
          {/* The next step after the profile; it leaves the page, so "→". */}
          <TextLink href={`/app/sites/${site.id}/authors`}>{t("authorsNext")}</TextLink>
          {canStart ? (
            <StartBriefButton
              siteId={site.id}
              label={t("refresh")}
              confirm
              asLink
              disabled={busy}
            />
          ) : null}
        </div>
      </div>
    </>
  );
}
