// Dziennik pracy entries (ux-plan §3.7, D67): grouped by day, newest first;
// a dot for the kind of entry (F44), time, one bold line (what) and one
// muted line (why / result). Entries with a screen behind them are whole-row
// links with a chevron (F46). While the site doesn't check in, its latest
// "przestała się łączyć" entry is pinned on top. Used by the full page and
// the dashboard (last 5). Server component.
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ChevronRight } from "lucide-react";
import { StatusDot } from "@/components/ui.js";
import { detailOf, hrefOf, titleOf, toneOf } from "@/lib/activity-text.js";
import { latestEvent } from "@/lib/events.js";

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
export async function describeEvents(site, events, { isAdmin = false } = {}) {
  const t = await getTranslations("Activity.events");
  const format = await getFormatter();
  return events.map((ev) => ({
    id: ev.id,
    at: ev.at,
    title: titleOf(t, ev),
    detail: detailOf(t, ev, format, { isAdmin }),
    href: hrefOf(site.id, ev),
    tone: toneOf(ev),
  }));
}

/** One entry: dot, time, title and detail; a link row when it has a screen. */
function Entry({ r, time, boxed = false }) {
  const body = (
    <>
      <StatusDot status={r.tone} className="mt-[6px]" />
      <time
        dateTime={new Date(r.at).toISOString()}
        className="text-muted pt-px text-xs tabular-nums"
      >
        {time}
      </time>
      <div className="grid min-w-0 gap-0.5 max-sm:col-start-2">
        <p className="group-hover:text-accent-hover text-sm font-medium transition-colors">
          {r.title}
        </p>
        {r.detail ? <p className="text-muted text-small">{r.detail}</p> : null}
      </div>
    </>
  );
  // Rows sit on the text column, rules and all (F37): no inset, no hover
  // fill; hover tints the title and the chevron. `boxed`: the pinned entry.
  // Phone: the time sits above the title, so the text keeps the width (J.9).
  const grid = `grid min-h-11 grid-cols-[0.5rem_1fr_auto] gap-x-3 gap-y-0.5 py-3 sm:grid-cols-[0.5rem_3.25rem_1fr_auto] sm:gap-y-0 ${boxed ? "rounded-md px-3" : ""}`;
  if (!r.href) return <div className={grid}>{body}</div>;
  return (
    <Link
      href={r.href}
      className={`${grid} group focus-visible:outline-accent rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2`}
    >
      {body}
      <ChevronRight
        size={18}
        strokeWidth={1.7}
        aria-hidden="true"
        className="text-muted group-hover:text-accent self-center transition-colors max-sm:col-start-3 max-sm:row-span-2 max-sm:row-start-1"
      />
    </Link>
  );
}

export async function ActivityList({
  site,
  events,
  now = new Date(),
  pin = true,
  isAdmin = false,
}) {
  const t = await getTranslations("Activity");
  const format = await getFormatter();
  const tz = site.timezone;
  const open =
    pin && site.connectionStatus === "stale" ? await latestEvent(site.id, "site_offline") : null;
  const [pinned] = open ? await describeEvents(site, [open], { isAdmin }) : [];
  const rows = (await describeEvents(site, events, { isAdmin })).filter((r) => r.id !== pinned?.id);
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
  const time = (r) => format.dateTime(r.at, { hour: "2-digit", minute: "2-digit", timeZone: tz });
  // The pinned entry may be days old: its day ("7 gru") in place of the time.
  const pinnedTime = (r) =>
    dayKey(r.at, tz) === today
      ? time(r)
      : format.dateTime(r.at, { day: "numeric", month: "short", timeZone: tz });
  const heading = "text-muted text-xs font-medium first-letter:uppercase";

  return (
    <div className="grid gap-8">
      {pinned ? (
        <section aria-label={t("ongoing")} className="grid gap-2">
          <h3 className={heading}>{t("ongoing")}</h3>
          <div className="bg-warn-soft rounded-md">
            <Entry r={pinned} time={pinnedTime(pinned)} boxed />
          </div>
        </section>
      ) : null}
      {days.map((d) => (
        <section key={d.key} aria-label={dayLabel(d)} className="grid gap-2">
          <h3 className={heading}>{dayLabel(d)}</h3>
          <ol className="grid">
            {d.rows.map((r) => (
              <li key={r.id} className="border-line-soft border-t first:border-t-0">
                <Entry r={r} time={time(r)} />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
