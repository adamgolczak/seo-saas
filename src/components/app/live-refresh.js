"use client";
// One poller for every screen with work in progress (docs/ux-plan.md
// section 4): `router.refresh()` every 5 s while `active`, paused while the
// tab is hidden (refreshes at once when it comes back), and still running
// for `lingerMs` after the work stops, so a gap between two jobs (a top-up
// that is starting the next plan run) never leaves the page stale. After
// `maxMs` without a pause it gives up: the server-side sweep marks stuck
// work as failed long before that.
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export function LiveRefresh({ active, everyMs = 5_000, lingerMs = 30_000, maxMs = 30 * 60_000 }) {
  const router = useRouter();
  const lastActive = useRef(0);

  useEffect(() => {
    const startedAt = Date.now();
    const polling = () =>
      Date.now() - startedAt < maxMs && (active || Date.now() - lastActive.current < lingerMs);
    let timer = null;
    const stop = () => {
      clearInterval(timer);
      timer = null;
    };
    const tick = () => {
      if (polling()) router.refresh();
      else stop();
    };
    const start = () => {
      if (timer === null && polling()) timer = setInterval(tick, everyMs);
    };
    const onVisibility = () => {
      if (document.hidden) stop();
      else if (polling()) {
        router.refresh();
        start();
      }
    };
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      // Work that was active until now starts the linger window.
      if (active) lastActive.current = Date.now();
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, everyMs, lingerMs, maxMs, router]);

  return null;
}
