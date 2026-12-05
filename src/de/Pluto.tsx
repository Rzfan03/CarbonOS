import { For, Show, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import gsap from "gsap";
import { createStore, produce } from "solid-js/store";
import {
  Calculator,
  FileText,
  Folder,
  Globe,
  LayoutDashboard,
  Lock,
  Minus,
  Package,
  Power,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  Terminal,
  TerminalSquare,
  Wifi,
  X,
} from "lucide-solid";
import { kernel } from "../lib/bridge";
import { VenusApp } from "./apps/Venus";
import { TextEditorApp } from "./apps/TextEditor";
import { CalculatorApp } from "./apps/Calculator";
import { DashboardApp, type PlutoNotification } from "./apps/Dashboard";
import { GhosttyApp } from "./apps/Ghostty";
import { QuickSettings } from "./QuickSettings";
import type { Spacenite } from "../init/spacenite";
import { BrowserApp } from "./apps/Browser";
import { SettingsApp } from "./apps/Settings";
import {
  InstalledAppFrame,
  classifyInstalledApp,
  loadInstalledApps,
  type InstalledAppInfo,
} from "./apps/InstalledApp";
import {
  DEFAULT_PLUTO_SETTINGS,
  loadPlutoSettings,
  savePlutoSettings,
  themeById,
  type PlutoSettings,
} from "./settings";
import vortexWallpaper from "../assets/wallpaper-vortex.jpg";

export type PlutoExitReason = "tty" | "logout" | "lock" | "poweroff" | "reboot";

interface PlutoProps {
  spacenite: Spacenite;
  onExit: (reason: PlutoExitReason) => void;
}

type BuiltinAppId = "venus" | "calc" | "browser" | "ghostty" | "dashboard" | "settings";
type WinId = BuiltinAppId | string;

interface WinState {
  id: WinId;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized: boolean;
  z: number;
  installed?: InstalledAppInfo;
  editorPath?: string;
}

const APPS: Array<{
  id: BuiltinAppId;
  label: string;
  icon: typeof Folder;
  w: number;
  h: number;
}> = [
  { id: "venus", label: "Venus", icon: Folder, w: 760, h: 470 },
  { id: "calc", label: "Calculator", icon: Calculator, w: 300, h: 440 },
  { id: "browser", label: "Web Browser", icon: Globe, w: 880, h: 560 },
  { id: "ghostty", label: "Ghostty", icon: Terminal, w: 880, h: 560 },
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard, w: 920, h: 600 },
  { id: "settings", label: "Settings", icon: SettingsIcon, w: 920, h: 600 },
];

function builtinById(id: string) {
  return APPS.find((app) => app.id === id);
}

/** Compute a window size/position from the app's preferred size, clamped to the viewport. */
function fitWindow(prefW: number, prefH: number, x: number, y: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const w = Math.min(prefW, Math.floor(vw * 0.94));
  const h = Math.min(prefH, Math.floor(vh * 0.88));
  return {
    w,
    h,
    x: Math.min(Math.max(8, x), Math.max(8, vw - w - 8)),
    y: Math.min(Math.max(8, y), Math.max(8, vh - h - 8)),
  };
}

/**
 * Pluto — the Cosmos desktop environment. Wallpaper, glass rail and centred
 * launcher (Butterfly Pond), dashboard calm (Dux), GSAP window/launcher
 * motion, full settings (theme/accent/wallpaper/glass/layout) persisted to
 * the VFS, and every Atlas-installed app available from the launcher.
 * Default theme is monochrome over the vortex wallpaper.
 */
