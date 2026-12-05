import { Show, createSignal, onMount } from "solid-js";
import { Spacenite, type RunMode } from "./init/spacenite";
import { kernel } from "./lib/bridge";
import { Terminal } from "./ui/Terminal";

type Screen =
  | { kind: "session"; mode: RunMode; init: Spacenite }
  | { kind: "halted"; reason: string };

const MODE: RunMode = "normal";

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

/** TTY-only Cosmos. No bootloader UI, no login manager, no desktop. */
export function App() {
  const [screen, setScreen] = createSignal<Screen>({
    kind: "session",
    mode: MODE,
    init: createInit(MODE),
  });

  const current = (): Screen => screen();

  onMount(() => {
    const screenNow = screen();
    if (screenNow.kind !== "session") return;
    void screenNow.init.boot().catch(() => {
      // Terminal still works; service failures are printed by Spacenite.
    });
  });

  const exitSession = (reason: "logout" | "reboot" | "poweroff"): void => {
    const screenNow = screen();
    const init = screenNow.kind === "session" ? screenNow.init : null;
    if (reason === "logout") {
      // remount TTY login; Spacenite keeps running
      const mode = screenNow.kind === "session" ? screenNow.mode : MODE;
      const existing = init ?? createInit(mode);
      setScreen({ kind: "session", mode, init: existing });
      return;
    }
    void init?.shutdown(reason);
    if (reason === "poweroff") {
      setScreen({ kind: "halted", reason: "session powered off" });
      return;
    }
    // reboot: fresh init, back to tty1
    setScreen({ kind: "session", mode: MODE, init: createInit(MODE) });
    queueMicrotask(() => {
      const next = screen();
      if (next.kind === "session") void next.init.boot().catch(() => undefined);
    });
  };

  return (
    <div class="h-full w-full bg-black font-mono text-[#c6c6c6]">
      <Show when={screen().kind === "session"}>
        {(() => {
          const screenNow = current();
          if (screenNow.kind !== "session") return null;
          return <Terminal spacenite={screenNow.init} mode={screenNow.mode} onExit={exitSession} />;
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
