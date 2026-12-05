import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import {
  Check,
  ChevronRight,
  Clock,
  GripVertical,
  Image as ImageIcon,
  Info,
  LayoutGrid,
  Package,
  PanelBottom,
  Plus,
  RotateCcw,
  Search,
  TerminalSquare,
  Type,
  Wifi,
  X,
} from "lucide-solid";
import {
  DEFAULT_KDE_SETTINGS,
  KDE_ACCENTS,
  KDE_THEMES,
  KDE_WALLPAPERS,
  themeById,
  type KdeSettings,
} from "../settings";
import type { InstalledAppInfo } from "./InstalledApp";
import bananaWallpaper from "../../assets/kde-banana.jpg";

interface KdeSettingsProps {
  settings: KdeSettings;
  onChange: (patch: Partial<KdeSettings>) => void;
  installedApps?: InstalledAppInfo[];
  onPackagesChanged?: () => void;
}

type CategoryId =
  | "appearance"
  | "wallpaper"
  | "panel"
  | "widgets"
  | "fonts"
  | "applications"
  | "about";

const CATEGORIES: Array<{
  id: CategoryId;
  title: string;
  sub: string;
  icon: typeof ImageIcon;
  tint: string;
}> = [
  { id: "appearance", title: "Appearance", sub: "Theme, palette, dark mode", icon: ImageIcon, tint: "#b49aff" },
  { id: "wallpaper", title: "Wallpaper", sub: "Background image", icon: ImageIcon, tint: "#9a8cff" },
  { id: "panel", title: "Panel", sub: "Layout, position, appearance", icon: PanelBottom, tint: "#8ab4ff" },
  { id: "widgets", title: "Panel widgets", sub: "Add, configure", icon: LayoutGrid, tint: "#a5b8f0" },
  { id: "fonts", title: "Fonts & motion", sub: "Fonts, scale, animations", icon: Type, tint: "#c99df0" },
  { id: "applications", title: "Applications", sub: "Installed apps", icon: Package, tint: "#7fe3c0" },
  { id: "about", title: "About KDE", sub: "Version, reset", icon: Info, tint: "#7fd4d4" },
];

type WidgetId = "clock" | "session" | "search" | "status" | "tasks";

const WIDGET_CATALOG: Array<{ id: WidgetId; label: string; sub: string; icon: typeof Clock }> = [
  { id: "clock", label: "Clock", sub: "Current time and date display", icon: Clock },
  { id: "session", label: "Session", sub: "User and Switch to TTY", icon: TerminalSquare },
  { id: "search", label: "Search button", sub: "Quick access to the app launcher search", icon: Search },
  // status and tasks are built into the panel; keep catalog honest
  { id: "status", label: "System tray", sub: "Wi-Fi, battery and status icons", icon: Wifi },
  { id: "tasks", label: "Task manager", sub: "Running windows on the panel", icon: LayoutGrid },
];

