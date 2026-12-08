// "Nowa wersja wtyczki" notice: when the app tells the customer to update.
import { describe, expect, it } from "vitest";
import { pluginUpdateState } from "@/lib/plugin/releases.js";

const now = new Date("2026-12-10T12:00:00Z");
const site = (pluginVersion, connectionStatus = "connected") => ({
  pluginVersion,
  connectionStatus,
});
const release = (version, daysAgo) => ({
  version,
  releasedAt: new Date(now.getTime() - daysAgo * 86_400_000),
});

describe("pluginUpdateState", () => {
  it("is quiet when the plugin is current or newer", () => {
    expect(pluginUpdateState(site("0.1.5"), release("0.1.5", 9), now)).toBeNull();
    expect(pluginUpdateState(site("0.1.6"), release("0.1.5", 9), now)).toBeNull();
  });

  it("is quiet for sites that aren't connected or never reported a version", () => {
    expect(pluginUpdateState(site("0.1.3", "disconnected"), release("0.1.5", 9), now)).toBeNull();
    expect(pluginUpdateState(site("0.1.3", "pending"), release("0.1.5", 9), now)).toBeNull();
    expect(pluginUpdateState(site(null), release("0.1.5", 9), now)).toBeNull();
    expect(pluginUpdateState(site("0.1.3"), null, now)).toBeNull();
  });

  it("names features that need the update, at once", () => {
    expect(pluginUpdateState(site("0.1.3"), release("0.1.5", 0), now)).toEqual({
      current: "0.1.3",
      latest: "0.1.5",
      missing: ["categories"],
      autoUpdates: false,
    });
  });

  it("tells a plugin that can't update itself at once", () => {
    const s = pluginUpdateState(site("0.1.4"), release("0.1.5", 0), now);
    expect(s).toMatchObject({ missing: [], autoUpdates: false });
  });

  it("gives an auto-updating plugin two days before it mentions a release", () => {
    expect(pluginUpdateState(site("0.1.5"), release("0.1.6", 1), now)).toBeNull();
    expect(pluginUpdateState(site("0.1.5"), release("0.1.6", 3), now)).toMatchObject({
      latest: "0.1.6",
      missing: [],
      autoUpdates: true,
    });
  });

  it("shows on a stale site too (the plugin still runs)", () => {
    expect(pluginUpdateState(site("0.1.3", "stale"), release("0.1.5", 0), now)).not.toBeNull();
  });
});
