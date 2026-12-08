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
