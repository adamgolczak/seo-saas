// CSV export for the panel tables (J.7, D151). Polish Excel opens a file
// with ";" between fields and a decimal comma without an import dialog, and
// needs the UTF-8 BOM to read "ś" and "ł". Text that starts like a formula
// (=, +, -, @, tab, CR) gets a leading apostrophe so a spreadsheet shows it
// instead of running it (phrases and titles come from AI and from the web).

const FORMULA = /^[=+\-@\t\r]/;

/** One cell: numbers with a decimal comma, text quoted when needed. */
export function csvCell(v) {
  if (v == null) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v).replace(".", ",") : "";
  let s = String(v);
  if (FORMULA.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Header row + rows (arrays) → the file text, BOM first, CRLF line ends. */
export function toCsv(header, rows) {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(";"));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** Response headers for a download; `name` is ASCII (e.g. "slowa-kluczowe-2026-12-08.csv"). */
export function csvResponse(text, name) {
  return new Response(text, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "private, no-store",
    },
  });
}

/** "lifehousepoznan.pl" + "slowa-kluczowe" → "lifehousepoznan-pl-slowa-kluczowe-2026-12-08.csv". */
export function csvName(host, what, now = new Date()) {
  const slug = String(host ?? "")
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  const day = now.toISOString().slice(0, 10);
  return `${slug ? `${slug}-` : ""}${what}-${day}.csv`;
}

/** "2026-12-17 09:00" in the site's time zone (sorts as text in a spreadsheet). */
export function localStamp(d, timeZone) {
  if (!d) return null;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(d))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}
