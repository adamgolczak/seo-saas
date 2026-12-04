"use client";
// Client pieces of the content calendar (M4).
import { useActionState, useState } from "react";
import { useTranslations } from "next-intl";
import {
  addTitleAction,
  editItemAction,
  itemAction,
  planNowAction,
  scheduleSettingsAction,
} from "@/app/app/sites/calendar-actions.js";

const input =
  "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-base outline-none focus:border-neutral-500 dark:border-neutral-700";
const primary =
  "rounded-md bg-neutral-900 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900";
const small =
  "rounded-md border border-neutral-300 px-2 py-1 text-sm disabled:opacity-50 dark:border-neutral-700";

export function CalendarResult({ state }) {
  const t = useTranslations("Calendar");
  if (state?.error) {
    const key = t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic";
    return (
      <span role="alert" className="text-sm text-red-600">
        {t(key)}
      </span>
    );
  }
  if (state?.message && t.has(`result.${state.message}`)) {
    return (
      <span role="status" className="text-sm text-green-700 dark:text-green-400">
        {t(`result.${state.message}`)}
      </span>
    );
  }
  return null;
}

/** The action buttons of one calendar item. `actions` lists the intents to show. */
export function ItemButtons({ siteId, itemId, actions }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(itemAction, null);
  const confirmFor = { skip: "item.skipConfirm", swap: "item.swapConfirm" };
  const label = {
    up: "item.up",
    down: "item.down",
    skip: "item.skip",
    swap: "item.swap",
    approve: "item.approve",
    reject: "item.reject",
    restore: "skipped.restore",
    schedule: "reserve.schedule",
    replan: "item.replan",
  };
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={itemId} />
      {actions.map((a) => (
        <button
          key={a}
          name="intent"
          value={a}
          className={small}
          disabled={pending}
          onClick={(e) => {
            if (confirmFor[a] && !window.confirm(t(confirmFor[a]))) e.preventDefault();
          }}
        >
          {t(label[a])}
        </button>
      ))}
      <CalendarResult state={state} />
    </form>
  );
}

/** "Edytuj": title, keyword (own titles), notes for the writer. */
export function EditItem({ siteId, item, customer }) {
  const t = useTranslations("Calendar");
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (prev, fd) => {
    const res = await editItemAction(prev, fd);
    if (res?.ok) setOpen(false);
    return res;
  }, null);
  if (!open) {
    return (
      <div className="flex items-center gap-2">
        <button type="button" className={small} onClick={() => setOpen(true)}>
          {t("item.edit")}
        </button>
        <CalendarResult state={state} />
      </div>
    );
  }
  return (
    <form
      action={action}
      className="grid gap-3 rounded-md border border-neutral-300 p-3 dark:border-neutral-700"
    >
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={item.id} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("edit.title")}</span>
        <input
          name="title"
          defaultValue={item.title ?? ""}
          className={input}
          maxLength={200}
          required
        />
        <span className="text-muted text-xs">{t("edit.titleHint")}</span>
      </label>
      {customer ? (
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("edit.keyword")}</span>
          <input
            name="keyword"
            defaultValue={item.customerKeyword ?? ""}
            className={input}
            maxLength={100}
          />
          <span className="text-muted text-xs">{t("edit.keywordHint")}</span>
        </label>
      ) : null}
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("edit.notes")}</span>
        <textarea
          name="notes"
          defaultValue={item.notes ?? ""}
          className={input}
          rows={3}
          maxLength={2000}
        />
        <span className="text-muted text-xs">{t("edit.notesHint")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("edit.save")}
        </button>
        <button type="button" className="text-sm underline" onClick={() => setOpen(false)}>
          {t("edit.cancel")}
        </button>
        <CalendarResult state={state} />
      </div>
    </form>
  );
}

/** "Dodaj własny temat" (D17). */
export function AddTitleForm({ siteId, minDate }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(addTitleAction, null);
  return (
    <form action={action} className="grid gap-3" key={state?.at ?? "form"}>
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.titleLabel")}</span>
        <input name="title" className={input} maxLength={200} required minLength={3} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("add.keyword")}</span>
          <input name="keyword" className={input} maxLength={100} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t("add.date")}</span>
          <input name="date" type="date" min={minDate} className={input} />
          <span className="text-muted text-xs">{t("add.dateHint")}</span>
        </label>
      </div>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.notes")}</span>
        <textarea name="notes" className={input} rows={3} maxLength={2000} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("add.submit")}
        </button>
        <CalendarResult state={state} />
      </div>
    </form>
  );
}

/** Publishing days, hour and topic approval (D9, D20). */
export function ScheduleSettingsForm({ siteId, days, time, topicApproval, forced }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(scheduleSettingsAction, null);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">{t("settings.days")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <label key={d} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="days" value={d} defaultChecked={days.includes(d)} />
              {t(`settings.dayNames.${d}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="grid max-w-40 gap-1 text-sm">
        <span className="font-medium">{t("settings.time")}</span>
        <input name="time" type="time" defaultValue={time} className={input} required />
      </label>
      {forced ? (
        <p className="text-muted text-sm">{t("settings.topicApprovalForced")}</p>
      ) : (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="topicApproval" defaultChecked={topicApproval} />
          {t("settings.topicApproval")}
        </label>
      )}
      <p className="text-muted text-xs">{t("settings.hint")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("settings.save")}
        </button>
        <CalendarResult state={state} />
      </div>
    </form>
  );
}

export function PlanNowButton({ siteId }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(planNowAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      <button className={small} disabled={pending}>
        {t("planNow")}
      </button>
      <CalendarResult state={state} />
    </form>
  );
}
