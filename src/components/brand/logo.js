// PodbijSEO logo (option E from the logo canvas, 2026-12-09): "PODBIJ" in
// Outfit, the same size as "SEO" and on its baseline, then a teal label
// holding "SEO" and the rising chart mark. Sized by font-size (pass a text-[..] class); every part is in
// em. No hooks, so server and client components can both use it.

/** The rising chart mark alone (also the favicon, src/app/icon.svg). */
export function LogoMark({ className = "" }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 90 70"
      className={`flex-none overflow-visible ${className}`}
    >
      <path
        d="M6 62L28 48L40 58L82 13M60 13.8L82 13L82.8 35"
        stroke="currentColor"
        strokeWidth="14"
        fill="none"
        strokeLinejoin="miter"
      />
    </svg>
  );
}

/** Logo: `label` is the brand name for screen readers (Shell.brand). */
export function Logo({ label, className = "" }) {
  return (
    <span
      className={`font-logo inline-flex items-baseline leading-none whitespace-nowrap ${className}`}
    >
      <span className="sr-only">{label}</span>
      <span aria-hidden="true" className="text-ink text-[0.78em] font-bold tracking-[0.03em]">
        PODBIJ
      </span>
      <span
        aria-hidden="true"
        className="bg-accent ml-[0.1em] inline-flex items-baseline gap-[0.06em] rounded-[0.16em] py-[0.1em] pr-[0.2em] pl-[0.22em] text-[0.78em] text-white"
      >
        <span className="font-bold tracking-[0.03em]">SEO</span>
        <LogoMark className="h-[0.7em] w-[0.9em]" />
      </span>
    </span>
  );
}
