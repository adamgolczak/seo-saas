"use client";
// Keeps the current tab of a scrolling tab row in view (F10): on a phone
// the active tab may sit past the right edge, so the counts you see would
// belong to other tabs. Rendered inside the <nav>; scrolls only the row,
// never the page.
import { useEffect, useRef } from "react";

export function ActiveTabScroll({ current }) {
  const ref = useRef(null);
  useEffect(() => {
    const nav = ref.current?.parentElement;
    const active = nav?.querySelector('[aria-current="page"]');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    const left = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    nav.scrollLeft = Math.max(0, left);
  }, [current]);
  return <span ref={ref} hidden />;
}
