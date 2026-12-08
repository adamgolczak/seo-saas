// Taxonomy guard for AI versions (D141): category and tags.
import { describe, expect, it } from "vitest";
import { chooseTerms, siteTermsInput } from "@/lib/articles/terms.js";

const cat = (id, name, slug, postCount = 0) => ({
  taxonomy: "category",
  id,
  name,
  slug,
  postCount,
});
const tag = (id, name, postCount = 0) => ({
  taxonomy: "post_tag",
  id,
  name,
  slug: name,
  postCount,
});
const SITE = [
  cat(1, "Bez kategorii", "bez-kategorii", 50),
  cat(5, "Porady", "porady", 12),
  cat(7, "Instalacje gazowe", "instalacje-gazowe", 4),
  tag(20, "piec", 6),
  tag(21, "Poznań", 3),
];

describe("site_terms input", () => {
  it("lists categories without 'uncategorized' and tags by use", () => {
    expect(siteTermsInput(SITE)).toEqual({
      categories: [
        { name: "Porady", posts: 12 },
        { name: "Instalacje gazowe", posts: 4 },
      ],
      tags: [
        { name: "piec", posts: 6 },
        { name: "Poznań", posts: 3 },
      ],
    });
  });
});

describe("category", () => {
  it("matches an existing category ignoring case and Polish letters", () => {
    const out = chooseTerms({ reply: { category: "instalacje GAZOWE" }, siteTerms: SITE });
    expect(out).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
  });

  it("allows a new category for a cluster with enough planned articles", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 3,
    });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: "Pompy ciepła" });
  });

  it("falls back to the default category for a small cluster", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 2,
      defaultCategory: "porady",
    });
    expect(out).toMatchObject({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("without a default, falls back to the most used real category", () => {
    const out = chooseTerms({ reply: { category: "Pompy ciepła" }, siteTerms: SITE });
    expect(out).toMatchObject({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("keeps the new name on a site with no real category yet", () => {
    const out = chooseTerms({
      reply: { category: "Porady" },
      siteTerms: [cat(1, "Uncategorized", "uncategorized")],
    });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: "Porady" });
  });

  it("reuses the category an earlier article of the cluster got", () => {
    const others = [{ clusterId: "c1", categoryWpTermId: null, newCategoryName: "Pompy ciepła" }];
    const out = chooseTerms({
      reply: { category: "Pompy ciepła i rekuperacja" },
      siteTerms: SITE,
      others,
      clusterId: "c1",
      clusterSize: 5,
    });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: "Pompy ciepła" });
  });

  it("an existing category the writer chose beats the cluster's earlier one", () => {
    const others = [{ clusterId: "c1", categoryWpTermId: 7, newCategoryName: null }];
    const out = chooseTerms({
      reply: { category: "Porady" },
      siteTerms: SITE,
      others,
      clusterId: "c1",
    });
    expect(out).toMatchObject({ categoryWpTermId: 5 });
  });

  it("takes the spelling of a new category another article already proposed", () => {
    const others = [{ clusterId: "c9", newCategoryName: "Pompy Ciepła" }];
    const out = chooseTerms({ reply: { category: "pompy ciepla" }, siteTerms: SITE, others });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: "Pompy Ciepła" });
  });

  it("keeps the base version's new category (customer values win)", () => {
    const out = chooseTerms({
      reply: { category: "Moja kategoria" },
      siteTerms: SITE,
      keep: { category: "Moja kategoria" },
    });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: "Moja kategoria" });
  });
});

describe("tags", () => {
  it("maps existing tags and caps new ones at two", () => {
    const out = chooseTerms({
      reply: { tags: ["Piec", "poznan", "awaria", "kocioł", "serwis", "awaria"] },
      siteTerms: SITE,
    });
    expect(out.tagWpTermIds).toEqual([20, 21]);
    expect(out.newTagNames).toEqual(["awaria", "kocioł"]);
  });

  it("reused and kept new tags don't count against the cap", () => {
    const out = chooseTerms({
      reply: { tags: ["moja", "kocioł", "awaria", "serwis", "gaz"] },
      siteTerms: SITE,
      others: [{ newTagNames: ["Kocioł"] }],
      keep: { tags: ["moja"] },
    });
    expect(out.newTagNames).toEqual(["moja", "Kocioł", "awaria", "serwis"]);
  });
});

