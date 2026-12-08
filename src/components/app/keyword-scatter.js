"use client";
// Keyword scatter (ux-plan §3.1/§3.8, built with the `dataviz` skill):
// difficulty → x, monthly searches → y (log). Emphasis form: our topics in
// the accent, every other open phrase in a recessive grey; the "easy and
// popular" corner shaded. Hover or keyboard (arrows) shows one phrase;
// the Słowa kluczowe table is the table view. Text comes pre-translated.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EASY_KD, logPos, nearestPoint, placeLabels, X_TICKS } from "@/lib/keyword-chart.js";

const M = { l: 48, r: 14, t: 26, b: 38 };

export function KeywordScatter({ points, scale, threshold, tickLabels, text, height = 260 }) {
  const wrap = useRef(null);
  const [width, setWidth] = useState(400);
  const [active, setActive] = useState(-1);
  const hintId = useId();

  useEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) =>
      setWidth(Math.max(280, Math.round(e.contentRect.width))),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pw = width - M.l - M.r;
  const ph = height - M.t - M.b;
  const x = (kd) => M.l + (kd / 100) * pw;
  const y = (v) => Math.round((M.t + (1 - logPos(v, scale.lo, scale.hi)) * ph) * 100) / 100;

  // Grey first, ours on top; keyboard order runs left to right.
  const drawn = useMemo(
    () => [...points].sort((a, b) => Number(a.ours) - Number(b.ours) || a.kd - b.kd),
    [points],
  );
  const order = useMemo(
    () =>
      points
        .map((p, i) => ({ p, i }))
        .sort((a, b) => a.p.kd - b.p.kd || b.p.volume - a.p.volume)
        .map((o) => o.i),
    [points],
  );
  const coords = points.map((p) => ({ x: x(p.kd), y: y(p.volume) }));
  const labels = placeLabels(
    points
      .map((p, i) => ({ p, i }))
      .filter((o) => o.p.label)
      .map((o) => ({ id: o.p.id, x: coords[o.i].x, y: coords[o.i].y, text: o.p.labelText })),
    {
      left: M.l,
      right: width - M.r,
      top: M.t - 6,
      bottom: M.t + ph + 6,
      dots: points.map((p, i) => ({ ...coords[i], r: (p.ours ? 5.5 : 4) + 2 })),
      // The corner's own caption.
      blocks: [{ x1: M.l, x2: M.l + 6 + text.corner.length * 6.4, y1: M.t, y2: M.t + 18 }],
    },
  );

  function onMove(e) {
    const r = e.currentTarget.getBoundingClientRect();
    setActive(nearestPoint(coords, e.clientX - r.left, e.clientY - r.top));
  }
  function onKey(e) {
    if (!points.length) return;
    const pos = order.indexOf(active);
    let next = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown")
      next = pos < 0 ? 0 : Math.min(order.length - 1, pos + 1);
    if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = pos < 0 ? 0 : Math.max(0, pos - 1);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = order.length - 1;
    if (e.key === "Escape") {
      setActive(-1);
      return;
    }
    if (next == null) return;
    e.preventDefault();
    setActive(order[next]);
  }

  const cornerTop = M.t;
  const cornerBottom = threshold != null ? y(threshold) : null;
  const a = active >= 0 ? points[active] : null;
  const ac = a ? coords[active] : null;
  const flip = ac && ac.x > width - 200;

  return (
    <div ref={wrap} className="relative">
      <div
        tabIndex={0}
        role="group"
        aria-label={text.summary}
        aria-describedby={hintId}
        onKeyDown={onKey}
        onBlur={() => setActive(-1)}
        className="focus-visible:outline-accent rounded-md focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        <svg
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block max-w-full touch-none select-none"
          onPointerMove={onMove}
          onPointerLeave={() => setActive(-1)}
          aria-hidden="true"
        >
          {cornerBottom != null && cornerBottom > cornerTop ? (
            <g>
              <rect
                x={x(0)}
                y={cornerTop}
                width={x(EASY_KD) - x(0)}
                height={cornerBottom - cornerTop}
                className="fill-accent-soft"
              />
              <text
                x={x(0) + 6}
                y={cornerTop + 13}
                className="fill-accent-hover text-[11px] font-semibold"
              >
                {text.corner}
              </text>
            </g>
          ) : null}

          <g className="stroke-line" strokeWidth="1" shapeRendering="crispEdges">
            {scale.ticks.map((t) => (
              <line key={`y${t}`} x1={M.l} x2={width - M.r} y1={y(t)} y2={y(t)} />
            ))}
            {X_TICKS.map((t) => (
              <line key={`x${t}`} x1={x(t)} x2={x(t)} y1={M.t} y2={M.t + ph} />
            ))}
          </g>

          <g className="fill-muted text-[11px] tabular-nums">
            {scale.ticks.map((t) => (
              <text key={`yl${t}`} x={M.l - 6} y={y(t) + 4} textAnchor="end">
                {tickLabels[t] ?? t}
              </text>
            ))}
            {X_TICKS.map((t, i) => (
              <text
                key={`xl${t}`}
                x={x(t)}
                y={M.t + ph + 15}
                textAnchor={i === 0 ? "start" : i === X_TICKS.length - 1 ? "end" : "middle"}
              >
                {t}
              </text>
            ))}
            <text x={M.l + pw / 2} y={height - 4} textAnchor="middle">
              {text.xTitle}
            </text>
            <text x={M.l} y={12} textAnchor="start">
              {text.yTitle}
            </text>
          </g>

          <g>
            {drawn.map((p) => (
              <circle
                key={p.id}
                cx={x(p.kd)}
                cy={y(p.volume)}
                r={p.ours ? 5.5 : 4}
                strokeWidth="2"
                className={
                  p.ours ? "fill-accent stroke-surface" : "fill-chart-muted stroke-surface"
                }
              />
            ))}
          </g>

          <g className="fill-ink text-[11px] font-medium">
            {labels.map((l) => (
              <text key={l.id} x={l.x} y={l.y + 4} textAnchor={l.anchor}>
                {l.text}
              </text>
            ))}
          </g>

          {ac ? (
            <circle
              cx={ac.x}
              cy={ac.y}
              r={a.ours ? 8 : 7}
              fill="none"
              strokeWidth="2"
              className="stroke-ink"
            />
          ) : null}
        </svg>
      </div>

      <p id={hintId} className="sr-only">
        {text.hint}
      </p>
      <p className="sr-only" aria-live="polite">
        {a ? `${a.keyword}: ${a.volumeText}, ${a.kdText}${a.ours ? `, ${text.oursTip}` : ""}` : ""}
      </p>

      {a ? (
        <div
          className="border-line bg-surface shadow-float pointer-events-none absolute z-10 grid w-max max-w-56 gap-0.5 rounded-md border px-3 py-2 text-xs"
          style={{
            left: flip ? ac.x - 14 : ac.x + 14,
            top: Math.max(0, ac.y - 16),
            transform: flip ? "translateX(-100%)" : undefined,
          }}
          aria-hidden="true"
        >
          <span className="text-ink text-sm font-semibold tabular-nums">{a.volumeText}</span>
          <span className="text-ink">{a.kdText}</span>
          <span className="text-muted">{a.keyword}</span>
          {a.ours ? <span className="text-accent-hover font-medium">{text.oursTip}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
