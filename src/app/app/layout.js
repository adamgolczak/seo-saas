import { getTranslations } from "next-intl/server";
import { AppShell } from "@/components/shell/app-shell.js";

export async function generateMetadata() {
  const t = await getTranslations("Metadata");
  return { title: { template: t("appTemplate"), default: t("appDefault") } };
}

export default function AppLayout({ children }) {
  return <AppShell>{children}</AppShell>;
}
