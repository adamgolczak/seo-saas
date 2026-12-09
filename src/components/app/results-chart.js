"use client";
// Wyniki chart (D165, built with the `dataviz` skill): tracked phrases in
// the top 10 (accent, solid) and in the top 30 (recessive grey, dashed),
// one point per weekly check, one axis (both are phrase counts). Emphasis
// form: the grey fails the chroma floor and is below 3:1 on white by
// design, so both lines carry direct end labels, the grey one is dashed,
// and a table view sits under the chart. Crosshair + tooltip on hover or
// arrow keys. A vertical rule marks the start. Text comes pre-translated.
import { useEffect, useId, useRef, useState } from "react";

const M = { l: 36, r: 92, t: 18, b: 30 };

function niceMax(v) {
  if (v <= 5) return 5;
  if (v <= 10) return 10;
  if (v <= 20) return 20;
  return Math.ceil(v / 10) * 10;
}

export function ResultsChart({ points, startAt, text, height = 240 }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(560);
  const [active, setActive] = useState(-1);
  const hintId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(300, Math.round(e.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const times = points.map((p) => new Date(p.at).getTime());
  const start = startAt ? new Date(startAt).getTime() : null;
  const t0 = Math.min(...times, start ?? Infinity);
  const t1 = Math.max(...times);
  const span = Math.max(1, t1 - t0);
  const pw = width - M.l - M.r;
  const ph = height - M.t - M.b;
  const yMax = niceMax(Math.max(1, ...points.map((p) => p.top30)));
  const x = (t) => M.l + ((t - t0) / span) * pw;
  const y = (v) => M.t + (1 - v / yMax) * ph;
  const ticks = [0, yMax / 2, yMax].map((v) => Math.round(v));
  const path = (key) =>
    points
      .map((p, i) => `${i ? "L" : "M"}${x(times[i]).toFixed(1)},${y(p[key]).toFixed(1)}`)
      .join("");

  const last = points.length - 1;
  const endY10 = y(points[last].top10);
  let endY30 = y(points[last].top30);
  // Keep the two end labels apart.
  if (Math.abs(endY30 - endY10) < 14) endY30 = endY10 - 14;

  const nearest = (px) => {
    let best = 0;
    for (let i = 1; i < times.length; i += 1) {
      if (Math.abs(x(times[i]) - px) < Math.abs(x(times[best]) - px)) best = i;
    }
    return best;
  };
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    setActive(nearest(((e.clientX - r.left) / r.width) * width));
  };
  const onKey = (e) => {
    if (e.key === "ArrowRight") setActive((a) => Math.min(last, a < 0 ? 0 : a + 1));
    else if (e.key === "ArrowLeft") setActive((a) => Math.max(0, a < 0 ? last : a - 1));
    else if (e.key === "Escape") setActive(-1);
    else return;
    e.preventDefault();
  };
  const tip = active >= 0 ? points[active] : null;
  const tipX = tip ? x(times[active]) : 0;

  return (
    <div ref={wrap} className="relative grid gap-2">
      <ul className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <li className="flex items-center gap-1.5">
          <span className="bg-accent h-0.5 w-4 rounded-full" aria-hidden="true" />
          {text.top10}
        </li>
        <li className="flex items-center gap-1.5">
          <span
            className="border-chart-muted h-0 w-4 border-t-2 border-dashed"
            aria-hidden="true"
          />
          {text.top30}
        </li>
      </ul>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={text.summary}
        aria-describedby={hintId}
        tabIndex={0}
        onMouseMove={onMove}
        onMouseLeave={() => setActive(-1)}
        onKeyDown={onKey}
        onBlur={() => setActive(-1)}
        className="focus-visible:outline-accent block max-w-full overflow-visible rounded-sm"
      >
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={M.l}
              x2={M.l + pw}
              y1={y(v)}
              y2={y(v)}
              className="stroke-line"
              strokeWidth={1}
            />
            <text
              x={M.l - 8}
              y={y(v)}
              dy="0.32em"
              textAnchor="end"
              className="fill-muted text-[11px] tabular-nums"
            >
              {v}
            </text>
          </g>
        ))}
        {start != null && start >= t0 ? (
          <g>
            <line
              x1={x(start)}
              x2={x(start)}
              y1={M.t - 6}
              y2={M.t + ph}
              className="stroke-ink"
              strokeWidth={1}
              strokeDasharray="2 3"
            />
            <text x={x(start) + 4} y={M.t - 6} className="fill-ink text-[11px] font-medium">
              {text.start}
            </text>
          </g>
        ) : null}
        <text x={M.l} y={height - 8} className="fill-muted text-[11px]">
          {points[0].dateText}
        </text>
        {last > 0 ? (
          <text x={M.l + pw} y={height - 8} textAnchor="end" className="fill-muted text-[11px]">
            {points[last].dateText}
          </text>
        ) : null}
        <path
          d={path("top30")}
          fill="none"
          className="stroke-chart-muted"
          strokeWidth={2}
          strokeDasharray="5 4"
          strokeLinejoin="round"
        />
        <path
          d={path("top10")}
          fill="none"
          className="stroke-accent"
          strokeWidth={2}
          strokeLinejoin="round"
        />
        {points.map((p, i) => (
          <circle
            key={p.at}
            cx={x(times[i])}
            cy={y(p.top10)}
            r={i === active ? 5 : 3}
            className="fill-accent stroke-surface"
            strokeWidth={2}
          />
        ))}
        <text
          x={M.l + pw + 8}
          y={endY10}
          dy="0.32em"
          className="fill-ink text-[11px] font-medium tabular-nums"
        >
          {text.endTop10}
        </text>
        <text
          x={M.l + pw + 8}
          y={endY30}
          dy="0.32em"
          className="fill-muted text-[11px] tabular-nums"
        >
          {text.endTop30}
        </text>
        {tip ? (
          <line
            x1={tipX}
            x2={tipX}
            y1={M.t}
            y2={M.t + ph}
            className="stroke-muted"
            strokeWidth={1}
            pointerEvents="none"
          />
        ) : null}
      </svg>
      {tip ? (
        <div
          role="status"
          className="bg-surface border-line text-small pointer-events-none absolute top-6 z-10 rounded-md border px-2.5 py-1.5 shadow-sm"
          style={{
            left: Math.min(Math.max(0, tipX - 80), width - 180),
          }}
        >
          <div className="text-ink font-medium">{tip.dateText}</div>
          <div className="text-muted tabular-nums">{tip.tipText}</div>
        </div>
      ) : null}
      <p id={hintId} className="sr-only">
        {text.hint}
      </p>
    </div>
  );
}
