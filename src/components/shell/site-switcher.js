"use client";
// Site switcher (direction A): a bordered button at the top of the light
// sidebar (and in the admin top row), the connection state as a dot.
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Check, ChevronsUpDown, Globe } from "lucide-react";
import { ui } from "@/components/ui.js";
import { CONNECTION_DOT, switchSitePath } from "./nav.js";
import { useCurrentSite } from "./use-current-site.js";
import { useMenu } from "./use-menu.js";

function ConnectionDot({ status, label }) {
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

export function SiteSwitcher({ sites, onNavigate, className = "" }) {
  const t = useTranslations("Shell.site");
  const tStatus = useTranslations("Sites.status");
  const params = useParams();
  const pathname = usePathname();
  const menu = useMenu();
  const site = useCurrentSite(sites);
  if (!site) return null;
  const hostOf = (s) => s.url?.replace(/^https?:\/\//, "").replace(/\/$/, "") || s.name;
  const host = hostOf(site);
  const status = (s) => tStatus(s in CONNECTION_DOT ? s : "pending");
  const chip =
    "border-line bg-surface flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border px-2.5 text-left text-sm";

  if (sites.length < 2) {
    return (
      <div className={className}>
        <span className={chip} title={site.name}>
          <ConnectionDot status={site.connectionStatus} label={status(site.connectionStatus)} />
          <span className="truncate">{host}</span>
        </span>
      </div>
    );
  }
  return (
    <div className={`relative ${className}`} {...menu.rootProps}>
      <button
        {...menu.buttonProps}
        aria-label={`${t("switch")}: ${host}`}
        className={`${chip} hover:bg-ground aria-expanded:bg-ground`}
      >
        <ConnectionDot status={site.connectionStatus} label={status(site.connectionStatus)} />
        <span className="min-w-0 flex-1 truncate">{host}</span>
        <ChevronsUpDown size={14} className="text-muted flex-none" aria-hidden="true" />
      </button>
      {menu.open ? (
        <div {...menu.menuProps} className={`${ui.menuPanel} right-auto left-0 w-72`}>
          {sites.map((s) => (
            <Link
              key={s.id}
              role="menuitem"
              href={switchSitePath(pathname, params?.id, s.id)}
              onClick={() => {
                menu.close(false);
                onNavigate?.();
              }}
              className={ui.menuItem}
            >
              <ConnectionDot status={s.connectionStatus} label={status(s.connectionStatus)} />
              <span className="min-w-0 flex-1 truncate">{hostOf(s)}</span>
              {s.id === site.id ? <Check size={16} className="text-accent flex-none" /> : null}
            </Link>
          ))}
          <hr className="border-line-soft my-1" />
          <Link
            role="menuitem"
            href="/app/sites"
            onClick={() => {
              menu.close(false);
              onNavigate?.();
            }}
            className={ui.menuItem}
          >
            <Globe size={18} strokeWidth={1.7} className="text-muted" />
            {t("all")}
          </Link>
        </div>
      ) : null}
    </div>
  );
}
