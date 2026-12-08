"use client";
// Autosave for settings forms (J.3, F5, D149): no "Zapisz" button. A
// checkbox, radio or select saves at once; a typed field (time) after a
// short pause. The action is called directly (not as the form's `action`),
// so React doesn't reset the form after it, and fields stay enabled while
// saving (no lost focus). `SaveStatus` says "Zapisywanie…", "Zapisano" or
// the error; on an error the server keeps the old value.
import { startTransition, useActionState, useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Check } from "lucide-react";
import { Spinner } from "@/components/ui.js";

const TYPED = new Set(["text", "time", "number", "email", "url", "search"]);
const TYPED_DELAY = 800;

/**
 * `action` is a server action `(prev, formData) => state`. Spread
 * `formProps` on the <form>; read `state` and `pending` for SaveStatus.
 * `delay` (ms) makes every change wait, e.g. the publishing days: each save
 * there queues a calendar top-up, so ticking three days is one save.
 */
export function useAutosave(action, { delay = null } = {}) {
  const [state, dispatch, pending] = useActionState(action, null);
  // A change waiting for its timer already shows "Zapisywanie…".
  const [waiting, setWaiting] = useState(false);
  const ref = useRef(null);
  const timer = useRef(null);

  const save = useCallback(
    (ms = 0) => {
      clearTimeout(timer.current);
      setWaiting(true);
      // A timeout even at 0: controlled inputs re-render first, so the
      // FormData has the new value.
      timer.current = setTimeout(() => {
        setWaiting(false);
        const form = ref.current;
        if (!form || !form.checkValidity()) return;
        startTransition(() => dispatch(new FormData(form)));
      }, ms);
    },
    [dispatch],
  );

  useEffect(() => () => clearTimeout(timer.current), []);

  const formProps = {
    ref,
    onChange: (e) => save(delay ?? (TYPED.has(e.target.type) ? TYPED_DELAY : 0)),
    // Enter in a typed field saves now.
    onSubmit: (e) => {
      e.preventDefault();
      save(0);
    },
  };
  return { state, pending: pending || waiting, formProps };
}

/**
 * "Zapisywanie…" / "Zapisano" / the error. `error` renders an error state
 * (each form has its own messages); without it a generic line is shown.
 */
export function SaveStatus({ state, pending, error, className = "" }) {
  const t = useTranslations("Common");
  let body = null;
  if (pending) {
    body = (
      <span className="text-muted inline-flex items-center gap-1.5">
        <Spinner className="size-3" />
        {t("saving")}
      </span>
    );
  } else if (state && !state.ok) {
    body = error ? error(state) : <span className="text-bad">{t("saveFailed")}</span>;
  } else if (state?.ok) {
    body = (
      <span className="text-ok inline-flex items-center gap-1">
        <Check size={14} strokeWidth={2.2} aria-hidden="true" />
        {t("saved")}
      </span>
    );
  }
  // The live region stays in the page (screen readers need it there before
  // it speaks) but takes no space until there is something to say.
  return (
    <div aria-live="polite" className={`text-[0.8125rem] empty:absolute ${className}`}>
      {body}
    </div>
  );
}
