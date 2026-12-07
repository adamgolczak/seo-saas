import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Card, PageSkeleton } from "@/components/ui.js";
import { AcceptLegalForm } from "@/components/legal/accept-legal-form.js";
import { LEGAL_VERSION, hasAcceptedLegal } from "@/lib/legal.js";
import { requireUser } from "@/lib/session.js";
import { getDb } from "@/db/index.js";
import { legalAcceptances } from "@/db/schema/index.js";
import { eq } from "drizzle-orm";
import { safeNext } from "@/lib/safe-next.js";

/**
 * One-time terms screen (D116): accounts made before the checkbox, and
 * everyone after a new LEGAL_VERSION. requireCustomer() sends people here.
 */
export default async function AcceptLegalPage({ searchParams }) {
  const t = await getTranslations("Common");
  return (
    <Suspense fallback={<PageSkeleton label={t("loading")} />}>
      <AcceptLegal searchParams={searchParams} />
    </Suspense>
  );
}

async function AcceptLegal({ searchParams }) {
  const user = await requireUser();
  const next = safeNext((await searchParams)?.next);
  if (await hasAcceptedLegal(user.id)) redirect(next);
  const t = await getTranslations("Legal.accept");
  const format = await getFormatter();
  // Someone who accepted an older version sees that the documents changed.
  const [older] = await getDb()
    .select({ id: legalAcceptances.id })
    .from(legalAcceptances)
    .where(eq(legalAcceptances.userId, user.id))
    .limit(1);
  return (
    <Card title={t("title")}>
      <p>{t("lead")}</p>
      {older ? (
        <p className="text-muted text-sm">
          {t("updated", {
            date: format.dateTime(new Date(`${LEGAL_VERSION}T12:00:00Z`), { dateStyle: "long" }),
          })}
        </p>
      ) : null}
      <AcceptLegalForm next={next} />
    </Card>
  );
}
