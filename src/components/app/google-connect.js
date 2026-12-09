// "Połącz z Google" (D170) and the property name, shared by Połączenia →
// Google, Wyniki and onboarding. Server components.
import { getTranslations } from "next-intl/server";
import { Link2 } from "lucide-react";
import { ui } from "@/components/ui.js";
import { propertyLabel } from "@/lib/google/match.js";

/** "Połącz z Google": a plain link (a redirect to Google, never prefetched). */
export async function ConnectGoogleLink({ siteId, back, again = false, className }) {
  const t = await getTranslations("Google");
  const qs = new URLSearchParams({ site: siteId, ...(back ? { back } : {}) });
  return (
    <a href={`/api/google/connect?${qs}`} className={className ?? ui.primary}>
      <Link2 size={16} strokeWidth={2} aria-hidden="true" />
      {again ? t("reconnect") : t("connect")}
    </a>
  );
}

/** "sc-domain:firma.pl" → "firma.pl (cała domena)". */
export function propertyText(t, siteUrl) {
  const l = propertyLabel(siteUrl);
  return t(`details.${l.kind}`, { name: l.name });
}
