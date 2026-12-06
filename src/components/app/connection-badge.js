import { useTranslations } from "next-intl";
import { Pill } from "@/components/ui.js";

const tones = { connected: "ok", stale: "warn", pending: "neutral", disconnected: "bad" };

export function ConnectionBadge({ status }) {
  const t = useTranslations("Sites.status");
  const key = status in tones ? status : "pending";
  return <Pill tone={tones[key]}>{t(key)}</Pill>;
}
