import { For, Show, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import gsap from "gsap";
import { createStore, produce } from "solid-js/store";
import {
  Lock,
  Minus,
  Package,
  Power,
  RotateCw,
  Search,
  TerminalSquare,
  X,
} from "lucide-solid";
import { kernel } from "../lib/bridge";
import type { Spacenite } from "../init/spacenite";
import { DolphinApp } from "./apps/Dolphin";
import { KCalcApp } from "./apps/KCalc";
import { KonsoleApp } from "./apps/Konsole";
import { KateApp } from "./apps/Kate";
import { DiscoverApp } from "./apps/Discover";
import { KdeSettingsApp } from "./apps/KdeSettings";
import {
  InstalledAppFrame,
  classifyInstalledApp,
  loadInstalledApps,
  type InstalledAppInfo,
} from "./apps/InstalledApp";
import {
  DEFAULT_KDE_SETTINGS,
  loadKdeSettings,
  saveKdeSettings,
  themeById,
  type KdeSettings,
} from "./settings";
import bananaWallpaper from "../assets/kde-banana.jpg";
import dolphinIcon from "../assets/kde/icons/dolphin.svg";
import konsoleIcon from "../assets/kde/icons/konsole.svg";
import kcalcIcon from "../assets/kde/icons/kcalc.svg";
import kateIcon from "../assets/kde/icons/kate.svg";
import discoverIcon from "../assets/kde/icons/discover.svg";
import settingsIcon from "../assets/kde/icons/settings.svg";
import kickoffIcon from "../assets/kde/icons/kickoff.svg";
import wifiIcon from "../assets/kde/icons/wifi.svg";
import batteryIcon from "../assets/kde/icons/battery.svg";

export type KdeExitReason = "tty" | "logout" | "lock" | "poweroff" | "reboot";

interface KdeDesktopProps {
  spacenite: Spacenite;
  onExit: (reason: KdeExitReason) => void;
}

type BuiltinAppId = "dolphin" | "kcalc" | "konsole" | "kate" | "discover" | "settings";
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

const APPS: Array<{ id: BuiltinAppId; label: string; img: string; w: number; h: number }> = [
  { id: "dolphin", label: "Dolphin", img: dolphinIcon, w: 760, h: 470 },
  { id: "kcalc", label: "KCalc", img: kcalcIcon, w: 300, h: 440 },
  { id: "konsole", label: "Konsole", img: konsoleIcon, w: 880, h: 560 },
  { id: "kate", label: "Kate", img: kateIcon, w: 640, h: 480 },
  { id: "discover", label: "Discover", img: discoverIcon, w: 920, h: 600 },
  { id: "settings", label: "System Settings", img: settingsIcon, w: 920, h: 600 },
];

function builtinById(id: string) {
  return APPS.find((app) => app.id === id);
}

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

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * KDE desktop for Cosmos: Plasma-style panel (Kickoff, task manager, system
 * tray, clock), Breeze icons/colour schemes, banana wallpaper — standalone
 * user-space DE. System-layer packages (bootloader/kernel/shell) never
 * appear here; see docs/linux-layers.md.
 */
export function KdeDesktop(props: KdeDesktopProps) {
  const [windows, setWindows] = createStore<WinState[]>([]);
  const [kickoffOpen, setKickoffOpen] = createSignal(false);
  const [kickoffTab, setKickoffTab] = createSignal<"favorites" | "all">("favorites");
  const [query, setQuery] = createSignal("");
  const [now, setNow] = createSignal(new Date());
  const [settings, setSettings] = createSignal<KdeSettings>({ ...DEFAULT_KDE_SETTINGS });
  const [installedApps, setInstalledApps] = createSignal<InstalledAppInfo[]>([]);
  const [trayOpen, setTrayOpen] = createSignal(false);
  const [calendarOpen, setCalendarOpen] = createSignal(false);
  const [brightness, setBrightness] = createSignal(1);
  const [nightLight, setNightLight] = createSignal(false);
  const [hostName, setHostName] = createSignal("cosmos");
  const [uptimeText, setUptimeText] = createSignal("");
  const [wifiLines, setWifiLines] = createSignal<string[] | null>(null);
  const [batteryText, setBatteryText] = createSignal("—");
  const [diskText, setDiskText] = createSignal("—");
  let zCounter = 10;
  let searchInput: HTMLInputElement | undefined;
  const winEls = new Map<string, HTMLDivElement>();
  const prefersReduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const animEnabled = (): boolean => settings().animations && !prefersReduced;
  const theme = createMemo(() => themeById(settings().theme));

  const applySettings = (patch: Partial<KdeSettings>): void => {
    const next = { ...settings(), ...patch };
    setSettings(next);
    void saveKdeSettings(next);
  };

  const refreshInstalled = (): void => {
    void loadInstalledApps().then(setInstalledApps);
  };

  onMount(() => {
    void loadKdeSettings().then(setSettings);
    refreshInstalled();
    void kernel
      .snapshot()
      .then((snap) => {
        setHostName(snap.hostname);
        const d = Math.floor(snap.uptimeSecs / 86400);
        const h = Math.floor((snap.uptimeSecs % 86400) / 3600);
        const m = Math.floor((snap.uptimeSecs % 3600) / 60);
        setUptimeText(d > 0 ? `up ${d}d ${h}h ${m}m` : `up ${h}h ${m}m`);
        const disk = snap.disks[0];
        if (disk) setDiskText(`${disk.mount} · ${disk.percent.toFixed(0)}% used`);
      })
      .catch(() => undefined);
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (t: string, f: () => void) => void }>;
    };
    nav.getBattery?.()
      .then((b) => {
        const update = (): void => {
          setBatteryText(`${Math.round(b.level * 100)}% · ${b.charging ? "Charging" : "On battery"}`);
        };
        update();
        b.addEventListener("levelchange", update);
        b.addEventListener("chargingchange", update);
      })
      .catch(() => undefined);

    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(timer));

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Meta") {
        event.preventDefault();
        setKickoffOpen((open) => {
          if (!open) refreshInstalled();
          return !open;
        });
        return;
      }
      if (event.ctrlKey && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        setKickoffOpen((open) => {
          if (!open) refreshInstalled();
          return !open;
        });
        return;
      }
      if (event.key === "Escape") {
        setKickoffOpen(false);
        setTrayOpen(false);
        setCalendarOpen(false);
      }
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
    setKickoffOpen(false);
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

  const launchInstalled = (pkg: InstalledAppInfo): void => {
    setKickoffOpen(false);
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
      <div class="absolute left-0 top-0 h-3 w-3 cursor-nwse-resize touch-none" style={{ "z-index": 5 }} onPointerDown={(event) => resizeStart(event, id, "nw")} aria-hidden="true" />
      <div class="absolute right-0 top-0 h-3 w-3 cursor-nesw-resize touch-none" style={{ "z-index": 5 }} onPointerDown={(event) => resizeStart(event, id, "ne")} aria-hidden="true" />
      <div class="absolute bottom-0 left-0 h-3 w-3 cursor-nesw-resize touch-none" style={{ "z-index": 5 }} onPointerDown={(event) => resizeStart(event, id, "sw")} aria-hidden="true" />
      <div class="absolute bottom-0 right-0 h-5 w-5 cursor-nwse-resize touch-none" style={{ "z-index": 5 }} onPointerDown={(event) => resizeStart(event, id, "se")} aria-hidden="true">
        <div class="absolute bottom-1 right-1 h-2.5 w-2.5 border-b-2 border-r-2 border-white/30" />
      </div>
      <div class="absolute left-3 right-3 top-0 h-2 cursor-ns-resize touch-none" style={{ "z-index": 4 }} onPointerDown={(event) => resizeStart(event, id, "n")} aria-hidden="true" />
      <div class="absolute bottom-0 left-3 right-3 h-2 cursor-ns-resize touch-none" style={{ "z-index": 4 }} onPointerDown={(event) => resizeStart(event, id, "s")} aria-hidden="true" />
      <div class="absolute bottom-3 left-0 top-3 w-2 cursor-ew-resize touch-none" style={{ "z-index": 4 }} onPointerDown={(event) => resizeStart(event, id, "w")} aria-hidden="true" />
      <div class="absolute bottom-3 right-0 top-3 w-2 cursor-ew-resize touch-none" style={{ "z-index": 4 }} onPointerDown={(event) => resizeStart(event, id, "e")} aria-hidden="true" />
    </>
  );

  const launcherMatches = createMemo(() => {
    const q = query().trim().toLowerCase();
    const hit = (label: string, id: string): boolean =>
      !q || label.toLowerCase().includes(q) || id.toLowerCase().includes(q);
    return {
      builtin: APPS.filter((app) => hit(app.label, app.id)),
      windowApps: installedApps().filter(
        (pkg) => classifyInstalledApp(pkg) === "app" && hit(pkg.name, pkg.id),
      ),
    };
  });

  const scanWifi = (): void => {
    setWifiLines(["Scanning…"]);
    void kernel
      .wifiScan()
      .then((report) => {
        const lines = report.stdout.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6);
        setWifiLines(lines.length > 0 ? lines : ["No networks found"]);
      })
      .catch(() => setWifiLines(["Wi-Fi scan unavailable"]));
  };

  const clockTime = (): string =>
    now().toLocaleTimeString(undefined, {
      hour: "numeric",
      minute: "2-digit",
      hour12: !settings().clock24,
    });

  const openKickoff = (): void => {
    refreshInstalled();
    setKickoffOpen(true);
    queueMicrotask(() => searchInput?.focus());
  };

  const panelStyle = (): string =>
    `background:rgba(${theme().panelRgb},${settings().glassOpacity});backdrop-filter:blur(${settings().blur}px);-webkit-backdrop-filter:blur(${settings().blur}px)`;

  const panelClass = (): string => {
    const base = "absolute z-40 flex items-center gap-1.5 px-2";
    switch (settings().panelPosition) {
      case "top":
        return `${base} inset-x-0 top-0 flex-row`;
      case "left":
        return `${base} bottom-0 left-0 top-0 flex-col py-2`;
      case "right":
        return `${base} bottom-0 right-0 top-0 flex-col py-2`;
      default:
        return `${base} inset-x-0 bottom-0 flex-row`;
    }
  };

  const panelSizeStyle = (): Record<string, string> =>
    settings().panelPosition === "left" || settings().panelPosition === "right"
      ? { width: `${settings().panelHeight}px` }
      : { height: `${settings().panelHeight}px` };

  const kickoffClass = (): string => {
    switch (settings().panelPosition) {
      case "top":
        return "absolute left-2 top-full mt-2";
      case "left":
        return "absolute left-full top-2 ml-2";
      case "right":
        return "absolute right-full top-2 mr-2";
      default:
        return "absolute bottom-full left-2 mb-2";
    }
  };

  const trayClass = (): string => {
    switch (settings().panelPosition) {
      case "top":
        return "absolute right-2 top-full mt-2";
      case "left":
        return "absolute left-full bottom-2 ml-2";
      case "right":
        return "absolute right-full bottom-2 mr-2";
      default:
        return "absolute bottom-full right-2 mb-2";
    }
  };

  const calendarClass = (): string => {
    switch (settings().panelPosition) {
      case "top":
        return "absolute right-2 top-full mt-2";
      case "left":
        return "absolute left-full bottom-2 ml-2";
      case "right":
        return "absolute right-full bottom-2 mr-2";
      default:
        return "absolute bottom-full right-2 mb-2";
    }
  };

  const renderContent = (win: WinState): JSX.Element => {
    if (win.installed) return <InstalledAppFrame app={win.installed} />;
    if (win.editorPath) return <KateApp path={win.editorPath} name={win.label} />;
    switch (win.id) {
      case "dolphin":
        return <DolphinApp onOpenFile={launchEditor} />;
      case "kcalc":
        return <KCalcApp />;
      case "konsole":
        return (
          <KonsoleApp
            spacenite={props.spacenite}
            onOpenUrl={(url) => {
              launchBuiltin("discover");
              void url;
            }}
          />
        );
      case "kate":
        return <KateApp path="/home/cosmos/welcome.md" name="welcome.md" />;
      case "discover":
        return <DiscoverApp onPackagesChanged={() => refreshInstalled()} />;
      case "settings":
        return (
          <KdeSettingsApp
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

  const calendarCells = createMemo(() => {
    const base = now();
    const first = new Date(base.getFullYear(), base.getMonth(), 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    const cells: Array<number | null> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) cells.push(day);
    return cells;
  });

  return (
    <div
      class="relative h-full w-full select-none overflow-hidden text-white"
      style={`--kde-accent:${settings().accent};--kde-window:${theme().window};color:${theme().text};zoom:${settings().fontScale};filter:brightness(${brightness()})${nightLight() ? " sepia(0.35)" : ""}`}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setKickoffOpen(false);
          setTrayOpen(false);
          setCalendarOpen(false);
        }
      }}
    >
      {/* wallpaper */}
      <Show when={settings().wallpaper === "banana"}>
        <img src={bananaWallpaper} alt="" class="absolute inset-0 h-full w-full object-cover" draggable={false} />
      </Show>
      <Show when={settings().wallpaper === "mountains"}>
        <div class="absolute inset-0 bg-[linear-gradient(180deg,#16233f_0%,#2c3555_30%,#6b4a63_58%,#c97e56_78%,#3a2c3f_100%)]" />
        <svg class="absolute bottom-0 left-0 h-[46%] w-full" viewBox="0 0 1440 420" preserveAspectRatio="none" aria-hidden="true">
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

      {/* windows */}
      <For each={windows}>
        {(win) => {
          const meta = builtinById(win.id);
          return (
            <Show when={!win.minimized}>
              <div
                ref={(el) => animateWindowIn(el, win.id)}
                class="absolute flex flex-col overflow-hidden shadow-2xl shadow-black/50"
                style={{
                  left: `${win.x}px`,
                  top: `${win.y}px`,
                  width: `${win.w}px`,
                  height: `${win.h}px`,
                  "max-width": "94vw",
                  "max-height": "88vh",
                  "z-index": win.z,
                  background: "var(--kde-window)",
                  "backdrop-filter": `blur(${settings().blur}px)`,
                  "border-radius": `${settings().windowRadius}px`,
                }}
                onPointerDown={() => focusWindow(win.id)}
              >
                <div
                  class="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 bg-white/[0.04] px-3 active:cursor-grabbing"
                  onPointerDown={(event) => dragStart(event, win.id)}
                >
                  <Show
                    when={meta?.img}
                    fallback={<Package size={14} class="text-white/60" />}
                  >
                    <img src={meta!.img} alt="" class="h-4 w-4" draggable={false} />
                  </Show>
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

      {/* panel */}
      <div class={panelClass()} style={{ ...panelSizeStyle(), ...{ background: `rgba(${theme().panelRgb},${settings().glassOpacity})`, "backdrop-filter": `blur(${settings().blur}px)` } }}>
        <button
          type="button"
          class="grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors hover:bg-white/10"
          title="Kickoff"
          aria-label="Kickoff application launcher"
          aria-expanded={kickoffOpen()}
          onClick={() => {
            setTrayOpen(false);
            setCalendarOpen(false);
            if (!kickoffOpen()) refreshInstalled();
            setKickoffOpen((open) => !open);
          }}
        >
          <img src={kickoffIcon} alt="" class="h-6 w-6" draggable={false} />
        </button>

        <Show when={settings().showTasks}>
          <div class="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
            <For each={windows}>
              {(win) => {
                const meta = builtinById(win.id);
                return (
                  <button
                    type="button"
                    class={`flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] transition-colors ${
                      win.minimized ? "text-white/50 hover:bg-white/[0.07]" : "text-white"
                    }`}
                    style={!win.minimized ? { background: "color-mix(in srgb, var(--kde-accent) 22%, transparent)" } : undefined}
                    onClick={() => (win.minimized ? focusWindow(win.id) : patchWindow(win.id, { minimized: true }))}
                  >
                    <Show
                      when={meta?.img}
                      fallback={<Package size={15} class="shrink-0" />}
                    >
                      <img src={meta!.img} alt="" class="h-[18px] w-[18px] shrink-0" draggable={false} />
                    </Show>
                    <span class="max-w-[130px] truncate">{win.label}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        <div class="flex-1" />

        <Show when={settings().showTray}>
          <button
            type="button"
            class="grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors hover:bg-white/10"
            title="System tray"
            aria-label="System tray"
            aria-expanded={trayOpen()}
            onClick={() => {
              setKickoffOpen(false);
              setCalendarOpen(false);
              setTrayOpen((open) => !open);
            }}
          >
            <img src={wifiIcon} alt="" class="h-5 w-5" draggable={false} />
          </button>
        </Show>

        <Show when={settings().showClock}>
          <button
            type="button"
            class="shrink-0 rounded-lg px-2.5 py-1 text-right transition-colors hover:bg-white/10"
            title="Calendar"
            aria-label="Clock and calendar"
            aria-expanded={calendarOpen()}
            onClick={() => {
              setKickoffOpen(false);
              setTrayOpen(false);
              setCalendarOpen((open) => !open);
            }}
          >
            <span class="block text-[13px] font-medium leading-tight tabular-nums">{clockTime()}</span>
            <span class="block text-[10px] leading-tight text-white/50">
              {now().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
            </span>
          </button>
        </Show>

        {/* Kickoff */}
        <Show when={kickoffOpen()}>
          <div class={kickoffClass()}>
            <div
              ref={(el) => {
                if (el && animEnabled()) {
                  gsap.fromTo(
                    el,
                    { opacity: 0, y: 10, scale: 0.98 },
                    { opacity: 1, y: 0, scale: 1, duration: 0.22, ease: "power2.out", clearProps: "transform" },
                  );
                }
              }}
              class="w-[min(560px,92vw)] rounded-2xl p-4 shadow-2xl shadow-black/60"
              style={panelStyle()}
            >
              <div class="flex items-center gap-2 border-b border-white/10 pb-3">
                <input
                  ref={searchInput}
                  value={query()}
                  placeholder="Search applications"
                  class="min-w-0 flex-1 bg-transparent font-display text-[16px] text-white outline-none placeholder:text-white/35"
                  onInput={(event) => setQuery(event.currentTarget.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      const m = launcherMatches();
                      if (m.builtin[0]) launchBuiltin(m.builtin[0].id);
                      else if (m.windowApps[0]) launchInstalled(m.windowApps[0]);
                    }
                  }}
                  aria-label="Search applications"
                />
                <Search size={16} class="shrink-0 text-white/40" />
              </div>
              <div class="mt-3 flex gap-1.5">
                <button
                  type="button"
                  class={`rounded-full px-3 py-1 text-[12px] transition-colors ${kickoffTab() === "favorites" ? "bg-white/85 font-medium text-black" : "bg-white/[0.06] text-white/70 hover:bg-white/[0.11]"}`}
                  onClick={() => setKickoffTab("favorites")}
                >
                  Favorites
                </button>
                <button
                  type="button"
                  class={`rounded-full px-3 py-1 text-[12px] transition-colors ${kickoffTab() === "all" ? "bg-white/85 font-medium text-black" : "bg-white/[0.06] text-white/70 hover:bg-white/[0.11]"}`}
                  onClick={() => setKickoffTab("all")}
                >
                  All Applications
                </button>
              </div>
              <div
                class="mt-3 grid max-h-[46vh] gap-2.5 overflow-y-auto"
                style={{ "grid-template-columns": `repeat(${settings().launcherColumns}, minmax(0, 1fr))` }}
              >
                <For each={launcherMatches().builtin}>
                  {(app) => (
                    <Show when={kickoffTab() === "all" || app.id !== "settings"}>
                      <button
                        type="button"
                        class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                        onClick={() => launchBuiltin(app.id)}
                      >
                        <img src={app.img} alt="" class="h-7 w-7" draggable={false} />
                        <span class="text-[13px] text-white/85">{app.label}</span>
                      </button>
                    </Show>
                  )}
                </For>
                <For each={launcherMatches().windowApps}>
                  {(pkg) => (
                    <button
                      type="button"
                      class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                      onClick={() => launchInstalled(pkg)}
                    >
                      <Package size={22} style={{ color: "var(--kde-accent)" }} />
                      <span class="min-w-0">
                        <span class="block truncate text-[13px] text-white/85">{pkg.name}</span>
                        <span class="block truncate text-[10px] text-white/40">{pkg.id}</span>
                      </span>
                    </button>
                  )}
                </For>
                <Show when={launcherMatches().builtin.length === 0 && launcherMatches().windowApps.length === 0}>
                  <div class="col-span-full py-6 text-center text-[13px] text-white/40">
                    No applications match “{query()}”
                  </div>
                </Show>
              </div>
              <div class="mt-3 flex items-center justify-between border-t border-white/10 pt-3">
                <button type="button" class="text-[12px] text-white/60 transition-colors hover:text-white" onClick={() => launchBuiltin("settings")}>
                  System Settings
                </button>
                <span class="flex items-center gap-3 text-[12px] text-white/60">
                  <button type="button" class="flex items-center gap-1 transition-colors hover:text-white" onClick={() => props.onExit("lock")}>
                    <Lock size={13} /> Lock
                  </button>
                  <button type="button" class="transition-colors hover:text-white" onClick={() => props.onExit("logout")}>
                    Log out
                  </button>
                  <button type="button" class="flex items-center gap-1 transition-colors hover:text-white" onClick={() => props.onExit("poweroff")}>
                    <Power size={13} /> Power off
                  </button>
                </span>
              </div>
            </div>
          </div>
        </Show>

        {/* system tray popover */}
        <Show when={trayOpen()}>
          <div class={trayClass()}>
            <div class="w-[320px] rounded-2xl p-4 shadow-2xl shadow-black/60" style={panelStyle()}>
              <div class="flex items-center gap-3">
                <span class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.09] font-display text-[14px] font-semibold">C</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-[13.5px] font-medium">cosmos@{hostName()}</span>
                  <span class="block truncate text-[11px] text-white/50">{uptimeText() || "uptime unknown"}</span>
                </span>
              </div>
              <div class="mt-3 flex items-center gap-2">
                <span class="text-[11px] text-white/50">Brightness</span>
                <input
                  type="range" min="0.55" max="1.25" step="0.01" value={brightness()}
                  class="min-w-0 flex-1 accent-white"
                  onInput={(event) => setBrightness(Number(event.currentTarget.value))}
                  aria-label="Brightness"
                />
              </div>
              <div class="mt-2 flex items-center justify-between rounded-xl bg-white/[0.05] px-3 py-2">
                <span class="text-[12.5px] text-white/85">Night light</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={nightLight()}
                  aria-label="Night light"
                  class={`relative h-6 w-11 rounded-full transition-colors ${nightLight() ? "bg-[var(--kde-accent)]" : "bg-white/15"}`}
                  onClick={() => setNightLight((v) => !v)}
                >
                  <span class={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${nightLight() ? "left-[22px]" : "left-0.5"}`} />
                </button>
              </div>
              <button
                type="button"
                class="mt-2 flex w-full items-center gap-2.5 rounded-xl bg-white/[0.05] px-3 py-2 text-left transition-colors hover:bg-white/[0.09]"
                onClick={() => scanWifi()}
              >
                <img src={wifiIcon} alt="" class="h-5 w-5 shrink-0" draggable={false} />
                <span class="min-w-0 flex-1 truncate text-[12.5px]">Wi-Fi networks</span>
                <span class="text-[11px] text-white/40">Scan</span>
              </button>
              <Show when={wifiLines()}>
                <div class="mt-1.5 max-h-28 overflow-y-auto rounded-xl bg-black/30 px-3 py-2">
                  <For each={wifiLines()!}>
                    {(line) => <div class="truncate py-0.5 font-mono text-[11px] text-white/75">{line}</div>}
                  </For>
                </div>
              </Show>
              <div class="mt-2 grid grid-cols-2 gap-2 text-[12px]">
                <div class="rounded-xl bg-white/[0.05] px-3 py-2">
                  <div class="text-white/40">Battery</div>
                  <div class="mt-0.5 truncate">{batteryText()}</div>
                </div>
                <div class="rounded-xl bg-white/[0.05] px-3 py-2">
                  <div class="text-white/40">Disk</div>
                  <div class="mt-0.5 truncate">{diskText()}</div>
                </div>
              </div>
              <div class="mt-3 flex items-center justify-between border-t border-white/10 pt-3 text-[12px] text-white/60">
                <button type="button" class="flex items-center gap-1 transition-colors hover:text-white" onClick={() => props.onExit("lock")}>
                  <Lock size={13} /> Lock
                </button>
                <button type="button" class="flex items-center gap-1 transition-colors hover:text-white" onClick={() => props.onExit("reboot")}>
                  <RotateCw size={13} /> Reboot
                </button>
                <button type="button" class="flex items-center gap-1 transition-colors hover:text-white" onClick={() => props.onExit("poweroff")}>
                  <Power size={13} /> Power off
                </button>
              </div>
            </div>
          </div>
        </Show>

        {/* calendar popup */}
        <Show when={calendarOpen()}>
          <div class={calendarClass()}>
            <div class="w-[288px] rounded-2xl p-4 shadow-2xl shadow-black/60" style={panelStyle()}>
              <div class="mb-2 text-center font-display text-[15px] font-medium">
                {now().toLocaleDateString(undefined, { month: "long", year: "numeric" })}
              </div>
              <div class="mb-1 grid grid-cols-7 text-center text-[10px] text-white/40">
                <For each={WEEKDAYS}>{(day) => <span>{day.slice(0, 2)}</span>}</For>
              </div>
              <div class="grid grid-cols-7 gap-1">
                <For each={calendarCells()}>
                  {(day) => (
                    <Show when={day !== null} fallback={<span class="py-1.5" />}>
                      <span
                        class={`rounded-lg py-1.5 text-center text-[12.5px] tabular-nums ${
                          day === now().getDate() ? "font-semibold text-black" : "text-white/75"
                        }`}
                        style={day === now().getDate() ? { background: "var(--kde-accent)" } : undefined}
                      >
                        {day}
                      </span>
                    </Show>
                  )}
                </For>
              </div>
              <div class="mt-2 border-t border-white/10 pt-2 text-center text-[12px] text-white/50">
                {now().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}
              </div>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
