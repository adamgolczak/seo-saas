// 404 inside the panel (J.9): notFound() from a page (a site or article the
// account can't see, a profile part that doesn't exist) keeps the shell, so
// the menu is still there to go somewhere else.
import { getTranslations } from "next-intl/server";
import { ButtonLink, PageHeader } from "@/components/ui.js";

export default async function AppNotFound() {
  const t = await getTranslations("Errors.notFound");
  return (
    <div className="grid w-full max-w-3xl content-start gap-6">
      <PageHeader title={t("title")} sub={t("body")} />
      <div>
        <ButtonLink href="/app" variant="primary">
          {t("back")}
        </ButtonLink>
      </div>
    </div>
  );
}
