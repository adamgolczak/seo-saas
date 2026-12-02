// Small shared UI pieces (Tailwind). Text always comes from i18n callers.
import Link from "next/link";

export function Card({ title, children }) {
  return (
    <main className="mx-auto grid max-w-md gap-6 px-4 py-16">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {children}
    </main>
  );
}

export function Field({ label, hint, ...input }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      <input
        className="rounded-md border border-neutral-300 bg-transparent px-3 py-2 text-base outline-none focus:border-neutral-500 dark:border-neutral-700"
        {...input}
      />
      {hint ? <span className="text-muted text-xs">{hint}</span> : null}
    </label>
  );
}

export function Button({ children, ...props }) {
  return (
    <button
      className="rounded-md bg-neutral-900 px-4 py-2 font-medium text-white disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900"
      {...props}
    >
      {children}
    </button>
  );
}

export function Notice({ tone = "info", children }) {
  const tones = {
    info: "border-neutral-300 dark:border-neutral-700",
    error: "border-red-400 text-red-700 dark:text-red-300",
    warn: "border-amber-400 text-amber-800 dark:text-amber-200",
    ok: "border-green-500 text-green-800 dark:text-green-300",
  };
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-md border px-3 py-2 text-sm ${tones[tone]}`}
    >
      {children}
    </p>
  );
}

export function TextLink({ href, children }) {
  return (
    <Link href={href} className="underline underline-offset-4">
      {children}
    </Link>
  );
}
