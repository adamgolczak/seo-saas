import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Notice, TextLink } from "@/components/ui.js";
import { ConnectionBadge } from "@/components/app/connection-badge.js";
import { DisconnectButton, SyncButton, TestPostForm } from "@/components/app/site-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite, getSyncedData } from "@/lib/sites.js";
import { recentCommands } from "@/lib/plugin/outbox.js";
import { StartBriefButton } from "@/components/app/brief-forms.js";
import { ACTIVE_STATUSES, getLatestRun, getLatestVersion } from "@/lib/brief/runs.js";

export default async function SitePage({ params }) {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-4xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Site params={params} />
      </Suspense>
    </main>
  );
}

const box = "grid gap-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700";

async function Site({ params }) {
  const { id } = await params;
  const { user, customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Sites");
  const format = await getFormatter();
  const data = await getSyncedData(site.id);
  const isAdmin = user.role === "admin";
  const commands = isAdmin ? await recentCommands(site.id, 10) : [];
  const when = (d) => (d ? format.dateTime(d, { dateStyle: "medium", timeStyle: "short" }) : "—");
  const live = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const [briefVersion, briefRun] = await Promise.all([
    getLatestVersion(site.id),
    getLatestRun(site.id),
  ]);
  const tb = await getTranslations("Brief");
  const briefState = !briefVersion
    ? "none"
    : site.activeBriefVersionId && briefVersion.status !== "draft"
      ? "approved"
      : "draft";
  const briefBusy = briefRun && ACTIVE_STATUSES.includes(briefRun.status);

  return (
    <>
      <p>
        <TextLink href="/app/sites">{t("back")}</TextLink>
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">{site.name}</h1>
        <ConnectionBadge status={site.connectionStatus} />
      </div>
      {site.connectionStatus === "stale" ? <Notice tone="warn">{t("staleNotice")}</Notice> : null}
      {site.connectionStatus === "disconnected" ? (
        <Notice tone="warn">{t("disconnectedNotice")}</Notice>
      ) : null}
      {site.connectionStatus === "pending" ? <Notice>{t("pendingNotice")}</Notice> : null}

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("connection")}</h2>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted">{t("fields.url")}</dt>
          <dd>{site.url}</dd>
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
        {site.wpEndpoints?.cron_disabled ? <Notice tone="warn">{t("cronDisabled")}</Notice> : null}
        {live ? (
          <div className="flex flex-wrap gap-6">
            <SyncButton siteId={site.id} />
            <DisconnectButton siteId={site.id} />
          </div>
        ) : null}
      </section>

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("brief.title")}</h2>
        <p className="text-sm">{t("brief.lead")}</p>
        <p className={briefState === "draft" ? "text-amber-800 dark:text-amber-200" : ""}>
          {briefBusy && !briefVersion
            ? tb(`run.${briefRun.status}`)
            : t(`brief.state.${briefState}`)}
        </p>
        <div className="flex flex-wrap items-center gap-6">
          {briefVersion || briefRun ? (
            <TextLink href={`/app/sites/${site.id}/brief`}>{t("brief.open")}</TextLink>
          ) : null}
          {briefVersion ? (
            <TextLink href={`/app/sites/${site.id}/authors`}>{t("brief.authors")}</TextLink>
          ) : null}
          {!briefVersion && !briefBusy && (live || isAdmin) ? (
            <StartBriefButton
              siteId={site.id}
              label={live ? t("brief.start") : t("brief.adminStart")}
              asLink={!live}
            />
          ) : null}
          {!briefVersion && !briefBusy && !live && !isAdmin ? (
            <p className="text-muted text-sm">{t("brief.connectFirst")}</p>
          ) : null}
        </div>
      </section>

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("calendar.title")}</h2>
        <p className="text-sm">{t("calendar.lead")}</p>
        {site.activeBriefVersionId ? (
          <div className="flex flex-wrap items-center gap-6">
            <TextLink href={`/app/sites/${site.id}/calendar`}>{t("calendar.open")}</TextLink>
            <TextLink href={`/app/sites/${site.id}/keywords`}>{t("calendar.keywords")}</TextLink>
          </div>
        ) : (
          <p className="text-muted text-sm">{t("calendar.needsBrief")}</p>
        )}
      </section>

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("synced.title")}</h2>
        <p className="text-sm">
          {t("synced.counts", {
            posts: data.counts?.posts ?? 0,
            pages: data.counts?.pages ?? 0,
            categories: data.categories.length,
            tags: data.tags.length,
            users: data.users.length,
          })}
        </p>
        <h3 className="font-medium">{t("synced.users")}</h3>
        {data.users.length ? (
          <ul className="text-sm">
            {data.users.map((u) => (
              <li key={u.id}>
                {u.displayName} <span className="text-muted">({u.roles.join(", ")})</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted text-sm">{t("synced.none")}</p>
        )}
        <h3 className="font-medium">{t("synced.categories")}</h3>
        <p className="text-sm">
          {data.categories.length
            ? data.categories.map((c) => `${c.name} (${c.postCount ?? 0})`).join(", ")
            : t("synced.none")}
        </p>
        <h3 className="font-medium">{t("synced.tags")}</h3>
        <p className="text-sm">
          {data.tags.length
            ? data.tags
                .slice(0, 40)
                .map((c) => c.name)
                .join(", ")
            : t("synced.none")}
        </p>
        <h3 className="font-medium">{t("synced.recent")}</h3>
        {data.recentPosts.length ? (
          <ul className="grid gap-1 text-sm">
            {data.recentPosts.map((p) => (
              <li key={p.id}>
                {p.permalink ? (
                  <a
                    href={p.permalink}
                    className="underline underline-offset-4"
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
          <p className="text-muted text-sm">{t("synced.none")}</p>
        )}
      </section>

      {isAdmin ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("test.title")}</h2>
          <p className="text-muted text-sm">{t("test.lead")}</p>
          {live ? <TestPostForm siteId={site.id} /> : null}
          <h3 className="font-medium">{t("commands.title")}</h3>
          {commands.length ? (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-neutral-300 dark:border-neutral-700">
                  <th className="py-1 pr-3">{t("commands.kind")}</th>
                  <th className="py-1 pr-3">{t("commands.status")}</th>
                  <th className="py-1 pr-3">{t("commands.created")}</th>
                  <th className="py-1">{t("commands.result")}</th>
                </tr>
              </thead>
              <tbody>
                {commands.map((c) => (
                  <tr
                    key={c.id}
                    className="border-b border-neutral-200 align-top dark:border-neutral-800"
                  >
                    <td className="py-1 pr-3">{c.kind}</td>
                    <td className="py-1 pr-3">
                      {c.status}
                      {c.leaseCount > 1 ? ` ×${c.leaseCount}` : ""}
                    </td>
                    <td className="py-1 pr-3">{when(c.createdAt)}</td>
                    <td className="py-1 break-all">
                      {c.error ? <span className="text-red-600">{c.error}</span> : null}
                      {c.ackResult?.permalink ? (
                        <a
                          href={c.ackResult.permalink}
                          className="underline"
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
          ) : (
            <p className="text-muted text-sm">{t("synced.none")}</p>
          )}
        </section>
      ) : null}
    </>
  );
}
