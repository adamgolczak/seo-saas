// Shared UI pieces and class strings (DESIGN.md). Text always comes from
// i18n callers. No hooks here, so these work in server and client components.
import Link from "next/link";
import { Clock } from "lucide-react";

const cx = (...parts) => parts.filter(Boolean).join(" ");

// Class strings for plain elements in forms (client components that need
// their own <button> or <input>). Prefer the components below.
const btnBase =
  "inline-flex h-9 max-sm:h-10 items-center justify-center gap-1.5 rounded-md px-3.5 text-sm whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50";
export const ui = {
  input:
    "h-9 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/25 focus-visible:outline-none aria-invalid:border-bad",
  textarea:
    "w-full rounded-md border border-line bg-surface px-3 py-2 text-sm leading-relaxed text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-2 focus:ring-accent/25 focus-visible:outline-none",
  select:
    "h-9 rounded-md border border-line bg-surface px-2.5 text-sm text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/25 focus-visible:outline-none",
  checkbox: "size-4 accent-accent",
  primary: cx(btnBase, "bg-accent font-semibold text-white hover:bg-accent-hover"),
  secondary: cx(btnBase, "border border-line bg-surface font-medium text-ink hover:bg-ground"),
  danger: cx(btnBase, "border border-line bg-surface font-medium text-bad hover:bg-bad-soft"),
  small:
    "inline-flex h-8 max-sm:h-10 items-center justify-center gap-1 rounded-md border border-line bg-surface px-2.5 text-[0.8125rem] font-medium text-ink whitespace-nowrap hover:bg-ground disabled:pointer-events-none disabled:opacity-50",
  // Text-style action (quiet), e.g. "Edytuj", "Pokaż więcej".
  link: "inline-flex items-center gap-1 text-sm font-medium text-accent-hover underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50",
  linkDanger:
    "inline-flex items-center gap-1 text-sm font-medium text-bad underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50",
  panel: "rounded-lg border border-line bg-surface",
  // A panel with its content padded (the common "section box").
  box: "grid gap-3 rounded-lg border border-line bg-surface p-4",
  label: "text-xs font-semibold text-muted",
  table: "w-full border-collapse text-left text-sm [&_tbody_tr:last-child_td]:border-b-0",
  th: "border-b border-line bg-surface-subtle px-4 py-2.5 text-xs font-semibold text-muted",
  td: "border-b border-line px-4 py-3 align-top",
  num: "text-right tabular-nums",
};

export function Spinner({ className = "size-3.5" }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-block animate-spin rounded-full border-2 border-current border-r-transparent",
        className,
      )}
    />
  );
}

/** Button. variant: primary | secondary | danger | small | link. */
export function Button({ variant = "primary", loading = false, className, children, ...props }) {
  return (
    <button
      className={cx(ui[variant] ?? ui.primary, className)}
      disabled={loading || props.disabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

/** Link styled as a button (same variants). */
export function ButtonLink({ variant = "secondary", className, children, ...props }) {
  return (
    <Link className={cx(ui[variant] ?? ui.secondary, className)} {...props}>
      {children}
    </Link>
  );
}

export function Field({ label, hint, error, ...input }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-[0.8125rem] font-semibold">{label}</span>
      <input className={ui.input} aria-invalid={error ? true : undefined} {...input} />
      {error ? <span className="text-bad text-xs">{error}</span> : null}
      {hint ? <span className="text-muted text-xs">{hint}</span> : null}
    </label>
  );
}

const noticeTones = {
  info: "bg-neutral-soft text-ink",
  error: "bg-bad-soft text-bad",
  // Same look as error, but a state shown on load (role status, not alert).
  bad: "bg-bad-soft text-bad",
  warn: "bg-warn-soft text-warn",
  ok: "bg-ok-soft text-ok",
};

// A <div>, not a <p>: notices may hold a button or a small form (F4).
export function Notice({ tone = "info", children, className }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "rounded-md px-3 py-2 text-sm",
        noticeTones[tone] ?? noticeTones.info,
        className,
      )}
    >
      {children}
    </div>
  );
}

export function TextLink({ href, children, className }) {
  return (
    <Link href={href} className={cx(ui.link, className)}>
      {children}
    </Link>
  );
}

