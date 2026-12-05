import { kernel } from "../lib/bridge";
import type { KernelEvent, LogEvent } from "../lib/types";

export type RunMode = "normal" | "safe" | "rescue";

export type ServiceState = "start" | "run" | "down" | "fail" | "finish";

export interface ServiceSpec {
  name: string;
  exec: string;
  args: string[];
  restart: "always" | "on-failure" | "never";
  oneshot: boolean;
  after: string[];
  env: Record<string, string>;
  description: string;
}

export interface ServiceStatus {
  name: string;
  state: ServiceState;
  restarts: number;
  since: number | null;
  exitCode: number | null;
  message: string;
}

export interface InitLog {
  at: number;
  stage: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface ServiceHandle {
  stop?: () => void | Promise<void>;
}

export type ServiceExecutor = (context: {
  spec: ServiceSpec;
  signal: AbortSignal;
  log: (message: string, level?: "info" | "warn" | "error") => void;
}) => Promise<ServiceHandle | void> | ServiceHandle | void;

interface Runtime {
  spec: ServiceSpec;
  status: ServiceStatus;
  abort?: AbortController;
  handle?: ServiceHandle;
  timer?: number;
  generation: number;
}

const SV_DIR = "/etc/sv";
const ENABLED_DIR = "/var/service";
const MAX_RESTARTS = 8;

const DEFAULTS: Array<Omit<ServiceSpec, "name">> = [
  {
    exec: "syslog",
    args: [],
    restart: "always",
    oneshot: false,
    after: [],
    env: {},
    description: "Persist kernel events to /var/log/kernel.log",
  },
  {
    exec: "atlas-seed",
    args: [],
    restart: "on-failure",
    oneshot: true,
    after: ["syslog"],
    env: {},
    description: "Materialise the bundled Atlas registry on first boot",
  },
  {
    exec: "atlas-watch",
    args: [],
    restart: "always",
    oneshot: false,
    after: ["atlas-seed"],
    env: {},
    description: "Watch /etc/atlas and /apps for package changes",
  },
  {
    exec: "getty",
    args: [],
    restart: "never",
    oneshot: false,
    after: ["atlas-seed"],
    env: {},
    description: "Hand the console to the command shell",
  },
];

const DEFAULT_NAMES = ["syslog", "atlas-seed", "atlas-watch", "getty"];

/**
 * Spacenite is the Cosmos userspace init and service supervisor, modelled on
 * runit: three stages, `/etc/sv/<name>/run` definitions, `/var/service`
 * symlinks to enable, and a 1s respawn loop for supervised services. It is not
 * PID 1 in the Unix sense — the Tauri host owns the process — but it is the
 * userspace authority that starts and reaps everything after boot.
 */
export class Spacenite {
  readonly mode: RunMode;
  phase: "idle" | "stage1" | "stage2" | "ready" | "stage3" | "halted" = "idle";

  private runtimes = new Map<string, Runtime>();
  private executors = new Map<string, ServiceExecutor>();
  private listeners = new Set<() => void>();
  private logListeners = new Set<(entry: InitLog) => void>();
  private bootLines: InitLog[] = [];
  private logRing: string[] = [];
  private kernelUnsubscribe: (() => void) | null = null;
  private syslogBuffer: string[] = [];
  private syslogTimer: number | null = null;
  private bootStartedAt = 0;

  constructor(mode: RunMode) {
    this.mode = mode;
  }

