// Keyword scatter (ux-plan §3.1 and §3.8, M5 step 6c): difficulty on x
// (0–100), monthly searches on y (log scale). Pure helpers shared by the
// server (domain, ticks, which points get a label) and the client chart
// (pixel positions, label placement, nearest point). No imports: safe in
// client components.

/** Difficulty boundary of the "easy" corner (DESIGN.md band "niska" is 0–29). */
export const EASY_KD = 30;
/** At most this many direct labels (dataviz: label selectively). */
export const MAX_LABELS = 4;
export const X_TICKS = [0, 30, 60, 100];

const LOG_STEPS = { fine: [1, 2, 5], coarse: [1] };

/** Median of numbers (the "popular" line of the easy corner). */
export function median(values) {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/**
 * Log-scale domain covering every volume, snapped to powers of ten, with
 * clean ticks: 1-2-5 steps when it spans up to two decades, else decades.
 * A volume of 0 sits on the floor (log of 0 has no place).
 */
export function logScale(volumes) {
  const v = volumes.filter((n) => Number.isFinite(n) && n > 0);
  const min = v.length ? Math.min(...v) : 10;
  const max = v.length ? Math.max(...v) : 100;
  const lo = 10 ** Math.floor(Math.log10(Math.max(1, min)));
  let hi = 10 ** Math.ceil(Math.log10(Math.max(max, lo * 10)));
  if (hi <= lo) hi = lo * 10;
  const decades = Math.round(Math.log10(hi / lo));
  const steps = decades <= 2 ? LOG_STEPS.fine : LOG_STEPS.coarse;
  const ticks = [];
  for (let d = lo; d < hi; d *= 10) for (const s of steps) ticks.push(d * s);
  ticks.push(hi);
  return { lo, hi, ticks };
}

/** Value → 0..1 position on the log axis (0 = bottom). */
export function logPos(value, lo, hi) {
  const v = Math.max(lo, Math.min(hi, Number(value) || lo));
  const pos = (Math.log10(v) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo));
  // Rounded: Math.log10 may differ in the last digit between the server
  // and the browser, which broke hydration of the chart's SVG.
  return Math.round(pos * 1e6) / 1e6;
}

/**
 * Chart data from keyword rows: points with both numbers, the scale, the
 * "popular" threshold (median volume) and which points get a direct label
 * (our topics with the most searches, at most MAX_LABELS).
 * rows: { id, keyword, searchVolume, keywordDifficulty, ours }. Difficulty
 * 0 means DataForSEO has no estimate (knownKd in keyword-metrics.js), so
 * such a phrase counts as missing.
 */
export function scatterModel(rows, { maxLabels = MAX_LABELS } = {}) {
  const points = rows
    .filter((r) => r.searchVolume != null && Number(r.keywordDifficulty) > 0)
    .map((r) => ({
      id: r.id,
      keyword: r.keyword,
      volume: Number(r.searchVolume),
      kd: Math.max(0, Math.min(100, Number(r.keywordDifficulty))),
      ours: Boolean(r.ours),
    }));
  const scale = logScale(points.map((p) => p.volume));
  const labelled = new Set(
    points
      .filter((p) => p.ours)
      .sort((a, b) => b.volume - a.volume || a.kd - b.kd)
      .slice(0, maxLabels)
      .map((p) => p.id),
  );
  return {
    points: points.map((p) => ({ ...p, label: labelled.has(p.id) })),
    scale,
    threshold: median(points.map((p) => p.volume)),
    missing: rows.length - points.length,
  };
}

/**
 * Direct labels without collisions: each label tries right of its dot,
 * left, then centred above or below it; it must stay inside the plot
 * and clear every label already placed, every dot (`dots`: { x, y, r }) and
 * any other text (`blocks`: { x1, x2, y1, y2 }).
 * A label with no free spot is dropped (the tooltip and table still have it).
 * items: { id, x, y, text }, `charW` = average glyph width in px.
 */
export function placeLabels(
  items,
  { left, right, top, bottom, charW = 6.2, h = 14, gap = 8, dots = [], blocks = [] },
) {
  const boxes = [
    ...blocks,
    ...dots.map((d) => ({ x1: d.x - d.r, x2: d.x + d.r, y1: d.y - d.r, y2: d.y + d.r })),
  ];
  const out = [];
  const hits = (b) => boxes.some((o) => b.x1 < o.x2 && b.x2 > o.x1 && b.y1 < o.y2 && b.y2 > o.y1);
  for (const it of items) {
    const w = it.text.length * charW;
    const spots = [
      { anchor: "start", x1: it.x + gap, x2: it.x + gap + w, dy: 0 },
      { anchor: "end", x1: it.x - gap - w, x2: it.x - gap, dy: 0 },
      // Centred straight above or below its own dot, so it still reads as its label.
      { anchor: "middle", x1: it.x - w / 2, x2: it.x + w / 2, dy: -h - 1 },
      { anchor: "middle", x1: it.x - w / 2, x2: it.x + w / 2, dy: h + 1 },
    ];
    const ok = spots
      .map((c) => ({ ...c, y1: it.y + c.dy - h / 2, y2: it.y + c.dy + h / 2 }))
      .find((c) => c.x1 >= left && c.x2 <= right && c.y1 >= top && c.y2 <= bottom && !hits(c));
    if (!ok) continue;
    boxes.push({ x1: ok.x1, x2: ok.x2, y1: ok.y1, y2: ok.y2 });
    out.push({
      id: it.id,
      text: it.text,
      anchor: ok.anchor,
      x: ok.anchor === "start" ? ok.x1 : ok.anchor === "end" ? ok.x2 : it.x,
      y: it.y + ok.dy,
    });
  }
  return out;
}

/** Index of the point nearest to (px, py) within `radius` px, else -1. */
export function nearestPoint(coords, px, py, radius = 24) {
  let best = -1;
  let bestD = radius * radius;
  coords.forEach((c, i) => {
    const d = (c.x - px) ** 2 + (c.y - py) ** 2;
    if (d <= bestD) {
      best = i;
      bestD = d;
    }
  });
  return best;
}
