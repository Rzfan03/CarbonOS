import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { kernel } from "../lib/bridge";
import type { RunMode } from "../init/spacenite";

interface SpaceBootLoaderProps {
  onBoot: (mode: RunMode) => void;
  onPowerOff: () => void;
}

interface Entry {
  mode: RunMode | "off";
  label: string;
}

const MENU: Entry[] = [
  { mode: "normal", label: 'Cosmos 0.1.0 "Aster"' },
  { mode: "off", label: "Power off" },
];

type BootStyle = "space" | "grub2" | "systemd-boot" | "refind" | "limine" | "efi-stub";

const STYLES: BootStyle[] = ["space", "grub2", "systemd-boot", "refind", "limine", "efi-stub"];

/**
 * Minimal text bootloader. Style is selected with `bootloader set <name>`
 * (persisted in /home/cosmos/.cosmos-bootloader); default is the plain
 * SpaceBootLoader menu. Styles replicate their upstream menus 1:1.
 */
export function SpaceBootLoader(props: SpaceBootLoaderProps) {
  const [selected, setSelected] = createSignal(0);
  const [countdown, setCountdown] = createSignal(5);
  const [style, setStyle] = createSignal<BootStyle>("space");
  const [arch, setArch] = createSignal("x86-64");
  let timer: number | undefined;
  let stubTimer: number | undefined;

  const bootEntry = (index: number): void => {
    const entry = MENU[index]!;
    if (entry.mode === "off") props.onPowerOff();
    else props.onBoot(entry.mode);
  };

  const stopCountdown = (): void => {
    if (timer) window.clearInterval(timer);
    timer = undefined;
  };

  createEffect(() => {
    if (style() !== "efi-stub") return;
    stopCountdown();
    stubTimer = window.setTimeout(() => bootEntry(0), 700);
  });

  onMount(() => {
    void (async () => {
      try {
        const saved = (await kernel.read("/home/cosmos/.cosmos-bootloader")).trim().toLowerCase();
        if ((STYLES as string[]).includes(saved)) setStyle(saved as BootStyle);
      } catch {
        // no preference stored; Space style stands
      }
      try {
        const app = await kernel.appInfo();
        setArch(app.arch.replace("_", "-"));
      } catch {
        // arch stays the default label
      }
    })();

    timer = window.setInterval(() => {
      setCountdown((value) => {
        if (value <= 1) {
          stopCountdown();
          bootEntry(selected());
          return 0;
        }
        return value - 1;
      });
    }, 1000);

    const onKey = (event: KeyboardEvent): void => {
      if (style() === "efi-stub") {
        if (event.key === "Enter") {
          event.preventDefault();
          bootEntry(0);
        }
        return;
      }
      if (style() === "limine") stopCountdown();
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((value) => (value + 1) % MENU.length);
        stopCountdown();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((value) => (value + MENU.length - 1) % MENU.length);
        stopCountdown();
      } else if (event.key === "Enter") {
        event.preventDefault();
        bootEntry(selected());
      } else if (event.key === "Escape") {
        stopCountdown();
      }
    };

    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      stopCountdown();
      if (stubTimer) window.clearTimeout(stubTimer);
    });
  });

  const rows = (marker: (index: number) => string) => (
    <For each={MENU}>
      {(entry, index) => (
        <div
          class={`h-[25px] px-2 ${selected() === index() ? "bg-[#c6c6c6] text-black" : ""}`}
          onMouseEnter={() => setSelected(index())}
          onClick={() => {
            setSelected(index());
            bootEntry(index());
          }}
        >
          {marker(index())}
          {entry.label}
        </div>
      )}
    </For>
  );

  const rootClass = (): string => {
    const base = "h-full w-full overflow-hidden font-mono text-[13px] leading-[1.55]";
    if (style() === "refind") {
      return `${base} text-[#222222] bg-[linear-gradient(180deg,#ece9e2_0%,#e3ded6_55%,#d8d0c8_100%)]`;
    }
    if (style() === "limine") {
      return `${base} text-[#e8e8e8] bg-black bg-[linear-gradient(180deg,#b35a1e_0%,#8a3d12_40%,#3a2a1c_70%,#141210_100%)]`;
    }
    return `${base} bg-black text-[#c6c6c6]`;
  };

  return (
    <div class={rootClass()}>
      <Show when={style() === "efi-stub"}>
        <div class="mx-auto w-[min(94%,1100px)] pt-[5vh]">
          <div class="whitespace-pre-wrap">
            {`[    0.000000] Cosmos "Aster" — EFI stub loaded kernel image\n[    0.001204] Command line: root=/dev/sda2 ro cosmos.mode=normal`}
          </div>
        </div>
      </Show>

      <Show when={style() === "systemd-boot"}>
        <div class="flex h-full flex-col items-center justify-center">
          <div class="text-center">
            <For each={MENU}>
              {(entry, index) => (
                <div
                  class={`px-4 ${selected() === index() ? "bg-[#c6c6c6] text-black" : ""}`}
                  onMouseEnter={() => setSelected(index())}
                  onClick={() => {
                    setSelected(index());
                    bootEntry(index());
                  }}
                >
                  {entry.label}
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={style() === "refind"}>
        <div class="flex h-full flex-col">
          <div class="mt-[14vh] flex items-start justify-center gap-14">
            <For each={MENU}>
              {(entry, index) => (
                <div class="flex flex-col items-center">
                  <button
                    type="button"
                    class="grid h-16 w-16 place-items-center rounded-[8px] bg-[#111111] text-[28px] text-[#eeeeee]"
                    onMouseEnter={() => setSelected(index())}
                    onClick={() => {
                      setSelected(index());
                      bootEntry(index());
                    }}
                    aria-label={entry.label}
                  >
                    {index() === 0 ? "◆" : "●"}
                  </button>
                  <div class="mt-1 h-4 text-[11px]">{selected() === index() ? "▲" : ""}</div>
                </div>
              )}
            </For>
          </div>
          <div class="mt-2 flex items-center justify-center gap-10 text-[22px]">
            <span class="text-[#d8a400]">⚿</span>
            <span class="text-[#d8a400]">⚿</span>
            <span class="text-[#2438d8]">ⓘ</span>
            <span>∨</span>
            <span>∧</span>
            <span>⛭</span>
          </div>
          <div class="mt-auto pb-7 text-center text-[12px]">
            Use arrow keys to move cursor; Enter to boot;
            <br />
            Insert, Tab, or F2 for more options; Esc or Backspace to refresh
          </div>
        </div>
      </Show>

      <Show when={style() === "limine"}>
        <div class="flex h-full flex-col px-6 py-4">
          <div class="text-center text-[#54e0e0]">Limine 10.3.0 ({arch()}, UEFI)</div>
          <div class="mt-2 text-center">
            <span class="text-[#3fe33f]">ARROWS</span> Select&nbsp;&nbsp;
            <span class="text-[#3fe33f]">ENTER</span> Boot&nbsp;&nbsp;
            <span class="text-[#3fe33f]">E</span> Edit&nbsp;&nbsp;&nbsp;&nbsp;
            <span class="text-[#3fe33f]">S</span> Firmware Setup&nbsp;&nbsp;
            <span class="text-[#3fe33f]">B</span> Blank Entry
          </div>
          <div class="grid flex-1 place-items-center">
            <div>
              <For each={MENU}>
                {(entry, index) => (
                  <div
                    class={`px-2 text-center ${selected() === index() ? "bg-[#e8e8e8] text-black" : ""}`}
                    onMouseEnter={() => setSelected(index())}
                    onClick={() => {
                      setSelected(index());
                      bootEntry(index());
                    }}
                  >
                    {selected() === index() ? "→ " : "  "}
                    {entry.label}
                  </div>
                )}
              </For>
            </div>
          </div>
          <div class="text-[#3fe33f]">
            Booting automatically in {countdown()}, press any key to stop the countdown...
          </div>
        </div>
      </Show>

      <Show when={style() === "space" || style() === "grub2"}>
        <div class="mx-auto w-[min(94%,1100px)] pt-[5vh]">
          <Show when={style() === "grub2"} fallback={<div class="mb-4 text-[#d2d2d2]">SpaceBootLoader</div>}>
            <div class="mb-4 text-center text-[#d2d2d2]">GRUB version 2.12</div>
          </Show>

          <div class="w-full border border-[#c6c6c6]">{rows((index) => (selected() === index ? "*" : " "))}</div>

          <Show when={style() === "grub2"}>
            <div class="mt-4 pl-[2ch]">
              Use the ▲ and ▼ keys to select which entry is highlighted.
              <br />
              Press enter to boot the selected OS, `e' to edit the commands
              <br />
              before booting or `c' for a command-line. ESC to return previous menu.
            </div>
          </Show>
          <Show when={style() === "space"}>
            <div class="mt-4 pl-[2ch]">
              Use the ↑ and ↓ keys to select which entry is highlighted.
              <br />
              Press enter to boot the selected OS.
            </div>
          </Show>

          <div class="mt-3 pl-[2ch]">
            The highlighted entry will be executed automatically in {countdown()}s.
          </div>
        </div>
      </Show>
    </div>
  );
}
