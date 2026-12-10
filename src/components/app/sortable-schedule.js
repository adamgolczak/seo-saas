"use client";
// Drag and drop on the content calendar (ux-plan §3.9, @dnd-kit/react).
// Only topics whose writing hasn't started can be dragged or dropped on
// (D24). On drop one server action moves the topic onto the target's date
// and shifts the topics in between by one slot. "Wyżej" / "Niżej" stay on
// every item (in its "⋯" menu) as the keyboard, screen-reader and touch
// way. Direction A: the topics are table rows; the first cell is the handle.
import { Fragment, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { DragDropProvider } from "@dnd-kit/react";
import { isSortable, useSortable } from "@dnd-kit/react/sortable";
import { Accessibility } from "@dnd-kit/dom";
import { GripVertical } from "lucide-react";
import { reorderAction } from "@/app/app/sites/calendar-actions.js";
import { CalendarResult } from "@/components/app/calendar-forms.js";
import { ui } from "@/components/ui.js";

function Row({ item, index, children }) {
  const t = useTranslations("Calendar");
  const { ref, handleRef, isDragging, isDropTarget } = useSortable({
    id: item.id,
    index,
    disabled: !item.editable,
    data: { title: item.title, date: item.date },
  });
  return (
    <tr
      ref={ref}
      className={`bg-surface relative ${isDragging ? "z-10 shadow-lg" : ""} ${
        isDropTarget ? "outline-accent outline-2 -outline-offset-2" : ""
      }`}
    >
      <td className={`${ui.td} w-8 pr-0`} data-cell="hide-sm">
        {item.editable ? (
          <button
            ref={handleRef}
            type="button"
            className="text-muted/70 hover:text-ink -ml-1.5 inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md active:cursor-grabbing"
            aria-label={t("drag.label", { title: item.title })}
            title={t("drag.hint")}
          >
            <GripVertical className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </td>
      {children}
    </tr>
  );
}

/** A row that isn't a topic: no handle, never dragged. */
function FixedRow({ children }) {
  return (
    <tr className="bg-surface">
      <td className={`${ui.td} w-8 pr-0`} data-cell="hide-sm" />
      {children}
    </tr>
  );
}

/**
 * `items`: [{ id, title, date, editable }] in calendar order; `rows`: the
 * server-rendered cells (<td>s) of each item, same order; `head`: the
 * header cells after the handle column. `fixed`: rows that aren't topics
 * and can't be dragged (an empty date, J.1): [{ key, beforeId, cells }],
 * drawn before the item `beforeId`, or at the end when it is null.
 */
export function SortableSchedule({ siteId, items, rows, head, fixed = [] }) {
  const t = useTranslations("Calendar");
  const ids = items.map((i) => i.id);
  const [order, setOrder] = useState(ids);
  const [shown, setShown] = useState(ids.join());
  const [state, setState] = useState(null);
  const [pending, startTransition] = useTransition();
  const before = useRef(order);
  // New data from the server (after refresh): take its order.
  if (shown !== ids.join()) {
    setShown(ids.join());
    setOrder(ids);
  }
  const byId = useMemo(
    () => new Map(items.map((it, i) => [it.id, { it, body: rows[i] }])),
    [items, rows],
  );

  const plugins = (defaults) => [
    ...defaults.filter((p) => p !== Accessibility),
    Accessibility.configure({
      screenReaderInstructions: { draggable: t("drag.instructions") },
      announcements: {
        dragstart: ({ operation: { source } }) =>
          source ? t("drag.start", { title: source.data.title }) : undefined,
        dragover: ({ operation: { source, target } }) =>
          source && target ? t("drag.over", { date: target.data.date }) : undefined,
        dragend: ({ operation: { source, target }, canceled }) => {
          if (!source) return undefined;
          if (canceled || !target) return t("drag.canceled");
          return t("drag.end", { title: source.data.title, date: target.data.date });
        },
      },
    }),
  ];

  function onDragEnd(event) {
    const { source } = event.operation;
    if (event.canceled || !isSortable(source)) {
      setOrder(before.current);
      return;
    }
    const { initialIndex, index } = source;
    if (initialIndex === index) return;
    const prev = before.current;
    const next = [...prev];
    const [moved] = next.splice(initialIndex, 1);
    next.splice(index, 0, moved);
    // A topic being written can't change its date; the server checks too.
    const lo = Math.min(initialIndex, index);
    const hi = Math.max(initialIndex, index);
    if (prev.slice(lo, hi + 1).some((id) => !byId.get(id)?.it.editable)) {
      setOrder(prev);
      setState({ error: "locked" });
      return;
    }
    setOrder(next);
    setState(null);
    const fd = new FormData();
    fd.set("siteId", siteId);
    fd.set("itemId", moved);
    fd.set("targetId", prev[index]);
    startTransition(async () => {
      const res = await reorderAction(null, fd);
      if (!res?.ok) setOrder(prev);
      setState(res);
    });
  }

  return (
    <div className="grid gap-2">
      <DragDropProvider
        plugins={plugins}
        onDragStart={() => {
          before.current = order;
        }}
        onDragEnd={onDragEnd}
      >
        <div className="relative overflow-x-auto">
          <table
            className={`${ui.table} table-stack min-w-[52rem] transition-opacity ${pending ? "opacity-60" : ""}`}
            aria-busy={pending}
          >
            <thead>
              <tr>
                <th className={`${ui.th} w-8`}>
                  <span className="sr-only">{t("drag.column")}</span>
                </th>
                {head}
              </tr>
            </thead>
            <tbody>
              {order.map((id, i) => {
                const entry = byId.get(id);
                return entry ? (
                  <Fragment key={id}>
                    {fixed
                      .filter((f) => f.beforeId === id)
                      .map((f) => (
                        <FixedRow key={f.key}>{f.cells}</FixedRow>
                      ))}
                    <Row item={entry.it} index={i}>
                      {entry.body}
                    </Row>
                  </Fragment>
                ) : null;
              })}
              {fixed
                .filter((f) => !f.beforeId || !byId.has(f.beforeId))
                .map((f) => (
                  <FixedRow key={f.key}>{f.cells}</FixedRow>
                ))}
            </tbody>
          </table>
        </div>
      </DragDropProvider>
      <div aria-live="polite">
        <CalendarResult state={state} />
      </div>
    </div>
  );
}
