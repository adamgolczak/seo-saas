import { cache, Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import { ArchiveSiteForm } from "@/components/app/archive-site-form.js";
import { ComplimentaryForm } from "@/components/app/complimentary-form.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { ResetLimitForm } from "@/components/app/reset-limit-form.js";
import { RestartPlanningForm } from "@/components/app/restart-planning-form.js";
import { listCustomersForAdmin } from "@/lib/customers.js";
import { listSitesForAdmin } from "@/lib/sites.js";
import { failedArticles, qualityStats } from "@/lib/articles/stats.js";
import { ResolveIncidentForm } from "@/components/app/resolve-incident-form.js";
import { RankTrackingForm } from "@/components/app/rank-tracking-form.js";
import { getSettingRow } from "@/lib/app-settings.js";
import { MONTHLY_FROM_DAY, trackableSiteCount } from "@/lib/ranks/tracking.js";
import {
  incidentError,
  jobError,
  jobRefs,
  listFailedJobs,
  listOpenIncidents,
} from "@/lib/incidents.js";
import { requireAdmin } from "@/lib/session.js";
import { getConfig } from "@/lib/config.js";
import { missingLegalDetails } from "@/lib/legal.js";
import { costReport, parseMonth, shiftMonth, usageTotals } from "@/lib/admin/costs.js";
import { churnReport } from "@/lib/admin/churn.js";
import { limitsReport } from "@/lib/admin/limits.js";
import {
  Notice,
  Page,
  PageHeader,
  PageSkeleton,
  Panel,
  Skeleton,
  TabNav,
  ui,
} from "@/components/ui.js";

// One tab per section, state in ?tab= (alert e-mails link to /admin, which
// opens "problemy"). `attention`: the count is something to act on.
const TABS = [
  { id: "problemy", label: "problemsTitle", attention: true },
  { id: "sygnaly", label: "churnTitle", attention: true },
  { id: "koszty", label: "costsTitle" },
  { id: "limity", label: "limitsTitle", attention: true },
  { id: "klienci", label: "title" },
  { id: "strony", label: "sitesTitle" },
  { id: "jakosc", label: "qualityNav" },
];

// Deduped per request: the tab counts and the open tab read the same rows.
const getIncidents = cache(() => listOpenIncidents());
const getFailedJobs = cache(() => listFailedJobs({ limit: 50 }));
const getChurn = cache(() => churnReport());
const getLimits = cache(() => limitsReport());
const getCustomers = cache(() => listCustomersForAdmin());
const getSites = cache(() => listSitesForAdmin());

export default async function AdminPage({ searchParams }) {
  const t = await getTranslations("Common");
  const ta = await getTranslations("Admin");
  return (
    <Page width="full">
      <PageHeader title={ta("pageTitle")} />
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Admin searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Admin({ searchParams }) {
  await requireAdmin();
  const t = await getTranslations("Common");
  const ta = await getTranslations("Admin");
  const sp = (await searchParams) ?? {};
  const tab = TABS.some((x) => x.id === sp.tab) ? sp.tab : TABS[0].id;
  const items = TABS.map((x) => ({
    key: x.id,
    href: `/admin?tab=${x.id}`,
    label: ta(x.label),
    attention: x.attention,
  }));
  const Content = {
    problemy: Problems,
    sygnaly: Churn,
    koszty: Costs,
    limity: Limits,
    klienci: Customers,
    strony: Sites,
    jakosc: Quality,
  }[tab];
  return (
    <>
      <LegalWarning />
      <Suspense fallback={<TabNav items={items} current={tab} label={ta("nav")} />}>
        <CountedTabs items={items} current={tab} label={ta("nav")} />
      </Suspense>
      <Suspense key={tab} fallback={<TabSkeleton label={t("loading")} />}>
        <h2 className="sr-only">{items.find((x) => x.key === tab).label}</h2>
        <Content month={sp.miesiac} />
      </Suspense>
    </>
  );
}

// At most about $0.024 a month per site (D168): one snapshot of up to 100
// rows ($0.012 + 100 × $0.00012); the baseline costs the same once.
const RANK_USD_PER_SITE_MONTH = 0.024;

/** D165, D168: DataForSEO snapshots on/off for every site, with what they cost a month. */
async function RankTracking() {
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const [row, sites] = await Promise.all([getSettingRow("rank_tracking"), trackableSiteCount()]);
  const enabled = row?.value === true;
  const usd = (v) => format.number(v, { style: "currency", currency: "USD" });
  return (
    <Panel title={t("rankTitle")} actions={<RankTrackingForm enabled={enabled} />}>
      <p className="text-muted text-small max-w-[46rem] leading-relaxed">
        {t("rankLead", {
          day: MONTHLY_FROM_DAY,
          sites,
          perSite: usd(RANK_USD_PER_SITE_MONTH),
          total: usd(RANK_USD_PER_SITE_MONTH * sites),
        })}
        {row?.updatedAt
          ? ` ${t("rankChanged", {
              date: format.dateTime(row.updatedAt, { dateStyle: "medium", timeStyle: "short" }),
            })}`
          : null}
      </p>
    </Panel>
  );
}

/** Tabs with how many rows wait in each (amber where it needs action). */
async function CountedTabs({ items, current, label }) {
  const [incidents, jobs, churn, limits, customers, sites] = await Promise.all([
    getIncidents(),
    getFailedJobs(),
    getChurn(),
    getLimits(),
    getCustomers(),
    getSites(),
  ]);
  const counts = {
    problemy: incidents.length + jobs.length,
    sygnaly: churn.length,
    limity: limits.filter((s) => Object.values(s.caps).some((c) => c.full)).length,
    klienci: customers.length,
    strony: sites.length,
  };
  return (
    <TabNav
      items={items.map((x) => ({ ...x, count: counts[x.key] }))}
      current={current}
      label={label}
    />
  );
}

function TabSkeleton({ label }) {
  return (
    <div className="grid gap-3" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  );
}

/** A table in a panel that scrolls sideways on narrow screens. */
function TablePanel({ title, context, actions, children }) {
  return (
    <Panel title={title} context={context} actions={actions} padded={false}>
      <div className="relative overflow-x-auto">{children}</div>
    </Panel>
  );
}

/** Terms and privacy policy need the LEGAL_* env vars (D116). */
async function LegalWarning() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const missing = missingLegalDetails();
  if (!missing.length) return null;
  return (
    <Notice tone="warn">
      {t("legalMissing", { fields: missing.map((k) => t(`legalFields.${k}`)).join(", ") })}
    </Notice>
  );
}

/** Customers who may be about to leave (PLAN.md "Operations"). */
async function Churn() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const rows = await getChurn();
  return (
    <>
      {rows.length === 0 ? (
        <EmptyPanel>{t("churnEmpty")}</EmptyPanel>
      ) : (
        <TablePanel>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("churnSignals")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={`${ui.td} align-top`}>
                    {r.name}
                    <div className="text-muted text-xs">{r.ownerEmail}</div>
                  </td>
                  <td className={ui.td}>
                    <ul className="grid gap-0.5 text-sm">
                      {r.signals.map((s) => (
                        <li key={s.code}>
                          {t(`churn.${s.code}`, { ...s, days: s.days ?? "unknown" })}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TablePanel>
      )}
    </>
  );
}

/** Empty line inside a panel that has a title. */
function PanelEmpty({ children }) {
  return <p className="text-muted px-4 py-6 text-center text-sm">{children}</p>;
}

/** "All clear" state: a quiet panel, so an empty tab doesn't look broken. */
function EmptyPanel({ children }) {
  return <div className={`${ui.panel} text-muted px-4 py-10 text-center text-sm`}>{children}</div>;
}

/** AI and keyword data cost per customer, one month at a time (M7). */
async function Costs({ month: monthParam }) {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const month = parseMonth(monthParam);
  const isCurrent = month >= parseMonth(undefined);
  const [r, usage] = await Promise.all([costReport(month), usageTotals()]);
  const rate = getConfig().usdPlnRate;
  const usd = (v) =>
    format.number(v, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: v !== 0 && Math.abs(v) < 1 ? 3 : 2,
    });
  const money = (v) => (
    <>
      {usd(v)}
      {rate ? (
        <div className="text-muted text-xs">
          ≈ {format.number(v * rate, { style: "currency", currency: "PLN" })}
        </div>
      ) : null}
    </>
  );
  const revenue = (row) => {
    const s = row.subscription;
    if (s?.amount != null)
      return format.number(s.amount / 100, {
        style: "currency",
        currency: (s.currency ?? "PLN").toUpperCase(),
      });
    return row.has_access && row.reason === "complimentary" ? t("costsFree") : t("costsNoPlan");
  };
  const num = `${ui.td} text-right tabular-nums`;
  const spend = (row, key) => (
    <>
      {money(row[key])}
      <div className="text-muted text-xs">{t("usageCalls", { count: row[`${key}Calls`] })}</div>
    </>
  );
  const monthHref = (by) => `/admin?tab=koszty&miesiac=${shiftMonth(month, by)}`;
  const monthNav = (
    <>
      <a href={monthHref(-1)} className={ui.small}>
        {t("costsPrev")}
      </a>
      {isCurrent ? null : (
        <a href={monthHref(1)} className={ui.small}>
          {t("costsNext")}
        </a>
      )}
    </>
  );
  return (
    <>
      <RankTracking />
      <TablePanel title={t("usageTitle")}>
        <table className={`${ui.table} min-w-[36rem]`}>
          <thead>
            <tr>
              <th className={ui.th}>{t("costsProvider")}</th>
              <th className={`${ui.th} text-right`}>{t("usageToday")}</th>
              <th className={`${ui.th} text-right`}>{t("usageMonth")}</th>
              <th className={`${ui.th} text-right`}>{t("usageLifetime")}</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["anthropic", t("usageClaude")],
              ["dataforseo", t("costsDataforseo")],
              ["total", t("costsTotal")],
            ].map(([key, label]) => (
              <tr key={key} className={key === "total" ? "font-semibold" : undefined}>
                <td className={ui.td}>{label}</td>
                <td className={num}>{spend(usage[key], "today")}</td>
                <td className={num}>{spend(usage[key], "month")}</td>
                <td className={num}>{spend(usage[key], "lifetime")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TablePanel>
      <p className="text-muted -mt-2 text-xs">{t("usageHint")}</p>
      <Panel
        title={t("usageByMonth")}
        context={t("costsMonth", { month })}
        actions={monthNav}
        padded={false}
      >
        <div className="border-line grid gap-2 border-b px-4 py-3">
          <p>
            {t("costsSummary", {
              all: usd(r.totals.all),
              customers: usd(r.totals.customers),
              shared: usd(r.totals.shared),
            })}
          </p>
          {r.shared.length ? (
            <p className="text-muted text-xs">
              {t("costsShared", {
                list: r.shared
                  .map((s) => `${s.cost_scope} ${usd(s.total)} (${s.calls})`)
                  .join(", "),
              })}
            </p>
          ) : null}
          {r.totals.unpriced || r.totals.pending ? (
            <Notice tone="warn">
              {t("costsUnpriced", { unpriced: r.totals.unpriced, pending: r.totals.pending })}
            </Notice>
          ) : null}
        </div>
        {r.customers.length === 0 ? (
          <PanelEmpty>{t("costsEmpty")}</PanelEmpty>
        ) : (
          <div className="relative overflow-x-auto">
            <table className={ui.table}>
              <thead>
                <tr>
                  <th className={ui.th}>{t("costsCustomer")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsTotal")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsAnthropic")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsDataforseo")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsOther")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsCalls")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsPublished")}</th>
                  <th className={`${ui.th} text-right`}>{t("costsPerArticle")}</th>
                  <th className={ui.th}>{t("costsRevenue")}</th>
                </tr>
              </thead>
              <tbody>
                {r.customers.map((c) => (
                  <tr key={c.id}>
                    <td className={ui.td}>
                      {c.name}
                      <div className="text-muted text-xs">{c.owner_email}</div>
                    </td>
                    <td className={`${num} font-semibold`}>{money(c.total)}</td>
                    <td className={num}>{usd(c.anthropic)}</td>
                    <td className={num}>{usd(c.dataforseo)}</td>
                    <td className={num}>{usd(c.other)}</td>
                    <td className={num}>
                      {c.calls}
                      {c.unpriced || c.pending ? (
                        <div className="text-muted text-xs">
                          {c.unpriced} / {c.pending}
                        </div>
                      ) : null}
                    </td>
                    <td className={num}>{c.published}</td>
                    <td className={num}>{c.perArticle == null ? "—" : usd(c.perArticle)}</td>
                    <td className={ui.td}>{revenue(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {r.purposes.length ? (
        <TablePanel title={t("costsByPurpose")} context={t("costsMonth", { month })}>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("costsProvider")}</th>
                <th className={ui.th}>{t("costsPurpose")}</th>
                <th className={`${ui.th} text-right`}>{t("costsTotal")}</th>
                <th className={`${ui.th} text-right`}>{t("costsCalls")}</th>
                <th className={`${ui.th} text-right`}>{t("costsFailed")}</th>
              </tr>
            </thead>
            <tbody>
              {r.purposes.map((p) => (
                <tr key={`${p.provider}-${p.purpose}`}>
                  <td className={ui.td}>{p.provider}</td>
                  <td className={ui.td}>
                    <code>{p.purpose}</code>
                  </td>
                  <td className={num}>{usd(p.total)}</td>
                  <td className={num}>{p.calls}</td>
                  <td className={num}>{p.failed || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TablePanel>
      ) : null}
      <p className="text-muted text-xs">{t("costsHint")}</p>
    </>
  );
}

const CAP_KEYS = [
  "planDay",
  "plan30d",
  "emptyDay",
  "empty30d",
  "seedsDay",
  "ownTitlesDay",
  "materialsDay",
];

/** Every cap per site and when a full one frees up; reset here (D58). */
async function Limits() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await getLimits();
  const at = (d) => format.dateTime(new Date(d), { dateStyle: "short", timeStyle: "short" });
  const cell = (c) => (
    <td key={c.key} className={`${ui.td} tabular-nums ${c.full ? "text-bad font-semibold" : ""}`}>
      {c.used} / {c.cap}
      {c.full && c.freesAt ? (
        <div className="text-muted text-xs font-normal">
          {t("limitsFull", { when: at(c.freesAt) })}
        </div>
      ) : null}
    </td>
  );
  return (
    <>
      {rows.length === 0 ? (
        <EmptyPanel>{t("limitsEmpty")}</EmptyPanel>
      ) : (
        <TablePanel>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("site")}</th>
                {CAP_KEYS.map((k) => (
                  <th key={k} className={ui.th}>
                    {t(`limitsCaps.${k}`)}
                  </th>
                ))}
                <th className={ui.th}>{t("limitsCaps.articles")}</th>
                <th className={ui.th}>{t("limitsCaps.revisions")}</th>
                <th className={ui.th}>{t("planLimit")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id}>
                  <td className={ui.td}>
                    {s.url}
                    <div className="text-muted text-xs">{s.customerName}</div>
                  </td>
                  {CAP_KEYS.map((k) => cell({ key: k, ...s.caps[k] }))}
                  {cell({ key: "articles", ...s.month.articles, full: false })}
                  {cell({
                    key: "revisions",
                    ...s.month.revisions,
                    full: s.month.revisions.used >= s.month.revisions.cap,
                    freesAt: null,
                  })}
                  <td className={ui.td}>
                    <ResetLimitForm siteId={s.id} />
                    {s.resetAt ? (
                      <div className="text-muted text-xs">
                        {t("lastReset", { when: at(s.resetAt) })}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TablePanel>
      )}
      <p className="text-muted text-xs">{t("limitsHint")}</p>
    </>
  );
}

/** Open incidents and failed jobs (M7 minimum, D115). The alert e-mails link here. */
async function Problems() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const [incidents, jobs] = await Promise.all([getIncidents(), getFailedJobs()]);
  const at = (d) => format.dateTime(new Date(d), { dateStyle: "short", timeStyle: "short" });
  return (
    <>
      <TablePanel title={t("incidentsTitle")} context={incidents.length || null}>
        {incidents.length === 0 ? (
          <PanelEmpty>{t("incidentsEmpty")}</PanelEmpty>
        ) : (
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
        )}
      </TablePanel>
      <TablePanel title={t("failedJobsTitle")} context={jobs.length || null}>
        {jobs.length === 0 ? (
          <PanelEmpty>{t("failedJobsEmpty")}</PanelEmpty>
        ) : (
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
        )}
      </TablePanel>
      <p className="text-muted -mt-2 text-xs">{t("failedJobsHint")}</p>
    </>
  );
}

const ymdWarsaw = (d) =>
  d ? new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" }) : null;

async function Customers() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await getCustomers();
  return (
    <>
      {rows.length === 0 ? (
        <EmptyPanel>{t("empty")}</EmptyPanel>
      ) : (
        <TablePanel>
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
        </TablePanel>
      )}
    </>
  );
}

/** All non-archived sites; "Archiwizuj" frees a URL for its real owner (D43). */
async function Sites() {
  await requireAdmin();
  const t = await getTranslations("Admin");
  const format = await getFormatter();
  const rows = await getSites();
  return (
    <>
      {rows.length === 0 ? (
        <EmptyPanel>{t("sitesEmpty")}</EmptyPanel>
      ) : (
        <TablePanel>
          <table className={ui.table}>
            <thead>
              <tr>
                <th className={ui.th}>{t("site")}</th>
                <th className={ui.th}>{t("customer")}</th>
                <th className={ui.th}>{t("connection")}</th>
                <th className={ui.th}>{t("lastCheckin")}</th>
                <th className={ui.th}>{t("restartColumn")}</th>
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
                    <RestartPlanningForm siteId={s.id} url={s.home_url_key ?? s.url} />
                  </td>
                  <td className={ui.td}>
                    <ArchiveSiteForm siteId={s.id} url={s.home_url_key ?? s.url} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TablePanel>
      )}
    </>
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
  const [s, failed, format] = await Promise.all([
    qualityStats({ days: 30 }),
    failedArticles({ days: 30 }),
    getFormatter(),
  ]);
  const o = s.outcomes;
  const passed = (o.in_review ?? 0) + (o.approved ?? 0) + (o.publishing ?? 0) + (o.published ?? 0);
  const working = (o.researching ?? 0) + (o.writing ?? 0);
  const swapped = Object.values(s.swapped).reduce((a, b) => a + b, 0);
  const total = Object.values(o).reduce((a, b) => a + b, 0);
  return (
    <Panel title={t("qualityTitle", { days: s.days })}>
      {total === 0 ? (
        <p className="text-muted">{t("qualityEmpty")}</p>
      ) : (
        <>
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
          {failed.length ? <FailedArticles rows={failed} t={t} format={format} /> : null}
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
        </>
      )}
    </Panel>
  );
}

/** Each failed article (D131): why, cost, what took its date. Read-only. */
function FailedArticles({ rows, t, format }) {
  const when = (v) =>
    v
      ? format.dateTime(new Date(v), {
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "—";
  return (
    <div className="grid gap-2">
      <h3 className="font-semibold">{t("failedTitle", { count: rows.length })}</h3>
      <div className="-mx-4 overflow-x-auto">
        <table className={`${ui.table} min-w-[56rem]`}>
          <thead>
            <tr>
              <th className={ui.th}>{t("failedWhen")}</th>
              <th className={ui.th}>{t("failedTopic")}</th>
              <th className={ui.th}>{t("failedWhy")}</th>
              <th className={`${ui.th} ${ui.num}`}>{t("failedCost")}</th>
              <th className={ui.th}>{t("failedDate")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className={`${ui.td} whitespace-nowrap tabular-nums`}>{when(r.failed_at)}</td>
                <td className={`${ui.td} max-w-64`}>
                  <span className="font-medium">{r.title ?? "—"}</span>
                  <span className="text-muted block text-xs">{r.site_name ?? r.site_url}</span>
                </td>
                <td className={`${ui.td} max-w-xl`}>
                  <span className="text-muted block text-xs">
                    {t(
                      `failedKind.${r.status === "rejected_duplicate" ? "duplicate" : (r.failure_kind ?? "content")}`,
                    )}
                    {r.check_kind ? ` · ${r.check_kind}` : ""}
                  </span>
                  {r.failures.length ? (
                    <ul className="grid list-disc gap-1 pl-4 text-xs">
                      {r.failures.map((f, i) => (
                        <li key={i}>{f}</li>
                      ))}
                    </ul>
                  ) : null}
                </td>
                <td className={`${ui.td} ${ui.num}`}>
                  {format.number(r.cost_usd, { style: "currency", currency: "USD" })}
                </td>
                <td className={ui.td}>
                  <span className="whitespace-nowrap tabular-nums">{when(r.publish_at)}</span>
                  <span className="text-muted block text-xs">
                    {r.replaced_by
                      ? t("failedReplaced", { title: r.replaced_by })
                      : t("failedEmpty")}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
