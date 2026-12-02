// Date helpers for site-local times (Europe/Warsaw for now).
/** "2027-03-31" → 2027-03-31 23:59:59 in Europe/Warsaw, as a Date. */
export function endOfDayWarsaw(ymd) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
  const guess = new Date(`${ymd}T23:59:59Z`);
  if (Number.isNaN(guess.getTime())) return null;
  // Offset of Warsaw at that moment (CET +1 / CEST +2).
  const local = new Date(guess.toLocaleString("en-US", { timeZone: "Europe/Warsaw" }));
  const utc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (local - utc));
}
