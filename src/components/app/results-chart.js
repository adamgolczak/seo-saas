"use client";
// Wyniki with Search Console (D169, direction A "Wykres"): four tiles for
// the last complete week against the week before (the selected tile drives
// the chart), one weekly chart with the weeks before the start in grey and
// the dashed start line, a range switch (3/6/12/16 months), a tooltip, and
// "Pokaż jako tabelę". The server passes stored numbers only.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { ArrowDown, ArrowUp } from "lucide-react";

const RANGES = [
  { months: 3, weeks: 13 },
  { months: 6, weeks: 26 },
  { months: 12, weeks: 52 },
  { months: 16, weeks: 70 },
];
// The SVG is drawn at the box's real width (measured), so its text keeps
// its size on phones instead of shrinking with a fixed viewBox.
const M = { l: 48, r: 12, t: 28, b: 30 };

const cx = (...c) => c.filter(Boolean).join(" ");

const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};
const utc = (ymd) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};

/** 0, a round step, … covering `max` in 4 steps. */
function niceTicks(max) {
  if (!(max > 0)) return [0, 1, 2, 3, 4];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= raw);
  return [0, 1, 2, 3, 4].map((i) => i * step);
}

/** Change against the week before: { text, good } or null. */
function change(metric, now, prev, fmt) {
  if (now == null || prev == null) return null;
  const d = now - prev;
  if (Math.abs(d) < (metric === "position" ? 0.05 : 0.5)) return { flat: true };
  const good = metric === "position" ? d < 0 : d > 0;
  // Position: said in words, "o 0,5 miejsca wyżej" (F46).
  if (metric === "position") return { places: Math.round(Math.abs(d) * 10) / 10, good, up: good };
  const up = d > 0;
  let text;
  if ((metric === "impressions" || metric === "clicks") && prev > 0) {
    text = fmt.number(Math.abs(d) / prev, { style: "percent", maximumFractionDigits: 0 });
  } else {
    text = fmt.number(Math.abs(d), { useGrouping: "always" });
  }
  return { text, good, up };
}

/**
 * A change: arrow + value, with "wzrost"/"spadek" for screen readers (T3).
 * A position change (`places`) is said in words, with no arrow (F46).
 */
export function Delta({ c, className }) {
  const t = useTranslations("Results.delta");
  if (!c || c.flat) return null;
  const tone = c.good ? "text-ok" : "text-bad";
  if (c.places != null) {
    return (
      <span className={cx("font-medium tabular-nums", tone, className)}>
        {t("places", { n: c.places, dir: c.up ? "up" : "down" })}
      </span>
    );
  }
  const Icon = c.up ? ArrowUp : ArrowDown;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-0.5 font-medium whitespace-nowrap tabular-nums",
        tone,
        className,
      )}
    >
      <Icon size={13} strokeWidth={2.4} aria-hidden="true" />
      <span className="sr-only">{t(c.up ? "up" : "down")} </span>
      {c.text}
    </span>
  );
}

