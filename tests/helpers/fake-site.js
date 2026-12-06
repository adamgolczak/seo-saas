// A customer's public site for the crawler's guarded fetch (`request`
// option): routes are URL → { status, headers, body } or { error }.
// Unknown URLs answer 404. `calls` lists every URL asked for.

export const POST = "https://firma.pl/przeglad-pieca/";

export const page = ({ robots, canonical = POST, head = "" } = {}) => ({
  status: 200,
  headers: { "content-type": "text/html; charset=UTF-8" },
  body: `<!doctype html><html lang="pl"><head><title>Przegląd pieca</title>
${robots ? `<meta name="robots" content="${robots}">` : ""}
${canonical ? `<link rel="canonical" href="${canonical}">` : ""}${head}
</head><body><main><h1>Przegląd pieca</h1><p>Tekst.</p></main></body></html>`,
});

export const urlset = (...urls) => ({
  status: 200,
  headers: { "content-type": "application/xml" },
  body: `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map((u) => `<url><loc>${u}</loc></url>`)
    .join("")}</urlset>`,
});

export const sitemapIndex = (...urls) => ({
  status: 200,
  headers: { "content-type": "application/xml" },
  body: `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls
    .map((u) => `<sitemap><loc>${u}</loc></sitemap>`)
    .join("")}</sitemapindex>`,
});

export const redirect = (location, status = 301) => ({ status, headers: { location }, body: "" });

/** WordPress core sitemaps with the post on the second post page. */
export function coreSite(over = {}) {
  return {
    [POST]: page(),
    "https://firma.pl/robots.txt": {
      status: 200,
      headers: { "content-type": "text/plain" },
      body: "User-agent: *\nDisallow: /wp-admin/\n\nSitemap: https://firma.pl/wp-sitemap.xml\n",
    },
    "https://firma.pl/wp-sitemap.xml": sitemapIndex(
      "https://firma.pl/wp-sitemap-posts-post-1.xml",
      "https://firma.pl/wp-sitemap-posts-post-2.xml",
      "https://firma.pl/wp-sitemap-posts-page-1.xml",
      "https://firma.pl/wp-sitemap-taxonomies-category-1.xml",
      "https://firma.pl/wp-sitemap-users-1.xml",
    ),
    "https://firma.pl/wp-sitemap-posts-post-1.xml": urlset("https://firma.pl/stary-wpis/"),
    "https://firma.pl/wp-sitemap-posts-post-2.xml": urlset(
      "https://firma.pl/inny/",
      "https://firma.pl/przeglad-pieca/",
    ),
    "https://firma.pl/wp-sitemap-posts-page-1.xml": urlset("https://firma.pl/kontakt/"),
    ...over,
  };
}

export function fakeSite(routes) {
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    const r = routes[url];
    if (r?.error) throw Object.assign(new Error(r.error), { code: r.error });
    const res = r ?? { status: 404, headers: { "content-type": "text/html" }, body: "nie ma" };
    return {
      status: res.status,
      headers: res.headers ?? {},
      bytes: Buffer.from(res.body ?? ""),
      body: res.body ?? "",
    };
  };
  return { request, calls };
}
