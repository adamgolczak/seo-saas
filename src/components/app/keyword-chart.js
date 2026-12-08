// "Szanse w słowach kluczowych" (ux-plan §3.1/§3.8): the scatter with its
// legend and the note on how to read it. Server component: builds the
// model and formats every number, the client part only draws.
import { getFormatter, getTranslations } from "next-intl/server";
import { kdBand } from "@/components/ui.js";
import { scatterModel } from "@/lib/keyword-chart.js";
import { KeywordScatter } from "./keyword-scatter.js";

/** rows: { id, keyword, searchVolume, keywordDifficulty, ours }. */
export async function KeywordChart({ rows, height = 260 }) {
  const t = await getTranslations("KeywordChart");
  const tk = await getTranslations("Keywords");
  const format = await getFormatter();
  const model = scatterModel(rows);
  if (!model.points.length) return <p className="text-muted text-sm">{t("empty")}</p>;
  const full = (v) => format.number(v, { useGrouping: "always" });
  const compact = (v) => format.number(v, { notation: "compact", maximumFractionDigits: 1 });
  const points = model.points.map((p) => ({
    ...p,
    volumeText: t("volume", { volume: full(p.volume) }),
    kdText: t("kd", { kd: Math.round(p.kd), band: tk(`kdBand.${kdBand(p.kd)}`) }),
    labelText: `${p.keyword} ${compact(p.volume)}`,
  }));
  const tickLabels = Object.fromEntries(model.scale.ticks.map((v) => [v, compact(v)]));
  const ours = points.filter((p) => p.ours).length;

  return (
    <div className="grid gap-2.5">
      <ul className="text-muted flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <li className="flex items-center gap-1.5">
          <span className="bg-accent size-2.5 rounded-full" aria-hidden="true" />
          {t("legend.ours")}
        </li>
        <li className="flex items-center gap-1.5">
          <span className="bg-chart-muted size-2 rounded-full" aria-hidden="true" />
          {t("legend.other")}
        </li>
        {model.threshold != null ? (
          <li className="flex items-center gap-1.5">
            <span
              className="bg-accent-soft border-line size-2.5 rounded-sm border"
              aria-hidden="true"
            />
            {t("legend.corner")}
          </li>
        ) : null}
      </ul>
      <KeywordScatter
        points={points}
        scale={model.scale}
        threshold={model.threshold}
        tickLabels={tickLabels}
        height={height}
        text={{
          xTitle: t("xTitle"),
          yTitle: t("yTitle"),
          corner: t("corner"),
          oursTip: t("oursTip"),
          hint: t("hint"),
          summary: t("summary", { count: points.length, ours }),
        }}
      />
      <p className="text-muted max-w-[70ch] text-xs">
        {model.threshold != null
          ? t("note", { volume: full(Math.round(model.threshold)) })
          : t("noteShort")}
        {model.missing > 0 ? ` ${t("missing", { count: model.missing })}` : ""}
      </p>
    </div>
  );
}
