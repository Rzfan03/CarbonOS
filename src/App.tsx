import { Power, RotateCcw } from "lucide-solid";
import { Show, createSignal } from "solid-js";
import { BootScreen } from "./boot/BootScreen";
import { Space } from "./boot/Space";
import { Spacenite, type RunMode } from "./init/spacenite";
import { kernel } from "./lib/bridge";
import { Terminal } from "./ui/Terminal";

type Screen =
  | { kind: "space" }
  | { kind: "boot"; mode: RunMode; init: Spacenite }
  | { kind: "session"; mode: RunMode; init: Spacenite }
  | { kind: "halted"; reason: string };

function createInit(mode: RunMode): Spacenite {
  const init = new Spacenite(mode);

  init.register("syslog", () => {
    init.installSyslog();
    return {};
  });

  init.register("atlas-seed", async ({ log }) => {
    try {
      const report = await kernel.atlasSeed();
      log(report.message);
    } catch (error) {
      throw new Error(`registry seed failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  init.register("atlas-watch", async ({ log }) => {
    try {
      const report = await kernel.watchStart(["/etc/atlas", "/apps"]);
      log(`watching ${report.paths.join(", ")}`);
    } catch (error) {
      log(`watch unavailable: ${error instanceof Error ? error.message : String(error)}`, "warn");
    }
    return { stop: () => kernel.watchStop().then(() => undefined) };
  });

  init.register("getty", () => ({}));

  return init;
}

export function App() {
  const [screen, setScreen] = createSignal<Screen>({ kind: "space" });

  const startBoot = (mode: RunMode): void => {
    setScreen({ kind: "boot", mode, init: createInit(mode) });
  };

  const current = (): Screen => screen();

  const exitSession = (reason: "logout" | "reboot" | "poweroff"): void => {
    const screenNow = screen();
    const init = screenNow.kind === "session" ? screenNow.init : null;
    const mode = screenNow.kind === "session" ? screenNow.mode : "normal";
    if (reason === "logout") {
      // back to the TTY login prompt; Spacenite keeps running
      if (init) setScreen({ kind: "session", mode, init });
      else setScreen({ kind: "space" });
      return;
    }
    void init?.shutdown(reason);
    if (reason === "poweroff") {
      setScreen({ kind: "halted", reason: "session powered off from tty1" });
      return;
    }
    setScreen({ kind: "space" });
  };

  return (
    <div class="h-full w-full">
      <Show when={screen().kind === "space"}>
        <Space
          onBoot={startBoot}
          onPowerOff={() => setScreen({ kind: "halted", reason: "power off requested at Space" })}
        />
      </Show>

      <Show when={screen().kind === "boot"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "boot") return null;
          return (
            <BootScreen
              spacenite={screenNow.init}
              mode={screenNow.mode}
              onReady={() => setScreen({ kind: "session", mode: screenNow.mode, init: screenNow.init })}
            />
          );
        })()}
      </Show>

      <Show when={screen().kind === "session"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "session") return null;
          return (
            <Terminal
              spacenite={screenNow.init}
              mode={screenNow.mode}
              onExit={exitSession}
            />
          );
        })()}
      </Show>

      <Show when={screen().kind === "halted"}>
        {(() => {
          const screenNow = current();
          const reason = screenNow.kind === "halted" ? screenNow.reason : "";
          return (
            <div class="grain relative flex h-full flex-col items-center justify-center overflow-hidden bg-void-950 px-6 text-ice-300">
              <div class="pointer-events-none absolute inset-0 tt-grid opacity-40" />
              <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(600px_400px_at_50%_40%,rgba(240,194,122,0.08),transparent_65%)]" />
              <div class="scanlines pointer-events-none absolute inset-0" />
              <div class="relative z-10 flex max-w-md flex-col items-center text-center fade-up">
                <div class="relative grid h-20 w-20 place-items-center">
                  <span class="absolute h-20 w-20 rounded-full border border-amber/25" />
                  <span class="absolute h-28 w-28 rounded-full border border-ice-500/10" />
                  <Power size={26} class="text-amber" stroke-width={1.5} />
                </div>
                <h2 class="mt-8 font-display text-3xl tracking-[-0.02em]">Cosmos has halted</h2>
                <p class="mt-3 text-[13px] leading-relaxed text-ice-400">
                  Every Spacenite service has been stopped and the VFS is closed. This is a
                  session halt — the host machine is still running.
                </p>
                <p class="mt-5 text-[11px] uppercase tracking-[0.24em] text-ice-500">{reason}</p>
                <button
                  type="button"
                  class="group mt-10 flex items-center gap-3 border border-ice-500/30 px-5 py-3 text-[12px] uppercase tracking-[0.22em] text-ice-300 transition-colors hover:border-phosphor/50 hover:text-phosphor"
                  onClick={() => setScreen({ kind: "space" })}
                >
                  <RotateCcw size={15} class="text-amber transition-transform group-hover:-rotate-45" />
                  Power on
                </button>
                <p class="mt-6 text-[10px] uppercase tracking-[0.22em] text-ice-500">
                  it is safe to close this window
                </p>
              </div>
            </div>
          );
        })()}
      </Show>
    </div>
  );
}
