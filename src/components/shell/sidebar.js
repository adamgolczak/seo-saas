"use client";
import { useId, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronRight, Plug } from "lucide-react";
import { NAV_GROUPS, badgeCount, navDot, siteHref } from "./nav.js";
import { useCurrentSite } from "./use-current-site.js";
import { StatusDot } from "@/components/ui.js";
import { SiteSwitcher } from "./site-switcher.js";

const dotLabel = (dot) => (dot === "connection" ? "connectionDot" : "profileDot");

const itemBase = "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors";

export function SidebarNav({ sites, planName, monthLabel, onNavigate }) {
  const t = useTranslations("Shell");
  const pathname = usePathname();
  const site = useCurrentSite(sites);

  return (
    <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col gap-4 px-3 pt-1 pb-4">
      {site ? <SiteSwitcher sites={sites} onNavigate={onNavigate} className="mb-1" /> : null}
      {site ? (
        NAV_GROUPS.map((group) => {
          const items = group.items.map((item) => (
            <NavItem
              key={item.key}
              item={item}
              site={site}
              pathname={pathname}
              onNavigate={onNavigate}
            />
          ));
          if (group.folded) {
            const here = group.items.some((item) =>
              pathname.startsWith(siteHref(site.id, item.path)),
            );
            return (
              <FoldedGroup key={group.key} groupKey={group.key} forceOpen={here}>
                {items}
              </FoldedGroup>
            );
          }
          return (
            <div key={group.key ?? "top"} className="grid gap-px">
              {group.key ? (
                <p className="text-muted px-2.5 pb-1 text-xs font-medium">
                  {t(`nav.groups.${group.key}`)}
                </p>
              ) : null}
              {items}
            </div>
          );
        })
      ) : (
        <div className="grid gap-px">
          <Link
            href="/app/sites"
            onClick={onNavigate}
            aria-current={pathname === "/app/sites" ? "page" : undefined}
            className={`${itemBase} ${
              pathname === "/app/sites"
                ? "bg-accent-soft text-accent-hover font-medium"
                : "text-ink/85 hover:bg-ground hover:text-ink"
            }`}
          >
            <Plug size={16} strokeWidth={1.8} className="text-muted flex-none" />
            <span>{t("site.none")}</span>
          </Link>
        </div>
      )}
      {site ? <PlanUsage usage={site.usage} planName={planName} monthLabel={monthLabel} /> : null}
    </nav>
  );
}

// Open or shut, remembered in this browser; always open while one of its
// pages is (D147).
const FOLD_PREFIX = "nav.fold.";
const foldListeners = new Set();
const subscribeFold = (fn) => {
  foldListeners.add(fn);
  return () => foldListeners.delete(fn);
};

function FoldedGroup({ groupKey, forceOpen, children }) {
  const t = useTranslations("Shell");
  const id = useId();
  const stored = useSyncExternalStore(
    subscribeFold,
    () => localStorage.getItem(FOLD_PREFIX + groupKey) === "1",
    () => false,
  );
  const open = forceOpen || stored;
  function toggle() {
    localStorage.setItem(FOLD_PREFIX + groupKey, open ? "0" : "1");
    for (const fn of foldListeners) fn();
  }
  return (
    <div className="grid gap-px">
      <button
        type="button"
        onClick={toggle}
        disabled={forceOpen}
        aria-expanded={open}
        aria-controls={id}
        className="text-muted hover:text-ink disabled:hover:text-muted flex h-7 items-center gap-1 rounded-md px-2.5 text-left text-xs font-medium disabled:cursor-default"
      >
        <span>{t(`nav.groups.${groupKey}`)}</span>
        <ChevronRight
          size={14}
          aria-hidden="true"
          className={`flex-none transition-transform ${open ? "rotate-90" : ""}`}
        />
      </button>
      <div id={id} hidden={!open} className="grid gap-px">
        {children}
      </div>
    </div>
  );
}

