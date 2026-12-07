// Connection notice (F42): the action opens the matching screen in the
// customer's own WordPress admin, also for a site in a subfolder.
import { describe, expect, it } from "vitest";
import { wpAdminHref } from "@/lib/wp-admin.js";

describe("wpAdminHref", () => {
  it("opens the plugin list for a site that stopped checking in", () => {
    expect(wpAdminHref("https://example.pl", "stale")).toBe(
      "https://example.pl/wp-admin/plugins.php",
    );
    expect(wpAdminHref("https://example.pl/", "stale")).toBe(
      "https://example.pl/wp-admin/plugins.php",
    );
  });

  it("opens the plugin settings for a disconnected site, keeping a subfolder", () => {
    expect(wpAdminHref("https://example.pl/blog", "disconnected")).toBe(
      "https://example.pl/blog/wp-admin/options-general.php?page=seo-articles",
    );
  });

  it("has no link for other states or odd addresses", () => {
    expect(wpAdminHref("https://example.pl", "pending")).toBeNull();
    expect(wpAdminHref("https://example.pl", "connected")).toBeNull();
    expect(wpAdminHref("javascript:alert(1)", "stale")).toBeNull();
    expect(wpAdminHref("", "stale")).toBeNull();
    expect(wpAdminHref("not a url", "stale")).toBeNull();
  });
});
