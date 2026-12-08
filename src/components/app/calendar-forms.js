"use client";
// Client pieces of the content calendar (M4).
import { useActionState, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, X } from "lucide-react";
import {
  addTitleAction,
  approveAllAction,
  editItemAction,
  itemAction,
  planNowAction,
  writeNowAction,
} from "@/app/app/sites/calendar-actions.js";
import { ui } from "@/components/ui.js";
import { ActionMenu, MenuSeparator, SidePanel, useCloseSidePanel } from "@/components/ui-client.js";

const input = ui.input;
const primary = ui.primary;
const small = ui.small;

export function CalendarResult({ state }) {
  const t = useTranslations("Calendar");
  if (state?.error) {
    const key = t.has(`errors.${state.error}`) ? `errors.${state.error}` : "errors.generic";
    return (
      <span role="alert" className="text-bad text-sm">
        {t(key)}
      </span>
    );
  }
  if (state?.message && t.has(`result.${state.message}`)) {
    return (
      <span role="status" className="text-ok text-sm">
        {t(`result.${state.message}`)}
      </span>
    );
  }
  return null;
}

/** The action buttons of one calendar item. `actions` lists the intents to show. */
export function ItemButtons({ siteId, itemId, actions, className = "" }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(itemAction, null);
  const [asking, setAsking] = useState(null);
  const stopAsking = useCallback(() => setAsking(null), []);
  const formId = `item-${itemId}`;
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
    <div className={`grid justify-items-end gap-2 ${className}`}>
      <form id={formId} action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="siteId" value={siteId} />
        <input type="hidden" name="itemId" value={itemId} />
        {actions.map((a) => (
          <button
            key={a}
            name="intent"
            value={a}
            className={DANGER.has(a) ? ui.smallDanger : small}
            disabled={pending}
            onClick={askFirst(a, setAsking)}
          >
            {t(label[a])}
          </button>
        ))}
        <CalendarResult state={state} />
      </form>
      {asking ? (
        <InlineConfirm
          text={t(CONFIRM[asking])}
          label={t(label[asking])}
          danger={DANGER.has(asking)}
          form={formId}
          intent={asking}
          disabled={pending}
          onDone={stopAsking}
        />
      ) : null}
    </div>
  );
}

/**
 * "Napisz teraz" (D109): write the topic at once instead of on schedule.
 * `locked`: the plan doesn't include it, so the button is shown disabled
 * with a short note (Starter).
 */
export function WriteNowButton({ siteId, itemId, locked = false }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(writeNowAction, null);
  const [asking, setAsking] = useState(null);
  const stopAsking = useCallback(() => setAsking(null), []);
  if (locked) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" className={small} disabled aria-describedby={`wn-${itemId}`}>
          {t("writeNow.button")}
        </button>
        <span id={`wn-${itemId}`} className="text-muted text-xs">
          {t("writeNow.locked")}
        </span>
      </span>
    );
  }
  return (
    <div className="grid justify-items-end gap-2">
      <form id={`wn-${itemId}`} action={action} className="flex flex-wrap items-center gap-2">
        <input type="hidden" name="siteId" value={siteId} />
        <input type="hidden" name="itemId" value={itemId} />
        <button className={small} disabled={pending} onClick={askFirst("writeNow", setAsking)}>
          {pending ? t("writeNow.pending") : t("writeNow.button")}
        </button>
        <CalendarResult state={state} />
      </form>
      {asking ? (
        <InlineConfirm
          text={t(CONFIRM.writeNow)}
          label={t("writeNow.button")}
          form={`wn-${itemId}`}
          disabled={pending}
          onDone={stopAsking}
        />
      ) : null}
    </div>
  );
}

/** The edit form: title, keyword (own titles), notes for the writer. */
function EditForm({ siteId, item, customer, onDone }) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(async (prev, fd) => {
    const res = await editItemAction(prev, fd);
    if (res?.ok) onDone?.();
    return res;
  }, null);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="siteId" value={siteId} />
      <input type="hidden" name="itemId" value={item.id} />
      <label className="grid gap-1.5 text-sm">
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
        <label className="grid gap-1.5 text-sm">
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
      <label className="grid gap-1.5 text-sm">
        <span className="font-medium">{t("edit.notes")}</span>
        <textarea
          name="notes"
          defaultValue={item.notes ?? ""}
          className={ui.textarea}
          rows={4}
          maxLength={2000}
        />
        <span className="text-muted text-xs">{t("edit.notesHint")}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button className={primary} disabled={pending}>
          {t("edit.save")}
        </button>
        <CalendarResult state={state} />
      </div>
    </form>
  );
}

