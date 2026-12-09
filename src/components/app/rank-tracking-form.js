"use client";
import { useActionState } from "react";
import { useTranslations } from "next-intl";
import { setRankTrackingAction } from "@/app/admin/actions.js";
import { Button } from "@/components/ui.js";

/** Admin only: rank tracking on/off for every site (D165). */
export function RankTrackingForm({ enabled }) {
  const t = useTranslations("Admin");
  const [, action, pending] = useActionState(setRankTrackingAction, null);
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(enabled ? t("rankOffConfirm") : t("rankOnConfirm"))) {
          e.preventDefault();
        }
      }}
    >
      <input type="hidden" name="enabled" value={enabled ? "0" : "1"} />
      <Button type="submit" variant={enabled ? "secondary" : "primary"} disabled={pending}>
        {enabled ? t("rankTurnOff") : t("rankTurnOn")}
      </Button>
    </form>
  );
}