/** Narrow centred card: sign-in pages and one-question screens (connect). */
export function Card({ title, children }) {
  return (
    <div className="border-line bg-surface mx-auto grid w-full max-w-md gap-5 rounded-lg border p-6 sm:p-8">
      <h1 className="page-title">{title}</h1>
      {children}
    </div>
  );
}

/**
 * Page content wrapper inside the shell. width: full (data pages) | wide
 * (forms and detail pages, main column + right sidebar on wide screens);
 * both use the whole content area (D128) |
 * narrow (one-column reading and short forms).
 */
export function Page({ width = "wide", children }) {
  const max =
    { full: "max-w-page", wide: "max-w-form", narrow: "max-w-3xl" }[width] ?? "max-w-form";
  return <div className={cx("grid w-full content-start gap-5", max)}>{children}</div>;
}

/** Page title, an optional muted line under it, and actions on the right. */
export function PageHeader({ title, sub, actions, children }) {
  return (
    <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
      <div className="grid min-w-0 flex-1 gap-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="page-title">{title}</h1>
          {children}
        </div>
        {sub ? <p className="text-muted text-[0.8125rem]">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/** White panel; with `title` it gets a header row (title left, context right). */
export function Panel({ title, context, actions, padded = true, className, children, ...props }) {
  return (
    <section className={cx(ui.panel, className)} {...props}>
      {title ? (
        <div className="border-line flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-4 py-3.5">
          <h2 className="panel-title">{title}</h2>
          {context ? <span className="text-muted text-xs">{context}</span> : null}
          {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {padded ? <div className="grid gap-3 p-4">{children}</div> : children}
    </section>
  );
}

/**
 * Underline tabs that are links (state in the URL). items: { key, href,
 * label, count?, attention? }. A count with `attention` shows as an amber
 * badge (something waiting), otherwise as muted text.
 */
export function TabNav({ items, current, label, className }) {
  return (
    <nav
      className={cx("border-line flex gap-1 overflow-x-auto border-b", className)}
      aria-label={label}
    >
      {items.map((it) => {
        const active = it.key === current;
        return (
          <Link
            key={it.key}
            href={it.href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "-mb-px inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-sm whitespace-nowrap",
              active
                ? "border-accent text-ink font-semibold"
                : "text-muted hover:text-ink border-transparent font-medium",
            )}
          >
            {it.label}
            {it.count == null ? null : it.attention && it.count > 0 ? (
              <span className="bg-warn-soft text-warn rounded px-1.5 text-xs font-semibold tabular-nums">
                {it.count}
              </span>
            ) : (
              <span className="text-muted text-xs tabular-nums">{it.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}

const pillTones = {
  warn: "bg-warn-soft text-warn",
  ok: "bg-ok-soft text-ok",
  bad: "bg-bad-soft text-bad",
  info: "bg-accent-soft text-accent-hover",
  neutral: "bg-neutral-soft text-muted",
};

/** Status pill: soft background + state text. tone: warn | ok | bad | info | neutral. */
export function Pill({ tone = "neutral", children, className }) {
  return (
    <span
      className={cx(
        "inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-semibold whitespace-nowrap",
        pillTones[tone] ?? pillTones.neutral,
        className,
      )}
    >
      {children}
    </span>
  );
}

const dotTones = {
  ok: "bg-ok",
  check: "bg-status-review",
  progress: "bg-status-upcoming",
  empty: "bg-status-reserve",
  bad: "bg-bad",
};

/**
 * Status dot (D80, D81): ok = confirmed / connected (green), check = needs
 * the customer (amber), empty = nothing yet (grey), bad = broken (red).
 * Never alone: pass `label` when no visible text says the same.
 */
export function StatusDot({ status, label, className }) {
  return (
    <span
      className={cx(
        "inline-block size-2 flex-none rounded-full",
        dotTones[status] ?? dotTones.empty,
        className,
      )}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" })}
    />
  );
}

const stateText = { check: "text-warn", bad: "text-bad" };

/**
 * A state as a dot and a short word (replaces status pills in lists, D80):
 * ok, check (needs the customer, amber text), progress, empty, bad.
 */
export function StateTag({ status, children, className }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1.5 text-[0.8125rem] font-medium whitespace-nowrap",
        stateText[status] ?? "text-ink",
        className,
      )}
    >
      <StatusDot status={status} />
      {children}
    </span>
  );
}

/** Difficulty band (DESIGN.md): low 0–29, medium 30–59, high 60+. */
export function kdBand(value) {
  if (value == null || Number.isNaN(Number(value))) return null;
  const v = Number(value);
  return v < 30 ? "low" : v < 60 ? "mid" : "high";
}

const kdSteps = { low: 1, mid: 2, high: 3 };
const kdFill = { low: "bg-kd-low", mid: "bg-kd-mid", high: "bg-kd-high" };

/**
 * Difficulty meter (DESIGN.md): three short segments, 1/2/3 filled in the
 * band colour, then the number in ink and the band word. The segment count
 * carries the band, so the meaning is never colour-only; pass `label` (the
 * band word from i18n) the first time it appears on a screen.
 */
export function KdBadge({ value, label }) {
  const band = kdBand(value);
  if (!band) return <span className="text-muted">—</span>;
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span className="flex gap-0.5" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <span
            key={i}
            className={cx(
              "h-1.5 w-2.5 rounded-[1.5px]",
              i <= kdSteps[band] ? kdFill[band] : "bg-line",
            )}
          />
        ))}
      </span>
      <span className="text-ink min-w-[3ch] text-[0.8125rem] font-semibold tabular-nums">
        {Math.round(Number(value))}
      </span>
      {label ? <span className="text-muted text-xs">{label}</span> : null}
    </span>
  );
}

/**
 * Progress steps (signature, DESIGN.md): short segments (done teal, current
 * light teal, next grey) plus one line of text. `steps` are labels, `current`
 * the index of the step in progress (steps.length = all done). `note` is
 * the time to expect or the "taking longer" line.
 *
 * Slow (`stuck`, F37/F38): nothing for the customer to do, so no amber. The
 * current segment stays light teal but stops pulsing, and a clock marks the
 * note, which stays muted.
 */
export function ProgressSteps({ steps, current, note, stuck = false, className }) {
  const label = steps[Math.min(current, steps.length - 1)];
  return (
    <div role="status" className={cx("grid gap-1.5", className)}>
      <div className="flex gap-[3px]" aria-hidden="true">
        {steps.map((s, i) => (
          <span
            key={s}
            className={cx(
              "h-1.5 min-w-6 flex-1 rounded-sm",
              i < current
                ? "bg-accent"
                : i === current
                  ? cx("bg-accent/35", !stuck && "motion-safe:animate-pulse")
                  : "bg-neutral-soft",
            )}
          />
        ))}
      </div>
      <p className="text-ink text-[0.8125rem]">
        <span className="font-medium">{label}</span>
        {note ? (
          <span className="text-muted">
            {" · "}
            {stuck ? (
              <Clock
                size={13}
                strokeWidth={1.9}
                aria-hidden="true"
                className="mr-1 inline-block align-[-2px]"
              />
            ) : null}
            {note}
          </span>
        ) : null}
      </p>
    </div>
  );
}

/**
 * Work in progress on a screen (docs/ux-plan.md section 4): what we are
 * doing, the named steps, and that the customer can leave. When slow, the
 * steps' note already says so (with the e-mail), so `away` is not repeated.
 */
export function WorkProgress({ title, away, className, ...steps }) {
  return (
    <section className={cx("border-line bg-surface grid gap-3 rounded-lg border p-4", className)}>
      <div className="grid gap-0.5">
        <p className="font-semibold">{title}</p>
        {away && !steps.stuck ? <p className="text-muted text-[0.8125rem]">{away}</p> : null}
      </div>
      <ProgressSteps {...steps} />
    </section>
  );
}

/** Skeleton block for loading states (shaped like the content it replaces). */
export function Skeleton({ className = "h-4 w-full" }) {
  return (
    <span
      aria-hidden="true"
      className={cx("bg-neutral-soft block animate-pulse rounded-md", className)}
    />
  );
}

/** Default page skeleton: a title line and two panels. */
export function PageSkeleton({ label }) {
  return (
    <div className="max-w-form grid w-full gap-5" aria-busy="true">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-40 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  );
}
