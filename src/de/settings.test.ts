// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PLUTO_SETTINGS,
  mergePlutoSettings,
  PLUTO_THEMES,
  themeById,
} from "./settings";

describe("Pluto settings", () => {
  it("defaults to monochrome theme over the vortex wallpaper", () => {
    expect(DEFAULT_PLUTO_SETTINGS.theme).toBe("monochrome");
    expect(DEFAULT_PLUTO_SETTINGS.wallpaper).toBe("vortex");
    expect(themeById("monochrome").id).toBe("monochrome");
    expect(PLUTO_THEMES.map((t) => t.id)).toContain("pond");
  });

  it("merges valid stored values and rejects junk", () => {
    const merged = mergePlutoSettings({
      theme: "pond",
      accent: "#f0c27a",
      wallpaper: "aurora",
      glassOpacity: 0.5,
      railSide: "bottom",
      clock24: true,
    });
    expect(merged.theme).toBe("pond");
    expect(merged.accent).toBe("#f0c27a");
    expect(merged.wallpaper).toBe("aurora");
    expect(merged.railSide).toBe("bottom");
    expect(merged.clock24).toBe(true);

    const junk = mergePlutoSettings({ theme: "nope", accent: "red", wallpaper: "nope", glassOpacity: 99, blur: -5 });
    expect(junk.theme).toBe("monochrome");
    expect(junk.accent).toBe(DEFAULT_PLUTO_SETTINGS.accent);
    expect(junk.wallpaper).toBe("vortex");
    expect(junk.glassOpacity).toBe(0.85);
    expect(junk.blur).toBe(0);
  });

  it("falls back to defaults for non-objects", () => {
    expect(mergePlutoSettings(null)).toEqual(DEFAULT_PLUTO_SETTINGS);
    expect(mergePlutoSettings("x")).toEqual(DEFAULT_PLUTO_SETTINGS);
  });
});
