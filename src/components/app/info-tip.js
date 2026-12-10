"use client";
// Small "i" next to a label: where a number comes from (roadmap step 1, A).
// Opens on hover, keyboard focus or tap; Escape, a tap outside or scrolling
// closes it. Fixed position so table scroll containers don't clip it.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import { Pill } from "@/components/ui.js";

const WIDTH = 272;

export function InfoTip({ label, children }) {
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const id = useId();
  const open = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - WIDTH / 2, innerWidth - WIDTH - 8));
    setPos({ top: r.bottom + 6, left });
  }, []);
  const close = useCallback(() => setPos(null), []);

  useEffect(() => {
    if (!pos) return;
    const onDown = (e) => {
      if (!btn.current?.contains(e.target)) close();
    };
    const onKey = (e) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    addEventListener("scroll", close, true);
    addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
      removeEventListener("scroll", close, true);
      removeEventListener("resize", close);
    };
  }, [pos, close]);

  return (
    <span className="inline-flex align-middle">
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-expanded={Boolean(pos)}
        aria-describedby={pos ? id : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (pos) close();
          else open();
        }}
        // Hover only for a mouse (a tap also fires enter, then click would
        // close it again); focus only from the keyboard, for the same reason.
        onPointerEnter={(e) => e.pointerType === "mouse" && open()}
        onPointerLeave={(e) => e.pointerType === "mouse" && close()}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && open()}
        onBlur={close}
        // 24px, and a 44px hit area on the phone that doesn't move the layout (T10).
        className="text-muted hover:text-ink focus-visible:ring-accent relative grid size-6 place-items-center rounded-full outline-none focus-visible:ring-2 max-sm:before:absolute max-sm:before:-inset-2.5 max-sm:before:content-['']"
      >
        <Info size={14} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {pos ? (
        <span
          role="tooltip"
          id={id}
          style={{ top: pos.top, left: pos.left, width: WIDTH }}
          className="bg-surface text-ink fixed z-50 rounded-[10px] p-3 text-left text-xs leading-relaxed font-normal whitespace-normal shadow-[0_12px_32px_rgba(15,23,41,.16)]"
        >
          {children}
        </span>
      ) : null}
    </span>
  );
}

/**
 * A label (column header, metric name) followed by its (i) (J.4, F12).
 * `label` names the button for screen readers, `children` is the text.
 */
export function WithInfo({ text, label, children }) {
  return (
    <span className="inline-flex items-center gap-0.5 align-middle">
      {text}
      <InfoTip label={label}>{children}</InfoTip>
    </span>
  );
}

/**
 * "bardzo ogólna" tag with its (i) (J.4, F13): a phrase too general for a
 * small site (isHeadPhrase). Texts: Keywords.headTag, headTagLabel, info.head.
 */
export function HeadTag({ text, label, children }) {
  return (
    <WithInfo text={<Pill>{text}</Pill>} label={label}>
      {children}
    </WithInfo>
  );
}
