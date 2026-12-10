"use client";
// Analityka (L.2): the views chart. "daily": the last 28 days as a line,
// the 28 before dashed, weekends shaded, a dot under the axis on days an
// article came out. "weekly": complete Monday–Sunday weeks as bars, the
// running week lighter. Tooltip, keyboard, and "Pokaż jako tabelę". The
// server passes stored numbers only.
import { useEffect, useId, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

const M = { l: 44, r: 10, t: 12, b: 34 };
const cx = (...c) => c.filter(Boolean).join(" ");

const utc = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

function niceTicks(max) {
  if (!(max > 0)) return [0, 1, 2, 3, 4];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= raw);
  return [0, 1, 2, 3, 4].map((i) => i * step);
}

/**
 * mode "daily": days [{ day, views, prev, weekend }], published ["YYYY-MM-DD"].
 * mode "weekly": weeks [{ weekStart, views, days, partial }].
 */
export function AnalyticsChart({
  mode,
  days = [],
  published = [],
  weeks = [],
  label,
  scope = "ours",
}) {
  const t = useTranslations("Analytics.subpages.chart");
  // The whole site's views (D181) are described without "artykułów".
  const sum = scope === "site" ? "site." : "";
  const fmt = useFormatter();
  const [active, setActive] = useState(-1);
  // Moved there by the arrow keys: then the point is read out (T6).
  const [keyed, setKeyed] = useState(false);
  const [table, setTable] = useState(false);
  const hintId = useId();
  const box = useRef(null);
  const [W, setW] = useState(900);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);
  const H = W < 640 ? 200 : 240;
  const daily = mode === "daily";
  const items = daily ? days : weeks;
  const n = items.length;
  const num = (v) => fmt.number(v ?? 0, { useGrouping: "always" });
  const dayText = (ymd, month = "short") =>
    fmt.dateTime(utc(ymd), { day: "numeric", month, timeZone: "UTC" });
  const weekText = (w) => {
    const end = addDays(w.weekStart, (w.days ?? 7) - 1);
    return `${dayText(w.weekStart)} – ${dayText(end)}`;
  };

  const max = Math.max(0, ...items.map((i) => i.views), ...(daily ? days.map((d) => d.prev) : []));
  const ticks = niceTicks(max);
  const top = ticks[4];
  const pw = W - M.l - M.r;
  const ph = H - M.t - M.b;
  const slot = n ? pw / n : pw;
  const x = (i) => (daily ? M.l + (n > 1 ? (i * pw) / (n - 1) : pw / 2) : M.l + slot * (i + 0.5));
  const y = (v) => M.t + ph - (v / (top || 1)) * ph;

  const line = (key) => days.map((d, i) => `${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join(" ");
  const pubSet = new Set(published);

  const labels = [];
  items.forEach((it, i) => {
    const ymd = daily ? it.day : it.weekStart;
    const every = daily ? 7 : Math.max(1, Math.ceil(n / (W < 640 ? 4 : 8)));
    if ((n - 1 - i) % every !== 0) return;
    labels.push({ x: x(i), text: dayText(ymd) });
  });

  function onMove(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = -1;
    let dist = Infinity;
    items.forEach((_, i) => {
      const d = Math.abs(x(i) - px);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    setActive(best);
  }
  function onKey(e) {
    if (!n) return;
    let next = null;
    if (e.key === "ArrowRight") next = active < 0 ? n - 1 : Math.min(n - 1, active + 1);
    if (e.key === "ArrowLeft") next = active < 0 ? n - 1 : Math.max(0, active - 1);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = n - 1;
    if (e.key === "Escape") {
      setActive(-1);
      return;
    }
    if (next == null) return;
    e.preventDefault();
    setKeyed(true);
    setActive(next);
  }

  const a = active >= 0 ? items[active] : null;
  const tip = a ? (
    <>
      <span className="text-muted">
        {daily ? dayText(a.day, "long") : weekText(a)}
        {!daily && a.partial ? ` · ${t("running")}` : null}
      </span>
      <span className="text-ink text-small font-semibold tabular-nums">
        {t("tooltipViews", { value: num(a.views) })}
      </span>
      {daily ? (
        <span className="text-muted tabular-nums">{t("tooltipPrev", { value: num(a.prev) })}</span>
      ) : null}
      {daily && pubSet.has(a.day) ? (
        <span className="text-accent-hover">{t("tooltipPublished")}</span>
      ) : null}
    </>
  ) : null;
  const total = items.reduce((s, i) => s + i.views, 0);
  const summary = n
    ? daily
      ? t(`${sum}summaryDaily`, {
          from: dayText(days[0].day, "long"),
          to: dayText(days.at(-1).day, "long"),
          total: num(total),
          prev: num(days.reduce((s, d) => s + d.prev, 0)),
        })
      : t(`${sum}summaryWeekly`, { weeks: n, total: num(total) })
    : "";

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {/* h2: the first heading under the page h1 (T11). */}
        <h2 className="text-sm font-semibold">{label}</h2>
        <ul className="text-muted text-small flex flex-wrap gap-x-4 gap-y-1">
          {daily ? (
            <>
              <li className="flex items-center gap-1.5">
                <span className="bg-accent h-0.5 w-3.5" aria-hidden="true" />
                {t("legendCurrent", {
                  from: dayText(days[0]?.day ?? "2026-01-01"),
                  to: dayText(days.at(-1)?.day ?? "2026-01-01"),
                })}
              </li>
              <li className="flex items-center gap-1.5">
                <svg width="14" height="4" aria-hidden="true">
                  <line
                    x1="0"
                    x2="14"
                    y1="2"
                    y2="2"
                    className="stroke-chart-muted"
                    strokeWidth="2"
                    strokeDasharray="3 2"
                  />
                </svg>
                {t("legendPrev")}
              </li>
              {published.length ? (
                <li className="flex items-center gap-1.5">
                  <span className="bg-accent size-2 rounded-full" aria-hidden="true" />
                  {t("legendPublished")}
                </li>
              ) : null}
              <li className="flex items-center gap-1.5">
                <span
                  // Drawn with a strong border: the fill alone is ~1.1:1 on white (F47).
                  className="bg-ground border-line-strong size-3 rounded-sm border"
                  aria-hidden="true"
                />
                {t("legendWeekend")}
              </li>
            </>
          ) : (
            <>
              <li className="flex items-center gap-1.5">
                <span className="bg-accent size-3 rounded-sm" aria-hidden="true" />
                {t("legendWeek")}
              </li>
              {weeks.at(-1)?.partial ? (
                <li className="flex items-center gap-1.5">
                  <span className="bg-accent/30 size-3 rounded-sm" aria-hidden="true" />
                  {t("legendRunning", { count: weeks.at(-1).days })}
                </li>
              ) : null}
            </>
          )}
        </ul>
      </div>

      {table ? (
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th className="border-line bg-surface text-muted sticky top-0 border-b py-2 pr-3 text-xs font-medium">
                  {daily ? t("colDay") : t("colWeek")}
                </th>
                <th className="border-line bg-surface text-muted sticky top-0 border-b py-2 pr-3 text-right text-xs font-medium">
                  {t("colViews")}
                </th>
                {daily ? (
                  <th className="border-line bg-surface text-muted sticky top-0 border-b py-2 text-right text-xs font-medium">
                    {t("colPrev")}
                  </th>
                ) : null}
              </tr>
            </thead>
            <tbody>
              {[...items].reverse().map((it) => (
                <tr key={daily ? it.day : it.weekStart}>
                  <td className="border-line-soft border-b py-2 pr-3">
                    {daily ? dayText(it.day, "long") : weekText(it)}
                    {!daily && it.partial ? (
                      <span className="text-muted"> · {t("running")}</span>
                    ) : null}
                  </td>
                  <td className="border-line-soft border-b py-2 pr-3 text-right tabular-nums">
                    {num(it.views)}
                  </td>
                  {daily ? (
                    <td className="border-line-soft text-muted border-b py-2 text-right tabular-nums">
                      {num(it.prev)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative" ref={box}>
          <div
            tabIndex={0}
            role="img"
            aria-label={summary}
            aria-describedby={hintId}
            onKeyDown={onKey}
            onBlur={() => setActive(-1)}
            className="focus-visible:outline-accent rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
          >
            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="block h-auto w-full touch-pan-y select-none"
              // Vertical swipes scroll the page; a tap or a sideways drag picks a point (T2).
              onPointerDown={onMove}
              onPointerMove={(e) => {
                setKeyed(false);
                onMove(e);
              }}
              onPointerLeave={() => setActive(-1)}
              onPointerCancel={() => setActive(-1)}
              aria-hidden="true"
            >
              {daily
                ? days.map((d, i) =>
                    d.weekend ? (
                      <rect
                        key={d.day}
                        x={x(i) - pw / Math.max(1, n - 1) / 2}
                        width={pw / Math.max(1, n - 1)}
                        y={M.t}
                        height={ph}
                        className="fill-ground"
                      />
                    ) : null,
                  )
                : null}
              {ticks.map((v) => (
                <g key={v}>
                  <line
                    x1={M.l}
                    x2={W - M.r}
                    y1={y(v)}
                    y2={y(v)}
                    className="stroke-line"
                    strokeWidth="1"
                  />
                  <text
                    x={M.l - 8}
                    y={y(v) + 4}
                    textAnchor="end"
                    className="fill-muted text-[12px]"
                  >
                    {fmt.number(v, { notation: "compact", maximumFractionDigits: 1 })}
                  </text>
                </g>
              ))}
              {labels.map((l) => (
                <text
                  key={l.x}
                  x={l.x}
                  y={H - 6}
                  textAnchor={l.x > W - M.r - 24 ? "end" : l.x < M.l + 24 ? "start" : "middle"}
                  className="fill-muted text-[12px]"
                >
                  {l.text}
                </text>
              ))}
              {daily ? (
                <>
                  <polyline
                    points={line("prev")}
                    fill="none"
                    className="stroke-chart-muted"
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                    strokeLinejoin="round"
                  />
                  <polyline
                    points={line("views")}
                    fill="none"
                    className="stroke-accent"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                  {days.map((d, i) =>
                    pubSet.has(d.day) ? (
                      <circle
                        key={d.day}
                        cx={x(i)}
                        cy={M.t + ph + 8}
                        r="3.5"
                        className="fill-accent"
                      />
                    ) : null,
                  )}
                </>
              ) : (
                weeks.map((w, i) => {
                  const bw = Math.max(2, Math.min(40, slot * 0.7));
                  const h = M.t + ph - y(w.views);
                  return (
                    <rect
                      key={w.weekStart}
                      x={x(i) - bw / 2}
                      width={bw}
                      y={y(w.views)}
                      height={Math.max(0, h)}
                      rx="2"
                      className={cx(
                        w.partial ? "fill-accent/30" : "fill-accent",
                        active === i && "opacity-80",
                      )}
                    />
                  );
                })
              )}
              {a && daily ? (
                <g>
                  <line
                    x1={x(active)}
                    x2={x(active)}
                    y1={M.t}
                    y2={M.t + ph}
                    className="stroke-line-strong"
                    strokeWidth="1"
                  />
                  <circle
                    cx={x(active)}
                    cy={y(a.views)}
                    r="4"
                    className="fill-accent stroke-surface"
                    strokeWidth="2"
                  />
                </g>
              ) : null}
            </svg>
          </div>
          {a ? (
            <div
              aria-hidden="true"
              className="border-line bg-surface shadow-float pointer-events-none absolute top-2 z-10 grid gap-0.5 rounded-lg border px-3 py-2 text-xs"
              style={
                x(active) > W * 0.6
                  ? { right: `${100 - (x(active) / W) * 100 + 1.5}%` }
                  : { left: `${(x(active) / W) * 100 + 1.5}%` }
              }
            >
              {tip}
            </div>
          ) : null}
          <p id={hintId} className="sr-only">
            {t("hint")}
          </p>
          {/* The tooltip is drawn for the eye; this copy is read out when
              the arrow keys move the point (T6). */}
          <div className="sr-only grid" aria-live="polite" aria-atomic="true">
            {keyed && a ? tip : null}
          </div>
        </div>
      )}
      <div className="flex justify-end">
        <button
          type="button"
          // The label says what a press does, so no aria-pressed; 44px tall
          // on the phone like every text control (T10).
          className="text-accent-hover inline-flex min-h-6 items-center text-sm font-medium underline-offset-4 hover:underline max-sm:min-h-11"
          onClick={() => setTable((v) => !v)}
        >
          {table ? t("showChart") : t("showTable")}
        </button>
      </div>
    </div>
  );
}
