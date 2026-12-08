// Connection state notice (F41 to F43): one headline per state, what it
// means for publishing, what to check, and one action. Used on the site
// overview (action: the connection page) and on the WordPress connection
// page (action: the matching screen in the site's own WordPress admin).
// Tones match the dots everywhere else: stale amber, disconnected red,
// pending neutral. Server component.
import { getFormatter, getTranslations } from "next-intl/server";
import { ExternalLink } from "lucide-react";
import { ButtonLink, Notice, ui } from "@/components/ui.js";
import { wpAdminHref } from "@/lib/wp-admin.js";
import { wpHomeUrl } from "@/lib/site-address.js";

const TONE = { stale: "warn", disconnected: "bad", pending: "info" };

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

  return (
    <Notice tone={TONE[status]} className="grid gap-1 px-4 py-3">
      <p className="font-semibold">{t(`${k}.title`)}</p>
      <p>{status === "stale" ? t(`${k}.body`, { when }) : t(`${k}.body`)}</p>
      {status !== "pending" ? <p>{t(`${k}.check`)}</p> : null}
      {where === "overview" && detailsHref ? (
        <ButtonLink href={detailsHref} className="mt-1.5 justify-self-start">
          {t("overview.connectionDetails")}
        </ButtonLink>
      ) : null}
      {wpHref ? (
        // The customer's own site, outside the app: plain <a>, new tab.
        <a
          href={wpHref}
          target="_blank"
          rel="noopener noreferrer"
          className={`${ui.secondary} mt-1.5 justify-self-start`}
        >
          {t(`${k}.action`)}
          <span className="sr-only"> {t("connectionNotice.newTab")}</span>
          <ExternalLink size={15} strokeWidth={1.7} aria-hidden="true" />
        </a>
      ) : null}
    </Notice>
  );
}
