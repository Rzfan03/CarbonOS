import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { bridgeAvailable, kernel } from "../lib/bridge";
import type { AppInfo } from "../lib/types";
import type { RunMode } from "../init/spacenite";

interface SpaceProps {
  onBoot: (mode: RunMode) => void;
  onPowerOff: () => void;
}

interface MenuEntry {
  mode: RunMode | "off";
  label: string;
  script: string;
}

const BOOT_ARGS: Record<RunMode, string> = {
  normal: "quiet splash cosmos.mode=normal",
  safe: "quiet cosmos.mode=safe",
  rescue: "cosmos.mode=rescue",
};

function scriptFor(mode: RunMode): string {
  return [
    "insmod part_gpt",
    "insmod ext2",
    "set root='(hd0,gpt2)'",
    `linux /boot/vmlinuz-6.12.0-cosmos root=/dev/sda2 ro ${BOOT_ARGS[mode]}`,
    "initrd /boot/initramfs-cosmos.img",
    "boot",
  ].join("\n");
}

const MENU: MenuEntry[] = [
  { mode: "normal", label: 'Cosmos 0.1.0 "Aster"', script: scriptFor("normal") },
  { mode: "safe", label: 'Cosmos 0.1.0 "Aster" (safe mode)', script: scriptFor("safe") },
  { mode: "rescue", label: 'Cosmos 0.1.0 "Aster" (rescue shell)', script: scriptFor("rescue") },
  { mode: "off", label: "Power off", script: "" },
];

type View = "menu" | "edit" | "console";

const CONSOLE_BANNER = [
  " GRUB 2.12 (Cosmos)  Minimal BASH-like line editing is supported.",
  " For the first word, TAB lists possible command completions.",
  " Type `help' to see the command list, `normal' to return to the menu.",
];

