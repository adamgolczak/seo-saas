"use client";
// Shared client pieces for direction A (MILESTONES E): the "⋯" row menu and
// the side panel. Text always comes from i18n callers.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { MoreHorizontal, X } from "lucide-react";
import { useMenu } from "@/components/shell/use-menu.js";
import { ui } from "@/components/ui.js";

const cx = (...parts) => parts.filter(Boolean).join(" ");

/**
 * "⋯" menu for the secondary actions of a row (one primary stays visible
 * next to it). Children are the items: elements with role="menuitem" and
 * `ui.menuItem` (or `ui.menuItemDanger`), forms included. The panel stays
 * mounted while closed (hidden), so a form inside it finishes its action.
 * A click on an item closes the menu unless the item has data-keep-open.
 * The panel is fixed to the viewport (measured from the button), so a
 * table's scroll box doesn't clip it; it opens upwards near the bottom and
 * closes when the page scrolls or resizes.
 */
export function ActionMenu({ label, children, className, align = "right" }) {
  const menu = useMenu();
  const panelRef = useRef(null);
  const [pos, setPos] = useState(null);
  const { open, setOpen } = menu;

  useLayoutEffect(() => {
    if (!open) return;
    const button = menu.rootProps.ref.current?.querySelector("button");
    const panel = panelRef.current;
    if (!button || !panel) return;
    const r = button.getBoundingClientRect();
    const h = panel.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const top = below < h + 12 && r.top > h + 12 ? r.top - h - 4 : r.bottom + 4;
    setPos(
      align === "left"
        ? { top, left: Math.max(8, r.left) }
        : { top, right: Math.max(8, window.innerWidth - r.right) },
    );
  }, [open, align, menu.rootProps.ref]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    // Attached a frame late: opening (focus, layout) must not close it.
    const id = requestAnimationFrame(() => {
      window.addEventListener("scroll", close, true);
      window.addEventListener("resize", close);
    });
    return () => {
      cancelAnimationFrame(id);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open, setOpen]);

  return (
    <div className={cx("relative inline-flex", className)} {...menu.rootProps}>
      <button {...menu.buttonProps} aria-label={label} title={label} className={ui.icon}>
        <MoreHorizontal size={16} strokeWidth={2} aria-hidden="true" />
      </button>
      <div
        {...menu.menuProps}
        ref={panelRef}
        aria-label={label}
        hidden={!menu.open}
        style={menu.open && pos ? { position: "fixed", marginTop: 0, ...pos } : undefined}
        onClick={(e) => {
          const item = e.target.closest?.('[role="menuitem"]');
          if (item && !item.hasAttribute("data-keep-open")) menu.close(false);
        }}
        className={cx(ui.menuPanel, "text-left", align === "left" && "right-auto left-0")}
      >
        {children}
      </div>
    </div>
  );
}

/** A thin rule between groups of menu items. */
export function MenuSeparator() {
  return <hr role="separator" className="border-line-soft my-1" />;
}

const SidePanelContext = createContext(() => {});

/** Inside a SidePanel: a function that closes it (e.g. after a form saved). */
export function useCloseSidePanel() {
  return useContext(SidePanelContext);
}

/**
 * A panel sliding in from the right (direction A: "+ Dodaj temat"), opened
 * by its own trigger button. Native <dialog>: Esc and a click on the
 * backdrop close it; it closes on navigation too. Below 640px it takes the
 * whole width.
 */
export function SidePanel({
  trigger,
  triggerVariant = "primary",
  triggerClassName,
  title,
  description,
  closeLabel,
  children,
}) {
  const ref = useRef(null);
  const pathname = usePathname();
  const close = useCallback(() => ref.current?.close(), []);

  useEffect(() => {
    ref.current?.close();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        className={cx(ui[triggerVariant] ?? ui.primary, triggerClassName)}
      >
        {trigger}
      </button>
      <dialog
        ref={ref}
        aria-label={title}
        onClick={(e) => {
          if (e.target === ref.current) close(); // backdrop click
        }}
        className="bg-surface text-ink shadow-float m-0 ml-auto h-dvh max-h-none w-[min(30rem,100vw)] max-w-none p-0 backdrop:bg-[#0f1729]/30"
      >
        <div className="flex h-full flex-col">
          <div className="border-line flex flex-none items-start gap-3 border-b px-5 py-4">
            <div className="grid min-w-0 flex-1 gap-1">
              <h2 className="panel-title">{title}</h2>
              {description ? (
                <p className="text-muted text-[0.8125rem] leading-normal">{description}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={closeLabel}
              className="hover:bg-ground -mt-1 -mr-2 inline-grid size-9 flex-none place-items-center rounded-lg"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
            <SidePanelContext.Provider value={close}>{children}</SidePanelContext.Provider>
          </div>
        </div>
      </dialog>
    </>
  );
}
