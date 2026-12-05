import { For, type JSX } from "solid-js";
import {
  PLUTO_ACCENTS,
  PLUTO_THEMES,
  PLUTO_WALLPAPERS,
  type PlutoSettings,
} from "../settings";

export interface SystemProfileOptions {
  currentShell: () => string;
  currentBootloader: () => string;
  currentKernel: () => string;
  shells: Array<{ name: string; installed: boolean }>;
  bootloaders: Array<{ name: string; installed: boolean }>;
  kernels: Array<{ name: string; label: string; installed: boolean }>;
  onSelectShell: (name: string) => void;
  onSelectBootloader: (name: string) => void;
  onSelectKernel: (name: string) => void;
}

interface SettingsProps {
  settings: PlutoSettings;
  onChange: (patch: Partial<PlutoSettings>) => void;
  system?: SystemProfileOptions;
}

function Toggle(props: { label: string; value: boolean; onToggle: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.value}
      class="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] text-white/80 transition-colors hover:bg-white/[0.05]"
      onClick={() => props.onToggle(!props.value)}
    >
      <span>{props.label}</span>
      <span
        class={`relative h-5 w-9 rounded-full transition-colors ${props.value ? "bg-[var(--pluto-accent)]" : "bg-white/15"}`}
      >
        <span
          class={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${props.value ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}

function Section(props: { title: string; children: JSX.Element }) {
  return (
    <section class="border-b border-white/[0.06] px-4 py-3 last:border-b-0">
      <h3 class="mb-2 text-[10px] uppercase tracking-[0.18em] text-white/35">{props.title}</h3>
      {props.children}
    </section>
  );
}

export function SettingsApp(props: SettingsProps) {
  const s = () => props.settings;
  return (
    <div class="h-full overflow-y-auto bg-[#0b0e16] text-white">
      <Section title="Theme">
        <div class="flex flex-wrap gap-1.5">
          <For each={PLUTO_THEMES}>
            {(theme) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] transition-colors ${
                  s().theme === theme.id ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.onChange({ theme: theme.id })}
              >
                {theme.label}
              </button>
            )}
          </For>
        </div>
      </Section>

      <Section title="Accent">
        <div class="flex items-center gap-2">
          <For each={PLUTO_ACCENTS}>
            {(accent) => (
              <button
                type="button"
                aria-label={`Accent ${accent}`}
                class={`h-7 w-7 rounded-full transition-transform hover:scale-110 ${s().accent === accent ? "ring-2 ring-white/80 ring-offset-2 ring-offset-[#0b0e16]" : ""}`}
                style={{ background: accent }}
                onClick={() => props.onChange({ accent })}
              />
            )}
          </For>
          <input
            type="color"
            value={s().accent}
            class="h-8 w-10 cursor-pointer rounded bg-transparent"
            aria-label="Custom accent color"
            onInput={(event) => props.onChange({ accent: event.currentTarget.value })}
          />
          <span class="font-mono text-[12px] text-white/50">{s().accent}</span>
        </div>
      </Section>

      <Section title="Wallpaper">
        <div class="flex flex-wrap gap-1.5">
          <For each={PLUTO_WALLPAPERS}>
            {(wallpaper) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] transition-colors ${
                  s().wallpaper === wallpaper.id ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.onChange({ wallpaper: wallpaper.id })}
              >
                {wallpaper.label}
              </button>
            )}
          </For>
        </div>
        {s().wallpaper === "custom" && (
          <input
            value={s().customWallpaper}
            placeholder="https://… wallpaper URL"
            class="mt-2 w-full rounded-lg bg-white/[0.06] px-3 py-2 text-[13px] text-white outline-none placeholder:text-white/35"
            onInput={(event) => props.onChange({ customWallpaper: event.currentTarget.value })}
            aria-label="Custom wallpaper URL"
          />
        )}
      </Section>

      <Section title="Glass">
        <label class="mb-1 flex items-center justify-between text-[13px] text-white/80">
          <span>Panel opacity</span>
          <span class="tabular-nums text-white/45">{Math.round(s().glassOpacity * 100)}%</span>
        </label>
        <input
          type="range"
          min="0.08"
          max="0.85"
          step="0.01"
          value={s().glassOpacity}
          class="w-full accent-white"
          onInput={(event) => props.onChange({ glassOpacity: Number(event.currentTarget.value) })}
          aria-label="Panel opacity"
        />
        <label class="mb-1 mt-3 flex items-center justify-between text-[13px] text-white/80">
          <span>Blur</span>
          <span class="tabular-nums text-white/45">{Math.round(s().blur)}px</span>
        </label>
        <input
          type="range"
          min="0"
          max="32"
          step="1"
          value={s().blur}
          class="w-full accent-white"
          onInput={(event) => props.onChange({ blur: Number(event.currentTarget.value) })}
          aria-label="Panel blur"
        />
      </Section>

      <Section title="Layout">
        <div class="mb-1 flex gap-1.5">
          <For each={["left", "bottom"] as const}>
            {(side) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] capitalize transition-colors ${
                  s().railSide === side ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.onChange({ railSide: side })}
              >
                Rail {side}
              </button>
            )}
          </For>
        </div>
        <Toggle label="Clock widget" value={s().showClock} onToggle={(v) => props.onChange({ showClock: v })} />
        <Toggle label="Session widget" value={s().showSession} onToggle={(v) => props.onChange({ showSession: v })} />
        <Toggle label="24-hour clock" value={s().clock24} onToggle={(v) => props.onChange({ clock24: v })} />
        <Toggle label="Animations" value={s().animations} onToggle={(v) => props.onChange({ animations: v })} />
      </Section>

      {props.system && (
        <Section title="System">
          <div class="mb-1 text-[12px] text-white/55">Shell (applies next TTY session)</div>
          <div class="mb-3 flex flex-wrap gap-1.5">
            {props.system.shells.map((shell) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] transition-colors ${
                  props.system!.currentShell() === shell.name
                    ? "bg-white/85 font-medium text-black"
                    : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.system!.onSelectShell(shell.name)}
              >
                {shell.name}
                {!shell.installed && <span class="opacity-50"> · not installed</span>}
              </button>
            ))}
          </div>
          <div class="mb-1 text-[12px] text-white/55">Bootloader style (applies at SpaceBootLoader)</div>
          <div class="mb-3 flex flex-wrap gap-1.5">
            {props.system.bootloaders.map((style) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] transition-colors ${
                  props.system!.currentBootloader() === style.name
                    ? "bg-white/85 font-medium text-black"
                    : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.system!.onSelectBootloader(style.name)}
              >
                {style.name}
                {!style.installed && <span class="opacity-50"> · not installed</span>}
              </button>
            ))}
          </div>
          <div class="mb-1 text-[12px] text-white/55">Kernel variant (label in fastfetch + boot log)</div>
          <div class="flex flex-wrap gap-1.5">
            {props.system.kernels.map((kernel) => (
              <button
                type="button"
                class={`rounded-full px-3 py-1.5 text-[12.5px] transition-colors ${
                  props.system!.currentKernel() === kernel.name
                    ? "bg-white/85 font-medium text-black"
                    : "bg-white/[0.07] text-white/75 hover:bg-white/[0.12]"
                }`}
                onClick={() => props.system!.onSelectKernel(kernel.name)}
              >
                {kernel.label}
                {!kernel.installed && <span class="opacity-50"> · not installed</span>}
              </button>
            ))}
          </div>
        </Section>
      )}
    </div>
  );
}
