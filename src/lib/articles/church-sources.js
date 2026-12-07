// Sources that fit an evangelical church (D132, option A, code only). Google
// answers Polish faith questions ("jak się modlić") almost only with
// Catholic pages, so research for an evangelical church also reads a second
// SERP with a tradition qualifier, and when every source it keeps is still
// Catholic the writer is told to attribute, not generalise. No skill prompt
// changes: the note travels in `serp_notes`, which the writer already reads.

/** Added to the keyword for the second SERP. */
export const EVANGELICAL_QUALIFIER = "ewangeliczny";

// Catholic publishers and portals seen in Polish faith SERPs. A host here
// only marks a source as Catholic for the note; it is never dropped.
const CATHOLIC_HOSTS = [
  "deon.pl",
  "omnesmag.com",
  "tygodnikpowszechny.pl",
  "adonai.pl",
  "gaudiumetspes-blog.pl",
  "gosc.pl",
  "wiara.pl",
  "niedziela.pl",
  "opoka.org.pl",
  "opoka.news",
  "aleteia.org",
  "stacja7.pl",
  "katolik.pl",
  "ekai.pl",
  "vaticannews.va",
  "vatican.va",
  "misyjne.pl",
  "jezuici.pl",
  "dominikanie.pl",
  "liturgia.pl",
  "pch24.pl",
  "franciszkanie.pl",
  "katolickie.media",
  "brewiarz.pl",
];

const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

export function isCatholicHost(url) {
  const host = hostOf(url);
  return Boolean(host && CATHOLIC_HOSTS.some((h) => host === h || host.endsWith(`.${h}`)));
}

/** The second query for an evangelical church site. */
export function traditionQuery(keyword) {
  return `${String(keyword).trim()} ${EVANGELICAL_QUALIFIER}`;
}

/**
 * One result list from two SERPs: alternated by position (the plain one
 * first at each position), the same URL only once, positions renumbered so
 * `pickSerpPages` reads both lists' best results.
 */
export function mergeTops(base = [], extra = []) {
  const byPos = (list) => [...(list ?? [])].sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  const a = byPos(base);
  const b = byPos(extra);
  const seen = new Set();
  const out = [];
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    for (const r of [a[i], b[i]]) {
      if (!r?.url) continue;
      const key = r.url
        .replace(/#.*$/, "")
        .replace(/\/+$/, "")
        .toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ...r, position: out.length + 1 });
    }
  }
  return out;
}

/** The note for the writer, appended to `serp_notes`. */
export const CATHOLIC_ONLY_NOTE =
  'All sources below are Catholic, while this church is evangelical. Attribute their points to the source or to Catholic authors; never present them as what "many Christians" or "different traditions" hold.';

/** `serp_notes` with the note when every web source is Catholic. */
export function withTraditionNote(notes, sources) {
  const web = (sources ?? []).filter((s) => s?.url);
  if (!web.length || !web.every((s) => isCatholicHost(s.url))) return notes;
  return [notes, CATHOLIC_ONLY_NOTE].filter(Boolean).join("\n\n");
}
