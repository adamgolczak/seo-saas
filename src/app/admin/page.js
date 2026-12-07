import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArchiveSiteForm } from "@/components/app/archive-site-form.js";
import { ComplimentaryForm } from "@/components/app/complimentary-form.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { ResetLimitForm } from "@/components/app/reset-limit-form.js";
import { RestartPlanningForm } from "@/components/app/restart-planning-form.js";
import { listCustomersForAdmin } from "@/lib/customers.js";
import { listSitesForAdmin } from "@/lib/sites.js";
import { qualityStats } from "@/lib/articles/stats.js";
import { ResolveIncidentForm } from "@/components/app/resolve-incident-form.js";
import {
  incidentError,
  jobError,
  jobRefs,
  listFailedJobs,
  listOpenIncidents,
} from "@/lib/incidents.js";
import { requireAdmin } from "@/lib/session.js";
import { PageSkeleton, ui } from "@/components/ui.js";

export default async function AdminPage() {
  const t = await getTranslations("Common");
  const ta = await getTranslations("Admin");
  return (
    <div className="max-w-page grid w-full content-start gap-5">
      <h1 className="page-title">{ta("pageTitle")}</h1>
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Problems />
        <Customers />
        <Sites />
        <Quality />
      </Suspense>
    </div>
  );
}

