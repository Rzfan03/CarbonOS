// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DEFAULT_KDE_SETTINGS,
  KDE_THEMES,
  mergeKdeSettings,
  themeById,
} from "./settings";

describe("KDE settings", () => {
  it("defaults to Breeze Dark over the banana wallpaper with Breeze accent", () => {
    expect(DEFAULT_KDE_SETTINGS.theme).toBe("breeze-dark");
    expect(DEFAULT_KDE_SETTINGS.wallpaper).toBe("banana");
    expect(DEFAULT_KDE_SETTINGS.accent).toBe("#3daee9");
    expect(DEFAULT_KDE_SETTINGS.panelPosition).toBe("bottom");
    expect(themeById("breeze-dark").window).toBe("#141618");
    expect(KDE_THEMES.map((t) => t.id)).toContain("monochrome");
  });

  it("merges valid stored values and rejects junk", () => {
    const merged = mergeKdeSettings({
      theme: "pond",
      accent: "#f0c27a",
      wallpaper: "aurora",
      glassOpacity: 0.5,
      panelPosition: "top",
      panelHeight: 52,
      clock24: true,
    });
    expect(merged.theme).toBe("pond");
    expect(merged.accent).toBe("#f0c27a");
    expect(merged.wallpaper).toBe("aurora");
    expect(merged.panelPosition).toBe("top");
    expect(merged.panelHeight).toBe(52);
    expect(merged.clock24).toBe(true);

    const junk = mergeKdeSettings({ theme: "nope", accent: "red", wallpaper: "nope", glassOpacity: 99, blur: -5 });
    expect(junk.theme).toBe("breeze-dark");
    expect(junk.accent).toBe(DEFAULT_KDE_SETTINGS.accent);
    expect(junk.wallpaper).toBe("banana");
    expect(junk.glassOpacity).toBe(0.85);
    expect(junk.blur).toBe(0);
  });

  it("falls back to defaults for non-objects", () => {
    expect(mergeKdeSettings(null)).toEqual(DEFAULT_KDE_SETTINGS);
    expect(mergeKdeSettings("x")).toEqual(DEFAULT_KDE_SETTINGS);
  });
});