export function Pluto(props: PlutoProps) {
  const [windows, setWindows] = createStore<WinState[]>([]);
  const [launcherOpen, setLauncherOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [now, setNow] = createSignal(new Date());
  const [settings, setSettings] = createSignal<PlutoSettings>({ ...DEFAULT_PLUTO_SETTINGS });
  const [installedApps, setInstalledApps] = createSignal<InstalledAppInfo[]>([]);
  const [qsOpen, setQsOpen] = createSignal(false);
  const [brightness, setBrightness] = createSignal(1);
  const [nightLight, setNightLight] = createSignal(false);
  const [notifications, setNotifications] = createSignal<PlutoNotification[]>([
    { id: 1, app: "Pluto", title: "Session started", body: "Welcome back, cosmos.", at: Date.now() },
  ]);
  let zCounter = 10;
  let searchInput: HTMLInputElement | undefined;
  const winEls = new Map<string, HTMLDivElement>();
  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const animEnabled = (): boolean => settings().animations && !prefersReduced;
  const theme = createMemo(() => themeById(settings().theme));

  const applySettings = (patch: Partial<PlutoSettings>): void => {
    const next = { ...settings(), ...patch };
    setSettings(next);
    void savePlutoSettings(next);
  };

  const refreshInstalled = (): void => {
    void loadInstalledApps().then(setInstalledApps);
  };

  onMount(() => {
    void loadPlutoSettings().then(setSettings);
    refreshInstalled();

    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(timer));

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Meta") {
        event.preventDefault();
        setLauncherOpen((open) => {
          if (!open) refreshInstalled();
          return !open;
        });
        return;
      }
      if (event.ctrlKey && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        setLauncherOpen((open) => {
          if (!open) refreshInstalled();
          return !open;
        });
        return;
      }
      if (event.key === "Escape") setLauncherOpen(false);
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const patchWindow = (id: WinId, patch: Partial<WinState>): void => {
    const win = windows.find((w) => w.id === id);
    if (win) Object.assign(win, patch);
  };

  const focusWindow = (id: WinId): void => {
    zCounter += 1;
    patchWindow(id, { minimized: false, z: zCounter });
  };

  const launchBuiltin = (id: BuiltinAppId): void => {
    setLauncherOpen(false);
    setQuery("");
    if (windows.some((win) => win.id === id)) {
      focusWindow(id);
      return;
    }
    const app = builtinById(id)!;
    const offset = windows.length * 34;
    zCounter += 1;
    const fit = fitWindow(app.w, app.h, 210 + offset, 84 + offset);
    setWindows(
      produce((draft) => {
        draft.push({
          id,
          label: app.label,
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
          minimized: false,
          z: zCounter,
        });
      }),
    );
  };

  const launchInstalled = (pkg: InstalledAppInfo): void => {
    setLauncherOpen(false);
    setQuery("");
    if (windows.some((win) => win.id === pkg.id)) {
      focusWindow(pkg.id);
      return;
    }
    const offset = windows.length * 34;
    zCounter += 1;
    const fit = fitWindow(760, 520, 210 + offset, 84 + offset);
    setWindows(
      produce((draft) => {
        draft.push({
          id: pkg.id,
          label: pkg.name,
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
          minimized: false,
          z: zCounter,
          installed: pkg,
        });
      }),
    );
  };

  const closeWindow = (id: WinId): void => {
    const el = winEls.get(id);
    const remove = (): void => {
      setWindows(
        produce((draft) => {
          const index = draft.findIndex((win) => win.id === id);
          if (index >= 0) draft.splice(index, 1);
        }),
      );
      winEls.delete(id);
    };
    if (el && animEnabled()) {
      gsap.to(el, { opacity: 0, scale: 0.97, duration: 0.16, ease: "power1.in", onComplete: remove });
    } else {
      remove();
    }
  };

  const animateWindowIn = (el: HTMLDivElement | undefined, id: WinId): void => {
    if (!el) {
      winEls.delete(id);
      return;
    }
    winEls.set(id, el);
    if (!animEnabled()) return;
    gsap.fromTo(
      el,
      { opacity: 0, scale: 0.96, y: 10 },
      { opacity: 1, scale: 1, y: 0, duration: 0.28, ease: "power2.out", clearProps: "transform" },
    );
  };

  const dragStart = (event: PointerEvent, id: WinId): void => {
    const win = windows.find((w) => w.id === id);
    if (!win) return;
    const el = winEls.get(id);
    const startX = event.clientX - win.x;
    const startY = event.clientY - win.y;
    let lastX = win.x;
    let lastY = win.y;
    const move = (moveEvent: PointerEvent): void => {
      lastX = Math.max(0, moveEvent.clientX - startX);
      lastY = Math.max(0, moveEvent.clientY - startY);
      if (el) {
        el.style.left = `${lastX}px`;
        el.style.top = `${lastY}px`;
      }
    };
    const up = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWindows(
        produce((draft) => {
          const t = draft.find((w) => w.id === id);
          if (t) {
            t.x = lastX;
            t.y = lastY;
          }
        }),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const resizeStart = (event: PointerEvent, id: WinId, dirs: string): void => {
    event.preventDefault();
    event.stopPropagation();
    const win = windows.find((w) => w.id === id);
    if (!win) return;
    const el = winEls.get(id);
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    const startX = win.x;
    const startY = win.y;
    const startW = win.w;
    const startH = win.h;
    let lastX = startX;
    let lastY = startY;
    let lastW = startW;
    let lastH = startH;
    const move = (moveEvent: PointerEvent): void => {
      const dx = moveEvent.clientX - startClientX;
      const dy = moveEvent.clientY - startClientY;
      lastX = startX;
      lastY = startY;
      lastW = startW;
      lastH = startH;
      if (dirs.includes("e")) lastW = startW + dx;
      if (dirs.includes("w")) {
        lastW = startW - dx;
        lastX = startX + dx;
      }
      if (dirs.includes("s")) lastH = startH + dy;
      if (dirs.includes("n")) {
        lastH = startH - dy;
        lastY = startY + dy;
      }
      if (lastW < 260) {
        if (dirs.includes("w")) lastX = startX + startW - 260;
        lastW = 260;
      }
      if (lastH < 180) {
        if (dirs.includes("n")) lastY = startY + startH - 180;
        lastH = 180;
      }
      lastX = Math.max(0, lastX);
      lastY = Math.max(0, lastY);
      if (el) {
        el.style.left = `${lastX}px`;
        el.style.top = `${lastY}px`;
        el.style.width = `${lastW}px`;
        el.style.height = `${lastH}px`;
      }
    };
    const up = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWindows(
        produce((draft) => {
          const t = draft.find((w) => w.id === id);
          if (t) {
            t.x = lastX;
            t.y = lastY;
            t.w = lastW;
            t.h = lastH;
          }
        }),
      );
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const resizeHandles = (id: WinId) => (
    <>
      <div
        class="absolute left-0 top-0 h-3 w-3 cursor-nwse-resize touch-none"
        style={{ "z-index": 5 }}
        onPointerDown={(event) => resizeStart(event, id, "nw")}
        aria-hidden="true"
      />
      <div
        class="absolute right-0 top-0 h-3 w-3 cursor-nesw-resize touch-none"
        style={{ "z-index": 5 }}
        onPointerDown={(event) => resizeStart(event, id, "ne")}
        aria-hidden="true"
      />
      <div
        class="absolute bottom-0 left-0 h-3 w-3 cursor-nesw-resize touch-none"
        style={{ "z-index": 5 }}
        onPointerDown={(event) => resizeStart(event, id, "sw")}
        aria-hidden="true"
      />
      <div
        class="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize touch-none"
        style={{ "z-index": 5 }}
        onPointerDown={(event) => resizeStart(event, id, "se")}
        aria-hidden="true"
      >
        <div class="absolute bottom-1 right-1 h-2.5 w-2.5 border-b-2 border-r-2 border-white/30" />
      </div>
      <div
        class="absolute left-3 right-3 top-0 h-2 cursor-ns-resize touch-none"
        style={{ "z-index": 4 }}
        onPointerDown={(event) => resizeStart(event, id, "n")}
        aria-hidden="true"
      />
      <div
        class="absolute bottom-0 left-3 right-3 h-2 cursor-ns-resize touch-none"
        style={{ "z-index": 4 }}
        onPointerDown={(event) => resizeStart(event, id, "s")}
        aria-hidden="true"
      />
      <div
        class="absolute bottom-3 left-0 top-3 w-2 cursor-ew-resize touch-none"
        style={{ "z-index": 4 }}
        onPointerDown={(event) => resizeStart(event, id, "w")}
        aria-hidden="true"
      />
      <div
        class="absolute bottom-3 right-0 top-3 w-2 cursor-ew-resize touch-none"
        style={{ "z-index": 4 }}
        onPointerDown={(event) => resizeStart(event, id, "e")}
        aria-hidden="true"
      />
    </>
  );

  const launchEditor = (path: string, name: string): void => {
    const id = `editor:${path}`;
    if (windows.some((win) => win.id === id)) {
      focusWindow(id);
      return;
    }
    const offset = windows.length * 34;
    zCounter += 1;
    const fit = fitWindow(640, 480, 240 + offset, 110 + offset);
    setWindows(
      produce((draft) => {
        draft.push({
          id,
          label: name,
          x: fit.x,
          y: fit.y,
          w: fit.w,
          h: fit.h,
          minimized: false,
          z: zCounter,
          editorPath: path,
        });
      }),
    );
  };

  const launcherMatches = createMemo(() => {
    const q = query().trim().toLowerCase();
    const hit = (label: string, id: string): boolean =>
      !q || label.toLowerCase().includes(q) || id.toLowerCase().includes(q);
    const builtin = APPS.filter((app) => !q || app.label.toLowerCase().includes(q));
    const all = installedApps();
    return {
      builtin,
      windowApps: all.filter((pkg) => classifyInstalledApp(pkg) === "app" && hit(pkg.name, pkg.id)),
      cliTools: all.filter((pkg) => classifyInstalledApp(pkg) === "cli" && hit(pkg.name, pkg.id)),
    };
  });

  const clockTime = (): string =>
    now().toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: !settings().clock24,
    });

  const openLauncher = (): void => {
    refreshInstalled();
    setLauncherOpen(true);
    queueMicrotask(() => searchInput?.focus());
  };

  const panelStyle = (): string =>
    `background:rgba(${theme().panelRgb},${settings().glassOpacity});backdrop-filter:blur(${settings().blur}px);-webkit-backdrop-filter:blur(${settings().blur}px)`;

  const renderContent = (win: WinState): JSX.Element => {
    if (win.installed) return <InstalledAppFrame app={win.installed} />;
    if (win.editorPath) return <TextEditorApp path={win.editorPath} name={win.label} />;
    switch (win.id) {
      case "venus":
        return <VenusApp onOpenFile={launchEditor} />;
      case "calc":
        return <CalculatorApp />;
      case "browser":
        return <BrowserApp />;
      case "ghostty":
        return (
          <GhosttyApp
            spacenite={props.spacenite}
            onOpenUrl={(url) => {
              launchBuiltin("browser");
              window.setTimeout(() => {
                window.dispatchEvent(new CustomEvent("cosmos:open-url", { detail: url }));
              }, 120);
            }}
          />
        );
      case "dashboard":
        return (
          <DashboardApp
            notifications={notifications()}
            onDismiss={(id) => setNotifications((prev) => prev.filter((n) => n.id !== id))}
            onClearAll={() => setNotifications([])}
          />
        );
      case "settings":
        return (
          <SettingsApp
            settings={settings()}
            onChange={applySettings}
            installedApps={installedApps()}
            onPackagesChanged={() => refreshInstalled()}
          />
        );

      default:
        return <div class="grid h-full place-items-center text-white/50">Unknown app</div>;
    }
  };

  const railClass = (): string =>
    settings().railSide === "bottom"
      ? "absolute bottom-3 left-1/2 z-40 flex -translate-x-1/2 flex-row items-center gap-2"
      : "absolute left-3 top-3 z-40 flex w-[148px] flex-col gap-2";

  const statusClass = (): string =>
    settings().railSide === "bottom"
      ? "absolute right-3 top-3 z-40"
      : "absolute bottom-3 left-3 z-40";

  return (
    <div
      class="relative h-full w-full select-none overflow-hidden text-white"
      style={`--pluto-accent:${settings().accent};--pluto-window:${theme().window};color:${theme().text};zoom:${settings().fontScale};filter:brightness(${brightness()})${nightLight() ? " sepia(0.35)" : ""}`}
    >
      {/* wallpaper */}
      <Show when={settings().wallpaper === "vortex"}>
        <img
          src={vortexWallpaper}
          alt=""
          class="absolute inset-0 h-full w-full object-cover"
          draggable={false}
        />
      </Show>
      <Show when={settings().wallpaper === "mountains"}>
        <div class="absolute inset-0 bg-[linear-gradient(180deg,#16233f_0%,#2c3555_30%,#6b4a63_58%,#c97e56_78%,#3a2c3f_100%)]" />
        <svg
          class="absolute bottom-0 left-0 h-[46%] w-full"
          viewBox="0 0 1440 420"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M0,300 L180,190 L360,270 L560,150 L760,250 L980,140 L1180,240 L1440,170 L1440,420 L0,420 Z" fill="#232c47" opacity="0.75" />
          <path d="M0,350 L220,260 L420,330 L640,220 L880,320 L1120,230 L1440,300 L1440,420 L0,420 Z" fill="#141b30" opacity="0.9" />
          <path d="M0,400 L260,330 L520,390 L820,310 L1100,380 L1440,340 L1440,420 L0,420 Z" fill="#05070f" />
        </svg>
      </Show>
      <Show when={settings().wallpaper === "aurora"}>
        <div class="absolute inset-0 bg-[radial-gradient(60%_50%_at_30%_20%,rgba(88,64,148,.55),transparent_70%),radial-gradient(50%_40%_at_75%_30%,rgba(32,96,110,.4),transparent_70%),linear-gradient(180deg,#04060d,#0a0f1e)]" />
      </Show>
      <Show when={settings().wallpaper === "solid"}>
        <div class="absolute inset-0 bg-black" />
      </Show>
      <Show when={settings().wallpaper === "custom" && settings().customWallpaper}>
        <div
          class="absolute inset-0 bg-cover bg-center"
          style={`background-image:url("${settings().customWallpaper.replaceAll('"', "")}")`}
        />
      </Show>

      {/* rail */}
      <div class={railClass()}>
        <Show when={settings().showClock && settings().barStyle === "main"}>
          <div class="flex shrink-0 items-center gap-2.5 rounded-[18px] px-3 py-2" style={panelStyle()}>
            <div class="font-display text-[19px] leading-none">{clockTime()}</div>
            <div class="text-[10px] leading-tight text-white/60">
              {now().toLocaleDateString(undefined, { weekday: "short" })}
              <br />
              {now().getDate()}
            </div>
          </div>
        </Show>

        <div class="rounded-[20px] p-2" style={panelStyle()}>
          <div class="grid grid-cols-3 gap-1.5">
            <For each={APPS}>
              {(app) => {
                const Icon = app.icon;
                const isOpen = () => windows.some((win) => win.id === app.id);
                return (
                  <button
                    type="button"
                    title={app.label}
                    aria-label={app.label}
                    aria-pressed={isOpen()}
                    class={`grid h-9 w-9 place-items-center justify-self-center rounded-full transition-colors ${
                      isOpen() ? "text-black" : "bg-white/[0.05] text-white/75 hover:bg-white/[0.11] hover:text-white"
                    }`}
                    style={isOpen() ? { background: "var(--pluto-accent)" } : undefined}
                    onClick={() => launchBuiltin(app.id)}
                  >
                    <Icon size={17} />
                  </button>
                );
              }}
            </For>
            <button
              type="button"
              title="Switch to TTY"
              aria-label="Switch to TTY"
              class="grid h-9 w-9 place-items-center justify-self-center rounded-full bg-white/[0.05] text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
              onClick={() => props.onExit("tty")}
            >
              <TerminalSquare size={17} />
            </button>
            <Show when={settings().showSearch}><button
              type="button"
              title="Search apps"
              aria-label="Search apps"
              class="grid h-9 w-9 place-items-center justify-self-center rounded-full bg-white/[0.05] text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
              onClick={openLauncher}
            >
              <Search size={16} />
            </button></Show>
          </div>
          <Show when={installedApps().some((pkg) => classifyInstalledApp(pkg) === "app")}>
            <div class="mt-1.5 grid max-h-28 grid-cols-3 gap-1.5 overflow-y-auto border-t border-white/10 pt-1.5">
              <For each={installedApps().filter((pkg) => classifyInstalledApp(pkg) === "app")}>
                {(pkg) => (
                  <button
                    type="button"
                    title={`${pkg.name} (${pkg.id})`}
                    aria-label={pkg.name}
                    class="grid h-9 w-9 place-items-center justify-self-center rounded-full bg-white/[0.05] text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
                    onClick={() => launchInstalled(pkg)}
                  >
                    <Package size={16} />
                  </button>
                )}
              </For>
            </div>
          </Show>
        </div>

        <Show when={settings().showSession && settings().barStyle === "main"}>
          <div class="rounded-[18px] px-3 py-2.5" style={panelStyle()}>
            <div class="text-[12px] font-medium">cosmos@tty1</div>
            <div class="mt-0.5 text-[11px] text-white/50">Pluto session</div>
            <button
              type="button"
              class="mt-2 w-full rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-white/85 transition-colors hover:bg-white/[0.14]"
              onClick={() => props.onExit("tty")}
            >
              Switch to TTY
            </button>
            <button
              type="button"
              class="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-full px-3 py-1 text-[11px] text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white/75"
              onClick={() => props.onExit("lock")}
            >
              <Lock size={12} /> Lock
            </button>
            <button
              type="button"
              class="mt-1.5 w-full rounded-full px-3 py-1 text-[11px] text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white/75"
              onClick={() => props.onExit("logout")}
            >
              Log out
            </button>
          </div>
        </Show>
      </div>

      {/* status pill + quick settings */}
      <Show when={settings().showStatus}>
        <div class={statusClass()}>
          <Show when={qsOpen()}>
            <div
              class={`absolute ${settings().railSide === "bottom" ? "top-full right-0 mt-2" : "bottom-full left-0 mb-2"}`}
            >
              <QuickSettings
                panelStyle={panelStyle()}
                brightness={brightness()}
                onBrightness={setBrightness}
                night={nightLight()}
                onNight={setNightLight}
                dark={settings().theme !== "paper"}
                onDarkToggle={() => applySettings({ theme: settings().theme === "paper" ? "monochrome" : "paper" })}
                windowsCount={windows.filter((w) => !w.minimized).length}
                onFocusFirst={() => {
                  const first = windows[0];
                  if (first) focusWindow(first.id);
                }}
                onOpenSettings={() => {
                  setQsOpen(false);
                  launchBuiltin("settings");
                }}
                onLock={() => props.onExit("lock")}
                onPowerOff={() => props.onExit("poweroff")}
              />
            </div>
          </Show>
          <div class="flex items-center gap-1 rounded-full p-1.5" style={panelStyle()}>
            <button
              type="button"
              class="rounded-full p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              title="Quick settings"
              aria-label="Quick settings"
              aria-expanded={qsOpen()}
              onClick={() => setQsOpen((open) => !open)}
            >
              <Wifi size={15} />
            </button>
            <button
              type="button"
              class="rounded-full p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              title="Reboot"
              aria-label="Reboot"
              onClick={() => props.onExit("reboot")}
            >
              <RotateCw size={15} />
            </button>
            <button
              type="button"
              class="rounded-full p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
              title="Power off"
              aria-label="Power off"
              onClick={() => props.onExit("poweroff")}
            >
              <Power size={15} />
            </button>
          </div>
        </div>
      </Show>

      {/* windows */}
      <For each={windows}>
        {(win) => {
          const meta = builtinById(win.id);
          const Icon = win.installed ? Package : win.editorPath ? FileText : meta!.icon;
          return (
            <Show when={!win.minimized}>
              <div
                ref={(el) => animateWindowIn(el, win.id)}
                class="absolute flex flex-col overflow-hidden rounded-xl border border-white/10 shadow-2xl shadow-black/50"
                style={{
                  left: `${win.x}px`,
                  top: `${win.y}px`,
                  width: `${win.w}px`,
                  height: `${win.h}px`,
                  "max-width": "94vw",
                  "max-height": "88vh",
                  "z-index": win.z,
                  background: "var(--pluto-window)",
                  "backdrop-filter": `blur(${settings().blur}px)`,
                  "border-radius": `${settings().windowRadius}px`,
                }}
                onPointerDown={() => focusWindow(win.id)}
              >
                <div
                  class="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 bg-white/[0.04] px-3 active:cursor-grabbing"
                  onPointerDown={(event) => dragStart(event, win.id)}
                >
                  <Icon size={14} class="text-white/60" />
                  <span class="flex-1 truncate text-[12.5px] text-white/85">{win.label}</span>
                  <button
                    type="button"
                    class="rounded-md p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    aria-label={`Minimize ${win.label}`}
                    onClick={() => patchWindow(win.id, { minimized: true })}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <Minus size={14} />
                  </button>
                  <button
                    type="button"
                    class="rounded-md p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    aria-label={`Close ${win.label}`}
                    onClick={() => closeWindow(win.id)}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div class="relative min-h-0 flex-1">
                  {renderContent(win)}
                  {resizeHandles(win.id)}
                </div>
              </div>
            </Show>
          );
        }}
      </For>

      {/* launcher */}
      <Show when={launcherOpen()}>
        <div
          class="absolute inset-0 z-50 grid place-items-center bg-black/30"
          onClick={() => setLauncherOpen(false)}
        >
          <div
            ref={(el) => {
              if (el && animEnabled()) {
                gsap.fromTo(
                  el,
                  { opacity: 0, y: 14, scale: 0.98 },
                  { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: "power2.out", clearProps: "transform" },
                );
              }
            }}
            class="w-[min(560px,92vw)] rounded-2xl p-4 shadow-2xl shadow-black/60"
            style={panelStyle()}
            onClick={(event) => event.stopPropagation()}
          >
            <div class="flex items-center gap-2 border-b border-white/10 pb-3">
              <input
                ref={searchInput}
                value={query()}
                placeholder="Start typing to search"
                class="min-w-0 flex-1 bg-transparent font-display text-[17px] text-white outline-none placeholder:text-white/35"
                onInput={(event) => setQuery(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    const m = launcherMatches();
                    const firstBuiltin = m.builtin[0];
                    const firstInstalled = m.windowApps[0];
                    if (firstBuiltin) launchBuiltin(firstBuiltin.id);
                    else if (firstInstalled) launchInstalled(firstInstalled);
                    else if (m.cliTools[0]) props.onExit("tty");
                  }
                }}
                aria-label="Search apps"
              />
              <Search size={17} class="shrink-0 text-white/40" />
            </div>
            <div
              class="mt-3 grid max-h-[50vh] gap-2.5 overflow-y-auto"
              style={{ "grid-template-columns": `repeat(${settings().launcherColumns}, minmax(0, 1fr))` }}
            >
              <Show when={launcherMatches().builtin.length > 0 || launcherMatches().windowApps.length > 0}>
                <div class="col-span-3 pt-1 text-[10px] uppercase tracking-[0.18em] text-white/35">Apps</div>
              </Show>
              <For each={launcherMatches().builtin}>
                {(app) => {
                  const Icon = app.icon;
                  return (
                    <button
                      type="button"
                      class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                      onClick={() => launchBuiltin(app.id)}
                    >
                      <Icon size={18} style={{ color: "var(--pluto-accent)" }} />
                      <span class="text-[13px] text-white/85">{app.label}</span>
                    </button>
                  );
                }}
              </For>
              <For each={launcherMatches().windowApps}>
                {(pkg) => (
                  <button
                    type="button"
                    class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                    onClick={() => launchInstalled(pkg)}
                  >
                    <Package size={18} style={{ color: "var(--pluto-accent)" }} />
                    <span class="min-w-0">
                      <span class="block truncate text-[13px] text-white/85">{pkg.name}</span>
                      <span class="block truncate text-[10px] text-white/40">{pkg.id}</span>
                    </span>
                  </button>
                )}
              </For>
              <Show when={launcherMatches().cliTools.length > 0}>
                <div class="col-span-3 pt-1 text-[10px] uppercase tracking-[0.18em] text-white/35">Tools (TTY)</div>
              </Show>
              <For each={launcherMatches().cliTools}>
                {(pkg) => (
                  <button
                    type="button"
                    class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                    onClick={() => props.onExit("tty")}
                    title="CLI tool — use it in the TTY"
                  >
                    <TerminalSquare size={18} class="text-white/60" />
                    <span class="min-w-0">
                      <span class="block truncate text-[13px] text-white/85">{pkg.name}</span>
                      <span class="block truncate text-[10px] text-white/40">TTY tool</span>
                    </span>
                  </button>
                )}
              </For>
              <Show
                when={
                  launcherMatches().builtin.length === 0 &&
                  launcherMatches().windowApps.length === 0 &&
                  launcherMatches().cliTools.length === 0
                }
              >
                <div class="col-span-3 py-6 text-center text-[13px] text-white/40">
                  No apps match “{query()}”
                </div>
              </Show>
            </div>
          </div>
        </div>
      </Show>
    </div>
  );
}
