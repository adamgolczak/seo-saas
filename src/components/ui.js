// Shared UI pieces and class strings (DESIGN.md). Text always comes from
// i18n callers. No hooks here, so these work in server and client components.
import Link from "next/link";
import { AlertTriangle, Check, ChevronRight, Clock, Info } from "lucide-react";
import { knownKd } from "../lib/keyword-metrics.js";
import { ActiveTabScroll } from "./active-tab-scroll.js";

const cx = (...parts) => parts.filter(Boolean).join(" ");

// Large size for the sign-in pages (44px controls, D164).
const large = (cls) => cls.replace("h-9", "h-11").replace("max-sm:h-10 ", "");

// Class strings for plain elements in forms (client components that need
// their own <button> or <input>). Prefer the components below.
const btnBase =
  "inline-flex h-9 max-sm:h-10 items-center justify-center gap-1.5 rounded-lg px-3.5 text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50";
export const ui = {
  input:
    "h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm max-sm:text-base text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-1 focus:ring-inset focus:ring-accent focus-visible:outline-none aria-invalid:border-bad",
  textarea:
    "w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm max-sm:text-base leading-relaxed text-ink outline-none placeholder:text-muted focus:border-accent focus:ring-1 focus:ring-inset focus:ring-accent focus-visible:outline-none",
  select:
    "h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm max-sm:text-base text-ink outline-none focus:border-accent focus:ring-1 focus:ring-inset focus:ring-accent focus-visible:outline-none",
  // flex-none: next to a long label in a flex row it must not shrink (J.9).
  checkbox: "size-4 flex-none accent-accent",
  primary: cx(btnBase, "bg-accent text-white hover:bg-accent-hover"),
  secondary: cx(btnBase, "border border-line-strong bg-surface text-ink hover:bg-ground"),
  danger: cx(btnBase, "border border-line-strong bg-surface text-bad hover:bg-bad-soft"),
  small:
    "inline-flex h-8 max-sm:h-10 items-center justify-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 text-small font-medium text-ink whitespace-nowrap hover:bg-ground disabled:pointer-events-none disabled:opacity-50",
  // The one filled action of a notice or a small region (J.3: never in
  // every table row; per-row actions are `small`).
  smallPrimary:
    "inline-flex h-8 max-sm:h-10 items-center justify-center gap-1 rounded-lg bg-accent px-3 text-small font-medium text-white whitespace-nowrap hover:bg-accent-hover disabled:pointer-events-none disabled:opacity-50",
  // Small destructive button: the "yes" of an inline confirm (F42).
  smallDanger:
    "inline-flex h-8 max-sm:h-10 items-center justify-center gap-1 rounded-lg border border-line-strong bg-surface px-2.5 text-small font-medium text-bad whitespace-nowrap hover:bg-bad-soft disabled:pointer-events-none disabled:opacity-50",
  // Small text button with no border: "Anuluj" next to a small button.
  ghost:
    "inline-flex h-8 max-sm:h-10 items-center justify-center rounded-lg px-2.5 text-small font-medium text-muted whitespace-nowrap hover:bg-ground hover:text-ink disabled:pointer-events-none disabled:opacity-50",
  // Square icon-only ghost button (pass an aria-label), e.g. the "⋯" row
  // menu: no border, so it doesn't read as a second button (J.3, F36).
  icon: "inline-flex size-8 max-sm:size-10 flex-none items-center justify-center rounded-lg text-muted hover:bg-ground hover:text-ink aria-expanded:bg-ground aria-expanded:text-ink disabled:pointer-events-none disabled:opacity-50",
  // Text link: navigation only, never a state change; "→" when it leaves
  // the page. At least 24px tall to tap, 44px on the phone (J.3, F34).
  link: "inline-flex min-h-6 max-sm:min-h-11 items-center gap-1 text-sm font-medium text-accent-hover underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50",
  linkDanger:
    "inline-flex min-h-6 max-sm:min-h-11 items-center gap-1 text-sm font-medium text-bad underline-offset-4 hover:underline disabled:pointer-events-none disabled:opacity-50",
  // A box, for the few places that still need one (direction A: sections
  // sit on the page; boxes only for floating layers, previews and rails).
  panel: "rounded-xl border border-line bg-surface",
  box: "grid gap-3 rounded-xl border border-line bg-surface p-4",
  label: "text-xs font-medium text-muted",
  // A group's label (fieldset legend): the same 14px medium as field labels,
  // so "Dni publikacji" and "Godzina" read as siblings (J.9). A legend is not
  // a grid item, so it carries its own bottom margin.
  legend: "mb-2 text-sm font-medium text-ink",
  // Sections of a page (J.3 spacing): 48px apart, 32px on the phone. The
  // page wrapper keeps 32px between the header, notices and this group.
  sections: "grid min-w-0 content-start gap-12 max-sm:gap-8",
  // Tables sit flush on the page: a 1px rule under the header, soft rules
  // between rows, the first and last column aligned with the text around.
  // Inside a box, wrap the table in `ui.tableBox` to get the side padding.
  table: "w-full border-collapse text-left text-sm",
  th: "border-b border-line bg-surface px-3 py-2 text-xs font-medium whitespace-nowrap text-muted first:pl-0 last:pr-0",
  td: "border-b border-line-soft px-3 py-3 align-middle first:pl-0 last:pr-0",
  tableBox: "relative overflow-x-auto px-4",
  num: "text-right tabular-nums",
  // Items of a dropdown menu (ActionMenu, avatar menu).
  menuItem:
    "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-ink hover:bg-ground focus-visible:bg-ground focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
  menuItemDanger:
    "flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-bad hover:bg-bad-soft focus-visible:bg-bad-soft focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50",
  menuPanel:
    "absolute right-0 top-full z-40 mt-1 grid w-60 rounded-xl border border-line bg-surface p-1.5 text-ink shadow-float",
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
export function Button({
  variant = "primary",
  size,
  loading = false,
  disabled,
  className,
  children,
  ...props
}) {
  const base = ui[variant] ?? ui.primary;
  return (
    <button
      className={cx(size === "lg" ? large(base) : base, className)}
      disabled={loading || disabled}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
}

/** Link styled as a button (same variants). */
export function ButtonLink({ variant = "secondary", size, className, children, ...props }) {
  const base = ui[variant] ?? ui.secondary;
  return (
    <Link className={cx(size === "lg" ? large(base) : base, className)} {...props}>
      {children}
    </Link>
  );
}

export function Field({ label, hint, error, size, ...input }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-small font-semibold">{label}</span>
      <input
        className={size === "lg" ? large(ui.input) : ui.input}
        aria-invalid={error ? true : undefined}
        {...input}
      />
      {error ? <span className="text-bad text-xs">{error}</span> : null}
      {hint ? <span className="text-muted text-xs">{hint}</span> : null}
    </label>
  );
}

const noticeTones = {
  info: "border-line bg-surface-subtle text-ink",
  error: "border-bad/25 bg-bad-soft text-bad",
  // Same look as error, but a state shown on load (role status, not alert).
  bad: "border-bad/25 bg-bad-soft text-bad",
  // Amber = something needs the customer (DESIGN.md "Warn means you"):
  // ink text on a light amber fill, the icon carries the colour.
  warn: "border-warn-line bg-warn-subtle text-ink",
  ok: "border-ok/20 bg-ok-soft text-ok",
};
const noticeIcons = { warn: AlertTriangle, error: AlertTriangle, bad: AlertTriangle, info: Info };
const noticeIconTone = {
  warn: "text-warn",
  error: "text-bad",
  bad: "text-bad",
  info: "text-muted",
};

/**
 * Inline notice. A <div>, not a <p>: notices may hold a button or a small
 * form (F4). `title` is the bold lead sentence; `action` sits on the right
 * (a link or a small button); `icon` (default on for warn) shows the tone's
 * icon in front. `bodyClassName` styles the text block (e.g. "grid gap-1").
 */
export function Notice({ tone = "info", title, action, icon, children, className, bodyClassName }) {
  const Icon = (icon ?? (title || action ? true : tone === "warn")) ? noticeIcons[tone] : null;
  const rich = Icon || title || action;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "rounded-xl border text-sm",
        rich ? "flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3" : "px-3.5 py-2.5",
        noticeTones[tone] ?? noticeTones.info,
        className,
      )}
    >
      {Icon ? (
        <Icon
          size={18}
          strokeWidth={1.9}
          aria-hidden="true"
          className={cx("mt-px flex-none", noticeIconTone[tone])}
        />
      ) : null}
      {rich ? (
        <div className={cx("min-w-0 flex-[1_1_18rem] leading-normal", bodyClassName)}>
          {title ? <p className="font-semibold">{title}</p> : null}
          {children}
        </div>
      ) : (
        children
      )}
      {action ? <div className="flex flex-none items-center gap-3">{action}</div> : null}
    </div>
  );
}

