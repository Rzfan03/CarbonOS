import { Show, createSignal } from "solid-js";
import { BootScreen } from "./boot/BootScreen";
import { SpaceBootLoader } from "./boot/SpaceBootLoader";
import { Spacenite, type RunMode } from "./init/spacenite";
import { kernel } from "./lib/bridge";
import { Pluto } from "./de/Pluto";
import { Terminal } from "./ui/Terminal";

type Screen =
  | { kind: "space" }
  | { kind: "boot"; mode: RunMode; init: Spacenite }
  | { kind: "shutdown"; reason: "reboot" | "poweroff"; init: Spacenite }
  | { kind: "de"; mode: RunMode; init: Spacenite }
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

/** Text-mode Cosmos: SpaceBootLoader -> kernel boot log -> tty1. No desktop GUI. */
/** Volatile caches a real reboot would drop from RAM/disk: Atlas artifact cache + temp extraction dir. */
async function clearRebootCaches(): Promise<void> {
  for (const dir of ["/var/atlas/cache", "/var/atlas/tmp"]) {
    try {
      await kernel.remove(dir, true);
    } catch {
      // already gone
    }
    try {
      await kernel.mkdir(dir);
    } catch {
      // recreated lazily by ensureBootstrap otherwise
    }
  }
}

export function App() {
  const [screen, setScreen] = createSignal<Screen>({ kind: "space" });

  const current = (): Screen => screen();

  const startBoot = (mode: RunMode): void => {
    setScreen({ kind: "boot", mode, init: createInit(mode) });
  };

  const exitSession = (reason: "logout" | "reboot" | "poweroff" | "de"): void => {
    const screenNow = screen();
    const init =
      screenNow.kind === "session" || screenNow.kind === "de" ? screenNow.init : null;
    if (reason === "de") {
      const mode = screenNow.kind === "session" ? screenNow.mode : "normal";
      if (init) setScreen({ kind: "de", mode, init });
      return;
    }
    if (reason === "logout") {
      void init?.shutdown("logout").finally(() => setScreen({ kind: "space" }));
      return;
    }
    if (reason === "reboot" || reason === "poweroff") {
      // Show the systemd-style shutdown stream; BootScreen drives stage 3.
      // Reboot additionally drops volatile caches before the bootloader.
      if (init) {
        setScreen({ kind: "shutdown", reason, init });
      } else if (reason === "poweroff") {
        setScreen({ kind: "halted", reason: "session powered off" });
      } else {
        setScreen({ kind: "space" });
      }
      return;
    }
  };

  return (
    <div class="h-full w-full bg-black font-mono text-[#c6c6c6]">
      <Show when={screen().kind === "space"}>
        <SpaceBootLoader
          onBoot={startBoot}
          onPowerOff={() => setScreen({ kind: "halted", reason: "power off requested" })}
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
              phase="boot"
              onReady={() =>
                setScreen({ kind: "session", mode: screenNow.mode, init: screenNow.init })
              }
            />
          );
        })()}
      </Show>

      <Show when={screen().kind === "shutdown"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "shutdown") return null;
          const reason = screenNow.reason;
          return (
            <BootScreen
              spacenite={screenNow.init}
              mode="normal"
              phase="shutdown"
              shutdownReason={reason}
              onReady={() => {
                if (reason === "reboot") {
                  void clearRebootCaches()
                    .catch(() => undefined)
                    .finally(() => setScreen({ kind: "space" }));
                } else {
                  setScreen({ kind: "halted", reason: "session powered off" });
                }
              }}
            />
          );
        })()}
      </Show>

      <Show when={screen().kind === "de"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "de") return null;
          const deInit = screenNow.init;
          const deMode = screenNow.mode;
          return (
            <Pluto
              onExit={(reason) => {
                if (reason === "tty") {
                  setScreen({ kind: "session", mode: deMode, init: deInit });
                } else if (reason === "logout") {
                  exitSession("logout");
                } else {
                  setScreen({ kind: "shutdown", reason, init: deInit });
                }
              }}
            />
          );
        })()}
      </Show>

      <Show when={screen().kind === "session" || screen().kind === "de"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "session" && screenNow.kind !== "de") return null;
          // Keep the TTY mounted (hidden) while Pluto is shown, so going
          // back to the TTY continues the same logged-in shell session.
          return (
            <div class={screenNow.kind === "de" ? "hidden h-full" : "h-full"}>
              <Terminal
                spacenite={screenNow.init}
                mode={screenNow.mode}
                onExit={exitSession}
                hidden={screenNow.kind === "de"}
              />
            </div>
          );
        })()}
      </Show>

      <Show when={screen().kind === "halted"}>
        {(() => {
          const screenNow = current();
          const reason = screenNow.kind === "halted" ? screenNow.reason : "";
          return (
            <pre class="m-0 h-full overflow-auto whitespace-pre-wrap bg-black p-5 text-[13px] leading-[1.55] text-[#c6c6c6]">
              {`Cosmos has halted.\n${reason}\n\nIt is safe to close this window.`}
            </pre>
          );
        })()}
      </Show>
    </div>
  );
}
