// Terms and privacy policy pages (D116). The text is in messages →
// `Legal.termsPage` / `Legal.privacyPage` as sections of paragraphs and
// lists; {company}, {address}, {nip}, {email}, {hosting}, {appUrl} and
// {brand} are filled from the env (LEGAL_*), an empty one shows a marker.
import { connection } from "next/server";
import { getFormatter, getTranslations } from "next-intl/server";
import { getConfig } from "@/lib/config.js";
import { LEGAL_VERSION, SUBPROCESSORS, legalDetails } from "@/lib/legal.js";
import { ui } from "@/components/ui.js";

/** Replace {name} markers; unknown names stay as they are. */
export function fillLegal(text, values) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m));
}

export async function LegalDocument({ page }) {
  await connection(); // env is read per request, not at build time
  const t = await getTranslations("Legal");
  const tShell = await getTranslations("Shell");
  const format = await getFormatter();
  const d = legalDetails();
  const missing = t("missing");
  const values = {
    company: d.companyName ?? missing,
    address: d.address ?? missing,
    nip: d.nip ?? missing,
    email: d.email ?? missing,
    hosting: d.hosting ?? missing,
    appUrl: getConfig().appUrl,
    brand: tShell("brand"),
  };
  const fill = (s) => fillLegal(s, values);
  const doc = t.raw(page);
  const sp = t.raw("subprocessors");
  return (
    <article className="grid gap-6 text-base [&_li]:max-w-[68ch] [&_p]:max-w-[68ch]">
      <header className="grid gap-2">
        <h1 className="text-2xl font-semibold">{doc.title}</h1>
        <p className="text-muted text-sm">
          {t("version", {
            date: format.dateTime(new Date(`${LEGAL_VERSION}T12:00:00Z`), { dateStyle: "long" }),
          })}
        </p>
        <p>{fill(doc.lead)}</p>
        <p className="text-muted text-sm">{t("betaNote")}</p>
      </header>
      {doc.sections.map((s) => (
        <section key={s.h} className="grid gap-3">
          <h2 className="text-lg font-semibold">{s.h}</h2>
          {s.blocks.map((b, i) => {
            if (b.p) return <p key={i}>{fill(b.p)}</p>;
            if (b.list)
              return (
                <ul key={i} className="grid list-disc gap-2 pl-5">
                  {b.list.map((item) => (
                    <li key={item}>{fill(item)}</li>
                  ))}
                </ul>
              );
            if (b.subprocessors) return <Subprocessors key={i} sp={sp} fill={fill} />;
            return null;
          })}
        </section>
      ))}
    </article>
  );
}

const COLUMNS = ["name", "role", "data", "where"];

/**
 * Who gets personal data: a table from 640px, one card per provider below
 * it so nothing is cut off on a phone (F31).
 */
function Subprocessors({ sp, fill }) {
  return (
    <>
      <ul className="grid gap-3 sm:hidden">
        {SUBPROCESSORS.map((key) => (
          <li key={key} className={`${ui.panel} grid gap-2 p-4 text-sm`}>
            <p className="font-semibold">{fill(sp[key].name)}</p>
            <dl className="grid gap-2">
              {COLUMNS.slice(1).map((c) => (
                <div key={c} className="grid gap-0.5">
                  <dt className="text-muted text-xs font-semibold">{sp.columns[c]}</dt>
                  <dd>{fill(sp[key][c])}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <div className={`${ui.panel} overflow-x-auto max-sm:hidden`}>
        <table className={ui.table}>
          <thead>
            <tr>
              {COLUMNS.map((c) => (
                <th key={c} className={ui.th}>
                  {sp.columns[c]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SUBPROCESSORS.map((key) => (
              <tr key={key}>
                {COLUMNS.map((c) => (
                  <td key={c} className={`${ui.td} align-top text-sm`}>
                    {fill(sp[key][c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
