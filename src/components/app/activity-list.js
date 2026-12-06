// Dziennik pracy entries (ux-plan §3.7, D67): grouped by day, newest first;
// time, one bold line (what) and one muted line (why / result). Used by the
// full page and the dashboard (last 5). Server component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { detailOf, hrefOf, titleOf } from "@/lib/activity-text.js";

/** "YYYY-MM-DD" of a moment in the site's time zone. */
function dayKey(date, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** Plain data for one entry (also what the tests check). */
export async function describeEvents(site, events) {
  const t = await getTranslations("Activity.events");
  const format = await getFormatter();
  return events.map((ev) => ({
    id: ev.id,
    at: ev.at,
    title: titleOf(t, ev),
    detail: detailOf(t, ev, format),
    href: hrefOf(site.id, ev),
  }));
}

export async function ActivityList({ site, events, now = new Date() }) {
  const t = await getTranslations("Activity");
  const format = await getFormatter();
  const tz = site.timezone;
  const rows = await describeEvents(site, events);
  const today = dayKey(now, tz);
  const yesterday = dayKey(new Date(now.getTime() - 86_400_000), tz);
  const days = [];
  for (const r of rows) {
    const key = dayKey(r.at, tz);
    if (days.at(-1)?.key !== key) days.push({ key, at: r.at, rows: [] });
    days.at(-1).rows.push(r);
  }
  const dayLabel = (d) =>
    d.key === today
      ? t("today")
      : d.key === yesterday
        ? t("yesterday")
        : format.dateTime(d.at, { weekday: "short", day: "numeric", month: "long", timeZone: tz });

  return (
    <div className="grid gap-5">
      {days.map((d) => (
        <section key={d.key} aria-label={dayLabel(d)} className="grid gap-2">
          <h3 className="text-muted text-xs font-semibold tracking-wide uppercase">
            {dayLabel(d)}
          </h3>
          <ol className="grid">
            {d.rows.map((r) => (
              <li
                key={r.id}
                className="border-line grid grid-cols-[3.25rem_1fr] gap-x-3 border-t py-3 first:border-t-0 first:pt-1"
              >
                <time
                  dateTime={new Date(r.at).toISOString()}
                  className="text-muted pt-px text-xs tabular-nums"
                >
                  {format.dateTime(r.at, { hour: "2-digit", minute: "2-digit", timeZone: tz })}
                </time>
                <div className="grid min-w-0 gap-0.5">
                  {r.href ? (
                    <Link
                      href={r.href}
                      className="hover:text-accent-hover text-sm font-semibold underline-offset-2 hover:underline"
                    >
                      {r.title}
                    </Link>
                  ) : (
                    <p className="text-sm font-semibold">{r.title}</p>
                  )}
                  {r.detail ? <p className="text-muted text-[0.8125rem]">{r.detail}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
