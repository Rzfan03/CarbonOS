import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import {
  Check,
  ChevronRight,
  Clock,
  GripVertical,
  Image as ImageIcon,
  Info,
  Layers,
  LayoutGrid,
  Download,
  Package,
  PanelBottom,
  Puzzle,
  Plus,
  RotateCcw,
  Search,
  TerminalSquare,
  Type,
  Wifi,
  X,
} from "lucide-solid";
import { Atlas, latestByPackage, type RepoPackage } from "../../atlas/atlas";
import {
  DEFAULT_PLUTO_SETTINGS,
  PLUTO_ACCENTS,
  PLUTO_THEMES,
  PLUTO_WALLPAPERS,
  themeById,
  type PlutoSettings,
} from "../settings";
import type { InstalledAppInfo } from "./InstalledApp";
import vortexWallpaper from "../../assets/wallpaper-vortex.jpg";

interface SettingsProps {
  settings: PlutoSettings;
  onChange: (patch: Partial<PlutoSettings>) => void;
  installedApps?: InstalledAppInfo[];
  onPackagesChanged?: () => void;
}

type CategoryId =
  | "wallpaper"
  | "interface"
  | "fonts"
  | "bar"
  | "widgets"
  | "launcher"
  | "plugins"
  | "applications"
  | "datetime"
  | "about";

const CATEGORIES: Array<{
  id: CategoryId;
  title: string;
  sub: string;
  icon: typeof ImageIcon;
  tint: string;
}> = [
  { id: "wallpaper", title: "Wallpaper & colors", sub: "Theme, palette, dark mode", icon: ImageIcon, tint: "#b49aff" },
  { id: "interface", title: "Interface style", sub: "Blur, shadows, corners", icon: Layers, tint: "#9a8cff" },
  { id: "fonts", title: "Fonts & motion", sub: "Fonts, scale, animations", icon: Type, tint: "#c99df0" },
  { id: "bar", title: "Bar", sub: "Layout, position, appearance", icon: PanelBottom, tint: "#8ab4ff" },
  { id: "widgets", title: "Bar widgets", sub: "Add, reorder, configure", icon: LayoutGrid, tint: "#a5b8f0" },
  { id: "launcher", title: "Launcher", sub: "Style, search, apps", icon: Search, tint: "#b9c6f5" },
  { id: "plugins", title: "Plugins", sub: "Atlas packages, updates", icon: Puzzle, tint: "#8be9c5" },
  { id: "applications", title: "Applications", sub: "Defaults, installed apps", icon: Package, tint: "#7fe3c0" },
  { id: "datetime", title: "Date & time", sub: "Clock, 24-hour, locale", icon: Clock, tint: "#7fd4d4" },
  { id: "about", title: "About Pluto", sub: "Version, reset", icon: Info, tint: "#7fd4d4" },
];

type WidgetId = "clock" | "session" | "search" | "status";

const WIDGET_CATALOG: Array<{ id: WidgetId; label: string; sub: string; icon: typeof Clock }> = [
  { id: "clock", label: "Clock", sub: "Current time and date display", icon: Clock },
  { id: "session", label: "Session", sub: "User and Switch to TTY", icon: TerminalSquare },
  { id: "search", label: "Search button", sub: "Quick access to the app launcher search", icon: Search },
  { id: "status", label: "Status pill", sub: "Wi-Fi networks, reboot and power", icon: Wifi },
];

