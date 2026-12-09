// Connection state notice (F41 to F43): one headline per state, what it
// means for publishing, what to check, and one action. Used on the site
// overview (action: the connection page) and on the WordPress connection
// page (action: the matching screen in the site's own WordPress admin).
// Tones match the dots everywhere else: stale and pending amber (both wait
// for the customer), disconnected red. Server component.
import { getFormatter, getTranslations } from "next-intl/server";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { Notice, TextLink, ui } from "@/components/ui.js";
import { wpAdminHref } from "@/lib/wp-admin.js";
import { wpHomeUrl } from "@/lib/site-address.js";

const TONE = { stale: "warn", disconnected: "bad", pending: "warn" };

/**
 * `where`: "overview" links to the connection page; "connection" opens the
 * site's WordPress admin. Renders nothing for a connected site.
 */
export async function ConnectionNotice({ site, status, where, detailsHref }) {
  if (!(status in TONE)) return null;
  const t = await getTranslations("Sites");
  const format = await getFormatter();
  const k = `connectionNotice.${status}`;
  const when = site.lastCheckinAt
    ? format.dateTime(site.lastCheckinAt, { dateStyle: "medium", timeStyle: "short" })
    : t(`connectionNotice.stale.whenUnknown`);
  // WordPress's own address: on a headless site the public one has no wp-admin.
  const wpHref = where === "connection" ? wpAdminHref(wpHomeUrl(site) || site.url, status) : null;

  const to = await getTranslations("Overview");
  const action =
    // Przegląd, not connected yet: the page's one filled button (F18).
    where === "overview" && detailsHref && status === "pending" ? (
      <Link href={detailsHref} className={ui.smallPrimary}>
        {to("actions.connect")}
      </Link>
    ) : where === "overview" && detailsHref ? (
      <TextLink href={detailsHref}>{t("overview.connectionDetails")} →</TextLink>
    ) : wpHref ? (
      // The customer's own site, outside the app: plain <a>, new tab.
      <a href={wpHref} target="_blank" rel="noopener noreferrer" className={ui.small}>
        {t(`${k}.action`)}
        <span className="sr-only"> {t("connectionNotice.newTab")}</span>
        <ExternalLink size={14} strokeWidth={1.7} aria-hidden="true" />
      </a>
    ) : null;

  return (
    <Notice tone={TONE[status]} title={t(`${k}.title`)} action={action}>
      {status === "stale" ? t(`${k}.body`, { when }) : t(`${k}.body`)}
      {status !== "pending" ? <> {t(`${k}.check`)}</> : null}
    </Notice>
  );
}

/**
 * A screen that needs the plugin (Autorzy, Kategorie, Profil firmy) on a
 * site that isn't connected (F32): what waits, and the way to connect,
 * instead of a form that can't work. `children`: why this screen needs it.
 * Renders nothing for a connected (or stale) site.
 */
export async function ConnectFirstNotice({ site, children }) {
  const status = site.connectionStatus === "disconnected" ? "disconnected" : "pending";
  if (site.connectionStatus === "connected" || site.connectionStatus === "stale") return null;
  const t = await getTranslations("Sites.connectFirst");
  return (
    <Notice
      tone={TONE[status]}
      title={t(`${status}.title`)}
      action={
        <Link href={`/app/sites/${site.id}/connections/wordpress`} className={ui.smallPrimary}>
          {t(`${status}.action`)}
        </Link>
      }
    >
      {children}
    </Notice>
  );
}

/** Connected or only late checking in: publishing still goes through. */
export const sitePublishes = (site) =>
  site?.connectionStatus === "connected" || site?.connectionStatus === "stale";

/**
 * D154: on a site that isn't connected, nothing promises publishing. Shown
 * where an article waits to go live (review rail, Artykuły). The button is
 * outline: approval stays the page's primary. Nothing for a connected site.
 */
export async function NotPublishingNotice({ site, className }) {
  if (sitePublishes(site)) return null;
  const t = await getTranslations("Sites");
  const k = site.connectionStatus === "disconnected" ? "disconnected" : "pending";
  return (
    <Notice
      tone="warn"
      className={className}
      action={
        <Link href={`/app/sites/${site.id}/connections/wordpress`} className={ui.small}>
          {t(`connectFirst.${k}.action`)}
        </Link>
      }
    >
      {t("notPublishing.body")}
    </Notice>
  );
}
