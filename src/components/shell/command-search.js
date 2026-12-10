"use client";
// ⌘K / Ctrl K search (ux-plan §2, M5 step 6d): a command list over the page.
// Panel pages are matched here; articles, topics and bank phrases come from
// one server action (ILIKE on the site's own rows, top 8 per group).
// Keyboard first: arrows move, Enter opens, Esc closes (native <dialog>).
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarDays, FileText, Hash, Search, X } from "lucide-react";
import { searchAction } from "@/app/app/sites/search-actions.js";
import {
  MIN_QUERY,
  matchPages,
  matchRange,
  matchSections,
  normalizeQuery,
} from "@/lib/search-query.js";
import { navPages, siteHref } from "./nav.js";
import { useCurrentSite } from "./use-current-site.js";

const DEBOUNCE_MS = 180;
const noop = () => () => {};
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** The search for the site the shell shows; none before the first site. */
export function SiteSearch({ sites }) {
  const site = useCurrentSite(sites);
  return site ? <CommandSearch key={site.id} siteId={site.id} site={site} /> : null;
}

function CommandSearch({ siteId, site }) {
  const t = useTranslations("Search");
  const tn = useTranslations("Shell.nav");
  const tAll = useTranslations();
  const ta = useTranslations("Articles.tabs");
  const format = useFormatter();
  const router = useRouter();
  const dialogRef = useRef(null);
  const inputRef = useRef(null);
  const timer = useRef(null);
  const seq = useRef(0);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  // null on the server, so the shortcut hint never mismatches on hydration.
  const mac = useSyncExternalStore(noop, isMac, () => null);

  const open = useCallback(() => {
    const d = dialogRef.current;
    if (!d || d.open) return;
    clearTimeout(timer.current);
    seq.current += 1;
    setQuery("");
    setResult(null);
    setLoading(false);
    setActive(0);
    d.showModal();
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer.current);
    };
  }, [open]);

  // A sub-page shows its parent ("Analityka › Źródła ruchu") and matches
  // on its name too; section headings open the page at that section.
  const nav = navPages(site);
  const pages = nav.map((i) => {
    const parent = i.parent ? tn(i.parent) : null;
    return {
      key: i.key,
      label: tn(i.key),
      match: parent ? `${tn(i.key)} ${parent}` : tn(i.key),
      sub: parent,
      icon: i.icon,
      href: siteHref(siteId, i.path),
    };
  });
  const sections = nav.flatMap((i) =>
    (i.sections ?? []).map((s) => ({
      key: `${i.key}-${s.id}`,
      label: tAll(s.label),
      sub: [i.parent ? tn(i.parent) : null, tn(i.key)].filter(Boolean).join(" › "),
      icon: i.icon,
      href: `${siteHref(siteId, i.path)}#${s.id}`,
    })),
  );

  const q = normalizeQuery(query);
  const searched = result && result.query === q ? result : null;
  const date = (d) => (d ? format.dateTime(new Date(d), { day: "numeric", month: "short" }) : "");
  const groups = [
    {
      key: "pages",
      items: matchPages(pages, q).map((p) => ({
        id: `page-${p.key}`,
        icon: p.icon,
        title: p.label,
        sub: p.sub,
        href: p.href,
      })),
    },
    {
      key: "sections",
      items: matchSections(sections, q).map((s) => ({
        id: `section-${s.key}`,
        icon: Hash,
        title: s.label,
        sub: s.sub,
        href: s.href,
      })),
    },
    {
      key: "articles",
      items: (searched?.articles ?? []).map((a) => ({
        id: `article-${a.id}`,
        icon: FileText,
        title: a.title,
        sub: [ta(a.tab), date(a.publishAt)].filter(Boolean).join(" · "),
        href: siteHref(siteId, `/articles/${a.id}`),
      })),
    },
    {
      key: "topics",
      items: (searched?.topics ?? []).map((i) => ({
        id: `topic-${i.id}`,
        icon: CalendarDays,
        title: i.title,
        sub: [
          i.title !== i.keyword ? i.keyword : null,
          i.reserve ? t("reserve") : t("planned", { date: date(i.publishAt) }),
        ]
          .filter(Boolean)
          .join(" · "),
        href: siteHref(siteId, `/calendar/${i.id}`),
      })),
    },
    {
      key: "keywords",
      items: (searched?.keywords ?? []).map((k) => ({
        id: `keyword-${k.id}`,
        icon: Search,
        title: k.keyword,
        sub: k.skipped
          ? t("skipped")
          : k.volume != null
            ? t("volume", { volume: format.number(k.volume, { useGrouping: "always" }) })
            : null,
        href: `${siteHref(siteId, "/keywords")}?${new URLSearchParams({ q: k.keyword })}`,
      })),
    },
  ].filter((g) => g.items.length);
  const flat = groups.flatMap((g) => g.items);
  const current = flat[Math.min(active, flat.length - 1)] ?? null;
  const optionId = (item) => `${listId}-${item.id}`;

  // Only when the highlighted row changes, not on every render (T14).
  const currentId = current ? optionId(current) : null;
  useEffect(() => {
    if (currentId) document.getElementById(currentId)?.scrollIntoView({ block: "nearest" });
  }, [currentId]);

  function onChange(e) {
    const value = e.target.value;
    setQuery(value);
    setActive(0);
    clearTimeout(timer.current);
    const next = normalizeQuery(value);
    if (next.length < MIN_QUERY) {
      seq.current += 1;
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const n = ++seq.current;
      let r;
      try {
        r = await searchAction(siteId, next);
      } catch {
        r = { ok: false, query: next, articles: [], topics: [], keywords: [] };
      }
      if (n !== seq.current) return; // a newer query is on its way
      setResult(r);
      setActive(0);
      setLoading(false);
    }, DEBOUNCE_MS);
  }

  function go(item) {
    dialogRef.current?.close();
    router.push(item.href);
    const [path, hash] = item.href.split("#");
    if (hash) scrollWhenShown(path, hash);
  }

  function onKeyDown(e) {
    if (!flat.length) return;
    const i = flat.indexOf(current);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i + 1) % flat.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i - 1 + flat.length) % flat.length);
    } else if (e.key === "Home" && e.ctrlKey) {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End" && e.ctrlKey) {
      e.preventDefault();
      setActive(flat.length - 1);
    } else if (e.key === "Enter" && current) {
      e.preventDefault();
      go(current);
    }
  }

  let status = "";
  let countOnly = false;
  if (q.length > 0 && q.length < MIN_QUERY) status = t("short");
  else if (loading) status = t("loading");
  else if (searched && !searched.ok) status = t("error");
  else if (searched && !flat.length) status = t("none", { query: q });
  else if (searched && flat.length) {
    // Every row the list shows, panel pages included (T7).
    status = t("count", { count: flat.length });
    countOnly = true;
  }

  return (
    <>
      <button
        type="button"
        onClick={open}
        aria-label={t("open")}
        aria-keyshortcuts="Meta+K Control+K"
        className="border-line bg-surface hover:bg-ground text-muted text-small flex h-9 items-center gap-2 rounded-lg border px-3 max-sm:size-11 max-sm:justify-center max-sm:border-0 max-sm:px-0 sm:w-64 lg:w-80"
      >
        <Search size={16} className="flex-none" />
        <span className="max-sm:hidden">{t("open")}</span>
        {mac != null ? (
          <kbd
            className="border-line bg-surface-subtle ml-auto rounded border px-1.5 font-sans text-xs max-sm:hidden"
            aria-hidden="true"
          >
            {mac ? "⌘K" : "Ctrl K"}
          </kbd>
        ) : null}
      </button>
      <dialog
        ref={dialogRef}
        aria-label={t("label")}
        onClose={() => {
          clearTimeout(timer.current);
          seq.current += 1;
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) dialogRef.current.close(); // backdrop click
        }}
        className="bg-surface text-ink shadow-float backdrop:bg-scrim/40 mx-auto mt-[12vh] w-[min(640px,calc(100vw-2rem))] max-w-none overflow-hidden rounded-xl p-0"
      >
        <div className="border-line focus-within:border-accent flex items-center gap-2.5 border-b px-4">
          <Search size={18} className="text-muted flex-none" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={onChange}
            onKeyDown={onKeyDown}
            placeholder={t("placeholder")}
            aria-label={t("label")}
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current ? optionId(current) : undefined}
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
            // The row's border shows focus; the global ring would be clipped
            // here (rule in globals.css; an inline style broke hydration).
            className="search-input h-12 min-w-0 flex-1 bg-transparent text-base"
          />
          {/* The phone has no Esc key and the key hints are hidden there (T7). */}
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label={t("close")}
            className="text-muted hover:text-ink -mr-2.5 inline-grid size-11 flex-none place-items-center rounded-lg sm:hidden"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label={t("results")}
          // Arrows in the field move through it; no extra Tab stop (T7).
          tabIndex={-1}
          className="max-h-[52vh] overflow-y-auto p-1.5"
        >
          {groups.map((g) => (
            <div key={g.key} role="group" aria-labelledby={`${listId}-${g.key}`} className="pb-1">
              <p
                id={`${listId}-${g.key}`}
                className="text-muted px-2.5 pt-2 pb-1 text-xs font-semibold"
              >
                {t(`groups.${g.key}`)}
              </p>
              {g.items.map((item) => {
                const on = item === current;
                const Icon = item.icon;
                return (
                  <div
                    key={item.id}
                    id={optionId(item)}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => !on && setActive(flat.indexOf(item))}
                    onClick={() => go(item)}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm ${on ? "bg-accent-soft" : ""}`}
                  >
                    <Icon
                      size={16}
                      strokeWidth={1.7}
                      className={`flex-none ${on ? "text-accent" : "text-muted"}`}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">
                        <Highlight text={item.title} query={q} />
                      </span>
                      {item.sub ? (
                        <span className="text-muted block truncate text-xs">
                          {/* A sub-page found by its parent's name shows
                              why: the parent is highlighted (F38). */}
                          {matchRange(item.title, q) ? (
                            item.sub
                          ) : (
                            <Highlight text={item.sub} query={q} />
                          )}
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
        {/* The result count is for screen readers; the list shows it (S6). */}
        <p
          role="status"
          className={countOnly ? "sr-only" : `text-muted px-4 text-sm ${status ? "pb-3" : ""}`}
        >
          {status}
        </p>
        <p
          className="border-line text-muted flex gap-4 border-t px-4 py-2 text-xs max-sm:hidden"
          aria-hidden="true"
        >
          <span>
            <Key>↑</Key> <Key>↓</Key> {t("keys.move")}
          </span>
          <span>
            <Key>Enter</Key> {t("keys.open")}
          </span>
          <span>
            <Key>Esc</Key> {t("keys.close")}
          </span>
        </p>
      </dialog>
    </>
  );
}

// A section is inside the page's Suspense, so it may arrive after Next's own
// scroll (which then puts the new page at the top). Wait up to 8 s for the
// new page and its section, then keep the section in view for 1.5 s more,
// unless the person scrolls first. The pathname check skips a same-named
// section on the page being left.
function scrollWhenShown(path, id) {
  const until = Date.now() + 8000;
  let settle = 0;
  let stopped = false;
  // Not the Enter or click that opened the result (still on its way up).
  const start = performance.now();
  const stop = (e) => {
    if (e.timeStamp > start) stopped = true;
  };
  const events = ["wheel", "touchmove", "keydown", "pointerdown"];
  events.forEach((e) => window.addEventListener(e, stop, { passive: true }));
  const done = () => events.forEach((e) => window.removeEventListener(e, stop));
  const tick = () => {
    if (stopped) return done();
    const el = window.location.pathname === path ? document.getElementById(id) : null;
    if (el) {
      settle ||= Date.now() + 1500;
      const top = el.getBoundingClientRect().top;
      const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
      if (Math.abs(top - margin) > 4) el.scrollIntoView({ block: "start" });
      if (Date.now() > settle) return done();
    } else if (Date.now() > until) return done();
    setTimeout(tick, 100);
  };
  tick();
}

function Key({ children }) {
  return (
    <kbd className="border-line bg-ground rounded border px-1 font-sans text-xs">{children}</kbd>
  );
}

/** The first query word in bold, so the eye finds why a row matched. */
function Highlight({ text, query }) {
  const r = matchRange(text, query);
  if (!r) return text;
  return (
    <>
      {text.slice(0, r[0])}
      <mark className="text-ink bg-transparent font-semibold">{text.slice(r[0], r[1])}</mark>
      {text.slice(r[1])}
    </>
  );
}