function NavItem({ item, site, pathname, onNavigate }) {
  const t = useTranslations("Shell");
  const href = siteHref(site.id, item.path);
  const active = item.exact ? pathname === href : pathname.startsWith(href);
  const Icon = item.icon;
  const count = badgeCount(item.badge, site.waiting);
  if (item.soon) {
    return (
      <span className={`${itemBase} text-muted/80 cursor-default`} aria-disabled="true">
        <Icon size={16} strokeWidth={1.8} className="text-muted/60 flex-none" />
        <span className="truncate">{t(`nav.${item.key}`)}</span>
        <span className="bg-neutral-soft text-muted ml-auto rounded px-1.5 text-[0.6875rem] font-semibold">
          {t("nav.soon")}
        </span>
      </span>
    );
  }
  const dot = navDot(item.dot, site);
  const open = item.children && pathname.startsWith(href);
  return (
    <div className="grid gap-px">
      <Link
        href={item.children ? siteHref(site.id, item.children[0].path) : href}
        onClick={onNavigate}
        aria-current={active && !item.children ? "page" : undefined}
        className={`${itemBase} ${
          active
            ? "bg-accent-soft text-accent-hover font-medium"
            : "text-ink/85 hover:bg-ground hover:text-ink"
        }`}
      >
        <Icon
          size={16}
          strokeWidth={1.8}
          className={`flex-none ${active ? "text-accent" : "text-muted"}`}
        />
        <span className="truncate">{t(`nav.${item.key}`)}</span>
        {count ? (
          <span className="bg-warn-soft text-warn ml-auto rounded-full px-1.5 text-xs font-semibold">
            {count}
            <span className="sr-only"> {t(`nav.badge.${item.badge}`, { count })}</span>
          </span>
        ) : dot && dot !== "ok" && !open ? (
          <StatusDot
            status={dot}
            label={t(`nav.${dotLabel(item.dot)}.${dot}`)}
            className="mr-1 ml-auto"
          />
        ) : null}
      </Link>
      {open ? (
        <ul className="grid gap-px pb-1">
          {item.children.map((c) => {
            const cHref = siteHref(site.id, c.path);
            const cActive = c.exact ? pathname === cHref : pathname.startsWith(cHref);
            const cDot = navDot(c.dot, site);
            return (
              <li key={c.key}>
                <Link
                  href={cHref}
                  onClick={onNavigate}
                  aria-current={cActive ? "page" : undefined}
                  className={`flex h-7 items-center gap-2 rounded-md pr-2.5 pl-[2.125rem] text-[0.8125rem] transition-colors ${
                    cActive
                      ? "text-accent-hover font-medium"
                      : "text-muted hover:bg-ground hover:text-ink"
                  }`}
                >
                  <span className="truncate">{t(`nav.${c.key}`)}</span>
                  {cDot ? (
                    <StatusDot
                      status={cDot}
                      label={t(`nav.${dotLabel(c.dot)}.${cDot}`)}
                      className="mr-1 ml-auto"
                    />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function PlanUsage({ usage, planName, monthLabel }) {
  const t = useTranslations("Shell.usage");
  const pct = usage.articlesAllowed
    ? Math.min(100, Math.round((usage.articles / usage.articlesAllowed) * 100))
    : 0;
  return (
    <div className="border-line text-muted mt-auto grid gap-2 border-t px-2.5 pt-3 text-xs">
      <p className="text-ink font-medium">
        {planName
          ? t("plan", { plan: planName, month: monthLabel })
          : t("noPlan", { month: monthLabel })}
      </p>
      <div
        role="meter"
        aria-label={t("meter")}
        aria-valuemin={0}
        aria-valuemax={usage.articlesAllowed}
        aria-valuenow={usage.articles}
        className="bg-line h-1 overflow-hidden rounded-full"
      >
        <span className="bg-accent block h-full" style={{ width: `${pct}%` }} />
      </div>
      <p>{t("line", usage)}</p>
    </div>
  );
}
