// Sidebar structure (DESIGN.md Navigation, docs/ux-plan.md section 2).
// `soon: true` = the screen is planned in M5 but not built yet: shown as a
// muted, non-clickable item so the layout is complete. Flip it when the
// route exists.
import {
  Building2,
  CalendarDays,
  FileText,
  House,
  ListChecks,
  Network,
  Plug,
  Search,
  SlidersHorizontal,
  Users,
} from "lucide-react";

export const NAV_GROUPS = [
  {
    key: null,
    items: [{ key: "overview", icon: House, path: "", exact: true }],
  },
  {
    key: "content",
    items: [
      { key: "articles", icon: FileText, path: "/articles", soon: true, badge: "waiting" },
      { key: "calendar", icon: CalendarDays, path: "/calendar" },
    ],
  },
  {
    key: "seo",
    items: [
      { key: "keywords", icon: Search, path: "/keywords" },
      { key: "topics", icon: Network, path: "/topics", soon: true },
      { key: "activity", icon: ListChecks, path: "/activity", soon: true },
    ],
  },
  {
    key: "site",
    items: [
      { key: "brief", icon: Building2, path: "/brief" },
      { key: "authors", icon: Users, path: "/authors" },
      { key: "connection", icon: Plug, path: "/connection" },
      { key: "settings", icon: SlidersHorizontal, path: "/settings", soon: true },
    ],
  },
];

export const siteHref = (siteId, path) => `/app/sites/${siteId}${path}`;

/** Same sub-page on another site (site switcher), e.g. /calendar stays /calendar. */
export function switchSitePath(pathname, fromId, toId) {
  const prefix = `/app/sites/${fromId}`;
  if (fromId && pathname.startsWith(prefix))
    return `/app/sites/${toId}${pathname.slice(prefix.length)}`;
  return `/app/sites/${toId}`;
}

/** The site the shell shows: the one in the URL, else the first one. */
export function currentSite(sites, paramId) {
  return sites.find((s) => s.id === paramId) ?? sites[0] ?? null;
}

export const CONNECTION_DOT = {
  connected: "bg-connected",
  stale: "bg-status-review",
  disconnected: "bg-bad",
  pending: "bg-shell-muted",
};