// D142: the customer's categories ("Kategorie" screen) and the
// "Tylko moje kategorie" switch.
describe("customer categories (D142)", () => {
  const withDesc = [
    { ...cat(5, "Porady", "porady", 12), description: "Praktyczne porady." },
    cat(7, "Instalacje gazowe", "instalacje-gazowe", 4),
  ];

  it("site_terms carries descriptions and the strict flag", () => {
    expect(siteTermsInput(withDesc, { onlyExisting: true })).toEqual({
      categories: [
        { name: "Porady", posts: 12, description: "Praktyczne porady." },
        { name: "Instalacje gazowe", posts: 4 },
      ],
      tags: [],
      only_existing_categories: true,
    });
  });

  it("strict: a new category for a big cluster is not kept; the default category is used", () => {
    const base = {
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 5,
    };
    expect(chooseTerms(base)).toMatchObject({ newCategoryName: "Pompy ciepła" });
    expect(chooseTerms({ ...base, strict: true, defaultCategory: "Instalacje gazowe" })).toEqual(
      expect.objectContaining({ categoryWpTermId: 7, newCategoryName: null }),
    );
  });

  it("strict: falls back to the cluster's earlier existing category first", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 5,
      strict: true,
      defaultCategory: "Porady",
      others: [{ clusterId: "c1", categoryWpTermId: 7, newCategoryName: null, newTagNames: [] }],
    });
    expect(out).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
  });

  it("strict: a cluster mate's or another article's new name is not reused", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 5,
      strict: true,
      others: [
        {
          clusterId: "c1",
          categoryWpTermId: null,
          newCategoryName: "Pompy ciepła",
          newTagNames: [],
        },
      ],
    });
    // No default in the profile: the most used real category.
    expect(out).toMatchObject({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("strict: a default category from the profile that doesn't exist isn't created", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      strict: true,
      defaultCategory: "Blog",
    });
    expect(out).toMatchObject({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("strict: no categories at all → none, never a new one", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: [cat(1, "Bez kategorii", "bez-kategorii", 3)],
      strict: true,
    });
    expect(out).toMatchObject({ categoryWpTermId: null, newCategoryName: null });
  });

  it("strict still lets an existing category through and keeps the customer's own new name", () => {
    expect(
      chooseTerms({ reply: { category: "porady" }, siteTerms: SITE, strict: true }),
    ).toMatchObject({ categoryWpTermId: 5 });
    expect(
      chooseTerms({
        reply: { category: "Moja kategoria" },
        siteTerms: SITE,
        strict: true,
        keep: { category: "Moja kategoria" },
      }),
    ).toMatchObject({ categoryWpTermId: null, newCategoryName: "Moja kategoria" });
  });

  it("a category the customer deleted is never proposed again", () => {
    const out = chooseTerms({
      reply: { category: "Pompy ciepła" },
      siteTerms: SITE,
      clusterId: "c1",
      clusterSize: 5,
      removedCategories: ["Pompy Ciepła"],
    });
    expect(out).toMatchObject({ categoryWpTermId: 5, newCategoryName: null });
  });

  it("a category the customer renamed is matched by its new name", () => {
    const renamed = SITE.map((t) => (t.id === 7 ? { ...t, name: "Gaz ziemny" } : t));
    expect(chooseTerms({ reply: { category: "Gaz ziemny" }, siteTerms: renamed })).toMatchObject({
      categoryWpTermId: 7,
      newCategoryName: null,
    });
    // A cluster mate keeps pointing at the term ID, whatever its name now.
    expect(
      chooseTerms({
        reply: { category: "Instalacje gazowe" },
        siteTerms: renamed,
        clusterId: "c1",
        clusterSize: 1,
        others: [{ clusterId: "c1", categoryWpTermId: 7, newCategoryName: null, newTagNames: [] }],
      }),
    ).toMatchObject({ categoryWpTermId: 7, newCategoryName: null });
  });
});
