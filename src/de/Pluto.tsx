import { For, Show, createMemo, createSignal, onCleanup, onMount, type JSX } from "solid-js";
import {
  Calculator,
  Folder,
  Globe,
  Minus,
  Power,
  RotateCw,
  Search,
  TerminalSquare,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-solid";
import { VenusApp } from "./apps/Venus";
import { CalculatorApp } from "./apps/Calculator";
import { BrowserApp } from "./apps/Browser";

export type PlutoExitReason = "tty" | "poweroff" | "reboot";

interface PlutoProps {
  onExit: (reason: PlutoExitReason) => void;
}

type AppId = "venus" | "calc" | "browser";

interface WinState {
  id: AppId;
  x: number;
  y: number;
  w: number;
  h: number;
  minimized: boolean;
  z: number;
}

const APPS: Array<{
  id: AppId;
  label: string;
  icon: typeof Folder;
  w: number;
  h: number;
  render: () => JSX.Element;
}> = [
  { id: "venus", label: "Venus", icon: Folder, w: 760, h: 470, render: () => <VenusApp /> },
  { id: "calc", label: "Calculator", icon: Calculator, w: 300, h: 440, render: () => <CalculatorApp /> },
  { id: "browser", label: "Web Browser", icon: Globe, w: 880, h: 560, render: () => <BrowserApp /> },
];

function appById(id: AppId) {
  return APPS.find((app) => app.id === id)!;
}

/**
 * Pluto — the Cosmos desktop environment. Design: quiet glass pills on a
 * dusk mountain wallpaper (Butterfly Pond), centred search launcher, small
 * draggable windows for Venus (files), Calculator and Web Browser.
 */
export function Pluto(props: PlutoProps) {
  const [windows, setWindows] = createSignal<WinState[]>([]);
  const [launcherOpen, setLauncherOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [now, setNow] = createSignal(new Date());
  const [wifiOn, setWifiOn] = createSignal(true);
  const [muted, setMuted] = createSignal(false);
  let zCounter = 10;
  let searchInput: HTMLInputElement | undefined;

  const patchWindow = (id: AppId, patch: Partial<WinState>): void => {
    setWindows((previous) =>
      previous.map((win) => (win.id === id ? { ...win, ...patch } : win)),
    );
  };

  const launch = (id: AppId): void => {
    setLauncherOpen(false);
    setQuery("");
    const existing = windows().find((win) => win.id === id);
    zCounter += 1;
    if (existing) {
      patchWindow(id, { minimized: false, z: zCounter });
      return;
    }
    const app = appById(id);
    const offset = windows().length * 34;
    setWindows((previous) => [
      ...previous,
      {
        id,
        x: Math.max(170, 210 + offset),
        y: Math.max(56, 84 + offset),
        w: app.w,
        h: app.h,
        minimized: false,
        z: zCounter,
      },
    ]);
  };

  const matches = createMemo(() =>
    APPS.filter((app) => app.label.toLowerCase().includes(query().trim().toLowerCase())),
  );

  const dragStart = (event: PointerEvent, id: AppId): void => {
    const win = windows().find((w) => w.id === id);
    if (!win) return;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const startX = event.clientX - win.x;
    const startY = event.clientY - win.y;
    const move = (moveEvent: PointerEvent): void => {
      patchWindow(id, {
        x: Math.max(0, moveEvent.clientX - startX),
        y: Math.max(0, moveEvent.clientY - startY),
      });
    };
    const up = (): void => {
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
  };

  onMount(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => window.clearInterval(timer));

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Meta") {
        event.preventDefault();
        setLauncherOpen((open) => !open);
        return;
      }
      if (event.ctrlKey && (event.key === "k" || event.key === "K")) {
        event.preventDefault();
        setLauncherOpen((open) => !open);
        return;
      }
      if (event.key === "Escape") setLauncherOpen(false);
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  const clockTime = (): string =>
    now().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const clockDay = (): string =>
    `${now().toLocaleDateString(undefined, { weekday: "short" })} ${now().getDate()}`;

  const openLauncher = (): void => {
    setLauncherOpen(true);
    queueMicrotask(() => searchInput?.focus());
  };

  return (
    <div class="relative h-full w-full overflow-hidden bg-[#05070f] text-white select-none">
      {/* wallpaper: dusk sky + layered mountains (self-contained SVG) */}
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

      {/* left rail */}
      <div class="absolute left-3 top-3 flex w-[148px] flex-col gap-2">
        <div class="flex items-center gap-2.5 rounded-[18px] bg-black/35 px-3 py-2 backdrop-blur-md">
          <div class="font-display text-[19px] leading-none">{clockTime()}</div>
          <div class="text-[10px] leading-tight text-white/60">
            {now().toLocaleDateString(undefined, { weekday: "short" })}
            <br />
            {now().getDate()}
          </div>
        </div>

        <div class="grid grid-cols-3 gap-1.5 rounded-[20px] bg-black/35 p-2 backdrop-blur-md">
          <For each={APPS}>
            {(app) => {
              const Icon = app.icon;
              const isOpen = () => windows().some((win) => win.id === app.id);
              return (
                <button
                  type="button"
                  title={app.label}
                  aria-label={app.label}
                  aria-pressed={isOpen()}
                  class={`grid h-9 w-9 place-items-center justify-self-center rounded-full transition-colors ${
                    isOpen() ? "bg-white/[0.16] text-white" : "bg-white/[0.05] text-white/75 hover:bg-white/[0.11] hover:text-white"
                  }`}
                  onClick={() => launch(app.id)}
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
          <button
            type="button"
            title="Search apps"
            aria-label="Search apps"
            class="grid h-9 w-9 place-items-center justify-self-center rounded-full bg-white/[0.05] text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
            onClick={openLauncher}
          >
            <Search size={16} />
          </button>
          <button
            type="button"
            title="Power off"
            aria-label="Power off"
            class="grid h-9 w-9 place-items-center justify-self-center rounded-full bg-white/[0.05] text-white/75 transition-colors hover:bg-white/[0.11] hover:text-white"
            onClick={() => props.onExit("poweroff")}
          >
            <Power size={16} />
          </button>
        </div>

        <div class="rounded-[18px] bg-black/35 px-3 py-2.5 backdrop-blur-md">
          <div class="text-[12px] font-medium">cosmos@tty1</div>
          <div class="mt-0.5 text-[11px] text-white/50">Pluto session</div>
          <button
            type="button"
            class="mt-2 w-full rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-white/85 transition-colors hover:bg-white/[0.14]"
            onClick={() => props.onExit("tty")}
          >
            Switch to TTY
          </button>
        </div>
      </div>

      {/* bottom-left status pill */}
      <div class="absolute bottom-3 left-3 flex items-center gap-1 rounded-full bg-black/35 p-1.5 backdrop-blur-md">
        <button
          type="button"
          class="rounded-full p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
          title={wifiOn() ? "Wi-Fi on" : "Wi-Fi off"}
          aria-label={wifiOn() ? "Wi-Fi on" : "Wi-Fi off"}
          onClick={() => setWifiOn((on) => !on)}
        >
          {wifiOn() ? <Wifi size={15} /> : <WifiOff size={15} />}
        </button>
        <button
          type="button"
          class="rounded-full p-1.5 text-white/75 transition-colors hover:bg-white/10 hover:text-white"
          title={muted() ? "Unmute" : "Mute"}
          aria-label={muted() ? "Unmute" : "Mute"}
          onClick={() => setMuted((m) => !m)}
        >
          {muted() ? <VolumeX size={15} /> : <Volume2 size={15} />}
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
      </div>

      {/* windows */}
      <For each={windows()}>
        {(win) => {
          const app = appById(win.id);
          const Icon = app.icon;
          return (
            <Show when={!win.minimized}>
              <div
                class="absolute flex flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0b0e16]/95 shadow-2xl shadow-black/50 backdrop-blur-md"
                style={{
                  left: `${win.x}px`,
                  top: `${win.y}px`,
                  width: `${win.w}px`,
                  height: `${win.h}px`,
                  "max-width": "94vw",
                  "max-height": "88vh",
                  "z-index": win.z,
                }}
                onPointerDown={() => {
                  zCounter += 1;
                  patchWindow(win.id, { z: zCounter });
                }}
              >
                <div
                  class="flex h-9 shrink-0 cursor-grab touch-none items-center gap-2 bg-white/[0.04] px-3 active:cursor-grabbing"
                  onPointerDown={(event) => dragStart(event, win.id)}
                >
                  <Icon size={14} class="text-white/60" />
                  <span class="flex-1 truncate text-[12.5px] text-white/85">{app.label}</span>
                  <button
                    type="button"
                    class="rounded-md p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    aria-label={`Minimize ${app.label}`}
                    onClick={() => patchWindow(win.id, { minimized: true })}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <Minus size={14} />
                  </button>
                  <button
                    type="button"
                    class="rounded-md p-1 text-white/50 transition-colors hover:bg-white/10 hover:text-white"
                    aria-label={`Close ${app.label}`}
                    onClick={() => setWindows((previous) => previous.filter((w) => w.id !== win.id))}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div class="min-h-0 flex-1">{app.render()}</div>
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
            class="w-[min(560px,92vw)] rounded-2xl bg-[#14161d]/90 p-4 shadow-2xl shadow-black/60 backdrop-blur-xl"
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
                    const first = matches()[0];
                    if (first) launch(first.id);
                  }
                }}
                aria-label="Search apps"
              />
              <Search size={17} class="shrink-0 text-white/40" />
            </div>
            <div class="mt-3 grid grid-cols-3 gap-2.5">
              <For each={matches()}>
                {(app) => {
                  const Icon = app.icon;
                  return (
                    <button
                      type="button"
                      class="flex h-24 flex-col justify-between rounded-xl bg-white/[0.06] p-3 text-left transition-colors hover:bg-white/[0.11]"
                      onClick={() => launch(app.id)}
                    >
                      <Icon size={18} class="text-white/80" />
                      <span class="text-[13px] text-white/85">{app.label}</span>
                    </button>
                  );
                }}
              </For>
              <Show when={matches().length === 0}>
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
