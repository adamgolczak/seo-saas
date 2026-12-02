import { Suspense } from "react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { getSession } from "@/lib/session.js";
import { LogoutButton } from "./logout-button.js";

export async function AppHeader() {
  const t = await getTranslations("Common");
  return (
    <header className="mx-auto flex max-w-4xl items-center gap-4 px-4 py-4 text-sm">
      <Link href="/app" className="font-semibold">
        {t("panel")}
      </Link>
      <Link href="/app/sites" className="underline underline-offset-4">
        {t("sites")}
      </Link>
      <Suspense>
        <AdminLink label={t("admin")} />
      </Suspense>
      <span className="ml-auto">
        <LogoutButton />
      </span>
    </header>
  );
}

async function AdminLink({ label }) {
  const session = await getSession();
  if (session?.user.role !== "admin") return null;
  return (
    <Link href="/admin" className="underline underline-offset-4">
      {label}
    </Link>
  );
}
