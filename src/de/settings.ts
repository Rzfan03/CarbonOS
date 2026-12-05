import { kernel } from "../lib/bridge";

export const PLUTO_SETTINGS_PATH = "/home/cosmos/.config/pluto/settings.json";

export interface PlutoTheme {
  id: string;
  label: string;
  /** RGB triplet used for translucent panels. */
  panelRgb: string;
  window: string;
  text: string;
  muted: string;
}

export const PLUTO_THEMES: PlutoTheme[] = [
  { id: "monochrome", label: "Monochrome", panelRgb: "0,0,0", window: "#0a0a0a", text: "#f2f2f2", muted: "rgba(255,255,255,.55)" },
  { id: "pond", label: "Pond", panelRgb: "10,14,24", window: "#0b0e16", text: "#eef2ff", muted: "rgba(255,255,255,.55)" },
  { id: "midnight", label: "Midnight", panelRgb: "4,6,18", window: "#070912", text: "#dbe7ff", muted: "rgba(219,231,255,.55)" },
  { id: "paper", label: "Paper", panelRgb: "24,22,18", window: "#171512", text: "#f5efe4", muted: "rgba(245,239,228,.55)" },
];

export const PLUTO_WALLPAPERS = [
  { id: "vortex", label: "Vortex (default)" },
  { id: "mountains", label: "Mountains at dusk" },
  { id: "aurora", label: "Aurora" },
  { id: "solid", label: "Solid black" },
  { id: "custom", label: "Custom URL" },
] as const;

export const PLUTO_ACCENTS = ["#e8e8e8", "#f0c27a", "#7fe3c0", "#8ab4ff", "#ff8668", "#b49aff"];

export interface PlutoSettings {
  theme: string;
  accent: string;
  wallpaper: string;
  customWallpaper: string;
  glassOpacity: number;
  blur: number;
  windowRadius: number;
  fontScale: number;
  railSide: "left" | "bottom";
  barStyle: "main" | "dot";
  clock24: boolean;
  showClock: boolean;
  showSession: boolean;
  showSearch: boolean;
  showStatus: boolean;
  launcherColumns: number;
  animations: boolean;
}

export const DEFAULT_PLUTO_SETTINGS: PlutoSettings = {
  theme: "monochrome",
  accent: "#e8e8e8",
  wallpaper: "vortex",
  customWallpaper: "",
  glassOpacity: 0.38,
  blur: 12,
  windowRadius: 12,
  fontScale: 1,
  railSide: "left",
  barStyle: "main",
  clock24: false,
  showClock: true,
  showSession: true,
  showSearch: true,
  showStatus: true,
  launcherColumns: 3,
  animations: true,
};

export function themeById(id: string): PlutoTheme {
  return PLUTO_THEMES.find((theme) => theme.id === id) ?? PLUTO_THEMES[0]!;
}

/** Merge a partial (possibly malformed) stored object over the defaults. */
export function mergePlutoSettings(raw: unknown): PlutoSettings {
  const base = { ...DEFAULT_PLUTO_SETTINGS };
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  const theme = typeof obj.theme === "string" && PLUTO_THEMES.some((t) => t.id === obj.theme) ? obj.theme : base.theme;
  const wallpaper =
    typeof obj.wallpaper === "string" && PLUTO_WALLPAPERS.some((w) => w.id === obj.wallpaper)
      ? obj.wallpaper
      : base.wallpaper;
  const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    theme,
    accent: typeof obj.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(obj.accent) ? obj.accent : base.accent,
    wallpaper,
    customWallpaper: typeof obj.customWallpaper === "string" ? obj.customWallpaper : "",
    glassOpacity: clamp(obj.glassOpacity, 0.08, 0.85, base.glassOpacity),
    blur: clamp(obj.blur, 0, 32, base.blur),
    windowRadius: clamp(obj.windowRadius, 4, 28, base.windowRadius),
    fontScale: clamp(obj.fontScale, 0.85, 1.25, base.fontScale),
    railSide: obj.railSide === "bottom" ? "bottom" : "left",
    barStyle: obj.barStyle === "dot" ? "dot" : "main",
    clock24: typeof obj.clock24 === "boolean" ? obj.clock24 : base.clock24,
    showClock: typeof obj.showClock === "boolean" ? obj.showClock : base.showClock,
    showSession: typeof obj.showSession === "boolean" ? obj.showSession : base.showSession,
    showSearch: typeof obj.showSearch === "boolean" ? obj.showSearch : base.showSearch,
    showStatus: typeof obj.showStatus === "boolean" ? obj.showStatus : base.showStatus,
    launcherColumns: Math.round(clamp(obj.launcherColumns, 2, 5, base.launcherColumns)),
    animations: typeof obj.animations === "boolean" ? obj.animations : base.animations,
  };
}

export async function loadPlutoSettings(): Promise<PlutoSettings> {
  try {
    return mergePlutoSettings(JSON.parse(await kernel.read(PLUTO_SETTINGS_PATH)));
  } catch {
    return { ...DEFAULT_PLUTO_SETTINGS };
  }
}

export async function savePlutoSettings(settings: PlutoSettings): Promise<void> {
  try {
    await kernel.mkdir("/home/cosmos/.config/pluto");
    await kernel.writeAtomic(PLUTO_SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
  } catch {
    // read-only home should not break the desktop
  }
}
