// Sidebar structure (DESIGN.md Navigation, docs/ux-plan.md section 2).
// `soon: true` = the screen is planned in M5 but not built yet: shown as a
// muted, non-clickable item so the layout is complete. Flip it when the
// route exists. `children`: a sub-menu shown while the item is open
// (profile pages D80, connections D81); `dot` names the status it shows.
// `badge`: an amber count of what waits for the customer there (J.1, F1).
// `folded`: a group that opens on a click and stays shut otherwise, unless
// its page is open (D147: SEO data screens for specialists).
import {
  BarChart3,
  Building2,
  CalendarDays,
  FileText,
  FolderTree,
  House,
  ListChecks,
  Network,
  Plug,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Users,
} from "lucide-react";

// Same keys as PROFILE_PAGES in src/lib/brief/status.js (a test checks);
// not imported so the client bundle stays free of the brief schema.
export const PROFILE_PAGE_KEYS = ["company", "market", "audience", "tone", "topics"];

export const NAV_GROUPS = [
  {
    key: null,
    items: [
      { key: "overview", icon: House, path: "", exact: true },
      // Progress in Google (D165), right under Przegląd.
      { key: "results", icon: TrendingUp, path: "/results" },
      {
        key: "analytics",
        icon: BarChart3,
        path: "/analytics",
        children: [
          { key: "analyticsOverview", path: "/analytics", exact: true },
          { key: "analyticsSources", path: "/analytics/sources" },
          { key: "analyticsReaders", path: "/analytics/readers" },
          { key: "analyticsEngagement", path: "/analytics/engagement" },
          { key: "analyticsConversions", path: "/analytics/conversions" },
          { key: "analyticsArticles", path: "/analytics/articles" },
        ],
      },
    ],
  },
  {
    key: "content",
    items: [
      { key: "articles", icon: FileText, path: "/articles", badge: "articles" },
      { key: "calendar", icon: CalendarDays, path: "/calendar", badge: "calendar" },
      { key: "categories", icon: FolderTree, path: "/categories" },
      { key: "activity", icon: ListChecks, path: "/activity" },
    ],
  },
  {
    key: "site",
    items: [
      {
        key: "brief",
        icon: Building2,
        path: "/brief",
        dot: "profile",
        children: [
          // One dot, on the parent (F40): the part pages show their own state.
          { key: "briefOverview", path: "/brief", exact: true },
          ...PROFILE_PAGE_KEYS.map((k) => ({ key: `briefPages.${k}`, path: `/brief/${k}` })),
        ],
      },
      { key: "authors", icon: Users, path: "/authors" },
      {
        key: "connections",
        icon: Plug,
        path: "/connections",
        // The worse of WordPress and Google, so a folded menu still shows it.
        dot: "connections",
        children: [
          { key: "connectionsOverview", path: "/connections", exact: true },
          { key: "connectionsWordpress", path: "/connections/wordpress", dot: "connection" },
          { key: "connectionsGoogle", path: "/connections/google", dot: "google" },
        ],
      },
      { key: "settings", icon: SlidersHorizontal, path: "/settings" },
    ],
  },
  {
    key: "specialists",
    folded: true,
    items: [
      { key: "keywords", icon: Search, path: "/keywords" },
      { key: "topics", icon: Network, path: "/topics" },
    ],
  },
];

const DOT_RANK = { bad: 3, check: 2, empty: 1, ok: 0 };

/** Status of a nav item's `dot` for a site: ok | check | empty | bad | null. */
export function navDot(dot, site) {
  if (!dot || !site) return null;
  if (dot === "connections") {
    const wp = navDot("connection", site);
    const google = navDot("google", site);
    return google && DOT_RANK[google] > DOT_RANK[wp] ? google : wp;
  }
  if (dot === "google") {
    // D175: green when connected, amber when it waits for the customer
    // (connect again, or verification failed or needs the tag pasted by
    // hand), no dot when never connected, disconnected or still in
    // progress, so customers who chose not to connect aren't nagged.
    if (site.googleStatus === "connected") return "ok";
    if (site.googleStatus === "reconnect" || site.googleStatus === "failed") return "check";
    return null;
  }
  if (dot === "connection") {
    // Amber while it waits for the customer to connect, as in the site
    // switcher, Strony and the notice (F10).
    return { connected: "ok", disconnected: "bad" }[site.connectionStatus] ?? "check";
  }
  if (dot === "profile") {
    if (!site.profile) return "empty";
    // Amber only while it blocks writing (F4): an approved profile is
    // done, even with optional fields left.
    return site.profile.draft ? "check" : "ok";
  }
  if (dot.startsWith("profile.")) return site.profile?.pages?.[dot.slice(8)] ?? "empty";
  return null;
}

/** Message key (under Shell.nav) for a nav item's dot in `status`. */
export function navDotLabel(dot, site, status) {
  if (dot === "google") return `googleDot.${status}`;
  if (dot === "connections") {
    return navDot("connection", site) === status
      ? `connectionDot.${status}`
      : `googleDot.${status}`;
  }
  if (dot === "connection") return `connectionDot.${status}`;
  return `profileDot.${status}`;
}

/**
 * Sidebar badge of a nav item from a site's waiting counts (src/lib/waiting.js):
 * Artykuły counts articles to approve, Kalendarz topics to approve plus
 * materials whose topics wait for a pick.
 */
export function badgeCount(badge, waiting) {
  if (!badge || !waiting) return 0;
  if (badge === "articles") return waiting.articles ?? 0;
  if (badge === "calendar") return (waiting.topics ?? 0) + (waiting.materials ?? 0);
  return 0;
}

/** Every page of the nav (items and sub-items, once each), for the search. */
export function navPages() {
  const out = [];
  const seen = new Set();
  for (const item of NAV_GROUPS.flatMap((g) => g.items)) {
    if (item.soon) continue;
    for (const p of [item, ...(item.children ?? [])]) {
      if (seen.has(p.path)) continue;
      seen.add(p.path);
      out.push({ ...p, icon: p.icon ?? item.icon });
    }
  }
  return out;
}

export const siteHref = (siteId, path) => `/app/sites/${siteId}${path}`;

/** Same sub-page on another site (site switcher), e.g. /calendar stays /calendar. */
export function switchSitePath(pathname, fromId, toId) {
  const prefix = `/app/sites/${fromId}`;
  if (fromId && pathname.startsWith(prefix))
    return `/app/sites/${toId}${pathname.slice(prefix.length)}`;
  return `/app/sites/${toId}`;
}

/**
 * The site the shell shows: the one in the URL, else the last one opened
 * (account pages, F11), else the first one.
 */
export function currentSite(sites, paramId, lastId = null) {
  const byId = (id) => (id ? sites.find((s) => s.id === id) : null);
  return byId(paramId) ?? byId(lastId) ?? sites[0] ?? null;
}

// Amber while it waits for the customer (to connect or to fix it).
export const CONNECTION_DOT = {
  connected: "bg-ok",
  stale: "bg-status-review",
  disconnected: "bg-bad",
  pending: "bg-status-review",
};
