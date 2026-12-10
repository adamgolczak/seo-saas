"use client";
// Analityka (step 18, D181): the "Cała strona / Nasze artykuły" switch.
// Links, so the scope is in the URL; a click also stores it in a cookie, so
// the other subpages (opened from the menu, without the parameter) keep it.
// Same cookie pattern as the last site (use-current-site.js).
import Link from "next/link";
import { SCOPE_COOKIE } from "@/lib/google/ga-scope.js";

const YEAR = 60 * 60 * 24 * 365;
const cx = (...c) => c.filter(Boolean).join(" ");

/** Store the chosen scope for the next subpages (a click handler, never in render). */
function rememberScope(key) {
  document.cookie = `${SCOPE_COOKIE}=${key}; path=/app; max-age=${YEAR}; samesite=lax`;
}

export function ScopeSwitch({ label, items }) {
  return (
    <nav
      aria-label={label}
      className="border-line-strong inline-flex overflow-hidden rounded-lg border"
    >
      {items.map((it) => (
        <Link
          key={it.key}
          href={it.href}
          onClick={() => rememberScope(it.key)}
          aria-current={it.on ? "page" : undefined}
          className={cx(
            "border-line inline-flex h-8 items-center border-l px-3 text-[0.8125rem] whitespace-nowrap first:border-l-0 max-sm:h-10",
            it.on ? "bg-accent-soft text-accent-hover font-medium" : "bg-surface hover:bg-ground",
          )}
        >
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
