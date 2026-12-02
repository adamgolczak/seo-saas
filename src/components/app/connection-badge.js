import { useTranslations } from "next-intl";

const tones = {
  connected: "border-green-500 text-green-800 dark:text-green-300",
  stale: "border-amber-400 text-amber-800 dark:text-amber-200",
  pending: "border-neutral-300 dark:border-neutral-700",
  disconnected: "border-red-400 text-red-700 dark:text-red-300",
};

export function ConnectionBadge({ status }) {
  const t = useTranslations("Sites.status");
  return (
    <span className={`rounded-full border px-2 py-0.5 text-xs ${tones[status] ?? tones.pending}`}>
      {t(status in tones ? status : "pending")}
    </span>
  );
}
