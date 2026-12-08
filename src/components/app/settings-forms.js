"use client";
// Ustawienia (ux-plan §2): publishing days and hour, approval of articles
// and topics. Results reuse the calendar's messages (same actions file).
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import {
  approvalSettingsAction,
  scheduleSettingsAction,
} from "@/app/app/sites/calendar-actions.js";
import { CalendarResult } from "@/components/app/calendar-forms.js";
import { ui } from "@/components/ui.js";

export function ScheduleForm({ siteId, days, time }) {
  const t = useTranslations("Settings");
  const [state, action, pending] = useActionState(scheduleSettingsAction, null);
  const [hour, setHour] = useState(time);
  // D60: the post goes out at the hour plus a random 0–30 minutes.
  const [h, m] = hour.split(":").map(Number);
  const late = Number.isFinite(h) ? (h * 60 + m + 30) % 1440 : null;
  const to = late == null ? null : `${Math.floor(late / 60)}:${String(late % 60).padStart(2, "0")}`;
  const from = Number.isFinite(h) ? `${h}:${String(m).padStart(2, "0")}` : null;
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <fieldset className="grid gap-2" disabled={pending}>
        <legend className={`${ui.label} mb-1`}>{t("schedule.days")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="days"
                value={d}
                defaultChecked={days.includes(d)}
                className={ui.checkbox}
              />
              {t(`schedule.dayNames.${d}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="grid max-w-40 gap-1 text-sm">
        <span className="font-medium">{t("schedule.time")}</span>
        <input
          name="time"
          type="time"
          value={hour}
          onChange={(e) => setHour(e.target.value)}
          className={ui.input}
          required
          disabled={pending}
        />
      </label>
      {from && to ? (
        <p className="text-muted text-sm">{t("schedule.window", { from, to })}</p>
      ) : null}
      <p className="text-muted text-xs">{t("schedule.hint")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          <CalendarResult state={state} />
        </div>
      </div>
    </form>
  );
}

/**
 * `recommendManual`: the site's industry has the approval preset (church,
 * health, legal_finance, D140): "Zalecane" goes on manual approval and topic
 * approval, and choosing otherwise shows a warning. Otherwise "Zalecane"
 * goes on automatic publishing.
 */
export function ApprovalForm({
  siteId,
  approvalMode,
  autoAfterDays,
  topicApproval,
  recommendManual = false,
  industry = null,
}) {
  const t = useTranslations("Settings");
  const [state, action, pending] = useActionState(approvalSettingsAction, null);
  const [mode, setMode] = useState(approvalMode);
  const [topics, setTopics] = useState(Boolean(topicApproval));
  const rec = <span className="text-ok text-xs font-semibold"> ({t("approval.recommended")})</span>;
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <fieldset className="grid gap-2.5" disabled={pending}>
        <legend className={`${ui.label} mb-1`}>{t("approval.articles")}</legend>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <input
            type="radio"
            name="approvalMode"
            value="auto_after_days"
            checked={mode === "auto_after_days"}
            onChange={() => setMode("auto_after_days")}
            className={ui.checkbox}
          />
          <span>
            {t("approval.auto")}
            {!recommendManual ? rec : null}
          </span>
          <select
            name="autoAfterDays"
            defaultValue={String(autoAfterDays)}
            disabled={mode !== "auto_after_days"}
            aria-label={t("approval.daysLabel")}
            className={ui.select}
          >
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <option key={d} value={d}>
                {t("approval.days", { count: d })}
              </option>
            ))}
          </select>
        </label>
        <p className="text-muted -mt-1 pl-6 text-xs">{t("approval.autoHint")}</p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="approvalMode"
            value="always_manual"
            checked={mode === "always_manual"}
            onChange={() => setMode("always_manual")}
            className={ui.checkbox}
          />
          <span>
            {t("approval.manual")}
            {recommendManual ? rec : null}
          </span>
        </label>
        <p className="text-muted -mt-1 pl-6 text-xs">{t("approval.manualHint")}</p>
        {recommendManual && mode !== "always_manual" ? (
          <p role="note" className="text-warn text-xs">
            {t(`approval.autoWarning.${industry ?? "other"}`)}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="grid gap-2" disabled={pending}>
        <legend className={`${ui.label} mb-1`}>{t("approval.topics")}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="topicApproval"
            checked={topics}
            onChange={(e) => setTopics(e.target.checked)}
            className={ui.checkbox}
          />
          <span>
            {t("approval.topicApproval")}
            {recommendManual ? rec : null}
          </span>
        </label>
        <p className="text-muted pl-6 text-xs">{t("approval.topicHint")}</p>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <button className={ui.primary} disabled={pending}>
          {t("save")}
        </button>
        <div aria-live="polite">
          <CalendarResult state={state} />
        </div>
      </div>
    </form>
  );
}