export function Space(props: SpaceProps) {
  const [selected, setSelected] = createSignal(0);
  const [autoBoot, setAutoBoot] = createSignal(true);
  const [countdown, setCountdown] = createSignal(10);
  const [view, setView] = createSignal<View>("menu");
  const [editorText, setEditorText] = createSignal("");
  const [consoleInput, setConsoleInput] = createSignal("");
  const [consoleLines, setConsoleLines] = createSignal<string[]>([...CONSOLE_BANNER]);
  const [failure, setFailure] = createSignal<string | null>(null);
  const [app, setApp] = createSignal<AppInfo | null>(null);

  let timer: number | undefined;
  let editorTarget: HTMLTextAreaElement | undefined;
  let consoleTarget: HTMLInputElement | undefined;
  let consoleFeed: HTMLDivElement | undefined;

  const select = (index: number): void => {
    setSelected((index + MENU.length) % MENU.length);
    setAutoBoot(false);
  };

  const bootMode = (mode: RunMode | "off"): void => {
    if (mode === "off") {
      props.onPowerOff();
      return;
    }
    props.onBoot(mode);
  };

  const boot = (): void => {
    bootMode(MENU[selected()]!.mode);
  };

  const openEditor = (): void => {
    const entry = MENU[selected()]!;
    if (entry.mode === "off") return;
    setEditorText(entry.script);
    setAutoBoot(false);
    setView("edit");
    queueMicrotask(() => editorTarget?.focus());
  };

  const bootEdited = (): void => {
    const text = editorTarget?.value ?? editorText();
    const match = /cosmos\.mode=(\w+)/.exec(text);
    const parsed = match?.[1];
    const mode: RunMode =
      parsed === "safe" || parsed === "rescue" || parsed === "normal" ? parsed : "normal";
    setAutoBoot(false);
    bootMode(mode);
  };

  const openConsole = (): void => {
    setAutoBoot(false);
    setView("console");
    queueMicrotask(() => consoleTarget?.focus());
  };

  const pushConsole = (line: string): void => {
    setConsoleLines((previous) => [...previous.slice(-60), line]);
    queueMicrotask(() => {
      if (consoleFeed) consoleFeed.scrollTop = consoleFeed.scrollHeight;
    });
  };

  const runConsole = (): void => {
    const raw = consoleInput().trim();
    setConsoleInput("");
    pushConsole(`grub> ${raw}`);
    if (!raw) return;
    const [command = "", ...args] = raw.split(/\s+/);
    switch (command) {
      case "help":
        pushConsole("  ls [device]         list devices or a directory");
        pushConsole("  cat FILE            print a boot entry script");
        pushConsole("  set                 print the environment");
        pushConsole("  normal              return to the boot menu");
        pushConsole("  boot                boot the highlighted entry");
        pushConsole("  clear               clear the screen");
        pushConsole("  reboot              leave the command line");
        break;
      case "ls":
        pushConsole("(hd0) (hd0,gpt1) (hd0,gpt2)");
        pushConsole("(hd0,gpt2)/boot: vmlinuz-6.12.0-cosmos initramfs-cosmos.img grub/");
        break;
      case "cat":
        pushConsole(args[0] ? MENU[selected()]!.script || "(empty)" : "cat FILE");
        break;
      case "set":
        pushConsole("root=(hd0,gpt2)");
        pushConsole("prefix=(hd0,gpt2)/boot/grub");
        pushConsole("cosmos_mode=normal");
        break;
      case "normal":
        setView("menu");
        break;
      case "boot":
        boot();
        break;
      case "clear":
        setConsoleLines([]);
        break;
      case "reboot":
        setView("menu");
        break;
      default:
        pushConsole(`error: command not found: ${command}`);
    }
  };

  onMount(() => {
    if (bridgeAvailable()) {
      kernel
        .appInfo()
        .then(setApp)
        .catch((error: unknown) => {
          setFailure(error instanceof Error ? error.message : String(error));
        });
    } else {
      setFailure("Tauri IPC bridge unavailable — boot requires `npm run tauri dev`.");
    }

    timer = window.setInterval(() => {
      if (view() !== "menu" || !autoBoot()) return;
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
      if (view() === "menu") {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          select(selected() + 1);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          select(selected() - 1);
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          boot();
          return;
        }
        if (event.key >= "1" && event.key <= "4") {
          event.preventDefault();
          select(Number(event.key) - 1);
          return;
        }
        if (event.key.toLowerCase() === "e") {
          event.preventDefault();
          openEditor();
          return;
        }
        if (event.key.toLowerCase() === "c") {
          event.preventDefault();
          openConsole();
          return;
        }
        if (event.key === "Escape") {
          setAutoBoot(false);
        }
        return;
      }

      if (view() === "edit") {
        if (event.key === "Escape") {
          event.preventDefault();
          setView("menu");
          return;
        }
        if (event.key === "F10" || (event.ctrlKey && event.key.toLowerCase() === "x")) {
          event.preventDefault();
          bootEdited();
        }
        return;
      }

      if (view() === "console" && event.key === "Escape") {
        event.preventDefault();
        setView("menu");
      }
    };

    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      if (timer) window.clearInterval(timer);
    });
  });

  const active = (): MenuEntry => MENU[selected()]!;
  const versionLine = (): string =>
    app() ? `Cosmos ${app()!.appVersion} · cosmos-kernel ${app()!.kernelVersion}` : "cosmos-kernel";

  return (
    <div class="relative h-full w-full overflow-hidden bg-black font-mono text-[#c6c6c6] antialiased">
      <Show when={view() === "menu"}>
        <div class="flex h-full flex-col px-[6vw] pt-[7vh] pb-[3vh]">
          <div class="w-full max-w-[1020px]">
            <div class="mb-4 text-[13px] leading-none tracking-[0.02em] text-[#d2d2d2]">
              GNU GRUB&nbsp; version 2.12
            </div>

            <div class="border border-[#c6c6c6]">
              <For each={MENU}>
                {(entry, index) => (
                  <div
                    class={`flex h-[25px] items-center px-2 text-[13px] leading-none ${
                      selected() === index()
                        ? "bg-[#c6c6c6] text-black"
                        : "text-[#c6c6c6]"
                    }`}
                    onMouseEnter={() => select(index())}
                    onClick={() => {
                      setSelected(index());
                      boot();
                    }}
                  >
                    <span class="w-[2ch] shrink-0">{selected() === index() ? "*" : " "}</span>
                    <span class="truncate">{entry.label}</span>
                  </div>
                )}
              </For>
            </div>

            <div class="mt-5 space-y-0 text-[13px] leading-[1.55] text-[#c6c6c6]">
              <div class="pl-[5ch]">
                Use the <span class="text-white">↑</span> and <span class="text-white">↓</span> keys to
                select which entry is highlighted.
              </div>
              <div class="pl-[5ch]">
                Press <span class="text-white">enter</span> to boot the selected OS,{" "}
                <span class="text-white">`e'</span> to edit the commands
              </div>
              <div class="pl-[5ch]">
                before booting or <span class="text-white">`c'</span> for a command-line.
              </div>
            </div>

            <div class="mt-6 text-[13px] leading-[1.55] text-[#c6c6c6]">
              <Show
                when={autoBoot()}
                fallback={<span class="text-[#8a8a8a]">The highlighted entry will be executed when you press enter.</span>}
              >
                The highlighted entry will be executed automatically in {countdown()}s.
              </Show>
            </div>

            <Show when={failure()}>
              <div class="mt-5 max-w-[80ch] border-l-2 border-[#b06a6a] pl-3 text-[12px] leading-relaxed text-[#d49a9a]">
                error: {failure()}
                <div class="text-[#8a8a8a]">
                  The bootloader can still hand off; Spacenite will report the failure.
                </div>
              </div>
            </Show>
          </div>

          <div class="mt-auto flex w-full max-w-[1020px] items-end justify-between pt-8 text-[11px] text-[#5f5f5f]">
            <span>Cosmos bootloader · tty1</span>
            <span>{versionLine()}</span>
          </div>
        </div>
      </Show>

      <Show when={view() === "edit"}>
        <div class="flex h-full flex-col px-[6vw] pt-[5vh] pb-[3vh]">
          <div class="w-full max-w-[1100px] border border-[#555] bg-black">
            <div class="border-b border-[#333] px-3 py-2 text-[11px] uppercase tracking-[0.18em] text-[#8a8a8a]">
              edit boot entry · {active().label}
            </div>
            <textarea
              ref={editorTarget}
              value={editorText()}
              spellcheck={false}
              class="h-[46vh] w-full resize-none bg-black px-3 py-2 font-mono text-[13px] leading-[1.6] text-[#d2d2d2] outline-none"
              onInput={(event) => setEditorText(event.currentTarget.value)}
            />
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-[#333] px-3 py-2 text-[11px] text-[#8a8a8a]">
              <span>
                <span class="text-[#d2d2d2]">ctrl+x</span> or{" "}
                <span class="text-[#d2d2d2]">F10</span> boot ·{" "}
                <span class="text-[#d2d2d2]">esc</span> discard
              </span>
              <span>cosmos.mode=normal | safe | rescue</span>
            </div>
          </div>
          <div class="mt-auto text-[11px] text-[#4f4f4f]">
            edits apply to the next boot only — Spacenite reads the mode from the kernel command line
          </div>
        </div>
      </Show>

      <Show when={view() === "console"}>
        <div class="flex h-full flex-col px-[6vw] pt-[5vh] pb-[3vh]">
          <div ref={consoleFeed} class="w-full max-w-[1100px] flex-1 overflow-y-auto text-[13px] leading-[1.55]">
            <For each={consoleLines()}>
              {(line) => <div class="whitespace-pre-wrap text-[#c6c6c6]">{line}</div>}
            </For>
            <div class="flex items-center text-[#d2d2d2]">
              <span class="mr-2">grub&gt;</span>
              <input
                ref={consoleTarget}
                value={consoleInput()}
                spellcheck={false}
                autocomplete="off"
                class="min-w-0 flex-1 border-0 bg-transparent font-mono text-[13px] text-[#d2d2d2] outline-none"
                onInput={(event) => setConsoleInput(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    runConsole();
                  }
                }}
              />
            </div>
          </div>
          <div class="mt-auto text-[11px] text-[#5f5f5f]">esc returns to the menu</div>
        </div>
      </Show>
    </div>
  );
}
