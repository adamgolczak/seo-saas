// Połączenia → Google Analytics: the page body (D176 to D178, L.1); the
// page (connections/analytics) adds the header. Every plan (D179); its own
// Google grant, so it may be another account than Search Console. Server
// component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Check, Link2 } from "lucide-react";
import { Notice, Panel, Pill, ui } from "@/components/ui.js";
import { GaDisconnectButton, GaPropertyChoice, GaRelocateButton } from "./ga-forms.js";

// Google's help page "Set up Analytics for a website and/or app".
export const GA_SETUP_HELP = "https://support.google.com/analytics/answer/9304153?hl=pl";

const FLAGS = ["started", "denied", "scopes", "error", "pro"];

/** "Dodaj Google Analytics": a plain link (a redirect to Google, never prefetched). */
export async function ConnectGaLink({ siteId, back, again = false, className }) {
  const t = await getTranslations("Analytics");
  const qs = new URLSearchParams({ site: siteId, product: "ga", ...(back ? { back } : {}) });
  return (
    <a href={`/api/google/connect?${qs}`} className={className ?? ui.primary}>
      <Link2 size={16} strokeWidth={2} aria-hidden="true" />
      {again ? t("reconnect") : t("connect")}
    </a>
  );
}

const candidateValue = (c) => `${c.property}|${c.measurementId}`;

export async function GaSection({ site, conn, allowed, configured, flag: rawFlag }) {
  const t = await getTranslations("Analytics");
  const format = await getFormatter();
  const day = (d) =>
    format.dateTime(new Date(d), { day: "numeric", month: "long", year: "numeric" });
  const when = (d) => format.dateTime(new Date(d), { dateStyle: "medium", timeStyle: "short" });
  const status = conn?.status ?? "none";
  const flag = FLAGS.includes(rawFlag) ? rawFlag : null;
  const email = conn?.googleEmail ?? "";

  return (
    <div className="grid gap-4">
      {flag ? (
        <Notice tone={["denied", "scopes", "error", "pro"].includes(flag) ? "warn" : "info"}>
          {t(`flags.${flag}`)}
        </Notice>
      ) : null}

      {!allowed ? (
        <Panel>
          <div className="grid justify-items-start gap-2">
            <p className="text-sm">{t("locked")}</p>
            <Link href="/app/billing" className={ui.link}>
              {t("lockedLink")}
            </Link>
          </div>
        </Panel>
      ) : status === "none" || status === "disconnected" ? (
        <Panel>
          <div className="grid gap-4">
            <Pill tone="info" className="justify-self-start">
              {t("recommended")}
            </Pill>
            <div className="grid gap-2">
              <p className="text-sm font-medium">{t("benefits.title")}</p>
              <ul className="grid gap-2">
                {["views", "time", "sources", "conversions"].map((k) => (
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
                <ConnectGaLink siteId={site.id} />
                <p className="text-muted text-small max-w-[40rem]">{t("connectNote")}</p>
              </div>
            ) : null}
            <p className="text-muted text-small">
              {t("noGa")}{" "}
              <a href={GA_SETUP_HELP} target="_blank" rel="noopener noreferrer" className={ui.link}>
                {t("noGaLink")}
              </a>
            </p>
          </div>
        </Panel>
      ) : null}

      {allowed && (status === "locating" || status === "authorizing") ? (
        <Notice tone="info" title={t(`state.${status}`)}>
          {email ? <p className="text-muted">{email}</p> : null}
        </Notice>
      ) : null}

      {allowed && status === "reconnect" ? (
        <Notice
          tone="warn"
          title={t("reconnectNeeded")}
          action={configured ? <ConnectGaLink siteId={site.id} again /> : null}
        />
      ) : null}

      {allowed && status === "failed" ? (
        <Notice tone="warn" title={t("failed.title")}>
          <div className="grid gap-3">
            <p>
              {t.has(`failed.${conn.error}`)
                ? t(`failed.${conn.error}`, { email })
                : t("failed.generic")}
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {conn.error === "no_property" ? <GaRelocateButton siteId={site.id} /> : null}
              {configured ? <ConnectGaLink siteId={site.id} again className={ui.small} /> : null}
              <a href={GA_SETUP_HELP} target="_blank" rel="noopener noreferrer" className={ui.link}>
                {t("noGaLink")}
              </a>
            </div>
          </div>
        </Notice>
      ) : null}

      {allowed && status === "choose" ? (
        <Panel title={t("choose.title")}>
          <div className="grid gap-3">
            <p className="text-muted text-sm">{t("choose.lead")}</p>
            <GaPropertyChoice
              siteId={site.id}
              options={(conn.candidates ?? []).map((c) => ({
                value: candidateValue(c),
                label: t("choose.option", {
                  property: c.propertyName ?? c.property,
                  id: c.measurementId ?? "—",
                }),
                hint: [
                  c.defaultUri,
                  c.accountName ? t("choose.account", { name: c.accountName }) : null,
                ]
                  .filter(Boolean)
                  .join(" · "),
              }))}
            />
          </div>
        </Panel>
      ) : null}

      {allowed && status === "connected" ? (
        <Panel title={t("state.connected")}>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm max-sm:grid-cols-1">
            <dt className="text-muted">{t("details.account")}</dt>
            <dd className="break-all">{email || "—"}</dd>
            <dt className="text-muted">{t("details.property")}</dt>
            <dd className="break-all">
              {t("details.propertyValue", {
                name: conn.propertyName ?? conn.property,
                id: conn.measurementId ?? "—",
              })}
            </dd>
            <dt className="text-muted">{t("details.dataThrough")}</dt>
            <dd>{conn.dataThrough ? day(conn.dataThrough) : t("state.syncing")}</dd>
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
          <Link href={`/app/sites/${site.id}/analytics`} className={`${ui.link} mt-3 inline-block`}>
            {t("openAnalytics")}
          </Link>
        </Panel>
      ) : null}

      {allowed && status === "connected" && (conn.candidates?.length ?? 0) > 1 ? (
        <Panel title={t("choose.title")}>
          <GaPropertyChoice
            siteId={site.id}
            current={`${conn.property}|${conn.measurementId}`}
            options={conn.candidates.map((c) => ({
              value: candidateValue(c),
              label: t("choose.option", {
                property: c.propertyName ?? c.property,
                id: c.measurementId ?? "—",
              }),
              hint: c.defaultUri || null,
            }))}
          />
        </Panel>
      ) : null}

      {conn && status !== "disconnected" && status !== "none" ? (
        <div className="grid gap-2">
          <GaDisconnectButton siteId={site.id} />
          <p className="text-muted text-small">{t("disconnectNote")}</p>
        </div>
      ) : null}
    </div>
  );
}
