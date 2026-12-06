// Structured data for a post (PLAN "Schema markup", D4). The app builds the
// content; the plugin only places it (docs/wordpress-api-notes.md):
// - Yoast: `faq` becomes Question nodes + WebPage @type [WebPage, FAQPage]
//   (Yoast's own FAQ block pattern); `author` is merged into the Person node
//   the Article's author points to;
// - Rank Math: `faq` is appended to $data['faqs'] (Rank Math merges it into
//   WebPage); `author` is merged into its author Person;
// - neither active: `standalone` is printed as its own JSON-LD block.
// Values the app can't know before WordPress saves the post are tokens the
// plugin fills at render time (exact string match on a whole value or a
// prefix): {{permalink}}, {{home_url}}, {{site_name}}, {{date_published}},
// {{date_modified}}, {{featured_image_url}}, {{author_url}}.

export const TOKENS = [
  "{{permalink}}",
  "{{home_url}}",
  "{{site_name}}",
  "{{date_published}}",
  "{{date_modified}}",
  "{{featured_image_url}}",
  "{{author_url}}",
];

const clean = (obj) =>
  Object.fromEntries(
    Object.entries(obj).filter(
      ([, v]) => v !== undefined && v !== null && v !== "" && !(Array.isArray(v) && !v.length),
    ),
  );

/** FAQPage node from [{ question, answer }] (answer is plain text or simple HTML). */
export function faqNode(faq) {
  if (!Array.isArray(faq) || !faq.length) return null;
  return {
    "@type": "FAQPage",
    "@id": "{{permalink}}#faq",
    mainEntity: faq.map((f, i) => ({
      "@type": "Question",
      "@id": `{{permalink}}#faq-${i + 1}`,
      name: f.question,
      acceptedAnswer: { "@type": "Answer", text: f.answer },
    })),
  };
}

/** Extra author details (E-E-A-T) merged into the SEO plugin's Person node. */
export function authorDetails(author) {
  if (!author) return null;
  const d = clean({
    jobTitle: author.jobTitle,
    knowsAbout: author.knowsAbout,
    description: author.description,
    sameAs: author.sameAs,
  });
  return Object.keys(d).length ? d : null;
}

/**
 * Everything the plugin needs for one post.
 * `post`: { title, description, language ("pl-PL"), keywords?: [] }
 * `author`: { name, jobTitle?, knowsAbout?, description?, sameAs? }
 * `faq`: [{ question, answer }]
 */
export function buildPostSchema({ post, author, faq }) {
  const faqPiece = faqNode(faq);
  const pieces = faqPiece ? [faqPiece] : [];
  const faqList = (faq ?? []).map((f) => ({ question: f.question, answer: f.answer }));
  const personId = "{{home_url}}#/schema/person/seoa-author";
  const person = clean({
    "@type": "Person",
    "@id": personId,
    name: author?.name,
    url: "{{author_url}}",
    ...authorDetails(author),
  });
  const article = clean({
    "@type": "Article",
    "@id": "{{permalink}}#article",
    headline: post.title,
    description: post.description,
    inLanguage: post.language ?? "pl-PL",
    keywords: post.keywords?.length ? post.keywords.join(", ") : undefined,
    datePublished: "{{date_published}}",
    dateModified: "{{date_modified}}",
    image: "{{featured_image_url}}",
    mainEntityOfPage: { "@id": "{{permalink}}" },
    author: author?.name ? { "@id": personId } : undefined,
    publisher: { "@id": "{{home_url}}#organization" },
  });
  const graph = [
    {
      "@type": "WebPage",
      "@id": "{{permalink}}",
      url: "{{permalink}}",
      name: post.title,
      inLanguage: post.language ?? "pl-PL",
      isPartOf: { "@id": "{{home_url}}#website" },
    },
    article,
    {
      "@type": "WebSite",
      "@id": "{{home_url}}#website",
      url: "{{home_url}}",
      name: "{{site_name}}",
    },
    {
      "@type": "Organization",
      "@id": "{{home_url}}#organization",
      name: "{{site_name}}",
      url: "{{home_url}}",
    },
    ...(author?.name ? [person] : []),
    ...pieces,
  ];
  return {
    faq: faqList,
    author: authorDetails(author),
    standalone: { "@context": "https://schema.org", "@graph": graph },
  };
}

/** Markdown in a FAQ answer → plain text (links keep their words). */
export function plainText(markdown) {
  return String(markdown ?? "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const LANGUAGE_TAGS = { pl: "pl-PL", en: "en-GB" };

/**
 * The schema of an article version (M5): Article + FAQPage from the
 * version's `faq`, Person from the site author (`site_authors` row: name,
 * role_text → jobTitle, expertise → knowsAbout). Built when the post is
 * pushed, so editor changes to the FAQ or author always reach the page.
 */
export function articleSchema({ version, author = null, keyword = null, language = "pl" }) {
  const faq = (Array.isArray(version.faq) ? version.faq : [])
    .map((f) => ({ question: plainText(f?.question), answer: plainText(f?.answer) }))
    .filter((f) => f.question && f.answer);
  return buildPostSchema({
    post: {
      title: version.title,
      description: version.metaDescription ?? version.excerpt ?? undefined,
      language: LANGUAGE_TAGS[language] ?? language,
      keywords: keyword ? [keyword] : [],
    },
    author: author?.name
      ? {
          name: author.name,
          jobTitle: author.roleText ?? undefined,
          knowsAbout: author.expertise?.length ? author.expertise : undefined,
        }
      : null,
    faq,
  });
}
