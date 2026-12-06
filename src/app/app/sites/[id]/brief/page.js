// Brief review screen (M3): the customer checks the AI-drafted business
// profile, answers its questions, edits any field and approves.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import {
  Notice,
  PageHeader,
  PageSkeleton,
  Panel,
  TextLink,
  WorkProgress,
} from "@/components/ui.js";
import { BriefField } from "@/components/app/brief-field.js";
import { ApproveButton, GuidelinesForm, StartBriefButton } from "@/components/app/brief-forms.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { FIELD_BY_PATH, SECTIONS, isEmptyValue } from "@/lib/brief/fields.js";

import { getPath, guidelinesProposal, needsReview } from "@/lib/brief/merge.js";
import {
  ACTIVE_STATUSES,
  SETTINGS_FIELDS,
  getLatestRun,
  getLatestVersion,
} from "@/lib/brief/runs.js";
import { briefProgress, progressProps } from "@/lib/progress.js";

export default async function BriefPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Brief params={params} />
      </Suspense>
    </div>
  );
}

/** Registry field a question or conflict path belongs to (itself or a parent). */
function fieldFor(path) {
  if (FIELD_BY_PATH.has(path)) return path;
  const parts = path.replace(/\[.*$/, "").split(".");
  while (parts.length > 1) {
    parts.pop();
    if (FIELD_BY_PATH.has(parts.join("."))) return parts.join(".");
  }
  return null;
}

async function Brief({ params }) {
  const { id } = await params;
  const { user, customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Brief");
  const tp = await getTranslations("Progress");
  const format = await getFormatter();
  const [version, run] = await Promise.all([getLatestVersion(site.id), getLatestRun(site.id)]);
  const busy = Boolean(run && ACTIVE_STATUSES.includes(run.status));
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const canStart = connected || user.role === "admin";
  const brief = version?.content;

  const runPath = run?.request?.startsWith("field:") ? run.request.slice(6) : null;
  const runNotice = busy ? (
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
  ) : run?.status === "failed" ? (
    <Notice tone="error">
      {t("run.failed")}
      {user.role === "admin" && run.error ? ` ${t("run.failedDetail", { error: run.error })}` : ""}
    </Notice>
  ) : null;

  const header = (
    <>
      <LiveRefresh active={busy} />
      <PageHeader title={t("title")} sub={site.name} />
      {runNotice}
    </>
  );

  if (!brief) {
    return (
      <>
        {header}
        {!busy ? <p>{t("empty")}</p> : null}
        {!busy && canStart ? (
          <StartBriefButton siteId={site.id} label={t(run ? "refresh" : "start")} />
        ) : null}
        {!busy && !canStart ? <Notice>{t("errors.connectFirst")}</Notice> : null}
      </>
    );
  }

  // Questions and conflicts, attached to the field they are about.
  const questions = (brief.questions ?? []).map((q) => ({ ...q, target: fieldFor(q.field) }));
  const questionFor = new Map();
  for (const q of questions)
    if (q.target && !questionFor.has(q.target)) questionFor.set(q.target, q.question);
  const conflictsFor = (path) => (brief.conflicts ?? []).filter((c) => fieldFor(c.field) === path);

  // Preset inputs the model asked for get an empty slot to type into.
  const presetObj = getPath(brief, "industry.preset_inputs") ?? {
    value: null,
    source: "missing",
    confidence: "low",
  };
  const askedKeys = questions
    .filter((q) => q.field.startsWith("industry.preset_inputs."))
    .map((q) => q.field.split(".")[2]);
  const presetValue = {
    ...Object.fromEntries(askedKeys.map((k) => [k, ""])),
    ...(presetObj.value ?? {}),
  };

  const objFor = (path) =>
    path === "industry.preset_inputs" ? { ...presetObj, value: presetValue } : getPath(brief, path);
  // Approval mode and window are edited in Ustawienia once the profile is
  // approved (the first approval copies them to the site).
  const inSettings = (path) => Boolean(site.activeBriefVersionId) && SETTINGS_FIELDS.includes(path);
  const visible = (f) => !inSettings(f.path) && (!f.onlyWhenRelevant || !isEmptyValue(presetValue));

  const fieldEl = (f) => {
    const obj = objFor(f.path);
    return (
      <BriefField
        key={f.path}
        siteId={site.id}
        field={f}
        obj={obj}
        highlight={needsReview(obj) || questionFor.has(f.path)}
        question={questionFor.get(f.path) ?? null}
        conflicts={conflictsFor(f.path)}
        busy={busy}
      />
    );
  };

  const findings = brief.site_findings ?? [];
  const isDraft = version.status === "draft";

  return (
    <>
      {header}
      <p className="text-muted text-sm">
        {t("versionInfo", {
          no: version.versionNo,
          when: format.dateTime(version.createdAt, { dateStyle: "medium", timeStyle: "short" }),
        })}{" "}
        · {t(`status.${version.status}`)}
      </p>
      <p>{t("lead")}</p>

      {isDraft ? (
        <section className="border-status-review/50 bg-warn-soft/40 grid justify-items-start gap-3 rounded-lg border p-4">
          <p>{site.activeBriefVersionId ? t("newDraftNotice") : t("draftNotice")}</p>
          <ApproveButton siteId={site.id} versionId={version.id} />
        </section>
      ) : null}

      {questions.length ? (
        <section className="border-status-review/50 bg-warn-soft/40 grid gap-3 rounded-lg border p-4">
          <h2 className="panel-title">{t("questions.title")}</h2>
          <p className="text-muted text-sm">{t("questions.lead")}</p>
          <ol className="grid list-decimal gap-2 pl-5">
            {questions.map((q, i) => (
              <li key={i}>
                {q.question}{" "}
                {q.target && inSettings(q.target) ? (
                  <Link
                    href={`/app/sites/${site.id}/settings`}
                    className="text-accent-hover decoration-accent/40 hover:decoration-accent text-sm underline underline-offset-4"
                  >
                    {t("settingsLink")}
                  </Link>
                ) : q.target &&
                  (!FIELD_BY_PATH.get(q.target).onlyWhenRelevant || !isEmptyValue(presetValue)) ? (
                  <a
                    href={`#f-${q.target}`}
                    className="text-accent-hover decoration-accent/40 hover:decoration-accent text-sm underline underline-offset-4"
                  >
                    {t("questions.goTo")}
                  </a>
                ) : q.field.startsWith("authors") ? (
                  <Link
                    href={`/app/sites/${site.id}/authors`}
                    className="text-accent-hover decoration-accent/40 hover:decoration-accent text-sm underline underline-offset-4"
                  >
                    {t("authorsLink")}
                  </Link>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <p className="text-muted text-sm">{t("legend")}</p>

      {SECTIONS.map((section) => {
        const fields = section.fields.filter(visible);
        if (!fields.length) return null;
        const main = fields.filter((f) => f.main);
        const more = fields.filter((f) => !f.main);
        return (
          <Panel key={section.key} title={t(`sections.${section.key}`)}>
            <div className="divide-line divide-y">{main.map(fieldEl)}</div>
            {section.key === "publishing" && site.activeBriefVersionId ? (
              <p className="text-muted text-sm">
                {t("approvalInSettings")}{" "}
                <TextLink href={`/app/sites/${site.id}/settings`}>{t("settingsLink")}</TextLink>
              </p>
            ) : null}
            {more.length ? (
              <details open={more.some((f) => questionFor.has(f.path))}>
                <summary className="cursor-pointer text-sm font-medium">{t("more")}</summary>
                <div className="divide-line divide-y">{more.map(fieldEl)}</div>
              </details>
            ) : null}
          </Panel>
        );
      })}

      <Panel title={t("guidelines.title")}>
        <p className="text-muted text-sm">{t("guidelines.lead")}</p>
        <GuidelinesForm
          siteId={site.id}
          value={site.guidelines}
          proposal={guidelinesProposal(brief, site.guidelines)}
        />
      </Panel>

      {findings.length ? (
        <Panel title={t("findings.title")}>
          <ul className="grid list-disc gap-1 pl-5 text-sm">
            {findings.map((f, i) => (
              <li key={i}>{f.code ? t(`findings.${f.code}`) : f.finding}</li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <div className="flex flex-wrap items-center gap-6">
        <TextLink href={`/app/sites/${site.id}/authors`}>{t("authorsLink")}</TextLink>
        {canStart ? (
          <StartBriefButton siteId={site.id} label={t("refresh")} confirm asLink disabled={busy} />
        ) : null}
      </div>
      {isDraft ? <ApproveButton siteId={site.id} versionId={version.id} /> : null}
    </>
  );
}
