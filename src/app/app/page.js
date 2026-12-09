import { Suspense } from "react";
import { getFormatter, getTranslations } from "next-intl/server";
import Link from "next/link";
import { Notice, PageHeader, PageSkeleton, Panel, Pill, TextLink, ui } from "@/components/ui.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import {
  InvitationActions,
  InviteForm,
  MemberSitesForm,
  RemoveMemberForm,
} from "@/components/app/team-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { listCustomerSites, siteHost } from "@/lib/sites.js";
import { listTeam } from "@/lib/team.js";
import { getShellData } from "@/lib/shell.js";
import { firstWaiting } from "@/lib/waiting.js";

export default async function DashboardPage() {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Dashboard />
      </Suspense>
    </div>
  );
}

async function Dashboard() {
  const { user, customerId, isOwner, access } = await requireCustomer();
  const t = await getTranslations("Dashboard");
  const format = await getFormatter();
  const date = access?.accessUntil
    ? format.dateTime(access.accessUntil, { dateStyle: "long" })
    : "";
  const reason = access?.reason in ACCESS_KEYS ? access.reason : "none";
  const { sites } = await getShellData();
  const waitingTotal = sites.reduce((n, s) => n + (s.waiting?.total ?? 0), 0);
  return (
    <>
      {/* The sites and what waits first, the account below (F41). */}
      <PageHeader
        title={t("hello", { name: user.name })}
        sub={sites.length ? t("waitingTotal", { count: waitingTotal }) : null}
      />
      {access?.pastDue ? <Notice tone="warn">{t("pastDueBanner")}</Notice> : null}
      <div className={ui.sections}>
        <SiteList sites={sites} />
        <Panel title={t("accountTitle")}>
          <Notice tone={access?.hasAccess ? "ok" : "warn"}>
            {t(`access.${reason}`, { date })}
          </Notice>
          {isOwner ? <TextLink href="/app/billing">{t("billingLink")} →</TextLink> : null}
        </Panel>
        <Team customerId={customerId} userId={user.id} isOwner={isOwner} />
      </div>
    </>
  );
}

/**
 * Each site: its connection and what waits there, with the way to it. The
 * first site with something waiting has the page's one filled button.
 */
