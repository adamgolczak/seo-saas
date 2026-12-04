// Authors screen (M3): who signs the articles, what each author knows,
// optional style notes, and the default author.
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { TextLink } from "@/components/ui.js";
import {
  AddAuthorButton,
  AuthorForm,
  AutoRefresh,
  NewAuthorForm,
} from "@/components/app/brief-forms.js";
import { requireCustomer } from "@/lib/session.js";
import { getCustomerSite } from "@/lib/sites.js";
import { getLatestVersion, listAuthorCandidates, listSiteAuthors } from "@/lib/brief/runs.js";

export default async function AuthorsPage({ params }) {
  const t = await getTranslations("Common");
  return (
    <main className="mx-auto grid max-w-3xl gap-6 px-4 py-8">
      <Suspense fallback={<p className="text-muted">{t("loading")}</p>}>
        <Authors params={params} />
      </Suspense>
    </main>
  );
}

const box = "grid gap-3 rounded-md border border-neutral-300 p-4 dark:border-neutral-700";

async function Authors({ params }) {
  const { id } = await params;
  const { customerId } = await requireCustomer();
  const site = await getCustomerSite(customerId, id);
  if (!site) notFound();
  const t = await getTranslations("Authors");
  const [authors, candidates, version] = await Promise.all([
    listSiteAuthors(site.id),
    listAuthorCandidates(site.id),
    getLatestVersion(site.id),
  ]);
  const skipped = version?.content?.skipped_users ?? [];
  const connected = site.connectionStatus === "connected" || site.connectionStatus === "stale";
  const wpError = (code) =>
    t.has(`wpErrors.${code}`) ? t(`wpErrors.${code}`) : t("wpErrors.other", { code });

  return (
    <>
      <p>
        <TextLink href={`/app/sites/${site.id}/brief`}>{t("back")}</TextLink>
      </p>
      <AutoRefresh active={authors.some((a) => a.wpState === "creating")} />
      <h1 className="text-2xl font-semibold">{t("title")}</h1>
      <p>{t("lead")}</p>

      {authors.length === 0 ? <p className="text-muted">{t("none")}</p> : null}
      {authors.map((a) => (
        <section key={a.id} className={`${box} ${a.active ? "" : "opacity-70"}`}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{a.name}</h2>
            {a.isDefault ? (
              <span className="rounded-full border border-green-500 px-2 py-0.5 text-xs text-green-800 dark:text-green-300">
                {t("isDefault")}
              </span>
            ) : null}
            {!a.active ? (
              <span className="rounded-full border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700">
                {t("inactive")}
              </span>
            ) : null}
          </div>
          {a.wpState === "creating" ? <p className="text-sm">{t("creating")}</p> : null}
          {a.wpState === "failed" ? (
            <p className="text-sm text-red-700 dark:text-red-300">
              {t("failed", { reason: wpError(a.wpError) })}
            </p>
          ) : null}
          {a.wpState === "ok" && a.wpError ? (
            <p className="text-sm text-red-700 dark:text-red-300">{t("bioFailed")}</p>
          ) : null}
          {a.expertiseSource === "ai" ? (
            <p className="text-sm text-amber-800 dark:text-amber-200">{t("aiFilled")}</p>
          ) : null}
          <AuthorForm siteId={site.id} author={a} />
        </section>
      ))}

      <section className={box}>
        <h2 className="text-lg font-semibold">{t("new.title")}</h2>
        {connected ? (
          <>
            <p className="text-muted text-sm">{t("new.lead")}</p>
            <NewAuthorForm siteId={site.id} />
          </>
        ) : (
          <p className="text-muted text-sm">{t("new.connectFirst")}</p>
        )}
      </section>

      {candidates.length ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t("add.title")}</h2>
          <ul className="grid gap-2">
            {candidates.map((c) => (
              <li key={c.wpUserId} className="flex flex-wrap items-center gap-3">
                <span>
                  {c.displayName} <span className="text-muted text-sm">({c.roles.join(", ")})</span>
                </span>
                <AddAuthorButton siteId={site.id} wpUserId={c.wpUserId} />
              </li>
            ))}
          </ul>
          {skipped.length ? (
            <details>
              <summary className="cursor-pointer text-sm">{t("skipped")}</summary>
              <ul className="text-muted grid list-disc gap-1 pl-5 text-sm">
                {skipped.map((s) => (
                  <li key={s.id}>
                    #{s.id}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