export function TextLink({ href, children, className, ...props }) {
  return (
    <Link href={href} className={cx(ui.link, className)} {...props}>
      {children}
    </Link>
  );
}

/**
 * Narrow centred card: sign-in pages and one-question screens (connect).
 * `lead` is a muted line under the title.
 */
export function Card({ title, lead, children }) {
  return (
    <div className="border-line bg-surface short:gap-5 short:sm:p-7 mx-auto grid w-full max-w-md gap-6 rounded-2xl border p-6 shadow-[0_1px_2px_rgb(16_24_40/0.04),0_12px_32px_-12px_rgb(16_24_40/0.1)] sm:p-9">
      <div className="grid gap-1.5">
        <h1 className="page-title">{title}</h1>
        {lead ? <p className="text-muted">{lead}</p> : null}
      </div>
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
  return <div className={cx("grid w-full content-start gap-8", max)}>{children}</div>;
}

/**
 * Where a sub-page sits (F40): one link up, a chevron, the page's own name.
 * The one breadcrumb of the panel; `className` for the gap under it.
 */
export function Breadcrumb({ label, href, parent, current, className }) {
  return (
    <nav
      aria-label={label}
      className={cx("text-muted text-small flex items-center gap-1", className)}
    >
      <Link href={href} className={`${ui.link} text-muted`}>
        {parent}
      </Link>
      <ChevronRight size={14} strokeWidth={1.7} aria-hidden="true" />
      <span aria-current="page">{current}</span>
    </nav>
  );
}

/**
 * Page title, an optional muted line under it, and actions on the right
 * (direction A: one primary at most, the rest secondary). `eyebrow` is a
 * small muted line above the title (e.g. the site's address).
 */
export function PageHeader({ title, eyebrow, sub, actions, children }) {
  return (
    <header className="flex flex-wrap items-end gap-x-4 gap-y-3">
      <div className="grid min-w-0 flex-[1_1_20rem] gap-1.5">
        {eyebrow ? <p className="text-muted text-small">{eyebrow}</p> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="page-title">{title}</h1>
          {children}
        </div>
        {sub ? <p className="text-muted max-w-[46rem] text-sm leading-normal">{sub}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

/**
 * A section of a page (direction A): the heading sits on the page (title
 * left, small muted context, actions or a "Cały …" link right), content
 * below, no box. Tables go straight under the heading (`padded={false}`
 * kept for old callers; it no longer changes anything but the gap).
 * `boxed` puts the section in a bordered box, for the rare place that
 * needs one (a floating or side card).
 */
export function Panel({
  title,
  context,
  actions,
  padded = true,
  boxed = false,
  className,
  children,
  ...props
}) {
  return (
    <section
      className={cx("grid min-w-0 content-start gap-4", boxed && ui.box, className)}
      {...props}
    >
      {title ? (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:items-start">
          <h2 className="panel-title max-sm:self-center">{title}</h2>
          {/* On the phone a long title wraps beside its link, and the
              context sits under both (J.9, F33). */}
          {context ? (
            <span className="text-muted text-small max-sm:order-last max-sm:col-span-2">
              {context}
            </span>
          ) : null}
          {actions ? (
            <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:-my-2.5 max-sm:justify-end">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}
      {padded ? <div className="grid min-w-0 gap-4">{children}</div> : children}
    </section>
  );
}

/**
 * A passed check: a drawn check mark (Lucide, not a "✓" glyph) and the text
 * in green. `as` sets the element (li in lists, p elsewhere).
 */
export function Checked({ as: Tag = "p", className, children }) {
  return (
    <Tag className={cx("text-ok flex items-start gap-1.5", className)}>
      <Check size={15} strokeWidth={2.25} aria-hidden="true" className="mt-[3px] flex-none" />
      <span className="min-w-0">{children}</span>
    </Tag>
  );
}

/** A missing value in a table or list: a muted dash, read as words by screen readers. */
export function Dash({ label }) {
  return (
    <span className="text-muted">
      <span aria-hidden="true">—</span>
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}

/**
 * Key numbers in one row (direction A): no cards, values at 28px split by
 * thin rules, a rule above and below. items: { key, label, value, sub?,
 * suffix?, meter? (0–100), tone? ("warn" when it needs the customer),
 * href? (the value links there, with a chevron so it reads as a link, F17) }.
 * Each item is a subgrid of 3 rows (label, value, meter and sub), so a label
 * that wraps doesn't push its value below the others (F16).
 */
export function KpiStrip({ items, label, className }) {
  return (
    <section
      aria-label={label}
      className={cx(
        "border-line grid grid-cols-2 border-y lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]",
        className,
      )}
    >
      {items.map((it, i) => {
        const value = (
          <>
            {it.value}
            {it.suffix ? (
              <span className="text-muted ml-1 text-base font-medium">{it.suffix}</span>
            ) : null}
          </>
        );
        return (
          <div
            key={it.key}
            className={cx(
              "border-line row-span-3 grid grid-rows-subgrid content-start gap-y-1.5 py-4 pr-4",
              i % 2 === 1 && "max-lg:border-l max-lg:pl-4",
              i > 1 && "max-lg:border-t",
              i > 0 && "lg:border-l lg:pl-5",
              // An odd last cell on the phone takes the whole row (S17).
              items.length % 2 === 1 && i === items.length - 1 && "max-lg:col-span-2",
            )}
          >
            <span className="text-muted text-small">{it.label}</span>
            <span
              className={cx(
                "text-[1.5rem] leading-tight font-semibold tracking-[-0.01em] tabular-nums sm:text-[1.75rem]",
                it.tone === "warn" ? "text-warn" : "text-ink",
              )}
            >
              {it.href ? (
                <Link
                  href={it.href}
                  title={it.linkTitle}
                  className="group inline-flex items-center gap-1 underline-offset-4 hover:underline"
                >
                  {/* The link says what the number is, not just "30" (T8). */}
                  {typeof it.label === "string" ? (
                    <span className="sr-only">{it.label}: </span>
                  ) : null}
                  <span>{value}</span>
                  <ChevronRight
                    size={20}
                    strokeWidth={2}
                    aria-hidden="true"
                    className="text-muted group-hover:text-accent flex-none transition-colors"
                  />
                </Link>
              ) : (
                value
              )}
            </span>
            <span className="grid content-start gap-1.5">
              {it.meter != null ? (
                <span
                  className="bg-line mt-1 block h-1 overflow-hidden rounded-full"
                  aria-hidden="true"
                >
                  <span
                    className="bg-accent block h-full rounded-full"
                    style={{ width: `${Math.max(2, Math.min(100, it.meter))}%` }}
                  />
                </span>
              ) : null}
              {it.sub ? <span className="text-muted text-small">{it.sub}</span> : null}
            </span>
          </div>
        );
      })}
    </section>
  );
}

/**
 * Empty state: what will appear here and when, and the one thing to do
 * (dashed outline, no illustration). Pass `compact` inside tables or rails.
 */
export function EmptyState({ title, children, action, compact = false, className }) {
  return (
    <div
      className={cx(
        "border-line-strong grid justify-items-start gap-2 rounded-xl border border-dashed",
        compact ? "px-4 py-4" : "px-6 py-6",
        className,
      )}
    >
      {title ? <p className="font-medium">{title}</p> : null}
      {children ? (
        <div className="text-muted text-small max-w-[40rem] leading-relaxed">{children}</div>
      ) : null}
      {action ? <div className="mt-1 flex flex-wrap gap-2">{action}</div> : null}
    </div>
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
      className={cx(
        "border-line relative flex gap-6 overflow-x-auto border-b max-sm:gap-4",
        className,
      )}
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
              "-mb-px inline-flex items-center gap-1.5 border-b-2 py-2.5 text-sm font-medium whitespace-nowrap",
              active ? "border-accent text-ink" : "text-muted hover:text-ink border-transparent",
            )}
          >
            {it.label}
            {it.count == null ? null : it.attention && it.count > 0 ? (
              <span className="bg-warn-soft text-warn rounded-full px-1.5 text-xs font-semibold tabular-nums">
                {it.count}
              </span>
            ) : (
              <span className="text-muted text-xs tabular-nums">{it.count}</span>
            )}
          </Link>
        );
      })}
      <ActiveTabScroll current={current} />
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
        "inline-flex h-[22px] items-center gap-1.5 rounded-full px-2 text-xs font-medium whitespace-nowrap",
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
        "text-small inline-flex items-center gap-1.5 font-medium whitespace-nowrap",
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
/** Difficulty band, or null when unknown (null, or 0: no estimate, F13). */
export function kdBand(value) {
  const v = knownKd(value);
  if (v == null) return null;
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
      <span className="text-ink text-small min-w-[3ch] font-semibold tabular-nums">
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
      <p className="text-ink text-small">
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
    <section className={cx("border-line bg-surface grid gap-3 rounded-xl border p-4", className)}>
      <div className="grid gap-0.5">
        <p className="font-semibold">{title}</p>
        {away && !steps.stuck ? <p className="text-muted text-small">{away}</p> : null}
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
      <Skeleton className="h-24 w-full rounded-lg" />
      <Skeleton className="h-64 w-full rounded-lg" />
    </div>
  );
}
