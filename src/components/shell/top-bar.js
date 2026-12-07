"use client";
// Top bar contents (dark shell): mobile menu, site switcher, avatar menu.
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Check,
  ChevronDown,
  CreditCard,
  Globe,
  LifeBuoy,
  LogOut,
  Menu,
  ShieldCheck,
  FileText,
  User,
  X,
} from "lucide-react";
import { authClient } from "@/lib/auth-client.js";
import { SiteSearch } from "./command-search.js";
import { CONNECTION_DOT, currentSite, switchSitePath } from "./nav.js";
import { SidebarNav } from "./sidebar.js";
import { useMenu } from "./use-menu.js";

const menuPanel =
  "absolute right-0 top-11 z-40 w-64 rounded-xl border border-line bg-surface p-1.5 text-ink shadow-float";
const menuItem =
  "flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-ground focus-visible:bg-ground focus-visible:outline-none";

export function TopBarContent({ data, monthLabel, withSidebar = true }) {
  return (
    <>
      {withSidebar ? <MobileNav data={data} monthLabel={monthLabel} /> : null}
      <SiteSwitcher sites={data.sites} />
      <div className="ml-auto flex items-center gap-2 sm:gap-3">
        {withSidebar ? <SiteSearch sites={data.sites} /> : null}
        <UserMenu user={data.user} planName={data.planName} supportEmail={data.supportEmail} />
      </div>
    </>
  );
}

function StatusDot({ status, label }) {
  return (
    <>
      <span
        aria-hidden="true"
        className={`size-2 flex-none rounded-full ${CONNECTION_DOT[status] ?? CONNECTION_DOT.pending}`}
      />
      <span className="sr-only">{label}</span>
    </>
  );
}

function SiteSwitcher({ sites }) {
  const t = useTranslations("Shell.site");
  const tStatus = useTranslations("Sites.status");
  const params = useParams();
  const pathname = usePathname();
  const menu = useMenu();
  const site = currentSite(sites, params?.id);
  if (!site) return null;
  const host = site.url?.replace(/^https?:\/\//, "").replace(/\/$/, "") || site.name;
  const status = (s) => tStatus(s in CONNECTION_DOT ? s : "pending");
  const chip =
    "bg-shell-raised flex h-8 min-w-0 items-center gap-2 rounded-md px-2.5 text-[0.8125rem]";

  if (sites.length < 2) {
    return (
      <span className={chip} title={site.name}>
        <StatusDot status={site.connectionStatus} label={status(site.connectionStatus)} />
        <span className="truncate">{host}</span>
      </span>
    );
  }
  return (
    <div className="relative min-w-0" {...menu.rootProps}>
      <button
        {...menu.buttonProps}
        aria-label={`${t("switch")}: ${host}`}
        className={`${chip} hover:bg-shell-raised/70`}
      >
        <StatusDot status={site.connectionStatus} label={status(site.connectionStatus)} />
        <span className="truncate">{host}</span>
        <ChevronDown size={14} className="text-shell-muted flex-none" />
      </button>
      {menu.open ? (
        <div {...menu.menuProps} className={`${menuPanel} right-auto left-0 w-72`}>
          {sites.map((s) => (
            <Link
              key={s.id}
              role="menuitem"
              href={switchSitePath(pathname, params?.id, s.id)}
              onClick={() => menu.close(false)}
              className={menuItem}
            >
              <StatusDot status={s.connectionStatus} label={status(s.connectionStatus)} />
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              {s.id === site.id ? <Check size={16} className="text-accent flex-none" /> : null}
            </Link>
          ))}
          <hr className="border-line my-1" />
          <Link
            role="menuitem"
            href="/app/sites"
            onClick={() => menu.close(false)}
            className={menuItem}
          >
            <Globe size={18} strokeWidth={1.7} className="text-muted" />
            {t("all")}
          </Link>
        </div>
      ) : null}
    </div>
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
        className="hover:bg-shell-raised aria-expanded:bg-shell-raised flex h-9 items-center gap-2 rounded-full pr-2 pl-1 text-[0.8125rem] font-medium"
      >
        <span className="inline-grid size-7 place-items-center rounded-full bg-[#2a3a5c] text-xs font-semibold">
          {short}
        </span>
        <span className="hidden max-w-40 truncate sm:inline">{user.name}</span>
        <ChevronDown size={16} className="text-shell-muted" />
      </button>
      {menu.open ? (
        <div {...menu.menuProps} className={menuPanel}>
          <div className="border-line mb-1 flex items-center gap-2.5 border-b p-2.5">
            <span className="bg-accent inline-grid size-9 flex-none place-items-center rounded-full text-[0.8125rem] font-semibold text-white">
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
                <span className="bg-accent-soft text-accent-hover ml-auto rounded px-1.5 text-[0.6875rem] font-semibold">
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
          <hr className="border-line my-1" />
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
function MobileNav({ data, monthLabel }) {
  const t = useTranslations("Shell");
  const ref = useRef(null);
  const pathname = usePathname();

  // Close when the route changes (a link inside was followed).
  useEffect(() => {
    ref.current?.close();
  }, [pathname]);

  return (
    <>
      <button
        type="button"
        onClick={() => ref.current?.showModal()}
        aria-label={t("openMenu")}
        className="hover:bg-shell-raised -ml-1.5 inline-grid size-9 place-items-center rounded-md lg:hidden"
      >
        <Menu size={20} />
      </button>
      <dialog
        ref={ref}
        aria-label={t("nav.label")}
        onClick={(e) => {
          if (e.target === ref.current) ref.current.close(); // backdrop click
        }}
        className="bg-surface text-ink m-0 h-dvh max-h-none w-[280px] max-w-[85vw] p-0 backdrop:bg-[#0f1729]/40 lg:hidden"
      >
        <div className="flex h-full flex-col">
          <div className="border-line flex h-[52px] flex-none items-center justify-between border-b px-4">
            <span className="font-bold tracking-[-0.01em]">{t("brand")}</span>
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label={t("closeMenu")}
              className="hover:bg-ground inline-grid size-9 place-items-center rounded-md"
            >
              <X size={20} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <SidebarNav
              sites={data.sites}
              planName={data.planName}
              monthLabel={monthLabel}
              onNavigate={() => ref.current?.close()}
            />
          </div>
        </div>
      </dialog>
    </>
  );
}