/** Side panel with the edit form, opened from a row's "⋯" menu. */
function EditDialog({ open, onClose, siteId, item, customer }) {
  const t = useTranslations("Calendar");
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-label={t("edit.heading")}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
      className="bg-surface text-ink shadow-float m-0 ml-auto h-dvh max-h-none w-[min(30rem,100vw)] max-w-none p-0 text-left backdrop:bg-[#0f1729]/30"
    >
      <div className="flex h-full flex-col">
        <div className="border-line flex flex-none items-start gap-3 border-b px-5 py-4">
          <div className="grid min-w-0 flex-1 gap-1">
            <h2 className="panel-title">{t("edit.heading")}</h2>
            <p className="text-muted truncate text-[0.8125rem]">{item.title}</p>
          </div>
          <button
            type="button"
            onClick={() => ref.current?.close()}
            aria-label={t("edit.cancel")}
            className="hover:bg-ground -mt-1 -mr-2 inline-grid size-9 flex-none place-items-center rounded-lg"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {open ? (
            <EditForm
              siteId={siteId}
              item={item}
              customer={customer}
              onDone={() => ref.current?.close()}
            />
          ) : null}
        </div>
      </div>
    </dialog>
  );
}

/** "Edytuj" as a button that opens the edit side panel (topic page). */
export function EditItem({ siteId, item, customer }) {
  const t = useTranslations("Calendar");
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={small} onClick={() => setOpen(true)}>
        {t("item.edit")}
      </button>
      <EditDialog
        open={open}
        onClose={() => setOpen(false)}
        siteId={siteId}
        item={item}
        customer={customer}
      />
    </>
  );
}

const MENU_LABEL = {
  up: "menu.up",
  down: "menu.down",
  swap: "menu.swap",
  skip: "menu.skip",
  reject: "menu.reject",
  replan: "item.replan",
  schedule: "reserve.schedule",
  approve: "item.approve",
  restore: "skipped.restore",
};
const DANGER = new Set(["reject"]);
// Second line under menu items that are easy to mix up (F28).
const MENU_HINT = { swap: "menu.swapHint", skip: "menu.skipHint", reject: "menu.rejectHint" };
// Asked inline under the row, not in a browser dialog (F42).
const CONFIRM = {
  skip: "item.skipConfirm",
  swap: "item.swapConfirm",
  reject: "item.rejectConfirm",
  writeNow: "writeNow.confirm",
};

/** onClick of an action that asks first: stop the submit, show the question. */
function askFirst(intent, setAsking) {
  return (e) => {
    if (!CONFIRM[intent]) return;
    e.preventDefault();
    setAsking(intent);
  };
}

/**
 * The question of an action that asks first (F42): the text, the action
 * again ("yes", red when destructive) and "Anuluj", in a small card under
 * the buttons of `form`. Fixed to the viewport like the "⋯" menu, so a
 * narrow table cell neither stretches nor clips it. The "yes" submits
 * `form` with `intent`; Esc, Anuluj, a click outside or scrolling close it.
 */
