import { useTranslations } from "next-intl";
import { StateTag } from "@/components/ui.js";

// A dot and a word, like every other state in lists (F22). Pending and
// stale wait for the customer: amber, as in the connection notice.
const tones = { connected: "ok", stale: "check", pending: "check", disconnected: "bad" };

export function ConnectionBadge({ status }) {
  const t = useTranslations("Sites.status");
  const key = status in tones ? status : "pending";
  return <StateTag status={tones[key]}>{t(key)}</StateTag>;
}
