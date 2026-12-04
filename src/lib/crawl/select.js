// Which pages onboarding reads (up to 15): the homepage, contact, about and
// service pages, and the newest posts. Candidates come from the homepage's
// links, the plugin's synced posts and pages, and the sitemap.

const PATTERNS = [
  ["contact", /(^|[/-])(kontakt|contact|napisz|dojazd|gdzie-jestesmy|lokalizacja)([/-]|$)/],
  [
    "about",
    /(^|[/-])(o-nas|o-mnie|o-firmie|o-zborze|o-kosciele|o-parafii|about|kim-jestesmy|historia|zespol|team|w-co-wierzymy|wyznanie-wiary)([/-]|$)/,
  ],
  [
    "service",
    /(^|[/-])(uslug[ia]?|oferta|oferty|cennik|ceny|services?|produkty|sklep|shop|co-robimy|realizacje|portfolio|menu|nabozenstwa|sluzby|grupy|leczenie|zabiegi)([/-]|$)/,
  ],
  ["post", /(^|\/)(blog|aktualnosci|artykuly|poradnik|news|wpisy|kazania)(\/|$)|\/20\d\d\/\d\d\//],
];

// Never worth reading for a business profile.
const SKIP =
  /(^|[/-])(wp-admin|wp-login|wp-json|wp-content|feed|koszyk|cart|checkout|zamowienie|moje-konto|my-account|polityka-prywatnosci|privacy-policy|regulamin|polityka-cookies|cookies|rodo|search|szukaj)([/-]|$)|\/(tag|author|autor|category|kategoria|page)\/|\.(jpe?g|png|gif|webp|svg|pdf|zip|docx?|xlsx?|mp4|mp3|xml)$/i;

const MAX = { home: 1, contact: 1, about: 2, service: 5, post: 5, other: 3 };
export const MAX_PAGES = 15;

/** Normalised comparison key: host without www, path without trailing slash. */
export function pageKey(url) {
  try {
    const u = new URL(url);
    const path = decodeURIComponent(u.pathname).replace(/\/+$/, "").toLowerCase();
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${path}${u.search}`;
  } catch {
    return null;
  }
}

/** Remove Polish diacritics so "usługi" matches "uslugi". */
const ascii = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L");

/** Page type from its URL path and title. */
export function classifyPage(url, { title = "", postType } = {}) {
  let path;
  try {
    path = ascii(decodeURIComponent(new URL(url).pathname).toLowerCase());
  } catch {
    return "other";
  }
  if (postType === "post") return "post";
  for (const [type, re] of PATTERNS) if (re.test(path)) return type;
  const t = ascii(String(title).toLowerCase());
  if (/\bkontakt|\bcontact/.test(t)) return "contact";
  if (/\bo nas\b|\bo mnie\b|\bo firmie\b|\babout\b/.test(t)) return "about";
  if (/uslug|oferta|cennik|services?\b/.test(t)) return "service";
  return "other";
}

/** Is `url` on the site (same host, ignoring www; under the site's path)? */
export function onSite(url, homeUrl) {
  try {
    const u = new URL(url);
    const h = new URL(homeUrl);
    const host = (x) => x.hostname.toLowerCase().replace(/^www\./, "");
    if (host(u) !== host(h) || u.port !== h.port) return false;
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const base = h.pathname.replace(/\/+$/, "");
    return !base || u.pathname === base || u.pathname.startsWith(`${base}/`);
  } catch {
    return false;
  }
}

/**
 * Pick the pages to read. `candidates`: [{ url, title?, postType?, date?, source }]
 * (homepage links first). Returns [{ url, type }], the homepage first.
 */
export function choosePages(homeUrl, candidates, max = MAX_PAGES) {
  const homeKey = pageKey(homeUrl);
  const chosen = [{ url: homeUrl, type: "home" }];
  const seen = new Set([homeKey]);
  const counts = { home: 1 };
  const byType = { contact: [], about: [], service: [], post: [], other: [] };

  for (const c of candidates) {
    const key = pageKey(c.url);
    if (!key || seen.has(key) || !onSite(c.url, homeUrl)) continue;
    let path;
    try {
      const u = new URL(c.url);
      if (u.search) continue; // query-string pages are filters, not content
      path = ascii(decodeURIComponent(u.pathname).toLowerCase());
    } catch {
      continue;
    }
    if (SKIP.test(path)) continue;
    seen.add(key);
    byType[classifyPage(c.url, c)].push(c);
  }
  // Newest posts first when dates are known.
  byType.post.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));

  for (const type of ["contact", "about", "service", "post", "other"]) {
    for (const c of byType[type]) {
      if ((counts[type] ?? 0) >= MAX[type] || chosen.length >= max) break;
      chosen.push({ url: c.url, type });
      counts[type] = (counts[type] ?? 0) + 1;
    }
  }
  // Room left: more service pages and posts, then other pages.
  for (const type of ["service", "post", "other", "about"]) {
    for (const c of byType[type]) {
      if (chosen.length >= max) break;
      if (chosen.some((x) => x.url === c.url)) continue;
      chosen.push({ url: c.url, type });
    }
  }
  return chosen;
}