function InlineConfirm({ text, label, danger = false, form, intent, disabled, onDone }) {
  const t = useTranslations("Calendar");
  const box = useRef(null);
  const yes = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const anchor = document.getElementById(form);
    const panel = box.current;
    if (!anchor || !panel) return;
    const r = anchor.getBoundingClientRect();
    const h = panel.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const top = below < h + 12 && r.top > h + 12 ? r.top - h - 6 : r.bottom + 6;
    // Right edge under the buttons, kept inside the screen (on the phone the
    // row's buttons sit on the left).
    const w = panel.offsetWidth;
    const left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
    setPos({ top, left });
  }, [form]);

  // Once placed (hidden while measured, so focus would not take).
  const placed = Boolean(pos);
  useEffect(() => {
    if (placed) yes.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const outside = (e) => {
      if (!box.current?.contains(e.target)) onDone();
    };
    // A frame late, like the menu: opening must not close it.
    const id = requestAnimationFrame(() => {
      document.addEventListener("pointerdown", outside);
      window.addEventListener("scroll", onDone, true);
      window.addEventListener("resize", onDone);
    });
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", onDone, true);
      window.removeEventListener("resize", onDone);
    };
  }, [onDone]);

  return (
    <div
      ref={box}
      role="group"
      aria-label={text}
      onKeyDown={(e) => {
        if (e.key === "Escape") onDone();
      }}
      style={pos ? { position: "fixed", ...pos } : { position: "fixed", visibility: "hidden" }}
      className="bg-surface border-line shadow-float z-30 grid w-80 max-w-[calc(100vw-16px)] gap-3 rounded-xl border p-4 text-left"
    >
      <p className="text-sm leading-snug">{text}</p>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className={ui.ghost} onClick={onDone}>
          {t("edit.cancel")}
        </button>
        <button
          ref={yes}
          type="submit"
          form={form}
          name={intent ? "intent" : undefined}
          value={intent ?? undefined}
          disabled={disabled}
          className={danger ? ui.smallDanger : small}
          // Close after the submit has read this button's intent.
          onClick={() => setTimeout(onDone, 0)}
        >
          {label}
        </button>
      </div>
    </div>
  );
}

/**
 * Actions of one calendar row (direction A): at most one visible button
 * (`primary`: an intent, always outline; the filled button of the page is
 * "Akceptuj wszystkie", J.3 F4) and the rest in a "⋯" menu. `menu` lists
 * the intents for the menu; `edit` ({ customer }) adds "Edytuj" (a side
 * panel); `writeNow` ({ locked }) adds "Napisz teraz".
 */
export function RowActions({
  siteId,
  item,
  primary: main = null,
  menu = [],
  edit = null,
  writeNow = null,
}) {
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(itemAction, null);
  const [wnState, wnAction, wnPending] = useActionState(writeNowAction, null);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(null);
  const stopAsking = useCallback(() => setAsking(null), []);
  const formId = `row-${item.id}`;
  const wnId = `wn-${item.id}`;
  const plain = menu.filter((a) => !DANGER.has(a));
  const danger = menu.filter((a) => DANGER.has(a));
  const hasMenu = menu.length > 0 || edit || writeNow;
  const confirm = (a) => askFirst(a, setAsking);
  const busy = pending || wnPending;

  return (
    <div className="grid justify-items-end gap-1">
      <form id={formId} action={action} className="flex items-center justify-end gap-1.5">
        <input type="hidden" name="siteId" value={siteId} />
        <input type="hidden" name="itemId" value={item.id} />
        {main ? (
          <button
            name="intent"
            value={main}
            disabled={busy}
            onClick={confirm(main)}
            className={small}
          >
            {t(main === "approve" ? "item.approveShort" : (MENU_LABEL[main] ?? `item.${main}`))}
          </button>
        ) : null}
        {hasMenu ? (
          <ActionMenu label={t("menu.label", { title: item.title })}>
            {edit ? (
              <button
                type="button"
                role="menuitem"
                className={ui.menuItem}
                onClick={() => setEditing(true)}
              >
                {t("menu.edit")}
              </button>
            ) : null}
            {writeNow ? (
              <button
                type="submit"
                role="menuitem"
                form={wnId}
                disabled={writeNow.locked || busy}
                className={ui.menuItem}
                onClick={confirm("writeNow")}
              >
                {t("writeNow.button")}
                {writeNow.locked ? (
                  <span className="text-muted ml-auto text-xs">{t("writeNow.locked")}</span>
                ) : null}
              </button>
            ) : null}
            {plain.map((a) => (
              <button
                key={a}
                type="submit"
                role="menuitem"
                name="intent"
                value={a}
                disabled={busy}
                onClick={confirm(a)}
                className={ui.menuItem}
              >
                <MenuLabel text={t(MENU_LABEL[a])} hint={MENU_HINT[a] ? t(MENU_HINT[a]) : null} />
              </button>
            ))}
            {danger.length && (plain.length || edit || writeNow) ? <MenuSeparator /> : null}
            {danger.map((a) => (
              <button
                key={a}
                type="submit"
                role="menuitem"
                name="intent"
                value={a}
                disabled={busy}
                onClick={confirm(a)}
                className={ui.menuItemDanger}
              >
                <MenuLabel text={t(MENU_LABEL[a])} hint={MENU_HINT[a] ? t(MENU_HINT[a]) : null} />
              </button>
            ))}
          </ActionMenu>
        ) : null}
      </form>
      {asking ? (
        <InlineConfirm
          text={t(CONFIRM[asking])}
          label={t(asking === "writeNow" ? "writeNow.button" : MENU_LABEL[asking])}
          danger={DANGER.has(asking)}
          form={asking === "writeNow" ? wnId : formId}
          intent={asking === "writeNow" ? null : asking}
          disabled={busy}
          onDone={stopAsking}
        />
      ) : null}
      {writeNow && !writeNow.locked ? (
        <form id={wnId} action={wnAction} hidden>
          <input type="hidden" name="siteId" value={siteId} />
          <input type="hidden" name="itemId" value={item.id} />
        </form>
      ) : null}
      {wnPending ? (
        <span role="status" className="text-muted text-xs">
          {t("writeNow.pending")}
        </span>
      ) : null}
      <span className="text-right text-xs">
        <CalendarResult state={state} />
        <CalendarResult state={wnState} />
      </span>
      {edit ? (
        <EditDialog
          open={editing}
          onClose={() => setEditing(false)}
          siteId={siteId}
          item={item}
          customer={edit.customer}
        />
      ) : null}
    </div>
  );
}