function Toggle(props: { value: boolean; onToggle: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.value}
      aria-label={props.label}
      class={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        props.value ? "bg-[var(--pluto-accent)]" : "bg-white/15"
      }`}
      onClick={() => props.onToggle(!props.value)}
    >
      <span
        class={`absolute top-0.5 grid h-5 w-5 place-items-center rounded-full bg-white shadow transition-all ${
          props.value ? "left-[22px]" : "left-0.5"
        }`}
      >
        {props.value && <Check size={12} class="text-black" stroke-width={3} />}
      </span>
    </button>
  );
}

function SectionLabel(props: { children: string }) {
  return <div class="mb-2 mt-5 text-[12px] font-medium text-white/55 first:mt-0">{props.children}</div>;
}

function Segmented(props: {
  options: Array<{ value: string; label: string }>;
  value: string;
  onSelect: (value: string) => void;
}) {
  return (
    <div class="flex rounded-full bg-white/[0.05] p-1">
      <For each={props.options}>
        {(option) => (
          <button
            type="button"
            class={`rounded-full px-4 py-1.5 text-[12.5px] transition-colors ${
              props.value === option.value
                ? "bg-white/85 font-medium text-black"
                : "text-white/65 hover:text-white"
            }`}
            onClick={() => props.onSelect(option.value)}
          >
            {option.label}
          </button>
        )}
      </For>
    </div>
  );
}

export function SettingsApp(props: SettingsProps) {
  const [category, setCategory] = createSignal<CategoryId>("wallpaper");
  const [filter, setFilter] = createSignal("");
  const [addWidgetOpen, setAddWidgetOpen] = createSignal(false);
  const [widgetQuery, setWidgetQuery] = createSignal("");
  const [expanded, setExpanded] = createSignal<WidgetId | null>(null);
  const [now, setNow] = createSignal(new Date());
  const [catalog, setCatalog] = createSignal<RepoPackage[]>([]);
  const [installedMap, setInstalledMap] = createSignal<Record<string, string>>({});
  const [pluginQuery, setPluginQuery] = createSignal("");
  const [hideInstalled, setHideInstalled] = createSignal(false);
  const [installedFirst, setInstalledFirst] = createSignal(false);
  const [pluginSort, setPluginSort] = createSignal<"name" | "kind">("name");
  const [busyIds, setBusyIds] = createSignal<string[]>([]);
  const [pluginError, setPluginError] = createSignal<string | null>(null);
  const [updateCount, setUpdateCount] = createSignal(0);
  let atlasEngine: Atlas | null = null;
  const atlas = (): Atlas => (atlasEngine ??= new Atlas(() => undefined));

  const loadPlugins = async (): Promise<void> => {
    try {
      const engine = atlas();
      const [index, db, upgrades] = await Promise.all([
        engine.index(),
        engine.installed(),
        engine.upgradable().catch(() => []),
      ]);
      setCatalog(latestByPackage(index));
      const map: Record<string, string> = {};
      for (const [id, pkg] of Object.entries(db.packages)) map[id] = pkg.version;
      setInstalledMap(map);
      setUpdateCount(upgrades.length);
      setPluginError(null);
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error));
    }
  };

  const installPlugin = async (pkg: RepoPackage): Promise<void> => {
    if (busyIds().includes(pkg.id)) return;
    setBusyIds((prev) => [...prev, pkg.id]);
    try {
      await atlas().install([pkg.id], { offline: false });
      await loadPlugins();
      props.onPackagesChanged?.();
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyIds((prev) => prev.filter((id) => id !== pkg.id));
    }
  };

  const updateAllPlugins = async (): Promise<void> => {
    try {
      await atlas().update([], { offline: false });
      await loadPlugins();
      props.onPackagesChanged?.();
    } catch (error) {
      setPluginError(error instanceof Error ? error.message : String(error));
    }
  };

  onMount(() => {
    void loadPlugins();
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(timer));
  });

  const s = () => props.settings;
  const set = (patch: Partial<PlutoSettings>): void => props.onChange(patch);

  const visibleCategories = () =>
    CATEGORIES.filter(
      (c) =>
        !filter().trim() ||
        c.title.toLowerCase().includes(filter().trim().toLowerCase()) ||
        c.sub.toLowerCase().includes(filter().trim().toLowerCase()),
    );

  const widgetEnabled = (id: WidgetId): boolean =>
    id === "clock"
      ? s().showClock
      : id === "session"
        ? s().showSession
        : id === "search"
          ? s().showSearch
          : s().showStatus;

  const setWidgetEnabled = (id: WidgetId, value: boolean): void => {
    if (id === "clock") set({ showClock: value });
    else if (id === "session") set({ showSession: value });
    else if (id === "search") set({ showSearch: value });
    else set({ showStatus: value });
  };

  const wallpaperPreview = (id: string) => {
    if (id === "vortex") return <img src={vortexWallpaper} alt="" class="h-full w-full object-cover" />;
    if (id === "mountains") {
      return <div class="h-full w-full bg-[linear-gradient(180deg,#16233f,#6b4a63_58%,#c97e56_82%,#141b30)]" />;
    }
    if (id === "aurora") {
      return <div class="h-full w-full bg-[radial-gradient(70%_60%_at_30%_20%,rgba(88,64,148,.7),transparent_70%),linear-gradient(180deg,#04060d,#0a0f1e)]" />;
    }
    if (id === "custom") {
      return s().customWallpaper ? (
        <img src={s().customWallpaper} alt="" class="h-full w-full object-cover" />
      ) : (
        <div class="grid h-full place-items-center bg-white/[0.05] text-[10px] text-white/40">URL</div>
      );
    }
    return <div class="h-full w-full bg-black" />;
  };

  return (
    <div class="relative flex h-full bg-[#08080c] text-white">
      {/* sidebar */}
      <aside class="flex w-[264px] shrink-0 flex-col gap-1.5 overflow-y-auto p-3">
        <div class="mb-2 flex items-center gap-2 rounded-full bg-white/[0.05] px-3 py-2">
          <Search size={14} class="shrink-0 text-white/40" />
          <input
            value={filter()}
            placeholder="Search settings"
            class="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
            onInput={(event) => setFilter(event.currentTarget.value)}
            aria-label="Search settings"
          />
          <span class="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[var(--pluto-accent)] font-display text-[11px] font-semibold text-black">
            C
          </span>
        </div>
        <For each={visibleCategories()}>
          {(cat) => {
            const Icon = cat.icon;
            const selected = () => category() === cat.id;
            return (
              <button
                type="button"
                class={`flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  selected() ? "bg-white/[0.13]" : "bg-white/[0.03] hover:bg-white/[0.07]"
                }`}
                onClick={() => setCategory(cat.id)}
              >
                <span
                  class="grid h-8 w-8 shrink-0 place-items-center rounded-lg"
                  style={{ background: `${cat.tint}30`, color: cat.tint }}
                >
                  <Icon size={16} />
                </span>
                <span class="min-w-0">
                  <span class="block truncate text-[13px] font-medium text-white/90">{cat.title}</span>
                  <span class="block truncate text-[11px] text-white/40">{cat.sub}</span>
                </span>
              </button>
            );
          }}
        </For>
      </aside>

      {/* content */}
      <main class="relative min-w-0 flex-1 overflow-y-auto px-6 py-5">
        <Show when={category() === "wallpaper"}>
          <h2 class="font-display text-[22px] font-medium">Wallpaper & colors</h2>

          <SectionLabel>Theme</SectionLabel>
          <div class="flex flex-wrap gap-2.5">
            <For each={PLUTO_THEMES}>
              {(theme) => (
                <button
                  type="button"
                  class={`w-[104px] rounded-xl p-1.5 text-left transition-colors ${
                    s().theme === theme.id ? "bg-white/[0.10] ring-1 ring-white/60" : "bg-white/[0.04] hover:bg-white/[0.08]"
                  }`}
                  onClick={() => set({ theme: theme.id })}
                >
                  <span
                    class="block h-14 rounded-lg"
                    style={{ background: `linear-gradient(135deg, ${theme.window} 55%, ${theme.window} 55%), ${theme.window}` }}
                  >
                    <span
                      class="block h-3 w-3 translate-x-2 translate-y-2 rounded-full"
                      style={{ background: s().accent }}
                    />
                  </span>
                  <span class="mt-1.5 block px-0.5 text-[12px] text-white/85">{theme.label}</span>
                </button>
              )}
            </For>
          </div>

          <SectionLabel>Accent</SectionLabel>
          <div class="flex items-center gap-2">
            <For each={PLUTO_ACCENTS}>
              {(accent) => (
                <button
                  type="button"
                  aria-label={`Accent ${accent}`}
                  class={`h-8 w-8 rounded-full transition-transform hover:scale-110 ${s().accent === accent ? "ring-2 ring-white/80 ring-offset-2 ring-offset-[#08080c]" : ""}`}
                  style={{ background: accent }}
                  onClick={() => set({ accent })}
                />
              )}
            </For>
            <input
              type="color"
              value={s().accent}
              class="h-8 w-10 cursor-pointer rounded bg-transparent"
              aria-label="Custom accent color"
              onInput={(event) => set({ accent: event.currentTarget.value })}
            />
            <span class="font-mono text-[12px] text-white/50">{s().accent}</span>
          </div>

          <SectionLabel>Wallpaper</SectionLabel>
          <div class="flex flex-wrap gap-2.5">
            <For each={PLUTO_WALLPAPERS}>
              {(wallpaper) => (
                <button
                  type="button"
                  class={`w-[104px] rounded-xl p-1.5 text-left transition-colors ${
                    s().wallpaper === wallpaper.id ? "bg-white/[0.10] ring-1 ring-white/60" : "bg-white/[0.04] hover:bg-white/[0.08]"
                  }`}
                  onClick={() => set({ wallpaper: wallpaper.id })}
                >
                  <span class="block h-14 overflow-hidden rounded-lg">{wallpaperPreview(wallpaper.id)}</span>
                  <span class="mt-1.5 block px-0.5 text-[12px] text-white/85">{wallpaper.label}</span>
                </button>
              )}
            </For>
          </div>
          <Show when={s().wallpaper === "custom"}>
            <input
              value={s().customWallpaper}
              placeholder="https://… wallpaper URL"
              class="mt-3 w-full rounded-full bg-white/[0.06] px-4 py-2 text-[13px] text-white outline-none placeholder:text-white/35"
              onInput={(event) => set({ customWallpaper: event.currentTarget.value })}
              aria-label="Custom wallpaper URL"
            />
          </Show>
        </Show>

        <Show when={category() === "interface"}>
          <h2 class="font-display text-[22px] font-medium">Interface style</h2>
          <SectionLabel>Glass</SectionLabel>
          <div class="w-full">
            <label class="flex items-center justify-between text-[13px] text-white/80">
              <span>Panel opacity</span>
              <span class="tabular-nums text-white/45">{Math.round(s().glassOpacity * 100)}%</span>
            </label>
            <input
              type="range" min="0.08" max="0.85" step="0.01" value={s().glassOpacity}
              class="mt-1 w-full accent-white"
              onInput={(event) => set({ glassOpacity: Number(event.currentTarget.value) })}
              aria-label="Panel opacity"
            />
            <label class="mb-1 mt-4 flex items-center justify-between text-[13px] text-white/80">
              <span>Blur</span>
              <span class="tabular-nums text-white/45">{Math.round(s().blur)}px</span>
            </label>
            <input
              type="range" min="0" max="32" step="1" value={s().blur}
              class="mt-1 w-full accent-white"
              onInput={(event) => set({ blur: Number(event.currentTarget.value) })}
              aria-label="Panel blur"
            />
          </div>
          <SectionLabel>Corners</SectionLabel>
          <div class="w-full">
            <label class="flex items-center justify-between text-[13px] text-white/80">
              <span>Window corners</span>
              <span class="tabular-nums text-white/45">{Math.round(s().windowRadius)}px</span>
            </label>
            <input
              type="range" min="4" max="28" step="1" value={s().windowRadius}
              class="mt-1 w-full accent-white"
              onInput={(event) => set({ windowRadius: Number(event.currentTarget.value) })}
              aria-label="Window corners"
            />
          </div>
        </Show>

        <Show when={category() === "fonts"}>
          <h2 class="font-display text-[22px] font-medium">Fonts & motion</h2>
          <SectionLabel>Text</SectionLabel>
          <div class="w-full">
            <div class="flex items-baseline justify-between">
              <span class="text-[13px] text-white/80">Interface</span>
              <span class="text-[12px] text-white/45">Space Grotesk · JetBrains Mono</span>
            </div>
            <label class="mb-1 mt-4 flex items-center justify-between text-[13px] text-white/80">
              <span>Scale</span>
              <span class="tabular-nums text-white/45">{Math.round(s().fontScale * 100)}%</span>
            </label>
            <input
              type="range" min="0.85" max="1.25" step="0.01" value={s().fontScale}
              class="mt-1 w-full accent-white"
              onInput={(event) => set({ fontScale: Number(event.currentTarget.value) })}
              aria-label="Font scale"
            />
          </div>
          <SectionLabel>Motion</SectionLabel>
          <div class="w-full">
            <div class="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2">
              <span class="text-[13px] text-white/85">Animations</span>
              <Toggle label="Animations" value={s().animations} onToggle={(v) => set({ animations: v })} />
            </div>
          </div>
        </Show>

        <Show when={category() === "bar"}>
          <h2 class="font-display text-[22px] font-medium">Bar</h2>
          <SectionLabel>Bar</SectionLabel>
          <Segmented
            options={[
              { value: "main", label: "Main Bar" },
              { value: "dot", label: "Dot" },
            ]}
            value={s().barStyle}
            onSelect={(v) => set({ barStyle: v as PlutoSettings["barStyle"] })}
          />
          <SectionLabel>Position</SectionLabel>
          <Segmented
            options={[
              { value: "left", label: "Left" },
              { value: "bottom", label: "Bottom" },
            ]}
            value={s().railSide}
            onSelect={(v) => set({ railSide: v as PlutoSettings["railSide"] })}
          />
          <p class="mt-3 text-[12px] leading-relaxed text-white/40">
            Dot collapses the rail to its app icons. Widget visibility lives under Bar widgets.
          </p>
        </Show>

        <Show when={category() === "widgets"}>
          <div class="flex items-center justify-between">
            <h2 class="font-display text-[22px] font-medium">Bar widgets</h2>
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/[0.13]"
              onClick={() =>
                set({ showClock: true, showSession: true, showSearch: true, showStatus: true })
              }
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
          <p class="mt-4 rounded-xl bg-white/[0.04] px-3.5 py-2.5 text-[12px] leading-relaxed text-white/55">
            Tap a widget for its settings, use the switch to hide it without changing spacing, or × to remove it.
          </p>
          <div class="mt-4 flex flex-col gap-1.5">
            <For each={WIDGET_CATALOG}>
              {(widget) => {
                const Icon = widget.icon;
                const enabled = () => widgetEnabled(widget.id);
                return (
                  <>
                    <div
                      class={`flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors ${
                        enabled() ? "bg-white/[0.05]" : "bg-white/[0.02] opacity-60"
                      }`}
                    >
                      <GripVertical size={15} class="shrink-0 cursor-grab text-white/30" />
                      <Icon size={17} class="shrink-0 text-white/70" />
                      <button
                        type="button"
                        class="min-w-0 flex-1 text-left"
                        onClick={() => setExpanded(expanded() === widget.id ? null : widget.id)}
                        aria-expanded={expanded() === widget.id}
                      >
                        <span class="block truncate text-[13px] font-medium text-white/90">{widget.label}</span>
                        <span class="block truncate text-[11px] text-white/40">{widget.sub}</span>
                      </button>
                      <ChevronRight
                        size={15}
                        class={`shrink-0 text-white/40 transition-transform ${expanded() === widget.id ? "rotate-90" : ""}`}
                      />
                      <Toggle label={widget.label} value={enabled()} onToggle={(v) => setWidgetEnabled(widget.id, v)} />
                      <button
                        type="button"
                        class="rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
                        aria-label={`Remove ${widget.label}`}
                        onClick={() => setWidgetEnabled(widget.id, false)}
                      >
                        <X size={15} />
                      </button>
                    </div>
                    <Show when={expanded() === widget.id}>
                      <div class="ml-10 mr-2 rounded-lg bg-white/[0.03] px-3 py-2 text-[12px] leading-relaxed text-white/55">
                        {widget.sub}. Toggle it off to hide it from the bar; your spacing stays unchanged.
                      </div>
                    </Show>
                  </>
                );
              }}
            </For>
          </div>
          <button
            type="button"
            class="mx-auto mt-5 flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] text-white/85 transition-colors hover:bg-white/[0.13]"
            onClick={() => setAddWidgetOpen(true)}
          >
            <Plus size={14} /> Add widget
          </button>

          <Show when={addWidgetOpen()}>
            <div class="absolute inset-0 z-10 grid place-items-center bg-black/50" onClick={() => setAddWidgetOpen(false)}>
              <div
                class="w-[min(460px,92%)] rounded-2xl border border-white/15 bg-[#14131c] p-4 shadow-2xl shadow-black/60"
                onClick={(event) => event.stopPropagation()}
              >
                <div class="mb-3 flex items-center justify-between">
                  <div class="text-[14px] font-medium">Add widget to Bar</div>
                  <button
                    type="button"
                    class="rounded-full bg-white/10 p-1 text-white/70 transition-colors hover:bg-white/20 hover:text-white"
                    aria-label="Close"
                    onClick={() => setAddWidgetOpen(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <p class="mb-3 text-[12px] text-white/45">Select a widget to add. You can add multiple instances of the same widget if needed.</p>
                <div class="mb-3 flex items-center gap-2 rounded-full border border-white/25 px-3 py-2">
                  <Search size={14} class="text-white/40" />
                  <input
                    value={widgetQuery()}
                    placeholder="Search widgets…"
                    class="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
                    onInput={(event) => setWidgetQuery(event.currentTarget.value)}
                    aria-label="Search widgets"
                  />
                </div>
                <div class="flex max-h-[320px] flex-col gap-1.5 overflow-y-auto">
                  <For
                    each={WIDGET_CATALOG.filter(
                      (w) =>
                        !widgetQuery().trim() ||
                        w.label.toLowerCase().includes(widgetQuery().trim().toLowerCase()),
                    )}
                  >
                    {(widget) => {
                      const Icon = widget.icon;
                      const enabled = () => widgetEnabled(widget.id);
                      return (
                        <div class="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5">
                          <Icon size={17} class="shrink-0 text-white/70" />
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-[13px] text-white/90">{widget.label}</span>
                            <span class="block truncate text-[11px] text-white/40">{widget.sub}</span>
                          </span>
                          <button
                            type="button"
                            class="rounded-full p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30"
                            disabled={enabled()}
                            aria-label={`Add ${widget.label}`}
                            onClick={() => {
                              setWidgetEnabled(widget.id, true);
                              setAddWidgetOpen(false);
                            }}
                          >
                            <Plus size={15} />
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </div>
            </div>
          </Show>
        </Show>

        <Show when={category() === "launcher"}>
          <h2 class="font-display text-[22px] font-medium">Launcher</h2>
          <SectionLabel>Columns</SectionLabel>
          <Segmented
            options={[
              { value: "2", label: "2" },
              { value: "3", label: "3" },
              { value: "4", label: "4" },
              { value: "5", label: "5" },
            ]}
            value={String(s().launcherColumns)}
            onSelect={(v) => set({ launcherColumns: Number(v) })}
          />
          <p class="mt-3 text-[12px] leading-relaxed text-white/40">
            Every installed Atlas application appears in the launcher automatically. Open it with the Search button, Ctrl+K, or Meta.
          </p>
        </Show>

        <Show when={category() === "plugins"}>
          <div class="flex items-center justify-between">
            <h2 class="font-display text-[22px] font-medium">Plugins</h2>
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 py-2 text-[12.5px] text-white/85 transition-colors hover:bg-white/[0.13] disabled:opacity-40"
                disabled={updateCount() === 0}
                onClick={() => void updateAllPlugins()}
              >
                <Download size={14} /> Update All ({updateCount()})
              </button>
              <button
                type="button"
                class="rounded-full bg-white/[0.08] p-2 text-white/75 transition-colors hover:bg-white/[0.13]"
                aria-label="Refresh plugins"
                onClick={() => void loadPlugins()}
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>

          <div class="mt-4 flex items-center gap-2 rounded-full border border-white/25 px-3.5 py-2.5">
            <Search size={15} class="shrink-0 text-white/40" />
            <input
              value={pluginQuery()}
              placeholder="Search plugins…"
              class="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
              onInput={(event) => setPluginQuery(event.currentTarget.value)}
              aria-label="Search plugins"
            />
          </div>

          <div class="mt-3 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              class={`rounded-full px-3 py-1.5 text-[12px] transition-colors ${pluginSort() === "name" ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/70 hover:bg-white/[0.12]"}`}
              onClick={() => setPluginSort("name")}
            >
              Name
            </button>
            <button
              type="button"
              class={`rounded-full px-3 py-1.5 text-[12px] transition-colors ${pluginSort() === "kind" ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/70 hover:bg-white/[0.12]"}`}
              onClick={() => setPluginSort("kind")}
            >
              Kind
            </button>
            <button
              type="button"
              class={`flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] transition-colors ${hideInstalled() ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/70 hover:bg-white/[0.12]"}`}
              aria-pressed={hideInstalled()}
              onClick={() => setHideInstalled((v) => !v)}
            >
              {hideInstalled() && <Check size={12} stroke-width={3} />} Hide installed
            </button>
            <button
              type="button"
              class={`flex items-center gap-1 rounded-full px-3 py-1.5 text-[12px] transition-colors ${installedFirst() ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/70 hover:bg-white/[0.12]"}`}
              aria-pressed={installedFirst()}
              onClick={() => setInstalledFirst((v) => !v)}
            >
              {installedFirst() && <Check size={12} stroke-width={3} />} Installed first
            </button>
          </div>

          <Show when={pluginError()}>
            <div class="mt-3 rounded-xl bg-[#ff7b72]/10 px-3.5 py-2.5 text-[12.5px] text-[#ffb3ab]">{pluginError()}</div>
          </Show>

          <div class="mt-4 grid grid-cols-3 gap-3">
            <For
              each={catalog()
                .filter((pkg) => {
                  const q = pluginQuery().trim().toLowerCase();
                  const hit = !q || pkg.name.toLowerCase().includes(q) || pkg.id.toLowerCase().includes(q) || pkg.summary.toLowerCase().includes(q);
                  const visible = !hideInstalled() || !installedMap()[pkg.id];
                  return hit && visible;
                })
                .sort((a, b) => {
                  if (installedFirst()) {
                    const ai = installedMap()[a.id] ? 0 : 1;
                    const bi = installedMap()[b.id] ? 0 : 1;
                    if (ai !== bi) return ai - bi;
                  }
                  return pluginSort() === "kind"
                    ? a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
                    : a.name.localeCompare(b.name);
                })}
            >
              {(pkg) => {
                const installedVer = () => installedMap()[pkg.id];
                const busy = () => busyIds().includes(pkg.id);
                const hue = Math.abs([...pkg.id].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)) % 360;
                return (
                  <div class="overflow-hidden rounded-2xl bg-white/[0.04]">
                    <div
                      class="flex h-28 items-end p-3"
                      style={{ background: `linear-gradient(135deg, hsl(${hue} 45% 26%), hsl(${(hue + 60) % 360} 50% 14%))` }}
                    >
                      <span class="flex gap-1.5">
                        <Show when={pkg.repo !== "cosmos"}>
                          <span class="rounded-full bg-amber-500/85 px-2 py-0.5 text-[10px] font-medium text-black">3rd party</span>
                        </Show>
                        <Show when={installedVer()}>
                          <span class="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-medium text-black">installed {installedVer()}</span>
                        </Show>
                      </span>
                    </div>
                    <div class="p-3">
                      <div class="flex items-start justify-between gap-2">
                        <span class="min-w-0">
                          <span class="block truncate text-[13.5px] font-medium text-white/90">{pkg.name}</span>
                          <span class="block truncate text-[11px] text-white/40">by {pkg.author} · {pkg.kind}</span>
                        </span>
                        <button
                          type="button"
                          class="shrink-0 rounded-full bg-white/[0.08] p-2 text-white/80 transition-colors hover:bg-white/[0.14] disabled:opacity-40"
                          disabled={busy()}
                          aria-label={installedVer() ? `Reinstall ${pkg.name}` : `Install ${pkg.name}`}
                          title={installedVer() ? "Reinstall" : "Install"}
                          onClick={() => void installPlugin(pkg)}
                        >
                          <Download size={15} />
                        </button>
                      </div>
                      <p class="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-white/50">{pkg.summary}</p>
                      <div class="mt-1 font-mono text-[10px] text-white/30">{pkg.id}@{pkg.version}</div>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
          <Show when={catalog().length === 0 && !pluginError()}>
            <div class="py-10 text-center text-[13px] text-white/40">No plugins loaded — sync the registry from the TTY with `atlas sync`.</div>
          </Show>
        </Show>

        <Show when={category() === "applications"}>
          <h2 class="font-display text-[22px] font-medium">Applications</h2>
          <SectionLabel>Installed apps</SectionLabel>
          <Show
            when={(props.installedApps ?? []).length > 0}
            fallback={
              <p class="text-[13px] text-white/45">Nothing installed yet. Install with `atlas install &lt;id&gt;` in the TTY.</p>
            }
          >
            <div class="flex flex-col gap-1.5">
              <For each={props.installedApps ?? []}>
                {(pkg) => (
                  <div class="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5">
                    <span class="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/[0.06] text-white/75">
                      <Package size={16} />
                    </span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-[13px] text-white/90">{pkg.name}</span>
                      <span class="block truncate font-mono text-[11px] text-white/40">{pkg.id}</span>
                    </span>
                    <span class="shrink-0 text-[12px] tabular-nums text-white/50">{pkg.version}</span>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>

        <Show when={category() === "datetime"}>
          <h2 class="font-display text-[22px] font-medium">Date & time</h2>
          <div class="mt-4 font-display text-[28px] leading-tight">
            {now().toLocaleTimeString(undefined, {
              hour: "numeric",
              minute: "2-digit",
              second: "2-digit",
              hour12: !s().clock24,
            })}
          </div>
          <div class="mt-1 text-[13px] text-white/50">
            {now().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </div>
          <SectionLabel>Format</SectionLabel>
          <div class="w-full">
            <div class="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2">
              <span class="text-[13px] text-white/85">24-hour clock</span>
              <Toggle label="24-hour clock" value={s().clock24} onToggle={(v) => set({ clock24: v })} />
            </div>
            <div class="mt-2 flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2 text-[13px]">
              <span class="text-white/60">Time zone</span>
              <span class="font-mono text-[12px] text-white/50">
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </span>
            </div>
          </div>
        </Show>

        <Show when={category() === "about"}>
          <h2 class="font-display text-[22px] font-medium">About Pluto</h2>
          <div class="mt-4 rounded-xl bg-white/[0.04] px-4 py-3 text-[13px]">
            <div class="flex justify-between py-1"><span class="text-white/50">Desktop</span><span>Pluto 1.0.0</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Theme</span><span>{themeById(s().theme).label}</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Wallpaper</span><span>{s().wallpaper}</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Accent</span><span class="font-mono text-[12px]">{s().accent}</span></div>
          </div>
          <button
            type="button"
            class="mt-4 flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] text-white/85 transition-colors hover:bg-white/[0.13]"
            onClick={() => props.onChange({ ...DEFAULT_PLUTO_SETTINGS })}
          >
            <RotateCcw size={13} /> Reset all settings
          </button>
        </Show>
      </main>
    </div>
  );
}
