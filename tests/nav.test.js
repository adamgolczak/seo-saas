import { describe, expect, it } from "vitest";
import { NAV_GROUPS, currentSite } from "@/components/shell/nav.js";

const sites = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("currentSite (F11)", () => {
  it("prefers the site in the URL", () => {
    expect(currentSite(sites, "c", "b").id).toBe("c");
  });
  it("keeps the last site on pages outside a site", () => {
    expect(currentSite(sites, undefined, "b").id).toBe("b");
  });
  it("falls back to the first site when the last one isn't the user's", () => {
    expect(currentSite(sites, undefined, "gone").id).toBe("a");
    expect(currentSite(sites, undefined, null).id).toBe("a");
  });
  it("is null without sites", () => {
    expect(currentSite([], "a", "b")).toBeNull();
  });
});

describe("nav groups (D147)", () => {
  it("puts the SEO data screens in one folded group", () => {
    const folded = NAV_GROUPS.filter((g) => g.folded);
    expect(folded.map((g) => g.key)).toEqual(["specialists"]);
    expect(folded[0].items.map((i) => i.key)).toEqual(["keywords", "topics"]);
  });
  it("keeps the log with the content pages", () => {
    const content = NAV_GROUPS.find((g) => g.key === "content");
    expect(content.items.map((i) => i.key)).toContain("activity");
  });
});
