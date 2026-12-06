// Publish slots (D9) and writing lead time (D33). Pure functions: the site's
// days, hour and time zone in, UTC instants out.
//
//   slot          = a publish day (ISO weekday 1 = Monday ... 7 = Sunday) at
//                   publish_time in the site's time zone
//   write_start   = slot − approval window − 1 day (Batch API turnaround);
//                   manual-approval sites use the default 3-day window
//   usable slot   = its write_start is still ahead (plus a small margin), so
//                   the customer always gets the full approval window

export const HORIZON_DAYS = 35; // calendar kept about 5 weeks ahead
export const MANUAL_WINDOW_DAYS = 3; // D33
export const LEAD_MARGIN_MS = 60 * 60 * 1000; // writing never starts within the hour

const DAY_MS = 24 * 60 * 60 * 1000;

function parts(date, timeZone) {
  const f = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    hh: Number(p.hour),
    mm: Number(p.minute),
    ss: Number(p.second),
  };
}

/** Offset (ms) of `timeZone` from UTC at `date`. */
function offsetAt(date, timeZone) {
  const p = parts(date, timeZone);
  const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm, p.ss);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * Wall-clock `ymd` + `hhmm` in `timeZone` → Date. A time that doesn't exist
 * (spring-forward gap) moves forward by the gap; an ambiguous one (autumn)
 * takes the earlier instant.
 */
export function zonedTime(ymd, hhmm, timeZone) {
  const [y, m, d] = ymd.split("-").map(Number);
  const [hh, mm] = String(hhmm).split(":").map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm || 0);
  let t = naive - offsetAt(new Date(naive), timeZone);
  t = naive - offsetAt(new Date(t), timeZone);
  return new Date(t);
}

