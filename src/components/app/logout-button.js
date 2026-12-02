"use client";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client.js";

export function LogoutButton() {
  const t = useTranslations("Common");
  const router = useRouter();
  return (
    <button
      type="button"
      className="text-sm underline underline-offset-4"
      onClick={async () => {
        await authClient.signOut();
        router.push("/login");
        router.refresh();
      }}
    >
      {t("logout")}
    </button>
  );
}
