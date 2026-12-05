import { kernel } from "../lib/bridge";

export const KDE_SETTINGS_PATH = "/home/cosmos/.config/kde/kde-settings.json";

export interface KdeTheme {
  id: string;
  label: string;
  /** RGB triplet used for translucent panels. */
  panelRgb: string;
  window: string;
  text: string;
  muted: string;
}

/** Breeze colour schemes (values from KDE/breeze: BreezeDark/Light/Classic). */
export const KDE_THEMES: KdeTheme[] = [
  { id: "breeze-dark", label: "Breeze Dark", panelRgb: "20,22,24", window: "#141618", text: "#eff0f1", muted: "rgba(239,240,241,.6)" },
  { id: "monochrome", label: "Monochrome", panelRgb: "0,0,0", window: "#0a0a0a", text: "#f2f2f2", muted: "rgba(255,255,255,.55)" },
  { id: "pond", label: "Pond", panelRgb: "10,14,24", window: "#0b1220", text: "#eef2ff", muted: "rgba(238,242,255,.55)" },
  { id: "paper", label: "Paper", panelRgb: "24,22,18", window: "#171512", text: "#f5efe4", muted: "rgba(245,239,228,.55)" },
];

export const KDE_WALLPAPERS = [
  { id: "banana", label: "Banana (KDE Linux)" },
  { id: "mountains", label: "Mountains at dusk" },
  { id: "aurora", label: "Aurora" },
  { id: "solid", label: "Solid black" },
  { id: "custom", label: "Custom URL" },
] as const;

export const KDE_ACCENTS = ["#3daee9", "#e8e8e8", "#f0c27a", "#7fe3c0", "#ff8668", "#b49aff"];

export type KdePanelPosition = "bottom" | "top" | "left" | "right";

export interface KdeSettings {
  theme: string;
  accent: string;
  wallpaper: string;
  customWallpaper: string;
  glassOpacity: number;
  blur: number;
  windowRadius: number;
  fontScale: number;
  panelPosition: KdePanelPosition;
  panelHeight: number;
  clock24: boolean;
  showClock: boolean;
  showTray: boolean;
  showTasks: boolean;
  launcherColumns: number;
  animations: boolean;
}

export const DEFAULT_KDE_SETTINGS: KdeSettings = {
  theme: "breeze-dark",
  accent: "#3daee9",
  wallpaper: "banana",
  customWallpaper: "",
  glassOpacity: 0.45,
  blur: 12,
  windowRadius: 12,
  fontScale: 1,
  panelPosition: "bottom",
  panelHeight: 44,
  clock24: false,
  showClock: true,
  showTray: true,
  showTasks: true,
  launcherColumns: 4,
  animations: true,
};

export function themeById(id: string): KdeTheme {
  return KDE_THEMES.find((theme) => theme.id === id) ?? KDE_THEMES[0]!;
}

/** Merge a partial (possibly malformed) stored object over the defaults. */
export function mergeKdeSettings(raw: unknown): KdeSettings {
  const base = { ...DEFAULT_KDE_SETTINGS };
  if (!raw || typeof raw !== "object") return base;
  const obj = raw as Record<string, unknown>;
  const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
    const n = typeof value === "number" ? value : Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const panelPosition = (["bottom", "top", "left", "right"] as const).includes(
    obj.panelPosition as KdePanelPosition,
  )
    ? (obj.panelPosition as KdePanelPosition)
    : base.panelPosition;
  return {
    theme:
      typeof obj.theme === "string" && KDE_THEMES.some((t) => t.id === obj.theme)
        ? obj.theme
        : base.theme,
    accent:
      typeof obj.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(obj.accent)
        ? obj.accent
        : base.accent,
    wallpaper:
      typeof obj.wallpaper === "string" &&
      KDE_WALLPAPERS.some((w) => w.id === obj.wallpaper)
        ? obj.wallpaper
        : base.wallpaper,
    customWallpaper: typeof obj.customWallpaper === "string" ? obj.customWallpaper : "",
    glassOpacity: clamp(obj.glassOpacity, 0.08, 0.85, base.glassOpacity),
    blur: clamp(obj.blur, 0, 32, base.blur),
    windowRadius: clamp(obj.windowRadius, 4, 28, base.windowRadius),
    fontScale: clamp(obj.fontScale, 0.85, 1.25, base.fontScale),
    panelPosition,
    panelHeight: clamp(obj.panelHeight, 36, 64, base.panelHeight),
    clock24: typeof obj.clock24 === "boolean" ? obj.clock24 : base.clock24,
    showClock: typeof obj.showClock === "boolean" ? obj.showClock : base.showClock,
    showTray: typeof obj.showTray === "boolean" ? obj.showTray : base.showTray,
    showTasks: typeof obj.showTasks === "boolean" ? obj.showTasks : base.showTasks,
    launcherColumns: Math.round(clamp(obj.launcherColumns, 2, 6, base.launcherColumns)),
    animations: typeof obj.animations === "boolean" ? obj.animations : base.animations,
  };
}

export async function loadKdeSettings(): Promise<KdeSettings> {
  try {
    return mergeKdeSettings(JSON.parse(await kernel.read(KDE_SETTINGS_PATH)));
  } catch {
    return { ...DEFAULT_KDE_SETTINGS };
  }
}

export async function saveKdeSettings(settings: KdeSettings): Promise<void> {
  try {
    await kernel.mkdir("/home/cosmos/.config/kde");
    await kernel.writeAtomic(KDE_SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
  } catch {
    // read-only home should not break the desktop
  }
}
