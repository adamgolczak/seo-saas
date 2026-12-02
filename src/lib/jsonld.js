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