export function ResultsChart({ weeks, kpis, startDate, startLabel, periodRange }) {
  const t = useTranslations("Results.gsc");
  const fmt = useFormatter();
  const [metric, setMetric] = useState("impressions");
  const [range, setRange] = useState(26);
  const [active, setActive] = useState(-1);
  // Moved there by the arrow keys: then the point is read out (T6).
  const [keyed, setKeyed] = useState(false);
  const [table, setTable] = useState(false);
  const hintId = useId();
  const box = useRef(null);
  const [W, setW] = useState(1000);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);
  const H = W < 640 ? 220 : 280;

  const value = (m, v) =>
    v == null
      ? "—"
      : m === "position"
        ? fmt.number(v, { maximumFractionDigits: 1, minimumFractionDigits: 1 })
        : fmt.number(v, { useGrouping: "always" });
  const weekRange = (ws) => {
    const a = utc(ws);
    const b = utc(addDays(ws, 6));
    const sameMonth = a.getUTCMonth() === b.getUTCMonth();
    const opts = { timeZone: "UTC" };
    return `${fmt.dateTime(a, sameMonth ? { ...opts, day: "numeric" } : { ...opts, day: "numeric", month: "long" })}–${fmt.dateTime(b, { ...opts, day: "numeric", month: "long" })}`;
  };

  const series = useMemo(() => weeks.slice(-range), [weeks, range]);
  const vals = series.map((w) => w[metric]);
  const inverted = metric === "position";
  const pw = W - M.l - M.r;
  const ph = H - M.t - M.b;
  const present = vals.filter((v) => v != null);
  let ticks;
  let lo;
  let hi;
  if (inverted) {
    lo = Math.max(1, Math.floor(Math.min(...present, 100)) - 1);
    hi = Math.ceil(Math.max(...present, 1)) + 1;
    const step = Math.max(1, Math.ceil((hi - lo) / 4));
    hi = lo + step * 4;
    ticks = [0, 1, 2, 3, 4].map((i) => lo + i * step);
  } else {
    ticks = niceTicks(Math.max(...present, 0));
    lo = 0;
    hi = ticks[4];
  }
  const x = (i) => M.l + (series.length > 1 ? (i * pw) / (series.length - 1) : pw / 2);
  const y = (v) =>
    inverted ? M.t + ((v - lo) / (hi - lo)) * ph : M.t + ph - ((v - lo) / (hi - lo || 1)) * ph;

  // The week the subscription started in: grey before, accent from it on.
  const si = startDate ? series.findIndex((w) => addDays(w.weekStart, 6) >= startDate) : 0;
  const startIdx = si < 0 ? series.length : si;
  const pts = series.map((w, i) => (w[metric] == null ? null : [x(i), y(w[metric])]));
  const line = (from, to) =>
    pts
      .slice(from, to + 1)
      .filter(Boolean)
      .map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`)
      .join(" ");
  const beforeLine = startIdx > 0 ? line(0, Math.min(startIdx, series.length - 1)) : "";
  const afterLine = startIdx < series.length ? line(startIdx, series.length - 1) : "";
  const afterPts = pts.slice(startIdx).filter(Boolean);
  const area =
    !inverted && afterPts.length > 1
      ? `${afterPts[0][0].toFixed(1)},${M.t + ph} ${afterPts.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(" ")} ${afterPts.at(-1)[0].toFixed(1)},${M.t + ph}`
      : null;
  const months = [];
  series.forEach((w, i) => {
    const d = utc(w.weekStart);
    const prev = i > 0 ? utc(series[i - 1].weekStart) : null;
    if (prev && prev.getUTCMonth() === d.getUTCMonth()) return;
    if (months.length && x(i) - months.at(-1).x < 44) return;
    months.push({ x: x(i), text: fmt.dateTime(d, { month: "short", timeZone: "UTC" }) });
  });

  function onMove(e) {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = -1;
    let dist = Infinity;
    series.forEach((_, i) => {
      const d = Math.abs(x(i) - px);
      if (d < dist) {
        dist = d;
        best = i;
      }
    });
    setActive(best);
  }
  function onKey(e) {
    if (!series.length) return;
    let next = null;
    if (e.key === "ArrowRight")
      next = active < 0 ? series.length - 1 : Math.min(series.length - 1, active + 1);
    if (e.key === "ArrowLeft") next = active < 0 ? series.length - 1 : Math.max(0, active - 1);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = series.length - 1;
    if (e.key === "Escape") {
      setActive(-1);
      return;
    }
    if (next == null) return;
    e.preventDefault();
    setKeyed(true);
    setActive(next);
  }

  const a = active >= 0 ? series[active] : null;
  const selectedBefore = kpis.find((k) => k.metric === metric)?.before ?? null;
  const aChange =
    a && active > 0 ? change(metric, a[metric], series[active - 1][metric], fmt) : null;
  const tip = a ? (
    <>
      <span className="text-muted">{weekRange(a.weekStart)}</span>
      <span className="text-ink text-[0.8125rem] font-semibold tabular-nums">
        {t(`metric.${metric}`)}: {value(metric, a[metric])}
      </span>
      {aChange && !aChange.flat ? (
        <span className="text-muted flex items-center gap-1">
          <Delta c={aChange} />
          {t("tooltipChange")}
        </span>
      ) : null}
    </>
  ) : null;
  const last = series.at(-1);
  const summary = last
    ? t("chartLabel", {
        metric: t(`metric.${metric}`),
        from: weekRange(series[0].weekStart),
        to: weekRange(last.weekStart),
        value: value(metric, last[metric]),
      })
    : "";

  return (
    <div className="grid gap-12 max-sm:gap-8">
      <section aria-labelledby={`${hintId}-week`} className="grid gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={`${hintId}-week`} className="panel-title">
            {t("lastPeriod")}
          </h2>
          <span className="text-muted text-small">
            {t("lastPeriodRange", { range: periodRange })}
          </span>
        </div>
        <div className="border-line grid grid-cols-2 border-y lg:grid-cols-4">
          {kpis.map((k, i) => {
            const c = change(k.metric, k.now, k.prev, fmt);
            const pressed = metric === k.metric;
            return (
              <button
                key={k.metric}
                type="button"
                aria-pressed={pressed}
                onClick={() => {
                  setMetric(k.metric);
                  setActive(-1);
                }}
                className={cx(
                  "grid content-start gap-1.5 border-t-2 px-4 py-4 text-left transition-colors sm:px-5",
                  pressed
                    ? "border-t-accent bg-accent-soft"
                    : "hover:bg-ground border-t-transparent",
                  i % 2 === 1 && "border-l-line border-l",
                  i > 1 && "max-lg:border-t-line max-lg:border-b-0",
                  i === 2 && "lg:border-l-line lg:border-l",
                )}
              >
                <span className="text-muted text-small">{t(`metric.${k.metric}`)}</span>
                <span className="text-[1.5rem] leading-tight font-semibold tracking-[-0.01em] tabular-nums sm:text-[1.75rem]">
                  {value(k.metric, k.now)}
                </span>
                <span className="text-small flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {c?.flat ? (
                    <span className="text-muted">{t("noChange")}</span>
                  ) : c ? (
                    <>
                      <Delta c={c} />
                      <span className="text-muted">{t("vsPrev")}</span>
                    </>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="grid gap-3.5" aria-labelledby={`${hintId}-chart`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <h2 id={`${hintId}-chart`} className="panel-title">
              {t(`chartTitle.${metric}`)}
            </h2>
            {startDate && startIdx > 0 ? (
              <ul className="text-muted text-small flex flex-wrap gap-4">
                <li className="flex items-center gap-1.5">
                  <span className="bg-chart-muted h-0.5 w-3.5" aria-hidden="true" />
                  {t("legendBefore")}
                </li>
                {startIdx < series.length ? (
                  <li className="flex items-center gap-1.5">
                    <span className="bg-accent h-0.5 w-3.5" aria-hidden="true" />
                    {t("legendAfter")}
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
          <div
            role="group"
            aria-label={t("range")}
            className="border-line-strong inline-flex overflow-hidden rounded-lg border"
          >
            {RANGES.filter((r, i) => i === 0 || weeks.length > RANGES[i - 1].weeks).map((r) => (
              <button
                key={r.weeks}
                type="button"
                aria-pressed={range === r.weeks}
                onClick={() => {
                  setRange(r.weeks);
                  setActive(-1);
                }}
                className={cx(
                  "border-line h-8 border-l px-2.5 text-[0.8125rem] whitespace-nowrap first:border-l-0 max-sm:h-10",
                  range === r.weeks
                    ? "bg-accent-soft text-accent-hover font-medium"
                    : "bg-surface hover:bg-ground",
                )}
              >
                {t("months", { count: r.months })}
              </button>
            ))}
          </div>
        </div>

        {table ? (
          <div className="max-h-[28rem] overflow-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr>
                  <th className="border-line bg-surface text-muted sticky top-0 border-b py-2 pr-3 text-xs font-medium">
                    {t("colWeek")}
                  </th>
                  <th className="border-line bg-surface text-muted sticky top-0 border-b py-2 text-right text-xs font-medium">
                    {t(`metric.${metric}`)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...series].reverse().map((w) => (
                  <tr key={w.weekStart}>
                    <td className="border-line-soft border-b py-2 pr-3">
                      {weekRange(w.weekStart)}
                    </td>
                    <td className="border-line-soft border-b py-2 text-right tabular-nums">
                      {value(metric, w[metric])}
                    </td>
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
                      {inverted
                        ? v
                        : fmt.number(v, { notation: "compact", maximumFractionDigits: 1 })}
                    </text>
                  </g>
                ))}
                {months.map((m) => (
                  <text
                    key={m.x}
                    x={m.x}
                    y={H - 8}
                    textAnchor="middle"
                    className="fill-muted text-[12px]"
                  >
                    {m.text}
                  </text>
                ))}
                {area ? <polygon points={area} className="fill-accent-soft" /> : null}
                {startIdx > 0 && startIdx < series.length ? (
                  <g>
                    <line
                      x1={x(startIdx)}
                      x2={x(startIdx)}
                      y1={M.t - 14}
                      y2={M.t + ph}
                      className="stroke-muted"
                      strokeWidth="1"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={x(startIdx) + (x(startIdx) > W - 200 ? -6 : 6)}
                      y={M.t - 6}
                      textAnchor={x(startIdx) > W - 200 ? "end" : "start"}
                      className="fill-ink text-[12px] font-medium"
                    >
                      {t("startLine", { date: startLabel })}
                    </text>
                  </g>
                ) : null}
                {beforeLine ? (
                  <polyline
                    points={beforeLine}
                    fill="none"
                    className="stroke-chart-muted"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}
                {afterLine ? (
                  <polyline
                    points={afterLine}
                    fill="none"
                    className="stroke-accent"
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}
                {pts.at(-1) ? (
                  <circle
                    cx={pts.at(-1)[0]}
                    cy={pts.at(-1)[1]}
                    r="4"
                    className="fill-accent stroke-surface"
                    strokeWidth="2"
                  />
                ) : null}
                {a && pts[active] ? (
                  <g>
                    <line
                      x1={pts[active][0]}
                      x2={pts[active][0]}
                      y1={M.t}
                      y2={M.t + ph}
                      className="stroke-line-strong"
                      strokeWidth="1"
                    />
                    <circle
                      cx={pts[active][0]}
                      cy={pts[active][1]}
                      r="4"
                      className={
                        active >= startIdx
                          ? "fill-accent stroke-surface"
                          : "fill-chart-muted stroke-surface"
                      }
                      strokeWidth="2"
                    />
                  </g>
                ) : null}
              </svg>
            </div>
            {a ? (
              <div
                aria-hidden="true"
                className="border-line bg-surface shadow-float pointer-events-none absolute top-6 z-10 grid gap-0.5 rounded-lg border px-3 py-2 text-xs"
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
              {t("chartHint")}
            </p>
            {/* Read out when the arrow keys move the point (T6). */}
            <div className="sr-only grid" aria-live="polite" aria-atomic="true">
              {keyed && a ? tip : null}
            </div>
          </div>
        )}
        {/* One baseline per tile (the previous 28 days); the level before
            the start is told here, under the chart (F18). */}
        {selectedBefore != null && startLabel ? (
          <p className="text-muted text-small">
            {t("before", { metric, date: startLabel, value: value(metric, selectedBefore) })}
          </p>
        ) : null}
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
      </section>
    </div>
  );
}
