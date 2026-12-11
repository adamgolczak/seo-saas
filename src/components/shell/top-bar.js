"use client";
// Top row of the content column (direction A): on phones the menu button
// and the product name, then search and the avatar menu. Without the
// sidebar (admin) the site switcher sits here too.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  ChevronDown,
  CreditCard,
  LifeBuoy,
  LogOut,
  Menu,
  ShieldCheck,
  FileText,
  User,
  X,
} from "lucide-react";
import { authClient } from "@/lib/auth-client.js";
import { ui } from "@/components/ui.js";
import { SiteSearch } from "./command-search.js";
import { SidebarNav } from "./sidebar.js";
import { SiteSwitcher } from "./site-switcher.js";
import { useMenu } from "./use-menu.js";
import { Logo } from "@/components/brand/logo.js";

const menuPanel = `${ui.menuPanel} w-64`;
const menuItem = ui.menuItem;

export function TopBarContent({ data, monthLabel, withSidebar = true, brand }) {
  return (
    <>
      {withSidebar ? (
        <>
          <MobileNav data={data} monthLabel={monthLabel} brand={brand} />
          <Link href="/app" className="flex flex-none items-center lg:hidden">
            <Logo label={brand} className="text-[1.125rem]" />
          </Link>
          <div className="ml-auto lg:ml-0">
            <SiteSearch sites={data.sites} />
          </div>
        </>
      ) : (
        <SiteSwitcher sites={data.sites} className="ml-2 w-64 max-sm:hidden" />
      )}
      <div className={withSidebar ? "flex items-center lg:ml-auto" : "ml-auto flex items-center"}>
        <UserMenu user={data.user} planName={data.planName} supportEmail={data.supportEmail} />
      </div>
    </>
  );
}

function initials(name, email) {
  const parts = String(name || email || "?")
    .trim()
    .split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts.at(-1)[0] : "")).toUpperCase();
}

