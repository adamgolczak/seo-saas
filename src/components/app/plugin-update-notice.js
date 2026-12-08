// "Nowa wersja wtyczki" notice: shown when the site's plugin is older than
// the current release and either a feature needs it (amber, always) or the
// release is a few days old and the site didn't update itself (blue). On the
// overview it links to the connection page; there it says how to update,
// with the site's own Wtyczki screen and the zip download. Server component.
import { getTranslations } from "next-intl/server";
import { ExternalLink } from "lucide-react";
import { ButtonLink, Notice, ui } from "@/components/ui.js";
import { currentRelease, pluginUpdateState } from "@/lib/plugin/releases.js";
import { wpHomeUrl } from "@/lib/site-address.js";

/** The site's own wp-admin/plugins.php (WordPress address, not a headless front). */
function pluginsHref(site) {
  try {
    const base = new URL(wpHomeUrl(site) || site.url);
    if (!["http:", "https:"].includes(base.protocol)) return null;
    const root = base.pathname.endsWith("/") ? base.pathname : `${base.pathname}/`;
    return `${base.origin}${root}wp-admin/plugins.php`;
  } catch {
    return null;
  }
}

/** `where`: "overview" (with `detailsHref`) or "connection". */
export async function PluginUpdateNotice({ site, where, detailsHref }) {
  const state = pluginUpdateState(site, await currentRelease());
  if (!state) return null;
  const t = await getTranslations("Sites.pluginUpdate");
  const features = state.missing.map((k) => t(`features.${k}`)).join(", ");
  const wpHref = where === "connection" ? pluginsHref(site) : null;

  return (
    <Notice tone={state.missing.length ? "warn" : "info"} bodyClassName="grid gap-1">
      <p className="font-semibold">
        {t("title", { latest: state.latest, current: state.current })}
      </p>
      <p>{state.missing.length ? t("missing", { features }) : t("body")}</p>
      {where === "connection" ? (
        <>
          <ol className="mt-1 grid list-decimal gap-1 pl-5">
            <li>{t("steps.plugins")}</li>
            <li>{t("steps.checkAgain")}</li>
            <li>{t("steps.upload")}</li>
          </ol>
          {!state.autoUpdates ? <p className="text-sm">{t("auto")}</p> : null}
          <div className="mt-1.5 flex flex-wrap items-center gap-3">
            {wpHref ? (
              // The customer's own site, outside the app: plain <a>, new tab.
              <a
                href={wpHref}
                target="_blank"
                rel="noopener noreferrer"
                className={`${ui.small} justify-self-start`}
              >
                {t("openPlugins")}
                <span className="sr-only"> {t("newTab")}</span>
                <ExternalLink size={15} strokeWidth={1.7} aria-hidden="true" />
              </a>
            ) : null}
            {/* A file download from a route handler, not a page: plain <a>. */}
            <a href="/api/plugin/download/latest" download className={ui.link}>
              {t("download", { latest: state.latest })}
            </a>
          </div>
        </>
      ) : detailsHref ? (
        <ButtonLink href={detailsHref} variant="small" className="mt-1.5 justify-self-start">
          {t("howTo")}
        </ButtonLink>
      ) : null}
    </Notice>
  );
}
