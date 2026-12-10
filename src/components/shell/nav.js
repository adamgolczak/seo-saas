// Sidebar structure (DESIGN.md Navigation, docs/ux-plan.md section 2).
// `soon: true` = the screen is planned in M5 but not built yet: shown as a
// muted, non-clickable item so the layout is complete. Flip it when the
// route exists. `children`: a sub-menu shown while the item is open
// (profile pages D80, connections D81); `dot` names the status it shows.
// `badge`: an amber count of what waits for the customer there (J.1, F1).
// `folded`: a group that opens on a click and stays shut otherwise, unless
// its page is open (D147: SEO data screens for specialists).
// `sections`: headings on a page the search finds (id = the section's
// anchor on the page, label = its message key; a test checks both).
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
        // Without Google Analytics the sub-pages have nothing to show: the
        // menu (and ⌘K) keep only "Analityka" (Adam, 2026-12-10).
        childrenWhen: "ga",
        children: [
          {
            key: "analyticsOverview",
            path: "/analytics",
            exact: true,
            sections: [
              { id: "changes", label: "Analytics.subpages.overview.changes.title" },
              { id: "sources", label: "Analytics.subpages.overview.sources.title" },
              { id: "share", label: "Analytics.subpages.overview.share.title" },
              { id: "top", label: "Analytics.subpages.overview.top.title" },
            ],
          },
          {
            key: "analyticsSources",
            path: "/analytics/sources",
            sections: [
              { id: "channels", label: "Analytics.subpages.sources.channels" },
              { id: "over-time", label: "Analytics.subpages.sources.overTime" },
              { id: "sources", label: "Analytics.subpages.sources.table.title" },
              { id: "ai", label: "Analytics.subpages.sources.ai.title" },
              { id: "campaigns", label: "Analytics.subpages.sources.campaigns.title" },
            ],
          },
          {
            key: "analyticsReaders",
            path: "/analytics/readers",
            sections: [
              { id: "devices", label: "Analytics.subpages.readers.devices.title" },
              { id: "returning", label: "Analytics.subpages.readers.returning.title" },
              { id: "cities", label: "Analytics.subpages.readers.cities.title" },
              { id: "hours", label: "Analytics.subpages.readers.hours.title" },
            ],
          },
          {
            key: "analyticsEngagement",
            path: "/analytics/engagement",
            sections: [
              { id: "done", label: "Analytics.subpages.engagement.done.title" },
              { id: "next", label: "Analytics.subpages.engagement.next.title" },
              { id: "links", label: "Analytics.subpages.engagement.links.title" },
            ],
          },
          {
            key: "analyticsConversions",
            path: "/analytics/conversions",
            sections: [
              { id: "key-events", label: "Analytics.subpages.conversions.key.title" },
              { id: "actions", label: "Analytics.subpages.conversions.actions.title" },
              { id: "articles", label: "Analytics.subpages.conversions.articles.title" },
              { id: "sources", label: "Analytics.subpages.conversions.sources.title" },
            ],
          },
          {
            key: "analyticsArticles",
            path: "/analytics/articles",
            sections: [
              { id: "all", label: "Analytics.subpages.articles.all.title" },
              { id: "groups", label: "Analytics.subpages.articles.groups.title" },
            ],
          },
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
        // The worst of the three, so a folded menu still shows it.
        dot: "connections",
        children: [
          { key: "connectionsOverview", path: "/connections", exact: true },
          { key: "connectionsWordpress", path: "/connections/wordpress", dot: "connection" },
          { key: "connectionsSearchConsole", path: "/connections/search-console", dot: "google" },
          { key: "connectionsAnalytics", path: "/connections/analytics", dot: "ga" },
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
  if (dot === "connections") return worstConnection(site).status;
  if (dot === "google") {
    // D175: green when connected, amber when it waits for the customer
    // (connect again, or verification failed or needs the tag pasted by
    // hand), no dot when never connected, disconnected or still in
    // progress, so customers who chose not to connect aren't nagged.
    if (site.googleStatus === "connected") return "ok";
    if (site.googleStatus === "reconnect" || site.googleStatus === "failed") return "check";
    return null;
  }
  if (dot === "ga") {
    // Same rule for Google Analytics; "choose" waits for the customer too
    // (several properties fit and the tag didn't settle it).
    if (site.gaStatus === "connected") return "ok";
    if (["reconnect", "failed", "choose"].includes(site.gaStatus)) return "check";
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

// WordPress first, so a tie keeps its label.
function worstConnection(site) {
  let worst = { dot: "connection", status: navDot("connection", site) };
  for (const dot of ["google", "ga"]) {
    const status = navDot(dot, site);
    if (status && DOT_RANK[status] > DOT_RANK[worst.status]) worst = { dot, status };
  }
  return worst;
}

/** Message key (under Shell.nav) for a nav item's dot in `status`. */
export function navDotLabel(dot, site, status) {
  if (dot === "google" || dot === "ga") return `googleDot.${status}`;
  if (dot === "connections") {
    return worstConnection(site).dot === "connection"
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

/** An item's sub-menu for this site, or null (`childrenWhen`). */
export function navChildren(item, site) {
  if (!item.children) return null;
  if (item.childrenWhen === "ga" && site?.gaStatus !== "connected") return null;
  return item.children;
}

/** Every page of the nav (items and sub-items, once each), for the search. */
export function navPages(site) {
  const out = [];
  const seen = new Map();
  for (const item of NAV_GROUPS.flatMap((g) => g.items)) {
    if (item.soon) continue;
    for (const p of [item, ...(navChildren(item, site) ?? [])]) {
      // A sub-page on its parent's path (Analityka → Podsumowanie) is the
      // parent's entry; its sections go with it.
      const same = seen.get(p.path);
      if (same) {
        if (p.sections) same.sections = [...(same.sections ?? []), ...p.sections];
        continue;
      }
      const entry = { ...p, icon: p.icon ?? item.icon, parent: p === item ? null : item.key };
      seen.set(p.path, entry);
      out.push(entry);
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