/** "YYYY-MM-DD" of `date` in `timeZone`. */
export function localDate(date, timeZone) {
  const p = parts(date, timeZone);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** ISO weekday (1 = Monday) of a "YYYY-MM-DD" date. */
export function isoWeekday(ymd) {
  const [y, m, d] = ymd.split("-").map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return wd === 0 ? 7 : wd;
}

function addDaysYmd(ymd, n) {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The site fields the schedule depends on, with schema defaults. */
export function scheduleOf(site) {
  return {
    publishDays: site.publishDays?.length ? [...site.publishDays].sort() : [2, 4],
    publishTime: String(site.publishTime ?? "09:00").slice(0, 5),
    timezone: site.timezone ?? "Europe/Warsaw",
    windowDays: manualApproval(site)
      ? MANUAL_WINDOW_DAYS
      : Math.min(7, Math.max(1, site.autoAfterDays ?? 3)),
  };
}

/** Effective manual approval (SCHEMA.md `sites`). */
export function manualApproval(site) {
  return site.approvalMode === "always_manual" || Boolean(site.presetForceManualApproval);
}

/** Effective topic approval (D20): the setting or any approval preset. */
export function topicApprovalRequired(site) {
  return Boolean(site.topicApprovalRequired) || Boolean(site.presetForceManualApproval);
}

export function writeStartFor(publishAt, schedule) {
  return new Date(publishAt.getTime() - (schedule.windowDays + 1) * DAY_MS);
}

/**
 * Publish slots from `now` on, in order, whose writing can still start in
 * time. Stops after `count` slots or at `until` (a Date), whichever first.
 */
export function upcomingSlots(schedule, { now = new Date(), count = 100, until = null } = {}) {
  const out = [];
  const earliestWrite = now.getTime() + LEAD_MARGIN_MS;
  let ymd = localDate(now, schedule.timezone);
  for (let i = 0; i < 800 && out.length < count; i += 1, ymd = addDaysYmd(ymd, 1)) {
    if (!schedule.publishDays.includes(isoWeekday(ymd))) continue;
    const at = zonedTime(ymd, schedule.publishTime, schedule.timezone);
    if (until && at > until) break;
    const writeStartAt = writeStartFor(at, schedule);
    if (writeStartAt.getTime() < earliestWrite) continue;
    out.push({ publishAt: at, writeStartAt });
  }
  return out;
}

/**
 * Free slots within the horizon: upcoming slots not taken by a scheduled
 * item. `taken` holds publish instants (ms) of the site's live items.
 */
export function freeSlots(schedule, taken, { now = new Date(), horizonDays = HORIZON_DAYS } = {}) {
  const until = new Date(now.getTime() + horizonDays * DAY_MS);
  return upcomingSlots(schedule, { now, until }).filter((s) => !taken.has(s.publishAt.getTime()));
}

/** The first `n` slots after `now` not in `taken`, beyond the horizon if needed. */
export function nextFreeSlots(schedule, taken, n, { now = new Date() } = {}) {
  const out = [];
  for (const s of upcomingSlots(schedule, { now, count: n + taken.size + 10 })) {
    if (out.length >= n) break;
    if (!taken.has(s.publishAt.getTime())) out.push(s);
  }
  return out;
}

/** The slot on a customer-picked date ("YYYY-MM-DD"), or null if writing can't start in time. */
export function slotOnDate(schedule, ymd, { now = new Date() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const publishAt = zonedTime(ymd, schedule.publishTime, schedule.timezone);
  if (Number.isNaN(publishAt.getTime())) return null;
  const writeStartAt = writeStartFor(publishAt, schedule);
  if (writeStartAt.getTime() < now.getTime() + LEAD_MARGIN_MS) return null;
  return { publishAt, writeStartAt };
}

/** An item is still editable while its writing hasn't started (D24). */
export function editable(item, now = new Date()) {
  if (item.status === "reserve") return true;
  if (item.status !== "scheduled" && item.status !== "skipped") return false;
  if (!item.writeStartAt) return true;
  return new Date(item.writeStartAt).getTime() > now.getTime() + LEAD_MARGIN_MS;
}

/**
 * Spread planner topics over the slots (D61): at most `maxPerGroup` dated
 * topics per group (a group = one plan run, i.e. one seed) and never two of
 * a group on neighbouring slots. Pure: no dates are computed here.
 *
 *   slots       ordered by time: { at (ms), fixed, group }. A fixed slot
 *               holds an item that doesn't move (customer title, item the
 *               customer moved or edited, writing started); its `group`
 *               counts for the rules (null = no rule).
 *   candidates  items that may move, in priority order: dated ones by date
 *               ({ id, group, at }), then reserve ({ id, group, at: null }).
 *               group null = no rule (customer titles waiting in reserve).
 *   fillUntil   free slots after this (ms) are never filled.
 *
 * A dated candidate keeps its slot when the rules allow (so dates the
 * customer has seen don't jump around); the rest, displaced first and then
 * reserve, fill free slots in order. A slot no candidate fits stays free:
 * the next planning brings a topic from another seed.
 * Returns Map(id -> at) of the candidates that get a slot; others go to reserve.
 */
export function spreadTopics(slots, candidates, { maxPerGroup, fillUntil = Infinity }) {
  const owner = slots.map((s) => (s.fixed ? { group: s.group ?? null } : null));
  const index = new Map(slots.map((s, i) => [s.at, i]));
  const count = new Map();
  const add = (g) => g && count.set(g, (count.get(g) ?? 0) + 1);
  for (const s of slots) if (s.fixed) add(s.group);
  const fits = (g, i) =>
    !g ||
    ((count.get(g) ?? 0) < maxPerGroup && owner[i - 1]?.group !== g && owner[i + 1]?.group !== g);

  const out = new Map();
  const pool = [];
  for (const c of candidates) {
    const i = c.at == null ? undefined : index.get(c.at);
    if (i !== undefined && !owner[i] && fits(c.group, i)) {
      owner[i] = { group: c.group ?? null };
      add(c.group);
      out.set(c.id, c.at);
    } else pool.push(c);
  }
  for (let i = 0; i < slots.length && pool.length; i += 1) {
    if (owner[i] || slots[i].at > fillUntil) continue;
    const k = pool.findIndex((c) => fits(c.group, i));
    if (k < 0) continue;
    const [c] = pool.splice(k, 1);
    owner[i] = { group: c.group ?? null };
    add(c.group);
    out.set(c.id, slots[i].at);
  }
  return out;
}

/** Earliest date ("YYYY-MM-DD") a customer can pick for their own topic (lead time, D33). */
export function minCustomerDate(site, now = Date.now()) {
  const s = scheduleOf(site);
  for (let i = 0; i < 30; i += 1) {
    const ymd = localDate(new Date(now + i * 86_400_000), s.timezone);
    if (slotOnDate(s, ymd)) return ymd;
  }
  return undefined;
}