/** Open incidents and failed jobs (M7 minimum, D115). The alert e-mails link here. */
async function Problems() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const [incidents, jobs] = await Promise.all([listOpenIncidents(), listFailedJobs({ limit: 50 })]);
  const at = (d) => format.dateTime(new Date(d), { dateStyle: "short", timeStyle: "short" });
  return (
    <section id="problemy" className="grid scroll-mt-20 gap-3">
      <h2 className="page-title">{t("problemsTitle")}</h2>
      <h3 className="font-semibold">{t("incidentsTitle")}</h3>
      {incidents.length === 0 ? (
        <p className="text-muted">{t("incidentsEmpty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("incidentKind")}</th>
                <th className={ui.th}>{t("incidentWhere")}</th>
                <th className={ui.th}>{t("incidentOpened")}</th>
                <th className={ui.th}>{t("incidentDetails")}</th>
                <th className={ui.th}>
                  <span className="sr-only">{t("incidentResolve")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {incidents.map((i) => (
                <tr key={i.id}>
                  <td className={ui.td}>
                    {t.has(`incidentKinds.${i.kind}`) ? t(`incidentKinds.${i.kind}`) : i.kind}
                  </td>
                  <td className={ui.td}>
                    {i.site_name ?? i.site_url ?? t("incidentGlobal")}
                    {i.customer_name ? (
                      <div className="text-muted text-xs">{i.customer_name}</div>
                    ) : null}
                  </td>
                  <td className={ui.td}>
                    {at(i.opened_at)}
                    <div className="text-muted text-xs">
                      {i.last_alerted_at
                        ? t("incidentAlerted", { when: at(i.last_alerted_at) })
                        : t("incidentNotAlerted")}
                    </div>
                  </td>
                  <td className={`${ui.td} max-w-xl text-xs break-words`}>
                    {incidentError(i.details) || "—"}
                  </td>
                  <td className={ui.td}>
                    <ResolveIncidentForm incidentId={i.id} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <h3 className="mt-2 font-semibold">{t("failedJobsTitle")}</h3>
      {jobs.length === 0 ? (
        <p className="text-muted">{t("failedJobsEmpty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("jobQueue")}</th>
                <th className={ui.th}>{t("jobFailedAt")}</th>
                <th className={ui.th}>{t("jobAttempts")}</th>
                <th className={ui.th}>{t("jobError")}</th>
                <th className={ui.th}>{t("jobRefs")}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <td className={ui.td}>{j.name}</td>
                  <td className={ui.td}>{j.completed_on ? at(j.completed_on) : "—"}</td>
                  <td className={`${ui.td} tabular-nums`}>
                    {j.retry_count + 1} / {j.retry_limit + 1}
                  </td>
                  <td className={`${ui.td} max-w-xl text-xs break-words`}>
                    {jobError(j.output) || "—"}
                  </td>
                  <td className={`${ui.td} text-muted text-xs break-all`}>
                    {jobRefs(j.data) || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-muted text-xs">{t("failedJobsHint")}</p>
    </section>
  );
}

const ymdWarsaw = (d) =>
  d ? new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }) : null;

async function Customers() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await listCustomersForAdmin();
  return (
    <>
      <h2 className="page-title mt-4">{t("title")}</h2>
      {rows.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("owner")}</th>
                <th className={ui.th}>{t("access")}</th>
                <th className={ui.th}>{t("until")}</th>
                <th className={ui.th}>{t("complimentary")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={ui.td}>{r.name}</td>
                  <td className={ui.td}>{r.owner_email}</td>
                  <td className={ui.td}>
                    {r.has_access ? t("yes") : t("no")} ({r.reason}
                    {r.past_due ? `, ${t("pastDue")}` : ""})
                  </td>
                  <td className={ui.td}>
                    {r.access_until
                      ? format.dateTime(new Date(r.access_until), { dateStyle: "medium" })
                      : ""}
                  </td>
                  <td className={ui.td}>
                    <ComplimentaryForm
                      customerId={r.id}
                      until={ymdWarsaw(r.complimentary_until)}
                      note={r.complimentary_note}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** All non-archived sites; "Archiwizuj" frees a URL for its real owner (D43). */
async function Sites() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await listSitesForAdmin();
  return (
    <section className="grid gap-3">
      <h2 className="page-title mt-4">{t("sitesTitle")}</h2>
      {rows.length === 0 ? (
        <p className="text-muted">{t("sitesEmpty")}</p>
      ) : (
        <div className={`${ui.panel} overflow-x-auto`}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("site")}</th>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("connection")}</th>
                <th className={ui.th}>{t("lastCheckin")}</th>
                <th className={ui.th}>{t("planLimit")}</th>
                <th className={ui.th}>{t("archive")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className={ui.td}>
                    {s.home_url_key ?? s.url}
                    <div className="text-muted text-xs">{s.id}</div>
                  </td>
                  <td className={ui.td}>
                    {s.customer_name}
                    <div className="text-muted text-xs">{s.owner_email}</div>
                  </td>
                  <td className={ui.td}>
                    <ConnectionBadge status={s.connection_status} />
                  </td>
                  <td className={ui.td}>
                    {s.last_checkin_at
                      ? format.dateTime(new Date(s.last_checkin_at), {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : "—"}
                  </td>
                  <td className={ui.td}>
                    <ResetLimitForm siteId={s.id} />
                    {s.last_limit_reset_at ? (
                      <div className="text-muted text-xs">
                        {t("lastReset", {
                          when: format.dateTime(new Date(s.last_limit_reset_at), {
                            dateStyle: "short",
                            timeStyle: "short",
                          }),
                        })}
                      </div>
                    ) : null}
                    <div className="mt-2">
                      <RestartPlanningForm siteId={s.id} url={s.home_url_key ?? s.url} />
                    </div>
                  </td>
                  <td className={ui.td}>
                    <ArchiveSiteForm siteId={s.id} url={s.home_url_key ?? s.url} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const list = (obj) =>
  Object.entries(obj)
    .map(([k, n]) => `${k} ${n}`)
    .join(", ");

/** Gate failures per rule (D70): what to improve in the writer prompt. */
async function Quality() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const s = await qualityStats({ days: 30 });
  const o = s.outcomes;
  const passed = (o.in_review ?? 0) + (o.approved ?? 0) + (o.publishing ?? 0) + (o.published ?? 0);
  const working = (o.researching ?? 0) + (o.writing ?? 0);
  const swapped = Object.values(s.swapped).reduce((a, b) => a + b, 0);
  const total = Object.values(o).reduce((a, b) => a + b, 0);
  return (
    <section className="grid gap-3">
      <h2 className="page-title mt-4">{t("qualityTitle", { days: s.days })}</h2>
      {total === 0 ? (
        <p className="text-muted">{t("qualityEmpty")}</p>
      ) : (
        <div className={`${ui.panel} grid gap-3 p-4`}>
          <p>
            {t("qualitySummary", {
              passed,
              working,
              swapped,
              failed: Math.max(0, (o.failed ?? 0) + (o.rejected_duplicate ?? 0) - swapped),
            })}
          </p>
          {Object.keys(s.swapped).length ? (
            <p className="text-muted text-sm">{t("qualitySwapped", { list: list(s.swapped) })}</p>
          ) : null}
          {Object.keys(s.fixes).length ? (
            <p className="text-muted text-sm">{t("qualityFixes", { list: list(s.fixes) })}</p>
          ) : null}
          {Object.keys(s.noImage).length ? (
            <p className="text-muted text-sm">{t("qualityNoImage", { list: list(s.noImage) })}</p>
          ) : null}
          {Object.keys(s.imageRequests).length ? (
            <p className="text-muted text-sm">
              {t("qualityImageRequests", { list: list(s.imageRequests) })}
            </p>
          ) : null}
          {s.rules.length ? (
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>{t("qualityRule")}</th>
                  <th className={ui.th}>{t("qualityFirst")}</th>
                  <th className={ui.th}>{t("qualityLater")}</th>
                </tr>
              </thead>
              <tbody>
                {s.rules.map((r) => (
                  <tr key={r.rule}>
                    <td className={ui.td}>
                      <code>{r.rule}</code>
                    </td>
                    <td className={ui.td}>{r.first}</td>
                    <td className={ui.td}>{r.later}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          <p className="text-muted text-xs">{t("qualityHint")}</p>
        </div>
      )}
    </section>
  );
}