async function SiteList({ sites }) {
  const t = await getTranslations("Dashboard");
  const to = await getTranslations("Overview");
  const firstBusy = sites.find((s) => s.waiting?.total)?.id;
  return (
    <Panel title={t("sitesTitle")}>
      {sites.length ? (
        <ul className="border-line divide-line-soft divide-y border-y">
          {sites.map((s) => {
            const base = `/app/sites/${s.id}`;
            const todo = firstWaiting(s.waiting);
            const parts = ["articles", "topics", "materials"]
              .filter((k) => s.waiting?.[k])
              .map((k) => to(`strip.waitingParts.${k}`, { count: s.waiting[k] }));
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                <div className="grid min-w-0 flex-[1_1_14rem] gap-0.5">
                  <Link
                    href={base}
                    className="text-ink hover:text-accent-hover truncate font-semibold underline-offset-4 hover:underline"
                  >
                    {s.name || siteHost(s.url)}
                  </Link>
                  <span
                    className={`text-xs ${parts.length ? "text-warn font-medium" : "text-muted"}`}
                  >
                    {parts.length ? parts.join(" · ") : t("nothingWaits")}
                  </span>
                </div>
                <ConnectionBadge status={s.connectionStatus} />
                {todo ? (
                  <Link
                    href={`${base}${todo.path}`}
                    className={s.id === firstBusy ? ui.smallPrimary : ui.small}
                  >
                    {to(`actions.waiting.${todo.kind}`, { count: todo.count })}
                  </Link>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted text-sm">{t("noSites")}</p>
      )}
      <TextLink href="/app/sites">{t(sites.length ? "sitesLink" : "addSite")} →</TextLink>
    </Panel>
  );
}

/**
 * "Zespół" (D108): who is in the account, invitations still waiting, and
 * the invite form for the owner. A plan for one login (Starter) shows the
 * feature locked with "w planie Pro" (D122).
 */
async function Team({ customerId, userId, isOwner }) {
  const t = await getTranslations("Team");
  const format = await getFormatter();
  const team = await listTeam(customerId);
  // D139: sites for the picker and the per-member summary (the owner's view;
  // a member with chosen sites doesn't see the names of the others).
  const siteRows = (isOwner ? await listCustomerSites(customerId) : []).map((s) => ({
    id: s.id,
    name: s.name || siteHost(s.url),
  }));
  const siteSummary = (ids) =>
    ids == null
      ? t("sites.summaryAll")
      : t("sites.summary", {
          names: siteRows
            .filter((s) => ids.includes(s.id))
            .map((s) => s.name)
            .join(", "),
        });
  const owner = team.members.find((m) => m.role === "owner");
  const locked = team.maxMembers <= 1;
  const full = !locked && team.seatsUsed >= team.maxMembers;
  const day = (d) => format.dateTime(d, { day: "numeric", month: "long" });
  return (
    <Panel
      id="zespol"
      title={t("title")}
      context={locked ? null : t("seats", { used: team.seatsUsed, max: team.maxMembers })}
    >
      <p className="text-muted text-sm">{t("lead")}</p>
      <ul className="grid">
        {team.members.map((m) => (
          <li
            key={m.userId}
            className="border-line flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-3 first:border-t-0"
          >
            <div className="grid min-w-0 flex-[1_1_100%] sm:flex-1">
              <p className="truncate text-sm font-semibold">
                {m.name}
                {m.userId === userId ? (
                  <span className="text-muted font-normal"> ({t("members.you")})</span>
                ) : null}
              </p>
              <p className="text-muted truncate text-xs">{m.email}</p>
              {isOwner && m.role === "member" ? (
                <p className="text-muted text-xs">{siteSummary(m.siteIds)}</p>
              ) : null}
            </div>
            <Pill tone={m.role === "owner" ? "info" : "neutral"}>{t(`roles.${m.role}`)}</Pill>
            {isOwner && m.role === "member" ? (
              <RemoveMemberForm userId={m.userId} name={m.name} />
            ) : null}
            {isOwner && m.role === "member" && siteRows.length ? (
              <details className="basis-full">
                <summary className={`${ui.link} cursor-pointer text-xs`}>
                  {t("sites.change")}
                </summary>
                <div className="mt-2">
                  <MemberSitesForm userId={m.userId} sites={siteRows} selected={m.siteIds} />
                </div>
              </details>
            ) : null}
          </li>
        ))}
        {team.invitations.map((i) => (
          <li
            key={i.id}
            className="border-line flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-3"
          >
            {/* Phone: details on a line of their own, pill and actions below. */}
            <div className="grid min-w-0 flex-[1_1_100%] sm:flex-1">
              <p className="text-sm font-semibold [overflow-wrap:anywhere]">{i.email}</p>
              <p className={`text-xs ${i.expired ? "text-warn" : "text-muted"}`}>
                {i.expired
                  ? t("invitations.expired", { date: day(i.expiresAt) })
                  : t("invitations.waiting", { date: day(i.expiresAt) })}
              </p>
              {isOwner ? <p className="text-muted text-xs">{siteSummary(i.siteIds)}</p> : null}
            </div>
            <Pill tone={i.expired ? "warn" : "neutral"}>{t("invitations.pill")}</Pill>
            {isOwner ? <InvitationActions invitationId={i.id} email={i.email} /> : null}
          </li>
        ))}
      </ul>
      {!isOwner ? (
        <p className="text-muted text-sm">
          {t("memberNote", { name: owner?.name ?? "", email: owner?.email ?? "" })}
        </p>
      ) : locked ? (
        <Notice tone="info">{t("locked")}</Notice>
      ) : full ? (
        <Notice tone="info">{t("full", { max: team.maxMembers })}</Notice>
      ) : (
        <InviteForm sites={siteRows} />
      )}
    </Panel>
  );
}

const ACCESS_KEYS = {
  complimentary: 1,
  subscription_active: 1,
  subscription_trialing: 1,
  subscription_past_due: 1,
  subscription_canceled: 1,
  none: 1,
};
