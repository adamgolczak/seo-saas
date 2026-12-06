// Helpers for writer tests: an article that passes lintArticle, and a fake
// Anthropic SDK that answers direct calls and Message Batches.
export const GOV = "https://www.gov.pl/web/przeglady";

const META =
  "Przegląd pieca gazowego trzeba zrobić raz w roku. Sprawdź, co obejmuje, ile trwa i kto może go wykonać, zanim zaczniesz sezon grzewczy.";

/** A content-writer reply for "przegląd pieca" that passes the lint gate. */
export function goodArticle(over = {}) {
  const body = [
    "**W skrócie:**",
    "",
    "- Przegląd pieca robi się raz w roku.",
    "- Trwa zwykle godzinę.",
    "- Wykonuje go serwisant z uprawnieniami.",
    "",
    `Przegląd pieca gazowego to obowiązek właściciela domu. Prawo wymaga go [raz w roku](${GOV}), a dobrze zrobiony chroni przed awarią zimą.`,
    "",
    "## Jak często robić przegląd pieca?",
    "",
    "Przegląd pieca robi się co najmniej raz w roku. Najlepiej przed sezonem grzewczym.",
    "",
    "## Ile trwa przegląd pieca?",
    "",
    "Zwykle około godziny. Dłużej trwa tylko wtedy, gdy serwisant znajdzie usterkę.",
    "",
    "## Kto może wykonać przegląd?",
    "",
    "Serwisant z uprawnieniami gazowymi. Warto poprosić go o protokół z wizyty.",
    "",
    "## Co sprawdza serwisant",
    "",
    "Szczelność instalacji, palnik, wymiennik i odprowadzenie spalin.",
    "",
    "## Podsumowanie",
    "",
    "Regularny przegląd to spokój na całą zimę.",
  ].join("\n");
  return {
    status: "ok",
    job_id: "x",
    title: "Przegląd pieca: kiedy i jak go zrobić?",
    slug: "przeglad-pieca-kiedy",
    meta_title: "Przegląd pieca: kiedy go zrobić?",
    meta_description: META,
    excerpt: "Kiedy zrobić przegląd pieca i co obejmuje.",
    author_wp_user_id: null,
    author_reason: "Domyślny autor.",
    category: "Porady",
    tags: ["piec", "przegląd"],
    body_markdown: body,
    image: { pixabay_query: "gas boiler", alt_text: "Piec gazowy" },
    faq: [
      {
        question: "Jak często robić przegląd pieca?",
        answer:
          "Przegląd pieca robi się co najmniej raz w roku. Najlepiej przed sezonem grzewczym.",
      },
      {
        question: "Ile trwa przegląd pieca?",
        answer: "Zwykle około godziny. Dłużej trwa tylko wtedy, gdy serwisant znajdzie usterkę.",
      },
      {
        question: "Kto może wykonać przegląd?",
        answer: "Serwisant z uprawnieniami gazowymi. Warto poprosić go o protokół z wizyty.",
      },
    ],
    sources_cited: [GOV],
    internal_links: [],
    fan_out_covered: [],
    fan_out_dropped: [],
    experience_mode: "research-only",
    verse_refs: [],
    tk_flags: [],
    requires_manual_approval: false,
    word_count: 120,
    revision_note: null,
    quality_score: "22/22",
    self_review: [],
    ...over,
  };
}

/** Lint context matching goodArticle(). */
export const lintCtx = (over = {}) => ({
  brief: {},
  job: { primary_keyword: "przegląd pieca" },
  research: { sources: [{ id: "s1", url: GOV }] },
  internalLinkTargets: [],
  ...over,
});

const message = (params, out, n) => ({
  id: `msg_${n}`,
  type: "message",
  role: "assistant",
  model: params.model,
  stop_reason: "end_turn",
  usage: { input_tokens: 15_000, output_tokens: 8_000 },
  content: [{ type: "text", text: typeof out === "string" ? out : JSON.stringify(out) }],
});

/**
 * Fake SDK. `reply(params, callNo)` returns the model's object (or raw
 * text). Batches stay `in_progress` until `endAll(resultFor?)`;
 * `resultFor(request)` can return a non-success result (expired, errored).
 */
export function fakeAnthropic(reply) {
  const sent = [];
  const batches = new Map();
  let n = 0;
  const sdk = {
    messages: {
      stream: (params) => {
        sent.push({ via: "stream", params });
        const out = reply(params, sent.length);
        return { finalMessage: async () => message(params, out, sent.length) };
      },
      batches: {
        create: async ({ requests }) => {
          n += 1;
          const id = `msgbatch_${n}`;
          batches.set(id, { requests, status: "in_progress", resultFor: null });
          for (const r of requests)
            sent.push({ via: "batch", customId: r.custom_id, params: r.params });
          return { id, processing_status: "in_progress" };
        },
        retrieve: async (id) => ({
          id,
          processing_status: batches.get(id).status,
          ended_at: batches.get(id).status === "ended" ? new Date().toISOString() : null,
        }),
        results: async (id) => {
          const b = batches.get(id);
          return (async function* () {
            for (const r of b.requests) {
              const custom = b.resultFor?.(r);
              if (custom) {
                yield { custom_id: r.custom_id, result: custom };
                continue;
              }
              const callNo = sent.findIndex((s) => s.customId === r.custom_id) + 1;
              yield {
                custom_id: r.custom_id,
                result: {
                  type: "succeeded",
                  message: message(r.params, reply(r.params, callNo), callNo),
                },
              };
            }
          })();
        },
      },
    },
  };
  const endAll = (resultFor = null) => {
    for (const b of batches.values()) {
      if (b.status === "ended") continue;
      b.status = "ended";
      b.resultFor = resultFor;
    }
  };
  return { sdk, sent, endAll };
}

/** A Pixabay search hit; `n` makes the ID and URLs unique. */
export const pixabayHit = (n, over = {}) => ({
  id: 1000 + n,
  pageURL: `https://pixabay.com/photos/boiler-${1000 + n}/`,
  type: "photo",
  tags: "boiler, heating",
  previewURL: `https://cdn.pixabay.com/photo/p${n}_150.jpg`,
  webformatURL: `https://pixabay.com/get/w${n}_640.jpg`,
  largeImageURL: `https://pixabay.com/get/l${n}_1280.jpg`,
  imageWidth: 4000,
  imageHeight: 2667,
  user: "someone",
  ...over,
});

/**
 * Fake fetch for Pixabay. `hitsFor(q, lang)` returns the hits of a search;
 * downloads answer with a small real JPEG. `calls` lists every URL.
 */
export async function fakePixabay(hitsFor = () => [pixabayHit(1)], { failSearch = null } = {}) {
  const sharp = (await import("sharp")).default;
  const jpeg = await sharp({
    create: { width: 1400, height: 900, channels: 3, background: { r: 40, g: 120, b: 100 } },
  })
    .jpeg()
    .toBuffer();
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname === "/api/") {
      if (failSearch) return new Response(failSearch.text, { status: failSearch.status });
      const hits = hitsFor(u.searchParams.get("q"), u.searchParams.get("lang"));
      return Response.json({ total: hits.length, totalHits: hits.length, hits });
    }
    return new Response(jpeg, { headers: { "content-type": "image/jpeg" } });
  };
  return { fetchImpl, calls, searches: () => calls.filter((c) => c.includes("/api/")) };
}