function MenuLabel({ text, hint }) {
  if (!hint) return text;
  return (
    <span className="grid gap-0.5 py-0.5">
      <span>{text}</span>
      <span className="text-muted text-xs leading-snug font-normal">{hint}</span>
    </span>
  );
}

/** "Akceptuj wszystkie": approves the topics listed in `itemIds`. */
export function ApproveAllButton({ siteId, itemIds }) {
  // The one filled button while topics wait (F4); rows keep outline "Akceptuj".
  const t = useTranslations("Calendar");
  const [state, action, pending] = useActionState(approveAllAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="siteId" value={siteId} />
      {itemIds.map((id) => (
        <input key={id} type="hidden" name="itemId" value={id} />
      ))}
      <CalendarResult state={state} />
      <button className={ui.smallPrimary} disabled={pending}>
        {t("approveAll.button", { count: itemIds.length })}
      </button>
    </form>
  );
}

/**
 * "+ Dodaj temat" and its side panel (D17): the one way to add a topic, in
 * Kalendarz and Artykuły alike (F21).
 */
export function AddTopicPanel({ siteId, minDate }) {
  const t = useTranslations("Calendar");
  return (
    <SidePanel
      triggerVariant="secondary"
      trigger={
        <>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
          {t("add.button")}
        </>
      }
      title={t("add.title")}
      description={t("add.lead")}
      closeLabel={t("edit.cancel")}
    >
      <AddTitleForm siteId={siteId} minDate={minDate} />
    </SidePanel>
  );
}

/** "Dodaj temat" (D17). */
export function AddTitleForm({ siteId, minDate }) {
  const t = useTranslations("Calendar");
  const closePanel = useCloseSidePanel();
  const [state, action, pending] = useActionState(async (prev, fd) => {
    const res = await addTitleAction(prev, fd);
    if (res?.ok) setTimeout(closePanel, 1200);
    return res;
  }, null);
  return (
    <form action={action} className="grid gap-4" key={state?.at ?? "form"}>
      <input type="hidden" name="siteId" value={siteId} />
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.titleLabel")}</span>
        <input name="title" className={input} maxLength={200} required minLength={3} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.keyword")}</span>
        <input name="keyword" className={input} maxLength={100} />
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.date")}</span>
        <input name="date" type="date" min={minDate} className={input} />
        <span className="text-muted text-xs">{t("add.dateHint")}</span>
      </label>
      <label className="grid gap-1 text-sm">
        <span className="font-medium">{t("add.notes")}</span>
        <textarea name="notes" className={ui.textarea} rows={3} maxLength={2000} />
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
