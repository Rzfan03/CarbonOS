import { Show, createSignal, onCleanup, onMount } from "solid-js";
import { Power, TerminalSquare } from "lucide-solid";

/**
 * Orbit login manager screen (native replica of the
 * com.cosmos.orbit-login-manager Atlas package): ASCII particle black hole
 * on the left, login panel on the right. Shown by `os de start` when the
 * package is installed, before the KDE desktop starts.
 */
export function OrbitGreeter(props: {
  onLogin: () => void;
  onSwitchTty: () => void;
  onPowerOff: () => void;
}) {
  const [username, setUsername] = createSignal("cosmos");
  const [password, setPassword] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  const [busy, setBusy] = createSignal(false);
  let host: HTMLDivElement | undefined;
  let screen: HTMLPreElement | undefined;
  let userInput: HTMLInputElement | undefined;

  onMount(() => {
    queueMicrotask(() => userInput?.focus());
    const onGlobalKey = (event: KeyboardEvent): void => {
      if (event.key === "Enter") login();
    };
    window.addEventListener("keydown", onGlobalKey);
    onCleanup(() => window.removeEventListener("keydown", onGlobalKey));
    if (!host || !screen) return;
    const reduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    interface Particle { angle: number; radius: number; disk: boolean; phase: number; born: number }
    const TAU = Math.PI * 2;
    let cols = 0;
    let rows = 0;
    let particles: Particle[] = [];
    let disposed = false;
    let raf = 0;
    let last = 0;
    let cx = 0;
    let cy = 0;
    let rMax = 1;

    const measure = (): void => {
      const style = getComputedStyle(screen!);
      const probe = document.createElement("span");
      probe.textContent = "M".repeat(20);
      probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.font};letter-spacing:${style.letterSpacing}`;
      screen!.appendChild(probe);
      const rect = probe.getBoundingClientRect();
      screen!.removeChild(probe);
      const charW = rect.width > 0 ? rect.width / 20 : 7.2;
      const charH = rect.height > 0 ? rect.height : 15;
      const bounds = host!.getBoundingClientRect();
      cols = Math.max(32, Math.min(120, Math.floor(bounds.width / charW)));
      rows = Math.max(16, Math.min(52, Math.floor(bounds.height / charH)));
      cx = (cols - 1) / 2;
      cy = (rows - 1) / 2;
      rMax = Math.max(6, Math.min(cols * 0.46, rows * 0.98));
      const count = Math.round(Math.min(700, Math.max(180, cols * rows * 0.09)));
      particles = Array.from({ length: count }, (_, i) => ({
        angle: Math.random() * TAU,
        radius: rMax * (0.12 + Math.random() * 0.96),
        disk: i % 6 !== 0,
        phase: Math.random() * TAU,
        born: 0,
      }));
    };

    const charFor = (v: number): string =>
      v < 0.35 ? " " : v < 0.9 ? "." : v < 1.7 ? ":" : v < 2.7 ? "-" : v < 3.9 ? "=" : v < 5.2 ? "+" : v < 6.8 ? "*" : v < 8.6 ? "#" : "@";

    const render = (time: number, dt: number): void => {
      const grid = new Float32Array(cols * rows);
      for (const p of particles) {
        p.angle += (0.42 + 5.2 / (p.radius + 2)) * dt;
        p.radius -= (0.85 + 7.5 / (p.radius * 0.55 + 3)) * dt;
        if (p.radius <= 1.35) {
          p.radius = rMax * (0.86 + Math.random() * 0.3);
          p.angle = Math.random() * TAU;
          p.phase = Math.random() * TAU;
          p.born = time;
        }
        const yScale = p.disk ? 0.43 : 0.66;
        const x = Math.round(cx + Math.cos(p.angle) * p.radius);
        const y = Math.round(cy + Math.sin(p.angle) * p.radius * yScale);
        if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
        const age = Math.min(1, (time - p.born) / 900);
        const depth = p.disk ? (Math.sin(p.angle) >= 0 ? 1 : 0.52) : 0.76;
        const heat = 0.55 + (1 - p.radius / rMax) * 1.9;
        const flicker = 0.78 + Math.sin(time * 0.006 + p.phase) * 0.22;
        grid[y * cols + x]! += age * depth * heat * flicker * (p.disk ? 1 : 0.55);
      }
      const steps = Math.max(64, Math.round(rMax * 9));
      for (let sIdx = 0; sIdx < steps; sIdx += 1) {
        const a = (sIdx / steps) * TAU;
        const pulse = 1.35 + Math.sin(a * 3 + time * 0.0035) * 0.35;
        const x = Math.round(cx + Math.cos(a) * 2.45);
        const y = Math.round(cy + Math.sin(a) * 2.45 * 0.62);
        if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
        grid[y * cols + x]! += pulse;
      }
      const lines: string[] = [];
      for (let y = 0; y < rows; y += 1) {
        let line = "";
        for (let x = 0; x < cols; x += 1) {
          const dx = x - cx;
          const dy = (y - cy) / 0.62;
          if (Math.hypot(dx, dy) < 2.05) {
            line += " ";
            continue;
          }
          line += charFor(grid[y * cols + x]!);
        }
        lines.push(line);
      }
      screen!.textContent = lines.join("\n");
    };

    measure();
    if (reduced) {
      render(performance.now(), 0);
    } else {
      const loop = (time: number): void => {
        if (disposed) return;
        raf = requestAnimationFrame(loop);
        if (!last) last = time;
        const dt = Math.min(0.08, (time - last) / 1000);
        last = time;
        if (document.hidden) return;
        render(time, dt);
      };
      raf = requestAnimationFrame(loop);
    }
    const observer = new ResizeObserver(() => {
      measure();
      render(performance.now(), 0);
    });
    observer.observe(host);
    onCleanup(() => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
    });
  });

  const login = (): void => {
    if (busy()) return;
    const name = username().trim() || "cosmos";
    if (name !== "cosmos") {
      setError("Login incorrect");
      setPassword("");
      return;
    }
    setError(null);
    setBusy(true);
    props.onLogin();
  };

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    login();
  };

  return (
    <div
      class="relative grid h-full w-full grid-cols-[1.45fr_minmax(320px,0.55fr)] overflow-hidden bg-[#040404] font-mono text-[#d8d8d8]"
      onClick={() => userInput?.focus()}
    >
      <div ref={host} class="relative min-w-0 overflow-hidden" aria-hidden="true">
        <pre
          ref={screen}
          class="h-full w-full overflow-hidden whitespace-pre text-[13px] leading-[1.02] text-[#cfcfcf] select-none"
        >
          {" "}
        </pre>
        <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,transparent_0_38%,rgba(4,4,4,0.2)_62%,rgba(4,4,4,0.85)_100%)]" />
        <div class="absolute bottom-5 left-6 text-[10px] uppercase tracking-[0.24em] text-[#6d6d6d]">
          event horizon · orbit
        </div>
      </div>

      <section class="relative z-10 flex flex-col justify-center gap-8 px-10 py-12">
        <div>
          <pre class="mb-4 text-[12px] leading-[1.05] text-[#6d6d6d] select-none">{`        .-~~~-.
     .'  .-.  '.
    /   ( @ )   \\
   |     '-'     |
    \\           /
     '.       .'
       '-...-'`}</pre>
          <div class="font-display text-[34px] font-light tracking-[0.42em] text-[#f4f4f4]">COSMOS</div>
          <div class="mt-3 text-[10px] uppercase tracking-[0.2em] text-[#6d6d6d]">
            orbit login manager · <span class="text-[#d8d8d8]">tty1</span>
          </div>
        </div>

        <form class="flex flex-col gap-5" onSubmit={submit}>
          <div>
            <label for="orbit-user" class="mb-2 block text-[10px] uppercase tracking-[0.28em] text-[#6d6d6d]">Login</label>
            <div class="flex items-center gap-2.5 border-b border-[#2c2c2c] py-2 focus-within:border-[#d8d8d8]">
              <span class="text-[#6d6d6d]">&gt;</span>
              <input
                id="orbit-user"
                ref={userInput}
                value={username()}
                autocomplete="username"
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
                class="min-w-0 flex-1 bg-transparent text-[14px] text-[#f4f4f4] caret-[#f4f4f4] outline-none"
                onInput={(event) => {
                  setUsername(event.currentTarget.value);
                  setError(null);
                }}
              />
            </div>
          </div>
          <div>
            <label for="orbit-pass" class="mb-2 block text-[10px] uppercase tracking-[0.28em] text-[#6d6d6d]">Password</label>
            <div class="flex items-center gap-2.5 border-b border-[#2c2c2c] py-2 focus-within:border-[#d8d8d8]">
              <span class="text-[#6d6d6d]">&gt;</span>
              <input
                id="orbit-pass"
                type="password"
                value={password()}
                autocomplete="current-password"
                placeholder="no password set · press enter"
                class="min-w-0 flex-1 bg-transparent text-[14px] text-[#f4f4f4] caret-[#f4f4f4] outline-none placeholder:text-[#474747]"
                onInput={(event) => {
                  setPassword(event.currentTarget.value);
                  setError(null);
                }}
              />
              <span class="blink inline-block h-4 w-[7px] bg-[#d8d8d8]" />
            </div>
          </div>
          <div class="min-h-[16px] text-[11.5px]" aria-live="polite">
            <Show when={error()} fallback={<span class="text-[#6d6d6d]">{busy() ? "authenticating…" : "enter to authenticate"}</span>}>
              <span class="text-[#e8a3a3]">{error()}</span>
            </Show>
          </div>
        </form>

        <div class="mt-auto flex items-center justify-between border-t border-[#1f1f1f] pt-4 text-[10px] uppercase tracking-[0.16em] text-[#6d6d6d]">
          <span>orbit-login-manager</span>
          <span class="flex items-center gap-3">
            <button
              type="button"
              class="flex items-center gap-1.5 uppercase tracking-[0.16em] transition-colors hover:text-[#f4f4f4]"
              onClick={() => props.onSwitchTty()}
            >
              <TerminalSquare size={13} /> TTY
            </button>
            <button
              type="button"
              class="flex items-center gap-1.5 uppercase tracking-[0.16em] transition-colors hover:text-[#f4f4f4]"
              onClick={() => props.onPowerOff()}
            >
              <Power size={13} /> Power
            </button>
          </span>
        </div>
      </section>
    </div>
  );
}
