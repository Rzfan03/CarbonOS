import { For, Show, createSignal, onMount } from "solid-js";
import {
  Bluetooth,
  Lock,
  Moon,
  Palette,
  Power,
  Settings as SettingsIcon,
  Sun,
  Wifi,
} from "lucide-solid";
import { bridgeAvailable, kernel } from "../lib/bridge";
import { duration } from "../lib/format";

interface QuickSettingsProps {
  panelStyle: string;
  brightness: number;
  onBrightness: (v: number) => void;
  night: boolean;
  onNight: (v: boolean) => void;
  dark: boolean;
  onDarkToggle: () => void;
  windowsCount: number;
  onFocusFirst: () => void;
  onOpenSettings: () => void;
  onLock: () => void;
  onPowerOff: () => void;
}

export function QuickSettings(props: QuickSettingsProps) {
  const [host, setHost] = createSignal("cosmos");
  const [uptimeSecs, setUptimeSecs] = createSignal(0);
  const [diskLine, setDiskLine] = createSignal<string | null>(null);
  const [wifiLines, setWifiLines] = createSignal<string[] | null>(null);
  const [battery, setBattery] = createSignal<{ level: number; charging: boolean } | null>(null);

  onMount(() => {
    if (!bridgeAvailable()) return;
    void kernel
      .snapshot()
      .then((snap) => {
        setHost(snap.hostname);
        setUptimeSecs(snap.uptimeSecs);
        const disk = snap.disks[0];
        if (disk) {
          setDiskLine(`${disk.mount} · ${disk.percent.toFixed(0)}% used`);
        }
      })
      .catch(() => undefined);
    const nav = navigator as Navigator & {
      getBattery?: () => Promise<{ level: number; charging: boolean; addEventListener: (t: string, f: () => void) => void }>;
    };
    nav.getBattery?.()
      .then((b) => {
        const update = (): void => {
          setBattery({ level: b.level, charging: b.charging });
        };
        update();
        b.addEventListener("levelchange", update);
        b.addEventListener("chargingchange", update);
      })
      .catch(() => undefined);
  });

  const scanWifi = (): void => {
    setWifiLines(["Scanning…"]);
    if (!bridgeAvailable()) {
      setWifiLines(["Wi-Fi scan unavailable in preview"]);
      return;
    }
    void kernel
      .wifiScan()
      .then((report) => {
        const lines = report.stdout.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 6);
        setWifiLines(lines.length > 0 ? lines : ["No networks found"]);
      })
      .catch(() => setWifiLines(["Wi-Fi scan unavailable"]));
  };

  const tile =
    "flex items-center gap-3 rounded-2xl bg-white/[0.05] px-3 py-2.5 text-left transition-colors hover:bg-white/[0.09] disabled:opacity-45";

  return (
    <div class="w-[340px] rounded-[24px] p-4 shadow-2xl shadow-black/60" style={props.panelStyle}>
      <div class="flex items-center gap-3">
        <span class="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--pluto-accent)] font-display text-[15px] font-semibold text-black">
          C
        </span>
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[14px] font-medium">cosmos@{host()}</span>
          <span class="block truncate text-[11px] text-white/50">up {duration(uptimeSecs())}</span>
        </span>
        <button type="button" class="rounded-full bg-white/[0.07] p-2 text-white/75 transition-colors hover:bg-white/[0.12]" aria-label="Settings" onClick={() => props.onOpenSettings()}>
          <SettingsIcon size={16} />
        </button>
        <button type="button" class="rounded-full bg-white/[0.07] p-2 text-white/75 transition-colors hover:bg-white/[0.12]" aria-label="Lock" onClick={() => props.onLock()}>
          <Lock size={16} />
        </button>
        <button type="button" class="rounded-full bg-white/[0.07] p-2 text-white/75 transition-colors hover:bg-white/[0.12]" aria-label="Power off" onClick={() => props.onPowerOff()}>
          <Power size={16} />
        </button>
      </div>

      <div class="mt-4 flex items-center gap-3">
        <Sun size={16} class="shrink-0 text-white/60" />
        <input
          type="range"
          min="0.55"
          max="1.25"
          step="0.01"
          value={props.brightness}
          class="flex-1 accent-white"
          onInput={(event) => props.onBrightness(Number(event.currentTarget.value))}
          aria-label="Brightness"
        />
      </div>

      <div class="mt-3 grid grid-cols-2 gap-2">
        <button type="button" class={tile} onClick={scanWifi}>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ background: "color-mix(in srgb, var(--pluto-accent) 30%, transparent)" }}>
            <Wifi size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Wi-Fi</span>
            <span class="block truncate text-[11px] text-white/45">{wifiLines() ? "Tap to rescan" : "Select network"}</span>
          </span>
        </button>
        <button type="button" class={tile} onClick={() => props.onNight(!props.night)} aria-pressed={props.night}>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <Moon size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Night light</span>
            <span class="block truncate text-[11px] text-white/45">{props.night ? "On" : "Off"}</span>
          </span>
        </button>
        <button type="button" class={tile} onClick={() => props.onDarkToggle()}>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <Palette size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Dark mode</span>
            <span class="block truncate text-[11px] text-white/45">{props.dark ? "Mono" : "Paper"}</span>
          </span>
        </button>
        <button type="button" class={tile} disabled>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <Bluetooth size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Bluetooth</span>
            <span class="block truncate text-[11px] text-white/45">Unavailable</span>
          </span>
        </button>
        <button type="button" class={tile} onClick={() => props.onOpenSettings()}>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <Palette size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Color & theme</span>
            <span class="block truncate text-[11px] text-white/45">Open settings</span>
          </span>
        </button>
        <button type="button" class={tile} onClick={() => props.onFocusFirst()}>
          <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08]">
            <SettingsIcon size={15} />
          </span>
          <span class="min-w-0">
            <span class="block truncate text-[12.5px] font-medium">Running apps</span>
            <span class="block truncate text-[11px] text-white/45">{props.windowsCount} window{props.windowsCount === 1 ? "" : "s"}</span>
          </span>
        </button>
        <div class="rounded-2xl bg-white/[0.05] px-3 py-2.5">
          <div class="text-[11px] uppercase tracking-[0.14em] text-white/40">Battery</div>
          <div class="mt-0.5 text-[12.5px] text-white/85">
            {battery() ? `${Math.round(battery()!.level * 100)}% · ${battery()!.charging ? "Charging" : "On battery"}` : "—"}
          </div>
        </div>
        <div class="rounded-2xl bg-white/[0.05] px-3 py-2.5">
          <div class="text-[11px] uppercase tracking-[0.14em] text-white/40">Disk</div>
          <div class="mt-0.5 truncate text-[12.5px] text-white/85">{diskLine() ?? "—"}</div>
        </div>
      </div>

      <Show when={wifiLines()}>
        <div class="mt-3 max-h-28 overflow-y-auto rounded-xl bg-black/30 px-3 py-2">
          <For each={wifiLines()!}>
            {(line) => <div class="truncate py-0.5 font-mono text-[11px] text-white/75">{line}</div>}
          </For>
        </div>
      </Show>
    </div>
  );
}
