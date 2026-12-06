"use client";
// Filter row for Słowa kluczowe (ux-plan §3.8): a phrase (also set by the
// ⌘K search, step 6d), role, intent, in the plan or not. A GET form
// (next/form: client-side navigation, works without JS); changing a select
// applies it at once, the phrase on Enter. Sorting rides along.
import Form from "next/form";
import Link from "next/link";
import { ui } from "@/components/ui.js";

export function KeywordFilters({ search, fields, keep, text, resetHref, active }) {
  return (
    <Form
      action=""
      replace
      scroll={false}
      aria-label={text.label}
      className="flex flex-wrap items-end gap-3"
    >
      {Object.entries(keep).map(([k, v]) =>
        v ? <input key={k} type="hidden" name={k} value={v} /> : null,
      )}
      {search ? (
        <label className="grid gap-1">
          <span className={ui.label}>{search.label}</span>
          <input
            key={`${search.name}:${search.value ?? ""}`}
            type="search"
            name={search.name}
            defaultValue={search.value ?? ""}
            placeholder={search.placeholder}
            maxLength={100}
            className={ui.input.replace("w-full", "w-56 max-sm:w-full")}
          />
        </label>
      ) : null}
      {fields.map((f) => (
        <label key={f.name} className="grid gap-1">
          <span className={ui.label}>{f.label}</span>
          <select
            key={`${f.name}:${f.value ?? ""}`}
            name={f.name}
            defaultValue={f.value ?? ""}
            className={ui.select}
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
          >
            <option value="">{text.all}</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button type="submit" className={`${ui.small} sr-only focus:not-sr-only`}>
        {text.apply}
      </button>
      {active ? (
        <Link href={resetHref} scroll={false} className={`${ui.link} h-9`}>
          {text.reset}
        </Link>
      ) : null}
    </Form>
  );
}