function Toggle(props: { value: boolean; onToggle: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.value}
      aria-label={props.label}
      class={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
        props.value ? "bg-[var(--kde-accent)]" : "bg-white/15"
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
    <div class="inline-flex rounded-full bg-white/[0.05] p-1">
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

export function KdeSettingsApp(props: KdeSettingsProps) {
  const [category, setCategory] = createSignal<CategoryId>("appearance");
  const [filter, setFilter] = createSignal("");
  const [addWidgetOpen, setAddWidgetOpen] = createSignal(false);
  const [widgetQuery, setWidgetQuery] = createSignal("");
  const [expanded, setExpanded] = createSignal<WidgetId | null>(null);
  const [now, setNow] = createSignal(new Date());

  onMount(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(timer));
  });

  const s = () => props.settings;
  const set = (patch: Partial<KdeSettings>): void => props.onChange(patch);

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
        ? s().showTray
        : id === "search"
          ? true
          : id === "status"
            ? s().showTray
            : s().showTasks;

  const setWidgetEnabled = (id: WidgetId, value: boolean): void => {
    if (id === "clock") set({ showClock: value });
    else if (id === "session" || id === "status") set({ showTray: value });
    else if (id === "tasks") set({ showTasks: value });
    // search (Kickoff) is always present on the panel
  };

  const wallpaperPreview = (id: string) => {
    if (id === "banana") return <img src={bananaWallpaper} alt="" class="h-full w-full object-cover" />;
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
          <span class="grid h-7 w-7 shrink-0 place-items-center overflow-hidden rounded-full bg-white/10">
            <img src={bananaWallpaper} alt="" class="h-full w-full object-cover" draggable={false} />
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

      <main class="relative min-w-0 flex-1 overflow-y-auto px-6 py-5">
        <Show when={category() === "appearance"}>
          <h2 class="font-display text-[22px] font-medium">Appearance</h2>
          <SectionLabel>Theme</SectionLabel>
          <div class="flex flex-wrap gap-2.5">
            <For each={KDE_THEMES}>
              {(theme) => (
                <button
                  type="button"
                  class={`w-[120px] rounded-xl p-1.5 text-left transition-colors ${
                    s().theme === theme.id ? "bg-white/[0.10] ring-1 ring-white/60" : "bg-white/[0.04] hover:bg-white/[0.08]"
                  }`}
                  onClick={() => set({ theme: theme.id })}
                >
                  <span class="block h-14 rounded-lg" style={{ background: theme.window }}>
                    <span class="block h-3 w-3 translate-x-2 translate-y-2 rounded-full" style={{ background: s().accent }} />
                  </span>
                  <span class="mt-1.5 block px-0.5 text-[12px] text-white/85">{theme.label}</span>
                </button>
              )}
            </For>
          </div>

          <SectionLabel>Accent</SectionLabel>
          <div class="flex items-center gap-2">
            <For each={KDE_ACCENTS}>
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

          <SectionLabel>Glass</SectionLabel>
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
          <label class="mb-1 mt-4 flex items-center justify-between text-[13px] text-white/80">
            <span>Window corners</span>
            <span class="tabular-nums text-white/45">{Math.round(s().windowRadius)}px</span>
          </label>
          <input
            type="range" min="4" max="28" step="1" value={s().windowRadius}
            class="mt-1 w-full accent-white"
            onInput={(event) => set({ windowRadius: Number(event.currentTarget.value) })}
            aria-label="Window corners"
          />
        </Show>

        <Show when={category() === "wallpaper"}>
          <h2 class="font-display text-[22px] font-medium">Wallpaper</h2>
          <SectionLabel>Background image</SectionLabel>
          <div class="flex flex-wrap gap-2.5">
            <For each={KDE_WALLPAPERS}>
              {(wallpaper) => (
                <button
                  type="button"
                  class={`w-[120px] rounded-xl p-1.5 text-left transition-colors ${
                    s().wallpaper === wallpaper.id ? "bg-white/[0.10] ring-1 ring-white/60" : "bg-white/[0.04] hover:bg-white/[0.08]"
                  }`}
                  onClick={() => set({ wallpaper: wallpaper.id })}
                >
                  <span class="block h-16 overflow-hidden rounded-lg">{wallpaperPreview(wallpaper.id)}</span>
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

        <Show when={category() === "panel"}>
          <h2 class="font-display text-[22px] font-medium">Panel</h2>
          <SectionLabel>Position</SectionLabel>
          <Segmented
            options={[
              { value: "bottom", label: "Bottom" },
              { value: "top", label: "Top" },
              { value: "left", label: "Left" },
              { value: "right", label: "Right" },
            ]}
            value={s().panelPosition}
            onSelect={(v) => set({ panelPosition: v as KdeSettings["panelPosition"] })}
          />
          <SectionLabel>Height</SectionLabel>
          <label class="flex items-center justify-between text-[13px] text-white/80">
            <span>Panel size</span>
            <span class="tabular-nums text-white/45">{Math.round(s().panelHeight)}px</span>
          </label>
          <input
            type="range" min="36" max="64" step="1" value={s().panelHeight}
            class="mt-1 w-full accent-white"
            onInput={(event) => set({ panelHeight: Number(event.currentTarget.value) })}
            aria-label="Panel size"
          />
          <SectionLabel>Launcher columns</SectionLabel>
          <Segmented
            options={[
              { value: "2", label: "2" },
              { value: "3", label: "3" },
              { value: "4", label: "4" },
              { value: "5", label: "5" },
              { value: "6", label: "6" },
            ]}
            value={String(s().launcherColumns)}
            onSelect={(v) => set({ launcherColumns: Number(v) })}
          />
        </Show>

        <Show when={category() === "widgets"}>
          <div class="flex items-center justify-between">
            <h2 class="font-display text-[22px] font-medium">Panel widgets</h2>
            <button
              type="button"
              class="flex items-center gap-1.5 rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-white/80 transition-colors hover:bg-white/[0.13]"
              onClick={() => set({ showClock: true, showTray: true, showTasks: true })}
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
                      <Show when={widget.id !== "search"} fallback={<span class="text-[11px] text-white/35">always on</span>}>
                        <Toggle label={widget.label} value={enabled()} onToggle={(v) => setWidgetEnabled(widget.id, v)} />
                      </Show>
                      <Show when={widget.id !== "search"}>
                        <button
                          type="button"
                          class="rounded-md p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white"
                          aria-label={`Remove ${widget.label}`}
                          onClick={() => setWidgetEnabled(widget.id, false)}
                        >
                          <X size={15} />
                        </button>
                      </Show>
                    </div>
                    <Show when={expanded() === widget.id}>
                      <div class="ml-10 mr-2 rounded-lg bg-white/[0.03] px-3 py-2 text-[12px] leading-relaxed text-white/55">
                        {widget.sub}. Toggle it off to hide it from the panel; your spacing stays unchanged.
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
                  <div class="text-[14px] font-medium">Add widget to Panel</div>
                  <button
                    type="button"
                    class="rounded-full bg-white/10 p-1 text-white/70 transition-colors hover:bg-white/20 hover:text-white"
                    aria-label="Close"
                    onClick={() => setAddWidgetOpen(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <p class="mb-3 text-[12px] text-white/45">Select a widget to add.</p>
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

        <Show when={category() === "fonts"}>
          <h2 class="font-display text-[22px] font-medium">Fonts & motion</h2>
          <SectionLabel>Text</SectionLabel>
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
          <SectionLabel>Clock</SectionLabel>
          <div class="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2">
            <span class="text-[13px] text-white/85">24-hour clock</span>
            <Toggle label="24-hour clock" value={s().clock24} onToggle={(v) => set({ clock24: v })} />
          </div>
          <div class="mt-1.5 flex font-display text-[20px] tabular-nums">
            {now().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: !s().clock24 })}
          </div>
          <div class="text-[12px] text-white/45">
            {now().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
            {" · "}
            <span class="font-mono text-[11px]">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </div>
          <SectionLabel>Motion</SectionLabel>
          <div class="flex items-center justify-between rounded-xl bg-white/[0.04] px-3 py-2">
            <span class="text-[13px] text-white/85">Animations</span>
            <Toggle label="Animations" value={s().animations} onToggle={(v) => set({ animations: v })} />
          </div>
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

        <Show when={category() === "about"}>
          <h2 class="font-display text-[22px] font-medium">About KDE</h2>
          <div class="mt-4 rounded-xl bg-white/[0.04] px-4 py-3 text-[13px]">
            <div class="flex justify-between py-1"><span class="text-white/50">Desktop</span><span>KDE (Cosmos port) 1.0.0</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Theme</span><span>{themeById(s().theme).label}</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Wallpaper</span><span>{s().wallpaper}</span></div>
            <div class="flex justify-between py-1"><span class="text-white/50">Accent</span><span class="font-mono text-[12px]">{s().accent}</span></div>
          </div>
          <button
            type="button"
            class="mt-4 flex items-center gap-1.5 rounded-full bg-white/[0.08] px-4 py-2 text-[12.5px] text-white/85 transition-colors hover:bg-white/[0.13]"
            onClick={() => props.onChange({ ...DEFAULT_KDE_SETTINGS })}
          >
            <RotateCcw size={13} /> Reset all settings
          </button>
        </Show>
      </main>
    </div>
  );
}
