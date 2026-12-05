import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import { kernel } from "../lib/bridge";
import type { InitLog, RunMode, Spacenite } from "../init/spacenite";

interface BootScreenProps {
  spacenite: Spacenite;
  mode: RunMode;
  onReady: () => void;
}

type Tone = "ok" | "warn" | "err" | "dim" | "info";

interface BootLine {
  at: number;
  stage: string;
  level: "info" | "warn" | "error";
  message: string;
  tone: Tone;
}

const MAX_LINES = 240;

const MODE_LABEL: Record<RunMode, string> = {
  normal: "Cosmos (normal)",
  safe: "Cosmos (safe mode)",
  rescue: "Cosmos (rescue shell)",
};

/** Full-screen boot log. Spacenite starts units sequentially; we surface each. */
export function BootScreen(props: BootScreenProps) {
  const [lines, setLines] = createSignal<BootLine[]>([]);
  const [phase, setPhase] = createSignal<string>("stage1");
  const [done, setDone] = createSignal(false);
  const [kernelVersion, setKernelVersion] = createSignal("0.1.0");
  const [failed, setFailed] = createSignal(false);
  let feed: HTMLDivElement | undefined;

  const push = (line: BootLine): void => {
    setLines((previous) => {
      const next = previous.concat(line);
      if (next.length > MAX_LINES) next.splice(0, next.length - MAX_LINES);
      return next;
    });
    queueMicrotask(() => {
      if (feed) feed.scrollTop = feed.scrollHeight;
    });
  };

  onMount(() => {
    let cancelled = false;
    const unsubscribe = props.spacenite.onLog((entry: InitLog) => {
      if (cancelled) return;
      push({
        at: entry.at,
        stage: entry.stage,
        level: entry.level,
        message: entry.message,
        tone: entry.level === "error" ? "err" : entry.level === "warn" ? "warn" : classify(entry.message),
      });
    });
    onCleanup(() => {
      cancelled = true;
      unsubscribe();
    });

    const run = async (): Promise<void> => {
      push({
        at: Date.now(),
        stage: "kernel",
        level: "info",
        message: `Cosmos boot target · ${MODE_LABEL[props.mode]}`,
        tone: "dim",
      });
      try {
        const info = await kernel.appInfo();
        if (cancelled) return;
        setKernelVersion(info.kernelVersion);
        push({
          at: Date.now(),
          stage: "kernel",
          level: "info",
          message: `cosmos-kernel ${info.kernelVersion} · ${info.platform}/${info.arch}`,
          tone: "ok",
        });
      } catch (error) {
        push({
          at: Date.now(),
          stage: "kernel",
          level: "warn",
          message: `kernel handshake failed: ${error instanceof Error ? error.message : String(error)}`,
          tone: "warn",
        });
      }
      try {
        await props.spacenite.boot();
      } catch (error) {
        if (cancelled) return;
        setFailed(true);
        push({
          at: Date.now(),
          stage: props.spacenite.phase,
          level: "error",
          message: `spacenite stage failure: ${error instanceof Error ? error.message : String(error)}`,
          tone: "err",
        });
      }
      if (cancelled) return;
      setPhase("ready");
      setDone(true);
      push({
        at: Date.now(),
        stage: "ready",
        level: "info",
        message: failed() ? "starting orbit login manager (services reported errors)" : "all units settled · starting orbit login manager",
        tone: failed() ? "warn" : "ok",
      });
      // brief moment to read the final line, then hand over
      window.setTimeout(() => {
        if (!cancelled) props.onReady();
      }, 450);
    };
    void run();
  });

  const statusFor = (entry: BootLine): string => {
    if (entry.level === "error") return "[FAILED]";
    if (entry.level === "warn") return "[  WARN]";
    if (entry.tone === "ok") return "[  OK  ]";
    return "[ .... ]";
  };

  const statuses = (): number => props.spacenite.statuses().length;
  const ready = (): number =>
    props.spacenite.statuses().filter((status) => status.state === "run" || status.state === "finish").length;

  return (
    <div class="relative h-full w-full overflow-hidden bg-black font-mono text-[12.5px] leading-[1.55] text-[#c6c6c6]">
      <div class="flex h-full flex-col px-[5vw] pt-[4vh] pb-[3vh]">
        <div class="mb-4 flex items-baseline justify-between border-b border-[#1f1f1f] pb-2 text-[11px] uppercase tracking-[0.18em] text-[#5f5f5f]">
          <span>Cosmos 0.1.0 · cosmos-kernel {kernelVersion()}</span>
          <span>{MODE_LABEL[props.mode]}</span>
        </div>

        <div ref={feed} class="flex-1 overflow-y-auto">
          <For each={lines()}>
            {(line) => (
              <div class="flex gap-3">
                <span
                  class={`w-[7ch] shrink-0 ${
                    line.level === "error" ? "text-[#d49a9a]" : line.tone === "ok" ? "text-[#c6c6c6]" : line.level === "warn" ? "text-[#cfcfcf]" : "text-[#6f6f6f]"
                  }`}
                >
                  {statusFor(line)}
                </span>
                <span class="w-[8ch] shrink-0 text-[#5f5f5f]">[{line.stage}]</span>
                <span class={`min-w-0 break-words ${line.level === "error" ? "text-[#d49a9a]" : line.level === "warn" ? "text-[#cfcfcf]" : "text-[#c6c6c6]"}`}>
                  {line.message}
                </span>
              </div>
            )}
          </For>
          <Show when={!done()}>
            <div class="flex gap-3 text-[#6f6f6f]">
              <span class="w-[7ch] shrink-0">[ .... ]</span>
              <span class="blink">starting units…</span>
            </div>
          </Show>
        </div>

        <div class="mt-auto pt-3">
          <div class="flex items-center justify-between text-[11px] text-[#5f5f5f]">
            <span>phase {phase()}</span>
            <span>
              {ready()}/{statuses()} units ready · {lines().length} lines
            </span>
          </div>
          <div class="mt-2 h-[3px] w-full bg-[#1a1a1a]">
            <div
              class="h-[3px] bg-[#c6c6c6] transition-[width] duration-300"
              style={{ width: statuses() > 0 ? `${Math.round((ready() / statuses()) * 100)}%` : done() ? "100%" : "8%" }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function classify(message: string): Tone {
  const lower = message.toLowerCase();
  if (/started|oneshot complete|ready|mounted|reached|started|seed|watching/.test(lower)) return "ok";
  if (/warn|skipped|safe mode|held down|unavailable/.test(lower)) return "warn";
  if (/fail|error|cannot|could not/.test(lower)) return "err";
  return "info";
}
