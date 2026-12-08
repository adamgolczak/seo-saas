// "Dlaczego ten temat" rules (ux-plan §3.5): result tags, profile match,
// reasons shown only when the data says so, pages to link to.
import { describe, expect, it } from "vitest";
import {
  profileTopic,
  relatedPages,
  serpType,
  shortTitle,
  topicReasons,
} from "@/lib/planning/topic.js";

const r = (url, domain) => ({ url, domain: domain ?? new URL(url).hostname });

describe("serpType", () => {
  it("tags forums, portals and blogs by rule, nothing else", () => {
    expect(serpType(r("https://forum.muratordom.pl/t/1"))).toBe("forum");
    expect(serpType(r("https://www.elektroda.pl/rtvforum/topic1.html"))).toBe("forum");
    expect(serpType(r("https://example.pl/wątek/12"))).toBe("forum");
    expect(serpType(r("https://pl.quora.com/x"))).toBe("forum");
    expect(serpType(r("https://www.reddit.com/r/Polska/x"))).toBe("forum");
    expect(serpType(r("https://www.onet.pl/a"))).toBe("portal");
    expect(serpType(r("https://zdrowie.wp.pl/a"))).toBe("portal");
    expect(serpType(r("https://pl.wikipedia.org/wiki/Piec"))).toBe("portal");
    expect(serpType(r("https://notwp.pl/a"))).toBeNull();
    expect(serpType(r("https://mojblog.pl/a"))).toBe("blog");
    expect(serpType(r("https://hydraulik.pl/blog/piec"))).toBe("blog");
    expect(serpType(r("https://hydraulik.pl/oferta"))).toBeNull();
    expect(serpType({ url: "not a url", domain: "forum.x.pl" })).toBe("forum");
  });
});

describe("profileTopic", () => {
  const inScope = ["piece gazowe", "serwis pieców", "pompy ciepła i ich koszty"];
  it("prefers the seed, then a stem match", () => {
    expect(profileTopic(inScope, { seed: "Serwis pieców", words: [] })).toBe("serwis pieców");
    expect(profileTopic(inScope, { seed: null, words: ["przegląd pieca gazowego"] })).toBe(
      "piece gazowe",
    );
    expect(profileTopic(inScope, { seed: null, words: ["koszty pompy ciepła"] })).toBe(
      "pompy ciepła i ich koszty",
    );
    expect(profileTopic(inScope, { seed: null, words: ["ogród zimowy"] })).toBeNull();
    expect(
      profileTopic(["montaż pompy ciepła krok po kroku"], {
        seed: null,
        words: ["montaż pompy ciepła"],
      }),
    ).toBe("montaż pompy ciepła krok po kroku");
    // Two shared words of a five-word entry is not enough.
    expect(
      profileTopic(["jak wybrać pompę ciepła do domu"], {
        seed: null,
        words: ["pompa ciepła czy gaz"],
      }),
    ).toBeNull();
    expect(profileTopic([], { seed: "piec", words: ["piec"] })).toBeNull();
  });
});

describe("topicReasons", () => {
  it("doesn't call a phrase easy when difficulty is 0 (no estimate)", () => {
    expect(topicReasons({ kd: 0 }).map((x) => x.code)).not.toContain("easy");
  });

  const top = (types) =>
    types.map((t, i) =>
      r(
        t === "forum"
          ? `https://forum${i}.pl/a`
          : t === "portal"
            ? `https://x${i}.onet.pl/a`
            : t === "blog"
              ? `https://blog${i}.pl/a`
              : `https://firma${i}.pl/a`,
      ),
    );

  it("lists only true reasons, in order", () => {
    const out = topicReasons({
      kd: 8,
      volume: 590,
      groupVolume: 1390,
      top: top(["forum", "blog", "forum", "portal", "blog", "x", "x", "forum", "x", "x"]),
      profile: "piece gazowe",
      checked: true,
      links: ["Serwis pieców"],
    });
    expect(out.map((x) => x.code)).toEqual([
      "easy",
      "serp_small",
      "demand_group",
      "profile",
      "no_clash",
    ]);
    expect(out[1]).toMatchObject({ portals: 1 });
    expect(out[2]).toMatchObject({ volume: 590, group: 1390 });
  });

  it("says nothing it can't back with data", () => {
    expect(
      topicReasons({
        kd: 45,
        volume: null,
        groupVolume: null,
        top: top(["portal", "portal", "portal", "forum", "blog", "x"]),
        profile: null,
        checked: false,
        links: [],
      }),
    ).toEqual([]);
    expect(topicReasons({ kd: null, volume: 0, top: [] })).toEqual([]);
    expect(topicReasons({ volume: 40, groupVolume: 40 })).toEqual([{ code: "demand", volume: 40 }]);
    expect(topicReasons({ links: ["Kontakt"] })).toEqual([{ code: "links", pages: ["Kontakt"] }]);
  });
});

describe("relatedPages", () => {
  const pages = [
    { url: "https://f.pl/o-nas", title: "O nas" },
    { url: "https://f.pl/przeglad-pieca", title: "Przegląd pieca gazowego w Poznaniu" },
    { url: "https://f.pl/kontakt/", title: "Kontakt • Firma F" },
    { url: "https://f.pl/bez-tytulu", title: null },
  ];
  it("puts money pages first, then pages on the topic", () => {
    expect(
      relatedPages(pages, { moneyPages: ["https://f.pl/kontakt"], words: ["przegląd pieca"] }),
    ).toEqual([
      { url: "https://f.pl/kontakt/", title: "Kontakt" },
      { url: "https://f.pl/przeglad-pieca", title: "Przegląd pieca gazowego w Poznaniu" },
    ]);
    expect(relatedPages(pages, { moneyPages: [], words: ["ogród"] })).toEqual([]);
  });
});

describe("shortTitle", () => {
  it("drops the site name after a separator", () => {
    expect(shortTitle("Kontakt • Kościół LifeHouse Poznań")).toBe("Kontakt");
    expect(shortTitle("Usługi - Firma Testowa")).toBe("Usługi");
    expect(shortTitle("Pompa ciepła-powietrze")).toBe("Pompa ciepła-powietrze");
  });
});
