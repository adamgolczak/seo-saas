// One section of the company profile (D80): main fields first, then the
// secondary ones in a lighter, indented "Szczegóły" group (no fold).
import { getTranslations } from "next-intl/server";
import { Panel, StatusDot } from "@/components/ui.js";
import { BriefField } from "./brief-field.js";

export async function BriefSection({ section, siteId, busy, children }) {
  const t = await getTranslations("Brief");
  const main = section.fields.filter((f) => f.field.main);
  const more = section.fields.filter((f) => !f.field.main);
  const field = (f, secondary) => (
    <BriefField
      key={f.field.path}
      siteId={siteId}
      field={f.field}
      obj={f.obj}
      status={f.status}
      question={f.question}
      conflicts={f.conflicts}
      busy={busy}
      secondary={secondary}
    />
  );
  return (
    <Panel
      title={t(`sections.${section.key}`)}
      actions={
        <span className="text-muted flex items-center gap-1.5 text-xs">
          <StatusDot status={section.status} />
          {t(`state.${section.status}`)}
        </span>
      }
      padded={false}
      id={`s-${section.key}`}
      className="scroll-mt-20"
    >
      {/* The first field starts right under the heading (16px, J.3). A
          section with only secondary fields shows them as main ones. */}
      <div className="divide-line divide-y [&>*:first-child]:pt-0">
        {main.length ? main.map((f) => field(f, false)) : more.map((f) => field(f, false))}
      </div>
      {more.length && main.length ? (
        <div className="border-line bg-surface-subtle rounded-b-lg border-t px-4">
          <p className="text-muted pt-3 text-xs font-semibold">{t("details")}</p>
          <div className="divide-line divide-y">{more.map((f) => field(f, true))}</div>
        </div>
      ) : null}
      {children ? <div className="border-line border-t pt-4">{children}</div> : null}
    </Panel>
  );
}
