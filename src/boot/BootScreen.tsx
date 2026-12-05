import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { kernel } from "../lib/bridge";
import { kernelVariantLabel, readKernelVariant } from "../lib/kernelVariant";
import type { InitLog, RunMode, Spacenite } from "../init/spacenite";

interface BootScreenProps {
  spacenite: Spacenite;
  mode: RunMode;
  onReady: () => void;
}

interface BootLine {
  text: string;
  tone: "out" | "dim" | "warn" | "err";
}

const MAX_LINES = 300;

/** Linux-dmesg-style boot log. Every line is a real event (kernel IPC or Spacenite log). */
export function BootScreen(props: BootScreenProps) {
  const [lines, setLines] = createSignal<BootLine[]>([]);
  const [done, setDone] = createSignal(false);
  let feed: HTMLDivElement | undefined;
  let finished = false;

  const t0 = performance.now();
  const stamp = (): string => `[${(((performance.now() - t0) / 1000).toFixed(6)).padStart(12)}]`;

  const push = (text: string, tone: BootLine["tone"] = "out"): void => {
    setLines((previous) => {
      const next = previous.concat({ text: `${stamp()} ${text}`, tone });
      if (next.length > MAX_LINES) next.splice(0, next.length - MAX_LINES);
      return next;
    });
    queueMicrotask(() => {
      if (feed) feed.scrollTop = feed.scrollHeight;
    });
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    setDone(true);
    props.onReady();
  };

  onMount(() => {
    let cancelled = false;
    const unsubscribe = props.spacenite.onLog((entry: InitLog) => {
      if (cancelled) return;
      const tone: BootLine["tone"] =
        entry.level === "error" ? "err" : entry.level === "warn" ? "warn" : "out";
      push(entry.message, tone);
    });
    onCleanup(() => {
      cancelled = true;
      unsubscribe();
    });

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Enter" || event.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));

    const run = async (): Promise<void> => {
      try {
        const app = await kernel.appInfo();
        if (cancelled) return;
        const variant = await readKernelVariant();
        const variantLabel = variant ? kernelVariantLabel(variant) : null;
        push(
          `Cosmos ${app.appVersion} "Aster" — cosmos-kernel ${app.kernelVersion}${variantLabel ? ` (${variantLabel})` : ""} (${app.platform}/${app.arch})`,
        );
      } catch (error) {
        if (cancelled) return;
        push(
          `kernel handshake failed: ${error instanceof Error ? error.message : String(error)}`,
          "err",
        );
      }

      try {
        const status = await kernel.status();
        if (cancelled) return;
        for (const driver of status.drivers) {
          push(
            `${driver.name}: ${driver.state}${driver.detail ? ` — ${driver.detail}` : ""}`,
            driver.state === "ready" ? "out" : driver.state === "absent" ? "warn" : "dim",
          );
        }
        push(
          `VFS sandbox mounted · uptime ${status.uptimeSecs}s · git ${status.gitAvailable ? "available" : "absent"}`,
          "dim",
        );
      } catch (error) {
        if (cancelled) return;
        push(
          `driver probe failed: ${error instanceof Error ? error.message : String(error)}`,
          "err",
        );
      }

      let bootFailed = false;
      try {
        await props.spacenite.boot();
      } catch (error) {
        bootFailed = true;
        if (cancelled) return;
        push(
          `spacenite stage failure: ${error instanceof Error ? error.message : String(error)}`,
          "err",
        );
        push("dropping to tty1; `sys service` can report what loaded", "warn");
      }
      if (cancelled) return;
      push("Run spacenite as init process", "dim");
      push("Loading, please wait...", "dim");
      window.setTimeout(finish, bootFailed ? 900 : 250);
    };
    void run();
  });

  return (
    <div
      class="relative h-full w-full overflow-hidden bg-black font-mono text-[12.5px] leading-[1.55] text-[#c6c6c6]"
      onClick={() => finish()}
    >
      <div ref={feed} class="h-full overflow-y-auto px-4 py-3 sm:px-6">
        <For each={lines()}>
          {(line) => (
            <div
              class={`whitespace-pre-wrap break-words ${
                line.tone === "err"
                  ? "text-[#d49a9a]"
                  : line.tone === "warn"
                    ? "text-[#cfcfcf]"
                    : line.tone === "dim"
                      ? "text-[#6f6f6f]"
                      : "text-[#c6c6c6]"
              }`}
            >
              {line.text}
            </div>
          )}
        </For>
        <Show when={!done()}>
          <div class="text-[#6f6f6f]">
            <span class="blink">_</span>
          </div>
        </Show>
      </div>
    </div>
  );
}
