"use client";
// The site the shell shows (F11): the one in the URL, else the last one
// opened. The last one lives in a cookie so the server renders it too; the
// shell data marks it `last: true` (src/lib/shell.js), which is what the
// first render uses, so hydration matches. A store over the cookie keeps
// the sidebar, the switcher and the search in step after client-side
// navigation (the layout isn't rendered again then).
import { useEffect, useSyncExternalStore } from "react";
import { useParams } from "next/navigation";
import { LAST_SITE_COOKIE } from "@/lib/last-site.js";
import { currentSite } from "./nav.js";

const YEAR = 60 * 60 * 24 * 365;
const listeners = new Set();

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function readLastSite() {
  const pair = document.cookie.split("; ").find((c) => c.startsWith(`${LAST_SITE_COOKIE}=`));
  return pair ? decodeURIComponent(pair.slice(LAST_SITE_COOKIE.length + 1)) : null;
}

export function useCurrentSite(sites) {
  const params = useParams();
  const id = params?.id ?? null;
  const serverLast = sites.find((s) => s.last)?.id ?? null;
  const last = useSyncExternalStore(subscribe, readLastSite, () => serverLast);
  useEffect(() => {
    if (!id || !sites.some((s) => s.id === id) || readLastSite() === id) return;
    document.cookie = `${LAST_SITE_COOKIE}=${encodeURIComponent(id)}; path=/app; max-age=${YEAR}; samesite=lax`;
    for (const fn of listeners) fn();
  }, [id, sites]);
  return currentSite(sites, id, last);
}
