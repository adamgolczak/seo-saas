// Połączenia → Google Search Console (D170, D171): connect, the state of
// the connection while the app finds or verifies the property, the
// property choice, and disconnecting. The data itself is in Wyniki.
// Below it Google Analytics 4 (D176, Pro), with its own Google grant.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check, ChevronRight } from "lucide-react";
import { Notice, PageHeader, PageSkeleton, Panel, Pill, ui } from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import {
  GoogleDisconnectButton,
  PropertyChoice,
  RetryVerificationButton,
} from "@/components/app/google-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { googleConfigured } from "@/lib/google/client.js";
import { getConnection } from "@/lib/google/connection.js";
import { pageTitle } from "@/lib/page-title.js";
import { ConnectGoogleLink, propertyText } from "@/components/app/google-connect.js";
import { GaSection } from "@/components/app/ga-section.js";
import { gaAllowed, getGaConnection } from "@/lib/google/ga.js";

export const generateMetadata = pageTitle("google");

const FLAGS = ["started", "denied", "scopes", "error", "unavailable"];

export default async function GooglePage({ params, searchParams }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Google params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Google({ params, searchParams }) {
  const { id } = await params;
  const sp = await searchParams;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Google");
  const tc = await getTranslations("Connections");
  const tb = await getTranslations("Brief");
  const format = await getFormatter();
  const [conn, gaConn, gaOk] = await Promise.all([
    getConnection(site.id),
    getGaConnection(site.id),
    gaAllowed(site.customerId),
  ]);
  const configured = googleConfigured();
  const status = conn?.status ?? "none";
  const flag = FLAGS.includes(sp?.google) ? sp.google : null;
  const day = (d) =>
    format.dateTime(new Date(d), { day: "numeric", month: "long", year: "numeric" });
  const when = (d) => format.dateTime(new Date(d), { dateStyle: "medium", timeStyle: "short" });
  const working = status === "locating" || status === "verifying";

  return (
    <>
      <LiveRefresh
        active={
          working ||
          (status === "connected" && !conn.syncedAt) ||
          gaConn?.status === "locating" ||
          (gaConn?.status === "connected" && !gaConn.syncedAt)
        }
      />
      <div className="grid gap-3">
        <nav aria-label={tb("crumb")} className="text-muted text-small flex items-center gap-1">
          <Link href={`/app/sites/${site.id}/connections`} className={`${ui.link} text-muted`}>
            {tc("title")}
          </Link>
          <ChevronRight size={14} strokeWidth={1.7} aria-hidden="true" />
          <span aria-current="page">{t("title")}</span>
        </nav>
        <PageHeader title={t("title")} sub={t("sub")} />
      </div>

      {flag ? (
        <Notice tone={["denied", "scopes", "error"].includes(flag) ? "warn" : "info"}>
          {t(`flags.${flag}`)}
        </Notice>
      ) : null}

      {status === "none" || status === "disconnected" ? (
        <Panel>
          <div className="grid gap-4">
            <Pill tone="info" className="justify-self-start">
              {t("recommended")}
            </Pill>
            <div className="grid gap-2">
              <p className="text-sm font-medium">{t("benefits.title")}</p>
              <ul className="grid gap-2">
                {["weekly", "all", "articles", "history"].map((k) => (
                  <li key={k} className="flex gap-2.5 text-sm leading-snug">
                    <Check
                      size={16}
                      strokeWidth={2.4}
                      aria-hidden="true"
                      className="text-accent mt-0.5 flex-none"
                    />
                    {t(`benefits.${k}`)}
                  </li>
                ))}
              </ul>
            </div>
            {configured ? (
              <div className="grid justify-items-start gap-2">
                <ConnectGoogleLink siteId={site.id} />
                <p className="text-muted text-small max-w-[40rem]">{t("connectNote")}</p>
              </div>
            ) : (
              <p className="text-muted text-sm">{t("unavailable")}</p>
            )}
          </div>
        </Panel>
      ) : null}

      {working ? (
        <Notice tone="info" title={t(`state.${status}`)}>
          {conn.googleEmail ? <p className="text-muted">{conn.googleEmail}</p> : null}
        </Notice>
      ) : null}

      {status === "reconnect" ? (
        <Notice
          tone="warn"
          title={t("reconnectNeeded")}
          action={configured ? <ConnectGoogleLink siteId={site.id} again /> : null}
        />
      ) : null}

      {status === "failed" ? (
        <Notice tone="warn" title={t("failed.title")}>
          <div className="grid gap-3">
            <p>{t.has(`failed.${conn.error}`) ? t(`failed.${conn.error}`) : t("failed.generic")}</p>
            {conn.verifyToken ? (
              <div className="grid gap-1.5">
                <span className={ui.label}>{t("failed.tag")}</span>
                <code className="border-line bg-surface block overflow-x-auto rounded-lg border px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">
                  {`<meta name="google-site-verification" content="${conn.verifyToken}" />`}
                </code>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-3">
              {conn.verifyToken ? <RetryVerificationButton siteId={site.id} primary /> : null}
              {configured ? (
                <ConnectGoogleLink siteId={site.id} again className={ui.small} />
              ) : null}
            </div>
          </div>
        </Notice>
      ) : null}

      {conn && status !== "disconnected" ? (
        <div className={ui.sections}>
          {status === "connected" ? (
            <Panel title={t("state.connected")}>
              <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm max-sm:grid-cols-1">
                <dt className="text-muted">{t("details.account")}</dt>
                <dd className="break-all">{conn.googleEmail ?? "—"}</dd>
                <dt className="text-muted">{t("details.property")}</dt>
                <dd className="grid gap-1">
                  <span className="break-all">{propertyText(t, conn.property)}</span>
                  {conn.addedByApp && conn.connectedAt ? (
                    <span className="text-muted text-small">
                      {t("details.addedByApp", { date: day(conn.connectedAt) })}
                    </span>
                  ) : null}
                </dd>
                <dt className="text-muted">{t("details.dataThrough")}</dt>
                <dd>
                  {conn.dataThrough
                    ? t("details.dataThroughValue", { date: day(conn.dataThrough) })
                    : conn.syncedAt
                      ? t("state.collecting")
                      : t("state.syncing")}
                </dd>
                {conn.syncedAt ? (
                  <>
                    <dt className="text-muted">{t("details.synced")}</dt>
                    <dd>{when(conn.syncedAt)}</dd>
                  </>
                ) : null}
              </dl>
              {conn.syncError ? (
                <p className="text-muted text-small mt-3">{t("details.syncError")}</p>
              ) : null}
            </Panel>
          ) : null}

          {status === "connected" && (conn.candidates?.length ?? 0) > 1 ? (
            <Panel title={t("details.property")}>
              <PropertyChoice
                siteId={site.id}
                current={conn.property}
                options={conn.candidates.map((c) => ({
                  value: c.siteUrl,
                  label: propertyText(t, c.siteUrl),
                }))}
              />
            </Panel>
          ) : null}

          <div className="grid gap-2">
            <GoogleDisconnectButton siteId={site.id} />
            <p className="text-muted text-small">{t("disconnectNote")}</p>
          </div>
        </div>
      ) : null}

      <div className="border-line-soft border-t pt-8">
        <GaSection site={site} conn={gaConn} allowed={gaOk} configured={configured} flag={sp?.ga} />
      </div>
    </>
  );
}
