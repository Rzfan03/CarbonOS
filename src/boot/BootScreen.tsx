import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { kernel } from "../lib/bridge";
import { kernelVariantLabel, readKernelVariant } from "../lib/kernelVariant";
import type { InitLog, RunMode, Spacenite } from "../init/spacenite";

interface BootScreenProps {
  spacenite: Spacenite;
  mode: RunMode;
  phase: "boot" | "shutdown";
  /** Only for phase "shutdown". */
  shutdownReason?: "reboot" | "poweroff";
  onReady: () => void;
}

type Prefix = "OK" | "FAILED" | "WARN" | "start" | "none";

interface BootLine {
  prefix: Prefix;
  text: string;
}

const MAX_LINES = 300;
const PREFIX_TEXT: Record<Prefix, string> = {
  OK: "[  OK  ]",
  FAILED: "[FAILED]",
  WARN: "[ WARN ]",
  start: "        ",
  none: "        ",
};

const PREFIX_CLASS: Record<Prefix, string> = {
  OK: "text-[#3fe33f]",
  FAILED: "text-[#ff7b72]",
  WARN: "text-[#f0c27a]",
  start: "text-[#6f6f6f]",
  none: "text-[#6f6f6f]",
};

/**
 * systemd-style status screen. Boot: kernel probe lines, then Spacenite
 * service transitions (Starting/Started/Finished/Failed) streamed live.
 * Shutdown: Stopping/Stopped lines until stage 3 completes. Every line is
 * a real event — no timers, no fake progress.
 */
export function BootScreen(props: BootScreenProps) {
  const [lines, setLines] = createSignal<BootLine[]>([]);
  const [done, setDone] = createSignal(false);
  let feed: HTMLDivElement | undefined;
  let finished = false;

  const push = (prefix: Prefix, text: string): void => {
    setLines((previous) => {
      const next = previous.concat({ prefix, text });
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

  const classify = (entry: InitLog): Prefix => {
    if (entry.level === "error") return "FAILED";
    if (entry.level === "warn") return "WARN";
    return /started|complete|ready|watching|seeded|mounted|reached/i.test(entry.message)
      ? "OK"
      : "none";
  };

  onMount(() => {
    let cancelled = false;
    const isBoot = props.phase === "boot";
    const previous = new Map<string, string>();
    for (const status of props.spacenite.statuses()) previous.set(status.name, status.state);

    const unsubscribeLog = props.spacenite.onLog((entry: InitLog) => {
      if (cancelled) return;
      // The status-transition lines already render Started/Finished for
      // these; skip Spacenite's own log duplicates of the same event.
      if (isBoot && /: started \(|oneshot complete$/.test(entry.message)) return;
      push(classify(entry), entry.message);
    });

    const unsubscribeStatus = props.spacenite.subscribe(() => {
      if (cancelled) return;
      for (const status of props.spacenite.statuses()) {
        const before = previous.get(status.name);
        if (before === status.state) continue;
        previous.set(status.name, status.state);
        if (isBoot) {
          if (status.state === "start") push("start", `Starting ${status.name}...`);
          else if (status.state === "run") push("OK", `Started ${status.name}.`);
          else if (status.state === "finish") push("OK", `Finished ${status.name}.`);
          else if (status.state === "fail") push("FAILED", `Failed to start ${status.name}.`);
          else if (status.state === "down" && status.message === "oneshot complete") {
            push("OK", `Finished ${status.name}.`);
          }
        } else {
          if (status.state === "down" && before && before !== "down") {
            push("OK", `Stopped ${status.name}.`);
          } else if (status.state === "fail") {
            push("FAILED", `Failed to stop ${status.name}.`);
          }
        }
      }
    });

    const onKey = (event: KeyboardEvent): void => {
      if (!isBoot) return;
      if (event.key === "Enter" || event.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      cancelled = true;
      unsubscribeLog();
      unsubscribeStatus();
      window.removeEventListener("keydown", onKey);
    });

    const runBoot = async (): Promise<void> => {
      try {
        const app = await kernel.appInfo();
        if (cancelled) return;
        const variant = await readKernelVariant();
        const variantLabel = variant ? kernelVariantLabel(variant) : null;
        push(
          "OK",
          `Cosmos ${app.appVersion} "Aster" — cosmos-kernel ${app.kernelVersion}${variantLabel ? ` (${variantLabel})` : ""} (${app.platform}/${app.arch})`,
        );
      } catch (error) {
        if (cancelled) return;
        push(
          "FAILED",
          `kernel handshake failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      try {
        const status = await kernel.status();
        if (cancelled) return;
        for (const driver of status.drivers) {
          const prefix: Prefix =
            driver.state === "ready" ? "OK" : driver.state === "absent" ? "WARN" : "none";
          push(prefix, `${driver.name}: ${driver.state}${driver.detail ? ` — ${driver.detail}` : ""}`);
        }
        push(
          "OK",
          `VFS sandbox mounted · uptime ${status.uptimeSecs}s · git ${status.gitAvailable ? "available" : "absent"}`,
        );
      } catch (error) {
        if (cancelled) return;
        push(
          "FAILED",
          `driver probe failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      let bootFailed = false;
      try {
        await props.spacenite.boot();
      } catch (error) {
        bootFailed = true;
        if (cancelled) return;
        push(
          "FAILED",
          `spacenite stage failure: ${error instanceof Error ? error.message : String(error)}`,
        );
        push("none", "dropping to tty1; `sys service` can report what loaded");
      }
      if (cancelled) return;
      push("OK", "Reached target Multi-User System.");
      push("none", "Loading, please wait...");
      window.setTimeout(finish, bootFailed ? 900 : 250);
    };

    const runShutdown = async (): Promise<void> => {
      const reason = props.shutdownReason ?? "poweroff";
      const running = props.spacenite
        .statuses()
        .filter((status) => status.state !== "down")
        .reverse();
      for (const status of running) push("start", `Stopping ${status.name}...`);
      let failed = false;
      try {
        await props.spacenite.shutdown(reason);
      } catch (error) {
        failed = true;
        if (cancelled) return;
        push(
          "FAILED",
          `shutdown failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (cancelled) return;
      push("OK", reason === "reboot" ? "Reached target Reboot." : "Reached target Power Off.");
      window.setTimeout(finish, failed ? 900 : 400);
    };

    void (isBoot ? runBoot() : runShutdown());
  });

  return (
    <div
      class="relative h-full w-full overflow-hidden bg-black font-mono text-[12.5px] leading-[1.55] text-[#c6c6c6]"
      onClick={() => {
        if (props.phase === "boot") finish();
      }}
    >
      <div ref={feed} class="h-full overflow-y-auto px-4 py-3 sm:px-6">
        <For each={lines()}>
          {(line) => (
            <div class="flex gap-2">
              <span class={`w-[8ch] shrink-0 ${PREFIX_CLASS[line.prefix]}`}>
                {PREFIX_TEXT[line.prefix]}
              </span>
              <span class="min-w-0 break-words">{line.text}</span>
            </div>
          )}
        </For>
        <Show when={!done()}>
          <div class="flex gap-2 text-[#6f6f6f]">
            <span class="w-[8ch] shrink-0">{"        "}</span>
            <span class="blink">_</span>
          </div>
        </Show>
      </div>
    </div>
  );
}