function UserMenu({ user, planName, supportEmail }) {
  const t = useTranslations("Shell.user");
  const router = useRouter();
  const menu = useMenu();
  const [leaving, setLeaving] = useState(false);
  const short = initials(user.name, user.email);

  async function logout() {
    setLeaving(true);
    await authClient.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="relative" {...menu.rootProps}>
      <button
        {...menu.buttonProps}
        aria-label={t("menu")}
        className="hover:bg-ground aria-expanded:bg-ground text-small flex h-9 items-center gap-2 rounded-full pr-2 pl-1 font-medium max-sm:h-11"
      >
        <span className="bg-accent-soft text-accent-hover inline-grid size-7 place-items-center rounded-full text-xs font-semibold">
          {short}
        </span>
        <span className="hidden max-w-40 truncate sm:inline">{user.name}</span>
        <ChevronDown size={16} className="text-muted" />
      </button>
      {menu.open ? (
        <div {...menu.menuProps} className={menuPanel}>
          <div className="border-line-soft mb-1 flex items-center gap-2.5 border-b p-2.5">
            <span className="bg-accent text-small inline-grid size-9 flex-none place-items-center rounded-full font-semibold text-white">
              {short}
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold">{user.name}</p>
              <p className="text-muted truncate text-xs">{user.email}</p>
            </div>
          </div>
          <Link role="menuitem" href="/app" onClick={() => menu.close(false)} className={menuItem}>
            <User size={18} strokeWidth={1.7} className="text-muted" />
            {t("account")}
          </Link>
          {user.isOwner ? (
            <Link
              role="menuitem"
              href="/app/billing"
              onClick={() => menu.close(false)}
              className={menuItem}
            >
              <CreditCard size={18} strokeWidth={1.7} className="text-muted" />
              {t("billing")}
              {planName ? (
                <span className="bg-accent-soft text-accent-hover ml-auto rounded px-1.5 text-xs font-semibold">
                  {planName}
                </span>
              ) : null}
            </Link>
          ) : null}
          {user.isAdmin ? (
            <Link
              role="menuitem"
              href="/admin"
              onClick={() => menu.close(false)}
              className={menuItem}
            >
              <ShieldCheck size={18} strokeWidth={1.7} className="text-muted" />
              {t("admin")}
            </Link>
          ) : null}
          {supportEmail ? (
            <a
              role="menuitem"
              href={`mailto:${supportEmail}?subject=${encodeURIComponent(t("helpSubject"))}`}
              onClick={() => menu.close(false)}
              className={menuItem}
            >
              <LifeBuoy size={18} strokeWidth={1.7} className="text-muted" />
              {t("help")}
            </a>
          ) : null}
          <Link
            role="menuitem"
            href="/regulamin"
            target="_blank"
            onClick={() => menu.close(false)}
            className={menuItem}
          >
            <FileText size={18} strokeWidth={1.7} className="text-muted" />
            {t("legal")}
          </Link>
          <hr className="border-line-soft my-1" />
          <button
            type="button"
            role="menuitem"
            onClick={logout}
            disabled={leaving}
            className={`${menuItem} disabled:opacity-50`}
          >
            <LogOut size={18} strokeWidth={1.7} className="text-muted" />
            {t("logout")}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Below 1024px the sidebar is a drawer opened from the top bar. */
function MobileNav({ data, monthLabel, brand }) {
  const t = useTranslations("Shell");
  const ref = useRef(null);
  const panel = useRef(null);
  const tapped = useRef(false);
  const pathname = usePathname();

  // Slide out first (`data-closing`), then close the dialog: browsers
  // drop a closed dialog from the screen at once.
  function closeDrawer() {
    const dialog = ref.current;
    if (!dialog?.open || "closing" in dialog.dataset) return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dialog.removeEventListener("animationend", onEnd);
      dialog.close();
      delete dialog.dataset.closing;
    };
    const onEnd = (e) => {
      if (e.animationName === "nav-drawer-out") finish();
    };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return finish();
    dialog.addEventListener("animationend", onEnd);
    setTimeout(finish, 600); // in case animationend never fires
    dialog.dataset.closing = "";
  }

  // Close when the route changes (a link inside was followed).
  useEffect(() => {
    closeDrawer();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // A tap or click (detail > 0) focuses the panel itself, so no
          // focus ring lands on its first button; the keyboard keeps it.
          tapped.current = e.detail > 0;
          ref.current?.showModal();
          if (tapped.current) panel.current?.focus();
        }}
        aria-label={t("openMenu")}
        className="hover:bg-ground -ml-2.5 inline-grid size-9 flex-none place-items-center rounded-lg max-sm:size-11 lg:hidden"
      >
        <Menu size={20} />
      </button>
      <dialog
        ref={ref}
        aria-label={t("nav.label")}
        onCancel={(e) => {
          e.preventDefault(); // Escape: slide out too
          closeDrawer();
        }}
        onClose={() => {
          // Focus goes back to the menu button; after a tap, don't leave it
          // looking pressed.
          if (tapped.current) document.activeElement?.blur();
        }}
        className="nav-drawer text-ink m-0 h-dvh max-h-none w-full max-w-none overflow-hidden bg-transparent p-0 lg:hidden"
      >
        <div
          aria-hidden="true"
          onClick={closeDrawer}
          className="nav-drawer-scrim bg-scrim/30 absolute inset-0"
        />
        <div
          ref={panel}
          tabIndex={-1}
          className="nav-drawer-panel bg-sidebar relative flex h-full w-[280px] max-w-[85vw] flex-col outline-none"
        >
          <div className="flex h-14 flex-none items-center justify-between px-4">
            <Logo label={brand ?? t("brand")} className="text-[1.25rem]" />
            <button
              type="button"
              onClick={closeDrawer}
              aria-label={t("closeMenu")}
              className="hover:bg-ground inline-grid size-9 place-items-center rounded-lg"
            >
              <X size={20} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SidebarNav
              sites={data.sites}
              planName={data.planName}
              monthLabel={monthLabel}
              onNavigate={closeDrawer}
            />
          </div>
        </div>
      </dialog>
    </>
  );
}
