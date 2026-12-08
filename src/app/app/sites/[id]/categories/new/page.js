// "Dodaj kategorię" (D157): its own page, opened from the category list
// like adding an author (D153). After the category is queued the form goes
// back to the list (it stays here when the text has warnings to read).
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ChevronLeft } from "lucide-react";
import { PageHeader, PageSkeleton, Panel, TextLink, ui } from "@/components/ui.js";
import { CategoryForm } from "@/components/app/category-forms.js";
import { ConnectFirstNotice } from "@/components/app/connection-notice.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import {
  CATEGORY_PLUGIN_VERSION,
  categoriesScreen,
  categoriesSupported,
} from "@/lib/categories.js";

export async function generateMetadata() {
  const t = await getTranslations("Categories");
  return { title: t("newPage.title") };
}

export default async function NewCategoryPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <div className="grid w-full max-w-3xl content-start gap-8">
      <Suspense fallback={<PageSkeleton label={t("loading")} />}>
        <NewCategory params={params} />
      </Suspense>
    </div>
  );
}

async function NewCategory({ params }) {
  const { id } = await params;
  const { scope } = await requireCustomer();
  const site = await getCustomerSite(scope, id);
  if (!site) notFound();
  const t = await getTranslations("Categories");
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const supported = categoriesSupported(site);
  const editable = connected && supported;
  const { categories } = editable ? await categoriesScreen(site.id) : { categories: [] };
  const listHref = `/app/sites/${site.id}/categories`;

  return (
    <>
      <nav aria-label={t("title")} className="text-small">
        <Link href={listHref} className={`${ui.link} text-muted`}>
          <ChevronLeft className="size-4" aria-hidden="true" />
          {t("title")}
        </Link>
      </nav>
      <PageHeader title={t("newPage.title")} sub={t("newPage.lead")} />
      <ConnectFirstNotice site={site}>{t("connectFirst")}</ConnectFirstNotice>
      {connected && !supported ? (
        <p className="text-warn text-sm" role="status">
          {t("pluginOld", { version: CATEGORY_PLUGIN_VERSION, current: site.pluginVersion ?? "?" })}{" "}
          <TextLink href={`/app/sites/${site.id}/connections/wordpress`}>
            {t("pluginOldLink")}
          </TextLink>
        </p>
      ) : null}
      {editable ? (
        <Panel>
          <CategoryForm
            siteId={site.id}
            parents={categories.filter((c) => c.depth === 0)}
            backHref={listHref}
          />
        </Panel>
      ) : null}
    </>
  );
}
