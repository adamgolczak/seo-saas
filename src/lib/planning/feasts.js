// Christian feasts for seasonal topics on church sites (M6, D105). Pure.
//
// The planner gets `today` and the feasts of the next FEAST_DAYS days; a
// topic about one carries `publish_before` (the feast's date) and the
// calendar dates it in the latest free slot within SEASON_DAYS before it
// (schedule.js `spreadTopics`). Easter is the Gregorian (Western) date;
// orthodox churches get no feasts for now (their Easter usually differs).

/** How far ahead the planner sees feasts. */
export const FEAST_DAYS = 120;
/** A seasonal topic is dated at most this many days before its feast. */
export const SEASON_DAYS = 21;

const DAY_MS = 86_400_000;
const ymd = (d) => d.toISOString().slice(0, 10);
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));
const plusDays = (d, n) => new Date(d.getTime() + n * DAY_MS);

/** Western Easter Sunday of a year (anonymous Gregorian algorithm), UTC midnight. */
export function easterSunday(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(year, month, day);
}

/** First Sunday of Advent: the fourth Sunday before Christmas. */
function adventStart(year) {
  const christmas = utc(year, 12, 25);
  const back = christmas.getUTCDay() === 0 ? 7 : christmas.getUTCDay();
  return plusDays(christmas, -back - 21);
}

// [name, date(year), traditions] — "all" = every tradition that gets feasts.
const FEASTS = [
  ["Środa Popielcowa", (y) => plusDays(easterSunday(y), -46), ["catholic"]],
  ["Wielki Piątek", (y) => plusDays(easterSunday(y), -2), "all"],
  ["Wielkanoc", (y) => easterSunday(y), "all"],
  ["Wniebowstąpienie", (y) => plusDays(easterSunday(y), 39), "all"],
  ["Zesłanie Ducha Świętego (Pięćdziesiątnica)", (y) => plusDays(easterSunday(y), 49), "all"],
  ["Boże Ciało", (y) => plusDays(easterSunday(y), 60), ["catholic"]],
  ["Dzień Reformacji", (y) => utc(y, 10, 31), ["evangelical", "lutheran_reformed", "unknown"]],
  ["Wszystkich Świętych", (y) => utc(y, 11, 1), ["catholic"]],
  ["Początek Adwentu", (y) => adventStart(y), "all"],
  ["Boże Narodzenie", (y) => utc(y, 12, 25), "all"],
  ["Objawienie Pańskie (Trzech Króli)", (y) => utc(y, 1, 6), ["catholic"]],
];

/**
 * Feasts from `today` ("YYYY-MM-DD", the site's local date) for `days`
 * days, for a church tradition: `[{ name, date }]` in date order. Feasts on
 * `today` itself are left out (too late to plan for).
 */
export function upcomingFeasts(tradition, today, { days = FEAST_DAYS } = {}) {
  if (tradition === "orthodox") return [];
  const start = new Date(`${today}T00:00:00Z`);
  const end = plusDays(start, days);
  const year = start.getUTCFullYear();
  const out = [];
  for (const y of [year, year + 1]) {
    for (const [name, at, who] of FEASTS) {
      if (who !== "all" && !who.includes(tradition)) continue;
      const d = at(y);
      if (d > start && d <= end) out.push({ name, date: ymd(d) });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * A planner job with `publish_before` kept only when it names one of the
 * feasts the planner was given (D105); otherwise the key is dropped.
 */
export function checkPublishBefore(job, feasts) {
  if (!job || typeof job !== "object" || !("publish_before" in job)) return job;
  const { publish_before: date, ...rest } = job;
  const ok = typeof date === "string" && (feasts ?? []).some((f) => f.date === date);
  return ok ? { ...rest, publish_before: date } : rest;
}
