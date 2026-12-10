// Analityka → Artykuły (L.2): filtering and sorting the article rows of
// getArticles (ga-analytics.js). Pure; tested in tests/ga-analytics.test.js.

export const SORTS = [
  "published",
  "views",
  "change",
  "users",
  "time",
  "done",
  "search",
  "position",
  "conversions",
];

const fold = (s) =>
  String(s ?? "")
    .toLocaleLowerCase("pl")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/ł/g, "l");

/** `q`: words in the title or phrase; `group`: cluster id; `only`: losing | conversions. */
export function filterArticles(rows, { q = "", group = "", only = "" } = {}) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return rows.filter((a) => {
    if (group && a.groupId !== group) return false;
    if (only === "losing" && !(a.change != null && a.change < 0)) return false;
    if (only === "conversions" && !(a.conversions > 0)) return false;
    if (words.length) {
      const text = fold(`${a.title} ${a.keyword ?? ""}`);
      if (!words.every((w) => text.includes(w))) return false;
    }
    return true;
  });
}

const VALUE = {
  published: (a) => (a.publishAt ? new Date(a.publishAt).getTime() : null),
  views: (a) => a.views,
  change: (a) => a.change,
  users: (a) => a.users,
  time: (a) => (a.users ? a.perUser : null),
  done: (a) => a.done,
  search: (a) => a.searchShare,
  // Lower is better, so "descending" (best first) puts position 1 on top.
  position: (a) => (a.position == null ? null : -a.position),
  conversions: (a) => a.conversions,
};

/** Sorted copy; rows without a value go last either way, ties by views. */
export function sortArticles(rows, sort = "views", dir = "desc") {
  const get = VALUE[sort] ?? VALUE.views;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x == null && y == null) return b.views - a.views;
    if (x == null) return 1;
    if (y == null) return -1;
    return (x - y) * sign || b.views - a.views;
  });
}
