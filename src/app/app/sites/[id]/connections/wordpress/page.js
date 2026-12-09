// "Połączenia" → "WordPress" (D81): plugin connection, sync, data read
// from the site, and the admin test post. Was /connection until D81.
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, PageHeader, PageSkeleton, Panel, ui } from "@/components/ui.js";
import { DisconnectButton, SyncButton, TestPostForm } from "@/components/app/site-forms.js";
import { ConnectionNotice } from "@/components/app/connection-notice.js";
import { PluginUpdateNotice } from "@/components/app/plugin-update-notice.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, getSyncedData, siteHost } from "@/lib/sites.js";
import { recentCommands } from "@/lib/plugin/outbox.js";
import { toPublicUrl } from "@/lib/site-address.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("wordpress");

export default async function ConnectionPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <Connection params={params} />
    </Suspense>
  );
}

const inlineLink =
  "text-accent-hover underline decoration-accent/40 underline-offset-4 hover:decoration-accent";

async function Connection({ params }) {
  const { id } = await params;
  const { user, customerId, scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Sites");
  const tc = await getTranslations("Connections");
  const tb = await getTranslations("Brief");
  const format = await getFormatter();
  const data = await getSyncedData(site.id);
  const isAdmin = user.role === "admin";
  const commands = isAdmin ? await recentCommands(site.id, 10) : [];
  const when = (d) => (d ? format.dateTime(d, { dateStyle: "medium", timeStyle: "short" }) : "—");
  const live = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const status = ["connected", "stale", "pending", "disconnected"].includes(site.connectionStatus)
    ? site.connectionStatus
    : "pending";

  return (
    <div className="max-w-form grid w-full content-start gap-8">
      <div className="grid gap-3">
        <nav aria-label={tb("crumb")} className="text-muted text-small flex items-center gap-1">
          <Link href={`/app/sites/${site.id}/connections`} className={`${ui.link} text-muted`}>
            {tc("title")}
          </Link>
          <ChevronRight size={14} strokeWidth={1.7} aria-hidden="true" />
          <span aria-current="page">{tc("wordpress.name")}</span>
        </nav>
        <PageHeader
          title={t("connectionPage.title")}
          sub={t("connectionPage.sub", {
            host: siteHost(site.url) || site.name,
            status: t(`status.${status}`),
          })}
        />
      </div>
      <ConnectionNotice site={site} status={status} where="connection" />
      <PluginUpdateNotice site={site} where="connection" />

      <div className={ui.sections}>
        <Panel title={t("connection")}>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5">
            <dt className="text-muted">{t("fields.url")}</dt>
            <dd className="break-all">{site.url}</dd>
            <dt className="text-muted">{t("fields.lastCheckin")}</dt>
            <dd>{when(site.lastCheckinAt)}</dd>
            <dt className="text-muted">{t("fields.lastSync")}</dt>
            <dd>{when(site.lastSyncedAt)}</dd>
            <dt className="text-muted">{t("fields.versions")}</dt>
            <dd>
              {site.pluginVersion
                ? t("versions", {
                    plugin: site.pluginVersion,
                    wp: site.wpVersion ?? "?",
                    php: site.phpVersion ?? "?",
                  })
                : "—"}
            </dd>
            <dt className="text-muted">{t("fields.seoPlugin")}</dt>
            <dd>{site.seoPlugin ? t(`seoPlugins.${site.seoPlugin}`) : "—"}</dd>
          </dl>
          {site.wpEndpoints?.cron_disabled ? (
            <Notice tone="warn">{t("cronDisabled")}</Notice>
          ) : null}
          {live ? (
            <div className="flex flex-wrap gap-6">
              <SyncButton siteId={site.id} />
              <DisconnectButton siteId={site.id} />
            </div>
          ) : null}
        </Panel>

        {!live ? (
          <Panel title={t("howTo.title")}>
            <ol className="grid list-decimal gap-2 pl-5">
              <li>
                {/* A file download from a route handler, not a page: plain <a>. */}
                <a href="/api/plugin/download/latest" download className={ui.link}>
                  {t("howTo.download")}
                </a>
              </li>
              <li>{t("howTo.install")}</li>
              <li>{t("howTo.connect")}</li>
              <li>{t("howTo.confirm")}</li>
            </ol>
          </Panel>
        ) : null}

        {/* Nothing to show before the first sync (a site still waiting). */}
        {site.lastSyncedAt || data.users.length || data.categories.length ? (
          <Panel
            title={t("synced.title")}
            context={t("synced.counts", {
              posts: data.counts?.posts ?? 0,
              pages: data.counts?.pages ?? 0,
              categories: data.categories.length,
              tags: data.tags.length,
              users: data.users.length,
            })}
          >
            <div className="grid gap-5 md:grid-cols-2">
              <div className="grid content-start gap-1.5">
                <h3 className={ui.label}>{t("synced.users")}</h3>
                {data.users.length ? (
                  <ul className="grid gap-0.5">
                    {data.users.map((u) => (
                      <li key={u.id}>
                        {u.displayName} <span className="text-muted">({u.roles.join(", ")})</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted">{t("synced.none")}</p>
                )}
              </div>
              <div className="grid content-start gap-1.5">
                <h3 className={ui.label}>{t("synced.categories")}</h3>
                <p className={data.categories.length ? "" : "text-muted"}>
                  {data.categories.length
                    ? data.categories.map((c) => `${c.name} (${c.postCount ?? 0})`).join(", ")
                    : t("synced.none")}
                </p>
                <h3 className={`${ui.label} mt-2`}>{t("synced.tags")}</h3>
                <p className={data.tags.length ? "" : "text-muted"}>
                  {data.tags.length
                    ? data.tags
                        .slice(0, 40)
                        .map((c) => c.name)
                        .join(", ")
                    : t("synced.none")}
                </p>
              </div>
            </div>
            <h3 className={`${ui.label} mt-2`}>{t("synced.recent")}</h3>
            {data.recentPosts.length ? (
              <ul className="grid gap-1">
                {data.recentPosts.map((p) => (
                  <li key={p.id}>
                    {p.permalink ? (
                      <a
                        href={toPublicUrl(site, p.permalink, { type: p.postType })}
                        className={inlineLink}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {p.title || p.slug}
                      </a>
                    ) : (
                      p.title || p.slug
                    )}{" "}
                    <span className="text-muted">
                      ({t(`postTypes.${p.postType}`)}, {p.wpStatus}, {when(p.modifiedGmt)})
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">{t("synced.none")}</p>
            )}
          </Panel>
        ) : null}

        {isAdmin ? (
          <Panel title={t("test.title")} className="border-dashed">
            <p className="text-muted">{t("test.lead")}</p>
            {live ? <TestPostForm siteId={site.id} /> : null}
            <h3 className={`${ui.label} mt-2`}>{t("commands.title")}</h3>
            {commands.length ? (
              <div className="border-line overflow-x-auto rounded-lg border">
                <table className={ui.table}>
                  <thead>
                    <tr>
                      <th className={ui.th}>{t("commands.kind")}</th>
                      <th className={ui.th}>{t("commands.status")}</th>
                      <th className={ui.th}>{t("commands.created")}</th>
                      <th className={ui.th}>{t("commands.result")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {commands.map((c) => (
                      <tr key={c.id}>
                        <td className={ui.td}>{c.kind}</td>
                        <td className={ui.td}>
                          {c.status}
                          {c.leaseCount > 1 ? ` ×${c.leaseCount}` : ""}
                        </td>
                        <td className={`${ui.td} whitespace-nowrap`}>{when(c.createdAt)}</td>
                        <td className={`${ui.td} break-all`}>
                          {c.error ? <span className="text-bad">{c.error}</span> : null}
                          {c.ackResult?.permalink ? (
                            <a
                              href={c.ackResult.permalink}
                              className={inlineLink}
                              rel="noreferrer"
                              target="_blank"
                            >
                              {c.ackResult.permalink}
                            </a>
                          ) : null}
                          {c.ackResult?.synced ? JSON.stringify(c.ackResult.synced) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-muted">{t("synced.none")}</p>
            )}
          </Panel>
        ) : null}
      </div>
    </div>
  );
}
