import { createSignal, onCleanup, onMount } from "solid-js";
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

/** Minimal text bootloader. No desktop chrome, no ornaments. */
export function SpaceBootLoader(props: SpaceBootLoaderProps) {
  const [selected, setSelected] = createSignal(0);
  const [countdown, setCountdown] = createSignal(5);
  let timer: number | undefined;

  const boot = (): void => {
    const entry = MENU[selected()]!;
    if (entry.mode === "off") props.onPowerOff();
    else props.onBoot(entry.mode);
  };

  onMount(() => {
    timer = window.setInterval(() => {
      setCountdown((value) => {
        if (value <= 1) {
          if (timer) window.clearInterval(timer);
          boot();
          return 0;
        }
        return value - 1;
      });
    }, 1000);

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((value) => (value + 1) % MENU.length);
        if (timer) window.clearInterval(timer);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((value) => (value + MENU.length - 1) % MENU.length);
        if (timer) window.clearInterval(timer);
      } else if (event.key === "Enter") {
        event.preventDefault();
        boot();
      } else if (event.key === "Escape") {
        if (timer) window.clearInterval(timer);
      }
    };

    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      if (timer) window.clearInterval(timer);
    });
  });

  return (
    <div class="h-full w-full overflow-hidden bg-black font-mono text-[13px] leading-[1.55] text-[#c6c6c6]">
      <div class="mx-auto w-[min(94%,1100px)] pt-[5vh]">
        <div class="mb-4 text-[13px] text-[#d2d2d2]">SpaceBootLoader</div>

        <div class="w-full border border-[#c6c6c6]">
          {MENU.map((entry, index) => (
            <div
              class={`h-[25px] px-2 ${selected() === index ? "bg-[#c6c6c6] text-black" : "text-[#c6c6c6]"}`}
              onMouseEnter={() => setSelected(index)}
              onClick={() => {
                setSelected(index);
                boot();
              }}
            >
              {selected() === index ? "*" : " "}
              {entry.label}
            </div>
          ))}
        </div>

        <div class="mt-4 pl-[2ch]">
          Use the ↑ and ↓ keys to select which entry is highlighted.<br />
          Press enter to boot the selected OS.
        </div>

        <div class="mt-3 pl-[2ch]">
          The highlighted entry will be executed automatically in {countdown()}s.
        </div>
      </div>
    </div>
  );
}