  register(exec: string, executor: ServiceExecutor): void {
    this.executors.set(exec, executor);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onLog(listener: (entry: InitLog) => void): () => void {
    this.logListeners.add(listener);
    return () => this.logListeners.delete(listener);
  }

  entries(): InitLog[] {
    return this.bootLines;
  }

  statuses(): ServiceStatus[] {
    return [...this.runtimes.values()]
      .map((runtime) => ({ ...runtime.status }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  status(name: string): ServiceStatus | undefined {
    const runtime = this.runtimes.get(name);
    return runtime ? { ...runtime.status } : undefined;
  }

  logs(limit = 40): string[] {
    return this.logRing.slice(-limit);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  private log(stage: string, message: string, level: "info" | "warn" | "error" = "info"): void {
    const entry: InitLog = { at: Date.now(), stage, level, message };
    this.bootLines.push(entry);
    if (this.bootLines.length > 600) this.bootLines.splice(0, this.bootLines.length - 600);
    this.logRing.push(
      `${new Date(entry.at).toISOString()} [${stage}] ${level}: ${message}`,
    );
    if (this.logRing.length > 800) this.logRing.splice(0, this.logRing.length - 800);
    for (const listener of this.logListeners) listener(entry);
    this.emit();
  }

  /** Stage 1: mount layout, install unit files, enable defaults. */
  async boot(): Promise<void> {
    this.bootStartedAt = Date.now();
    this.phase = "stage1";
    this.emit();
    this.log("stage1", "cosmos-init: Spacenite stage 1");

    await this.ensureDirectory(SV_DIR);
    await this.ensureDirectory(ENABLED_DIR);
    await this.ensureDirectory("/var/log");
    await this.ensureDirectory("/var/atlas/db");

    for (const name of DEFAULT_NAMES) {
      const spec = { name, ...DEFAULTS[DEFAULT_NAMES.indexOf(name)]! };
      await this.ensureUnit(spec);
    }
    await this.ensureEnabled("syslog");
    await this.ensureEnabled("atlas-seed");
    if (this.mode === "normal") {
      await this.ensureEnabled("atlas-watch");
    }
    if (this.mode === "rescue") {
      await this.ensureDisabled("atlas-seed");
      await this.ensureDisabled("atlas-watch");
    }
    await this.ensureEnabled("getty");

    try {
      const snapshot = await kernel.snapshot();
      await this.writeIfMissing("/etc/hostname", `${snapshot.hostname}\n`);
      this.log("stage1", `host ${snapshot.hostname} · ${snapshot.osVersion} · ${snapshot.arch}`);
      this.log(
        "stage1",
        `${snapshot.cpu.count} cpus · ${Math.round(snapshot.memory.total / 1024 / 1024)} MiB memory`,
      );
    } catch (error) {
      this.log("stage1", `telemetry unavailable: ${message(error)}`, "warn");
    }

    this.phase = "stage2";
    this.emit();
    this.log("stage2", "cosmos-init: Spacenite stage 2 — supervising /var/service");

    await this.reload();
    await this.waitFor("getty", 6000);
    this.phase = "ready";
    this.emit();
    this.log(
      "stage2",
      `ready in ${((Date.now() - this.bootStartedAt) / 1000).toFixed(2)}s · ${this.runtimes.size} services`,
    );
  }

  async reload(): Promise<void> {
    const enabled = await this.enabledServices();
    const specs: ServiceSpec[] = [];
    for (const name of enabled) {
      try {
        specs.push(await this.readUnit(name));
      } catch (error) {
        this.log("stage2", `unit ${name}: ${message(error)}`, "error");
      }
    }
    const ordered = this.order(specs);
    for (const spec of ordered) {
      if (this.runtimes.has(spec.name)) continue;
      this.runtimes.set(spec.name, {
        spec,
        status: {
          name: spec.name,
          state: "down",
          restarts: 0,
          since: null,
          exitCode: null,
          message: "not started",
        },
        generation: 0,
      });
    }
    for (const spec of ordered) {
      if (this.mode === "safe" && spec.name === "atlas-watch") {
        this.log("stage2", "safe mode: atlas-watch held down", "warn");
        continue;
      }
      const runtime = this.runtimes.get(spec.name)!;
      if (runtime.status.state === "down") {
        void this.start(runtime);
      }
    }
  }

  async up(name: string): Promise<ServiceStatus> {
    const runtime = this.runtimes.get(name) ?? (await this.loadRuntime(name));
    if (!runtime) throw new Error(`service ${name} is not enabled`);
    if (runtime.status.state === "run" || runtime.status.state === "start") {
      return { ...runtime.status };
    }
    this.start(runtime);
    return { ...runtime.status };
  }

  down(name: string): ServiceStatus {
    const runtime = this.runtimes.get(name);
    if (!runtime) throw new Error(`no such service: ${name}`);
    this.stop(runtime, "stopped by sv");
    return { ...runtime.status };
  }

  async restart(name: string): Promise<ServiceStatus> {
    this.down(name);
    return this.up(name);
  }

  async enable(name: string): Promise<void> {
    await this.ensureUnitByName(name);
    await kernel.link(`${SV_DIR}/${name}`, `${ENABLED_DIR}/${name}`);
    this.log("sv", `enabled ${name}`);
  }

  async disable(name: string): Promise<void> {
    try {
      await kernel.remove(`${ENABLED_DIR}/${name}`, false);
    } catch (error) {
      if (!String(error).includes("not found")) throw error;
    }
    const runtime = this.runtimes.get(name);
    if (runtime) {
      this.stop(runtime, "disabled");
      this.runtimes.delete(name);
    }
    this.log("sv", `disabled ${name}`);
  }

  async shutdown(reason = "shutdown"): Promise<void> {
    if (this.phase === "stage3" || this.phase === "halted") return;
    this.phase = "stage3";
    this.emit();
    this.log("stage3", `cosmos-init: Spacenite stage 3 — ${reason}`);
    const order = [...this.runtimes.values()].reverse();
    for (const runtime of order) {
      this.stop(runtime, reason);
      try {
        await runtime.handle?.stop?.();
      } catch {
        // shutdown must not abort on a broken service
      }
    }
    if (this.syslogTimer !== null) {
      window.clearTimeout(this.syslogTimer);
      this.syslogTimer = null;
    }
    await this.flushSyslog();
    this.kernelUnsubscribe?.();
    this.kernelUnsubscribe = null;
    this.phase = "halted";
    this.emit();
  }

  installSyslog(): void {
    if (this.kernelUnsubscribe) return;
    let pending = false;
    import("../lib/events").then(({ onKernelEvent }) =>
      onKernelEvent((event: KernelEvent) => {
        if (event.type === "log") {
          const log = event.data as LogEvent;
          this.queueSyslog(
            `${new Date(log.at).toISOString()} ${log.level} ${log.source}: ${log.message}`,
          );
          if (log.level === "warn" || log.level === "error") {
            this.log("kernel", `${log.source}: ${log.message}`, log.level as "warn" | "error");
          }
        } else if (event.type === "file") {
          this.queueSyslog(
            `${new Date(event.data.at).toISOString()} file ${event.data.action} ${event.data.path}`,
          );
        } else if (event.type === "download") {
          if (event.data.phase === "done" || event.data.phase === "error") {
            this.queueSyslog(
              `${new Date().toISOString()} download ${event.data.phase} ${event.data.url}`,
            );
          }
        }
        pending = false;
      }),
    )
      .then((unsubscribe) => {
        this.kernelUnsubscribe = unsubscribe;
      })
      .catch(() => {
        this.kernelUnsubscribe = null;
      });
    if (!pending) {
      this.log("syslog", "kernel event stream attached");
    }
  }

  private queueSyslog(line: string): void {
    this.syslogBuffer.push(line);
    if (this.syslogBuffer.length > 512) this.syslogBuffer.splice(0, this.syslogBuffer.length - 512);
    if (this.syslogTimer !== null) return;
    this.syslogTimer = window.setTimeout(() => {
      this.syslogTimer = null;
      void this.flushSyslog();
    }, 400);
  }

  private async flushSyslog(): Promise<void> {
    if (this.syslogBuffer.length === 0) return;
    const chunk = this.syslogBuffer.join("\n") + "\n";
    this.syslogBuffer = [];
    try {
      let previous = "";
      try {
        previous = await kernel.read("/var/log/kernel.log");
      } catch {
        previous = "";
      }
      const next = previous + chunk;
      await kernel.writeAtomic("/var/log/kernel.log", next.slice(-2 * 1024 * 1024));
    } catch {
      // logging is best-effort; never crash init because a log write failed
    }
  }

  private async start(runtime: Runtime): Promise<void> {
    const executor = this.executors.get(runtime.spec.exec);
    if (!executor) {
      runtime.status = {
        ...runtime.status,
        state: "fail",
        message: `executor "${runtime.spec.exec}" is not registered`,
        since: Date.now(),
      };
      this.log("stage2", `${runtime.spec.name}: ${runtime.status.message}`, "error");
      return;
    }
    runtime.abort?.abort();
    runtime.abort = new AbortController();
    runtime.status = {
      ...runtime.status,
      state: "start",
      since: Date.now(),
      message: "starting",
    };
    this.emit();
    const generation = ++runtime.generation;
    const spec = runtime.spec;
    try {
      const handle = await executor({
        spec,
        signal: runtime.abort.signal,
        log: (text, level = "info") => this.log(spec.name, text, level),
      });
      if (generation !== runtime.generation) return;
      runtime.handle = handle ?? undefined;
      if (spec.oneshot) {
        runtime.status = {
          ...runtime.status,
          state: "down",
          exitCode: 0,
          message: "oneshot complete",
        };
        this.emit();
        this.log("stage2", `${spec.name}: oneshot complete`);
        return;
      }
      runtime.status = { ...runtime.status, state: "run", message: "running" };
      this.emit();
      this.log("stage2", `${spec.name}: started (${spec.exec})`);
    } catch (error) {
      if (generation !== runtime.generation) return;
      this.fail(runtime, message(error));
    }
  }

  private fail(runtime: Runtime, reason: string): void {
    runtime.status = {
      ...runtime.status,
      state: "fail",
      exitCode: runtime.status.exitCode ?? 1,
      message: reason,
      since: Date.now(),
    };
    this.emit();
    this.log(runtime.spec.name, `exited: ${reason}`, "error");
    if (runtime.spec.restart === "never") {
      this.log(runtime.spec.name, "restart policy: never", "warn");
      return;
    }
    if (runtime.status.restarts >= MAX_RESTARTS) {
      runtime.status = {
        ...runtime.status,
        state: "fail",
        message: `respawning too fast — disabled after ${MAX_RESTARTS} attempts`,
      };
      this.emit();
      this.log(runtime.spec.name, runtime.status.message, "error");
      return;
    }
    runtime.status.restarts += 1;
    const delay = 1000;
    this.log(
      runtime.spec.name,
      `respawn in ${delay}ms (attempt ${runtime.status.restarts}/${MAX_RESTARTS})`,
      "warn",
    );
    runtime.timer = window.setTimeout(() => {
      runtime.timer = undefined;
      void this.start(runtime);
    }, delay);
  }

  private stop(runtime: Runtime, reason: string): void {
    runtime.generation += 1;
    runtime.abort?.abort();
    if (runtime.timer !== undefined) {
      window.clearTimeout(runtime.timer);
      runtime.timer = undefined;
    }
    void runtime.handle?.stop?.();
    runtime.handle = undefined;
    runtime.status = {
      ...runtime.status,
      state: "down",
      since: Date.now(),
      exitCode: runtime.status.exitCode ?? 0,
      message: reason,
    };
    this.emit();
    this.log("stage2", `${runtime.spec.name}: ${reason}`);
  }

  private async loadRuntime(name: string): Promise<Runtime | undefined> {
    try {
      const spec = await this.readUnit(name);
      const runtime: Runtime = {
        spec,
        status: {
          name,
          state: "down",
          restarts: 0,
          since: null,
          exitCode: null,
          message: "not started",
        },
        generation: 0,
      };
      this.runtimes.set(name, runtime);
      return runtime;
    } catch {
      return undefined;
    }
  }

  private async enabledServices(): Promise<string[]> {
    await this.ensureDirectory(ENABLED_DIR);
    const entries = await kernel.list(ENABLED_DIR);
    return entries.map((entry) => entry.name).sort();
  }

  private async readUnit(name: string): Promise<ServiceSpec> {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
      throw new Error(`invalid service name ${name}`);
    }
    const parsed = JSON.parse(await kernel.read(`${SV_DIR}/${name}/run`)) as Partial<ServiceSpec>;
    if (!parsed.exec) throw new Error("run file has no exec");
    return {
      name,
      exec: String(parsed.exec),
      args: Array.isArray(parsed.args) ? parsed.args.map(String) : [],
      restart: parsed.restart === "always" || parsed.restart === "never" ? parsed.restart : "on-failure",
      oneshot: Boolean(parsed.oneshot),
      after: Array.isArray(parsed.after) ? parsed.after.map(String) : [],
      env:
        parsed.env && typeof parsed.env === "object"
          ? Object.fromEntries(Object.entries(parsed.env).map(([k, v]) => [k, String(v)]))
          : {},
      description: String(parsed.description ?? ""),
    };
  }

  private async ensureUnit(spec: ServiceSpec): Promise<void> {
    await this.ensureDirectory(`${SV_DIR}/${spec.name}`);
    const body = JSON.stringify(
      {
        exec: spec.exec,
        args: spec.args,
        restart: spec.restart,
        oneshot: spec.oneshot,
        after: spec.after,
        env: spec.env,
        description: spec.description,
      },
      null,
      2,
    );
    await this.writeIfMissing(`${SV_DIR}/${spec.name}/run`, `${body}\n`);
    await kernel.chmod(`${SV_DIR}/${spec.name}/run`, 0o644);
  }

  private async ensureUnitByName(name: string): Promise<void> {
    const index = DEFAULT_NAMES.indexOf(name);
    if (index === -1) {
      throw new Error(`unknown bundled service: ${name}`);
    }
    await this.ensureUnit({ name, ...DEFAULTS[index]! });
  }

  private async ensureEnabled(name: string): Promise<void> {
    try {
      await kernel.stat(`${ENABLED_DIR}/${name}`);
    } catch {
      await kernel.link(`${SV_DIR}/${name}`, `${ENABLED_DIR}/${name}`);
    }
  }

  private async ensureDisabled(name: string): Promise<void> {
    try {
      await kernel.remove(`${ENABLED_DIR}/${name}`, false);
    } catch {
      // already absent
    }
  }

  private order(specs: ServiceSpec[]): ServiceSpec[] {
    const byName = new Map(specs.map((spec) => [spec.name, spec]));
    const visiting = new Set<string>();
    const done = new Set<string>();
    const output: ServiceSpec[] = [];
    const visit = (spec: ServiceSpec): void => {
      if (done.has(spec.name)) return;
      if (visiting.has(spec.name)) {
        this.log("stage2", `dependency cycle at ${spec.name}`, "warn");
        return;
      }
      visiting.add(spec.name);
      for (const dependency of spec.after) {
        const target = byName.get(dependency);
        if (target) visit(target);
      }
      visiting.delete(spec.name);
      done.add(spec.name);
      output.push(spec);
    };
    for (const spec of specs) visit(spec);
    return output;
  }

  private async waitFor(name: string, timeoutMs: number): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const status = this.runtimes.get(name)?.status;
      if (status && (status.state === "run" || status.state === "down" || status.state === "fail")) {
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }
    this.log("stage2", `${name} did not settle within ${timeoutMs}ms`, "warn");
  }

  private async ensureDirectory(path: string): Promise<void> {
    try {
      await kernel.mkdir(path);
    } catch (error) {
      throw new Error(`cannot mount ${path}: ${message(error)}`);
    }
  }

  private async writeIfMissing(path: string, content: string): Promise<void> {
    try {
      await kernel.stat(path);
    } catch {
      await kernel.writeAtomic(path, content);
    }
  }
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
