// Kategorie (D142): the site's WordPress categories, managed here so the
// customer never needs wp-admin. Changes go to WordPress through the plugin
// (upsert_category / delete_category) and show once it answers.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CornerDownRight, Plus } from "lucide-react";
import {
  ButtonLink,
  PageHeader,
  PageSkeleton,
  Panel,
  Pill,
  TextLink,
  ui,
} from "@/components/ui.js";
import { LiveRefresh } from "@/components/app/live-refresh.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { CategoryRowActions } from "@/components/app/category-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  CATEGORY_PLUGIN_VERSION,
  categoriesScreen,
  categoriesSupported,
} from "@/lib/categories.js";
import { pageTitle } from "@/lib/page-title.js";

export const generateMetadata = pageTitle("categories");

export default async function CategoriesPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="max-w-form grid w-full content-start gap-5">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <Categories params={params} />
      </Suspense>
    </div>
  );
}

async function Categories({ params }) {
  const { id } = await params;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Categories");
  const { categories, pending, failed } = await categoriesScreen(site.id);
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const supported = categoriesSupported(site);
  const editable = connected && supported;
  const parents = categories.filter((c) => c.depth === 0);
  const defaultName = categories.find((c) => c.isDefault)?.name ?? null;
  const hasChildren = (c) => categories.some((x) => x.parentWpTermId === c.wpTermId);
  const pendingFor = (c) => pending.filter((p) => p.wpTermId === c.wpTermId);
  const creating = pending.filter((p) => p.kind === "upsert_category" && !p.wpTermId);
  const errorText = (code) =>
    t.has(`wpErrors.${code}`) ? t(`wpErrors.${code}`) : t("wpErrors.other", { code });

  const newHref = `/app/sites/${site.id}/categories/new`;
  const empty = categories.length === 0 && creating.length === 0;
  const addLabel = (
    <>
      <Plus className="size-4" aria-hidden="true" />
      {t("addButton")}
    </>
  );

  return (
    <>
      <LiveRefresh active={pending.length > 0} />
      <PageHeader
        title={t("title")}
        sub={t("lead")}
        actions={
          // Adding is its own page (D157, like authors D153).
          editable && !empty ? <ButtonLink href={newHref}>{addLabel}</ButtonLink> : null
        }
      />

      {!connected ? (
        // What to do instead of a list that says "add one" with no form (F32).
        <ConnectFirstNotice site={site}>{t("connectFirst")}</ConnectFirstNotice>
      ) : !supported ? (
        <p className="text-warn text-sm" role="status">
          {t("pluginOld", { version: CATEGORY_PLUGIN_VERSION, current: site.pluginVersion ?? "?" })}{" "}
          <TextLink href={`/app/sites/${site.id}/connections/wordpress`}>
            {t("pluginOldLink")}
          </TextLink>
        </p>
      ) : null}

      {failed.length ? (
        <ul className="grid gap-1" role="status">
          {failed.map((f) => (
            <li key={f.id} className="text-bad text-sm">
              {t(f.kind === "delete_category" ? "failedDelete" : "failedSave", {
                name: f.name ?? "",
                reason: errorText(f.error),
              })}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid items-start gap-12 max-sm:gap-8 xl:grid-cols-[minmax(0,1fr)_24rem]">
        {/* Nothing to list and nothing to add yet: the notice says why (F32). */}
        {!connected && categories.length === 0 && creating.length === 0 ? null : (
          // A flush list like Strony and the tables (direction A), no box.
          <section className="min-w-0" aria-label={t("listLabel")}>
            {empty ? (
              <div className="grid justify-items-start gap-3">
                <p className="text-muted text-sm">{t(editable ? "none" : "noneYet")}</p>
                {editable ? (
                  <ButtonLink href={newHref} variant="primary">
                    {addLabel}
                  </ButtonLink>
                ) : null}
              </div>
            ) : (
              <ul className="border-line divide-line-soft divide-y border-y">
                {categories.map((c) => {
                  const waiting = pendingFor(c);
                  return (
                    <li
                      key={c.wpTermId}
                      className={`grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 py-3 ${c.depth ? "pl-6" : ""}`}
                    >
                      <div className="grid min-w-0 gap-1">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <h2 className="font-semibold">
                            {c.depth ? (
                              <CornerDownRight
                                size={14}
                                strokeWidth={1.9}
                                aria-hidden="true"
                                className="text-muted mr-1 inline-block align-[-1px]"
                              />
                            ) : null}
                            {c.name}
                          </h2>
                          <span className="text-muted text-sm tabular-nums">
                            {t("posts", { count: c.postCount ?? 0 })}
                          </span>
                          {c.isDefault ? <Pill>{t("isDefault")}</Pill> : null}
                          {waiting.length ? (
                            <span className="text-muted text-xs">
                              {waiting.some((w) => w.kind === "delete_category")
                                ? t("deleting")
                                : t("saving")}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-muted text-xs break-all">/{c.slug}</p>
                        {c.description ? <p className="text-sm">{c.description}</p> : null}
                      </div>
                      {editable && !waiting.length ? (
                        <CategoryRowActions
                          siteId={site.id}
                          category={c}
                          parents={parents}
                          hasChildren={hasChildren(c)}
                          defaultName={defaultName}
                        />
                      ) : null}
                    </li>
                  );
                })}
                {creating.map((p) => (
                  <li key={p.id} className="grid gap-1 py-3">
                    <div className="flex flex-wrap items-baseline gap-3">
                      <h2 className="font-semibold">{p.name}</h2>
                      <span className="text-muted text-xs">{t("creating")}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <div className={ui.sections}>
          <Panel title={t("aiTitle")}>
            <p className="text-muted text-sm">
              {/* "these categories" only when there is a list above (F43). */}
              {site.onlyOwnCategories
                ? t("aiStrict")
                : empty
                  ? t("aiDefaultEmpty")
                  : t("aiDefault")}
            </p>
            <TextLink href={`/app/sites/${site.id}/settings`} className="justify-self-start">
              {t("aiSettingsLink")}
            </TextLink>
          </Panel>
        </div>
      </div>
    </>
  );
}
