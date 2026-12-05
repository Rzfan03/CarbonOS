import { kernel } from "../../lib/bridge";
import {
  isKernelVariant,
  KERNEL_PREF_PATH,
  KERNEL_VARIANTS,
  readKernelVariant,
} from "../../lib/kernelVariant";
import { duration, timestamp } from "../../lib/format";
import { CommandError, type CommandSpec } from "../types";
import { COSMOS_LOGO_PADDED } from "../../lib/logo";
import { humanBytes, parseArgs, parseCount, requireArgs, resolve, table } from "./util";

function bar(percent: number, width = 18): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const filled = Math.round((clamped / 100) * width);
  return `[${"█".repeat(filled)}${"░".repeat(width - filled)}] ${clamped.toFixed(1).padStart(5)}%`;
}

const BANNER = COSMOS_LOGO_PADDED.map((line, index) =>
  index === 1 ? `${line}  COSMOS` : index === 2 ? `${line}  a small, deliberate system` : line,
);

async function atlasInstalledCount(): Promise<number> {
  if (!(await kernel.exists("/var/atlas/db/installed.json"))) return 0;
  try {
    const raw = JSON.parse(await kernel.read("/var/atlas/db/installed.json")) as {
      packages?: Record<string, unknown>;
    };
    return Object.keys(raw.packages ?? {}).length;
  } catch {
    return 0;
  }
}

function bannerLines(fields: Array<[string, string]>): string {
  const lines = BANNER.slice();
  const bannerWidth = Math.max(...BANNER.map((line) => line.length));
  const width = Math.max(...fields.map(([key]) => key.length));
  fields.forEach(([key, value], index) => {
    const banner = (BANNER[index] ?? "").padEnd(bannerWidth);
    lines[index] = `${banner}   ${key.padEnd(width)}  ${value}`;
  });
  return lines.join("\n");
}

// --- fastfetch config (JSONC, ~/.config/fastfetch/config.jsonc) ---

export const FASTFETCH_CONFIG_PATH = "/home/cosmos/.config/fastfetch/config.jsonc";

export const DEFAULT_FASTFETCH_CONFIG = `{
    "$schema": "https://github.com/fastfetch-cli/fastfetch/raw/dev/doc/json_schema.json",
    "general": {
        "thread": true,
        "processingTimeout": 5000,
        "detectVersion": true
    },
    "logo": {
        "type": "auto",
        "source": "cosmos",
        "padding": {
            "top": 0,
            "left": 0,
            "right": 2
        }
    },
    "display": {
        "separator": ": ",
        "key": {
            "width": 12,
            "type": "string"
        }
    },
    "modules": [
        "title",
        "separator",
        { "type": "os" },
        { "type": "host" },
        { "type": "kernel" },
        { "type": "uptime" },
        { "type": "packages" },
        { "type": "shell" },
        { "type": "cpu" },
        { "type": "memory" },
        { "type": "disk" },
        { "type": "localip" },
        { "type": "terminal" }
    ]
}
`;

interface FastfetchConfig {
  separator: string;
  keyWidth: number | null;
  logo: boolean;
  modules: Array<{ type: string; key?: string }>;
}

function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, "$1");
}

function parseFastfetchConfig(text: string): FastfetchConfig | null {
  try {
    const raw = JSON.parse(stripJsonComments(text)) as {
      logo?: unknown;
      display?: { separator?: unknown; key?: { width?: unknown } };
      modules?: unknown[];
    };
    if (!Array.isArray(raw.modules) || raw.modules.length === 0) return null;
    const modules: FastfetchConfig["modules"] = [];
    for (const mod of raw.modules) {
      if (typeof mod === "string") modules.push({ type: mod });
      else if (mod && typeof mod === "object") {
        const m = mod as { type?: unknown; key?: unknown };
        if (typeof m.type === "string") {
          modules.push({ type: m.type, ...(typeof m.key === "string" ? { key: m.key } : {}) });
        }
      }
    }
    if (modules.length === 0) return null;
    const width = raw.display?.key?.width;
    return {
      separator: typeof raw.display?.separator === "string" ? raw.display.separator : ": ",
      keyWidth: typeof width === "number" ? width : null,
      logo: raw.logo !== undefined && raw.logo !== null && raw.logo !== false,
      modules,
    };
  } catch {
    return null;
  }
}

async function loadFastfetchConfig(): Promise<FastfetchConfig | null> {
  try {
    return parseFastfetchConfig(await kernel.read(FASTFETCH_CONFIG_PATH));
  } catch {
    // no user config; fall through to the installed package config
  }
  try {
    const version = (await kernel.read("/apps/com.cosmos.fastfetch/current")).trim();
    if (!version) return null;
    return parseFastfetchConfig(
      await kernel.read(`/apps/com.cosmos.fastfetch/${version}/.config/fastfetch/config.jsonc`),
    );
  } catch {
    return null;
  }
}

export const sysCommands: CommandSpec[] = [
  {
    name: "sys info",
    domain: "sys",
    aliases: ["info", "neofetch", "status"],
    summary: "System overview: kernel, hardware, memory, network.",
    usage: "sys info",
    async run(ctx) {
      const [snapshot, app, db] = await Promise.all([
        kernel.snapshot(),
        kernel.appInfo(),
        atlasInstalledCount(),
      ]);
      const fields: Array<[string, string]> = [
        ["os", `Cosmos ${app.appVersion} "Aster"`],
        ["kernel", `cosmos-kernel ${app.kernelVersion}`],
        ["host", `${snapshot.hostname} · ${snapshot.arch}`],
        ["uptime", duration(snapshot.uptimeSecs)],
        ["cpu", `${snapshot.cpu.brand} · ${snapshot.cpu.count} cores @ ${snapshot.cpu.frequencyMhz} MHz`],
        ["load", snapshot.load.map((value) => value.toFixed(2)).join("  ")],
        ["memory", `${humanBytes(snapshot.memory.used)} / ${humanBytes(snapshot.memory.total)} (${snapshot.memory.percent.toFixed(0)}%)`],
        ["swap", `${humanBytes(snapshot.swap.used)} / ${humanBytes(snapshot.swap.total)}`],
        ["disks", `${snapshot.disks.length} host disks`],
        ["network", `${snapshot.network.length} interfaces`],
        ["processes", `${snapshot.processCount} host processes`],
        ["apps", `${db} installed through Atlas`],
        ["session", `${ctx.shell.options.mode} mode · spacenite ${ctx.shell.options.spacenite.phase}`],
      ];
      ctx.write(bannerLines(fields));
    },
  },
  {
    name: "sys fastfetch",
    domain: "sys",
    aliases: ["fastfetch"],
    summary: "Fast system summary, fastfetch-style: OS, kernel, shell, CPU, memory, disk, network.",
    usage: "sys fastfetch [--list-presets] [--gen-config] [-c <preset>]",
    detail:
      "Atlas package com.cosmos.fastfetch (kind tool) provides this command name. Values come from the real kernel snapshot at run time; `atlas install fastfetch` installs the package record. Reads JSONC config from ~/.config/fastfetch/config.jsonc (or the installed package's .config/) when present: display.separator, display.key.width and the modules list. Presets: default, neofetch (accepted for compatibility).",
    examples: ["fastfetch", "sys fastfetch", "fastfetch --list-presets", "fastfetch --gen-config", "fastfetch -c neofetch"],
    async run(ctx) {
      const args = parseArgs(ctx.argv, ["c", "config"]);
      if (args.flags.has("list-presets")) {
        ctx.write("default\nneofetch");
        return;
      }
      if (args.flags.has("gen-config")) {
        await kernel.mkdir("/home/cosmos/.config/fastfetch");
        await kernel.writeAtomic(FASTFETCH_CONFIG_PATH, DEFAULT_FASTFETCH_CONFIG);
        ctx.ok(`config written to ${FASTFETCH_CONFIG_PATH}`);
        return;
      }
      const preset = args.values.get("c") ?? args.values.get("config");
      if (preset && preset !== "default" && preset !== "neofetch") {
        throw new CommandError(`unknown preset ${preset}; try fastfetch --list-presets`, 2);
      }
      const [snapshot, app, packages] = await Promise.all([
        kernel.snapshot(),
        kernel.appInfo(),
        atlasInstalledCount(),
      ]);
      const disk = snapshot.disks[0];
      const net =
        snapshot.network.find((iface) => iface.name !== "lo" && iface.ipv4.length > 0) ??
        snapshot.network[0];
      const osValue = `Cosmos ${app.appVersion} "Aster"`;
      const variant = await readKernelVariant();
      const kernelValue = `cosmos-kernel ${app.kernelVersion}${variant && variant !== "vanilla" ? ` (${variant})` : ""}`;
      const netValue = net ? `${net.name} ${net.ipv4[0] ?? net.mac ?? net.state}` : "—";

      const config = await loadFastfetchConfig();
      if (config) {
        const labels: Record<string, string> = {
          os: "OS",
          host: "Host",
          kernel: "Kernel",
          uptime: "Uptime",
          packages: "Packages",
          shell: "Shell",
          cpu: "CPU",
          memory: "Memory",
          disk: "Disk",
          localip: "Local IP",
          network: "Local IP",
          terminal: "Terminal",
        };
        const values: Record<string, string> = {
          title: `${ctx.shell.options.user}@${snapshot.hostname}`,
          os: osValue,
          host: `${snapshot.hostname} · ${snapshot.arch}`,
          kernel: kernelValue,
          uptime: duration(snapshot.uptimeSecs),
          packages: `${packages} (atlas)`,
          shell: ctx.shell.shellName,
          cpu: `${snapshot.cpu.brand} · ${snapshot.cpu.count} cores @ ${snapshot.cpu.frequencyMhz} MHz`,
          memory: `${humanBytes(snapshot.memory.used)} / ${humanBytes(snapshot.memory.total)} (${snapshot.memory.percent.toFixed(0)}%)`,
          disk: disk ? `${disk.name} ${humanBytes(disk.used)} / ${humanBytes(disk.total)} (${disk.percent.toFixed(0)}%)` : "—",
          localip: netValue,
          network: netValue,
          terminal: "tty1",
        };
        const lines: string[] = [];
        for (const mod of config.modules) {
          if (mod.type === "separator") {
            lines.push("─".repeat(24));
            continue;
          }
          const value = values[mod.type];
          if (value === undefined) continue;
          if (mod.type === "title") {
            lines.push(value);
            continue;
          }
          const key = mod.key ?? labels[mod.type] ?? mod.type;
          lines.push(`${config.keyWidth ? key.padEnd(config.keyWidth) : key}${config.separator}${value}`);
        }
        if (lines.length > 0) {
          if (config.logo) {
            const logoWidth = Math.max(...COSMOS_LOGO_PADDED.map((line) => line.length));
            const merged: string[] = [];
            const count = Math.max(COSMOS_LOGO_PADDED.length, lines.length);
            for (let i = 0; i < count; i += 1) {
              const logoPart = (COSMOS_LOGO_PADDED[i] ?? "").padEnd(logoWidth);
              merged.push(`${logoPart}  ${lines[i] ?? ""}`.trimEnd());
            }
            ctx.write(merged.join("\n"));
          } else {
            ctx.write(lines.join("\n"));
          }
          return;
        }
      }

      const fields: Array<[string, string]> = [
        ["os", osValue],
        ["host", `${snapshot.hostname} · ${snapshot.arch}`],
        ["kernel", kernelValue],
        ["uptime", duration(snapshot.uptimeSecs)],
        ["packages", `${packages} (atlas)`],
        ["shell", `${ctx.shell.shellName} (${ctx.env.SHELL ?? `/bin/${ctx.shell.shellName}`})`],
        ["cpu", `${snapshot.cpu.brand} · ${snapshot.cpu.count} cores @ ${snapshot.cpu.frequencyMhz} MHz`],
        ["memory", `${humanBytes(snapshot.memory.used)} / ${humanBytes(snapshot.memory.total)} (${snapshot.memory.percent.toFixed(0)}%)`],
        ["disk", disk ? `${disk.name} ${humanBytes(disk.used)} / ${humanBytes(disk.total)} (${disk.percent.toFixed(0)}%)` : "—"],
        ["network", netValue],
        ["terminal", "tty1"],
      ];
      ctx.write(bannerLines(fields));
    },
  },
  {
    name: "sys cpu",
    domain: "sys",
    aliases: ["cpu"],
    summary: "CPU usage and per-core frequencies.",
    usage: "sys cpu",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      ctx.write(`${snapshot.cpu.brand} · ${snapshot.cpu.physical} physical / ${snapshot.cpu.count} logical`);
      ctx.write(`total  ${bar(snapshot.cpu.usage, 28)}`);
      ctx.write("");
      const rows = snapshot.cpu.cores.map((core) => [
        String(core.id).padStart(2, "0"),
        bar(core.usage, 24),
        `${core.frequencyMhz} MHz`,
        core.name,
      ]);
      ctx.write(table(["CORE", "USAGE", "FREQ", "NAME"], rows));
    },
  },
  {
    name: "sys mem",
    domain: "sys",
    aliases: ["mem", "free"],
    summary: "Memory and swap usage.",
    usage: "sys mem",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      const memory = snapshot.memory;
      const swap = snapshot.swap;
      ctx.write(`memory  ${bar(memory.percent, 28)}`);
      ctx.write(
        table(
          ["", "TOTAL", "USED", "FREE", "AVAILABLE"],
          [
            ["ram", humanBytes(memory.total), humanBytes(memory.used), humanBytes(memory.free), humanBytes(memory.available)],
            ["swap", humanBytes(swap.total), humanBytes(swap.used), humanBytes(swap.free), humanBytes(swap.available)],
          ],
          ["left", "right", "right", "right", "right"],
        ),
      );
    },
  },
  {
    name: "sys disk",
    domain: "sys",
    aliases: ["disks"],
    summary: "Host disks reported by sysinfo.",
    usage: "sys disk",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      const rows = snapshot.disks.map((disk) => [
        disk.mount,
        disk.name,
        disk.fileSystem,
        humanBytes(disk.total),
        humanBytes(disk.used),
        `${disk.percent.toFixed(0)}%`,
        disk.removable ? "removable" : disk.kind,
      ]);
      ctx.write(table(["MOUNT", "DEVICE", "FS", "TOTAL", "USED", "USE%", "TYPE"], rows, ["left", "left", "left", "right", "right", "right", "left"]));
      ctx.dim("these are host disks; Cosmos writes only inside its sandbox");
    },
  },
  {
    name: "sys sensors",
    domain: "sys",
    aliases: ["sensors", "temp"],
    summary: "Temperature sensors.",
    usage: "sys sensors",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      if (snapshot.components.length === 0) {
        ctx.dim("no sensors exposed by the host");
        return;
      }
      const rows = snapshot.components.map((component) => [
        component.label,
        component.temperature === null ? "—" : `${component.temperature.toFixed(1)} °C`,
        component.max === null ? "—" : `${component.max.toFixed(1)} °C`,
        component.critical === null ? "—" : `${component.critical.toFixed(1)} °C`,
      ]);
      ctx.write(table(["SENSOR", "TEMP", "MAX", "CRITICAL"], rows, ["left", "right", "right", "right"]));
    },
  },
  {
    name: "sys ps",
    domain: "sys",
    aliases: ["ps", "top", "processes"],
    summary: "Host process table.",
    usage: "sys ps [--limit N]",
    detail: "Reported by sysinfo. Cosmos does not kill host processes — this is telemetry, not authority.",
    async run(ctx) {
      const { values } = parseArgs(ctx.argv, ["limit", "n"]);
      const limit = Math.min(200, parseCount(values.get("limit") ?? values.get("n"), 30));
      const snapshot = await kernel.snapshot();
      const rows = snapshot.processes.slice(0, limit).map((process) => [
        String(process.pid),
        process.name,
        `${process.cpu.toFixed(1)}%`,
        humanBytes(process.memory),
        process.status,
        duration(process.runTime),
      ]);
      ctx.write(
        table(["PID", "COMMAND", "CPU", "MEMORY", "STATE", "AGE"], rows, [
          "right",
          "left",
          "right",
          "right",
          "left",
          "right",
        ]),
      );
      ctx.dim(`${snapshot.processCount} processes total · showing ${rows.length}`);
    },
  },
  {
    name: "sys uptime",
    domain: "sys",
    aliases: ["uptime"],
    summary: "Host uptime and load.",
    usage: "sys uptime",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      ctx.write(
        `up ${duration(snapshot.uptimeSecs)} · load ${snapshot.load
          .map((value) => value.toFixed(2))
          .join(" ")} · booted ${timestamp(snapshot.bootTime * 1000)}`,
      );
    },
  },
  {
    name: "sys watch",
    domain: "sys",
    aliases: ["watch"],
    summary: "Start or stop the VFS change watcher.",
    usage: "sys watch [status|start <path…>|stop]",
    async run(ctx) {
      const action = ctx.argv[0] ?? "status";
      if (action === "status") {
        const status = await kernel.status();
        if (status.watchedPaths.length === 0) ctx.dim("watcher idle");
        else ctx.write(`watching: ${status.watchedPaths.join(", ")}`);
        return;
      }
      if (action === "stop") {
        const report = await kernel.watchStop();
        ctx.ok(`watcher ${report.active ? "active" : "stopped"}`);
        return;
      }
      if (action === "start") {
        if (ctx.argv.length < 2) throw new CommandError("usage: sys watch start <path…>", 2);
        const paths = ctx.argv.slice(1).map((path) => resolve(ctx, path));
        const report = await kernel.watchStart(paths);
        ctx.ok(`watching ${report.paths.join(", ")}`);
        return;
      }
      throw new CommandError(`unknown action ${action}; use status, start, or stop`, 2);
    },
  },
  {
    name: "sys service",
    domain: "sys",
    aliases: ["sv", "service", "services"],
    summary: "Control Spacenite services (runit-style).",
    usage: "sys service [list|status <name>|up <name>|down <name>|restart <name>|enable <name>|disable <name>|logs]",
    detail:
      "Unit definitions live in /etc/sv/<name>/run; enabling links them into /var/service. Failed services respawn after 1s, up to 8 times.",
    async run(ctx) {
      const init = ctx.shell.options.spacenite;
      const action = ctx.argv[0] ?? "list";
      const name = ctx.argv[1];
      if (action === "list" || action === "status") {
        if (name) {
          const status = init.status(name);
          if (!status) throw new CommandError(`no such service: ${name}`);
          ctx.write(`${status.name}: ${stateLabel(status.state)} · ${status.message}`);
          ctx.dim(`restarts ${status.restarts} · since ${timestamp(status.since)} · exit ${status.exitCode ?? "—"}`);
          return;
        }
        const statuses = init.statuses();
        if (statuses.length === 0) {
          ctx.dim("no services loaded");
          return;
        }
        const rows = statuses.map((status) => [
          status.name,
          stateLabel(status.state),
          String(status.restarts),
          status.since ? timestamp(status.since) : "—",
          status.message,
        ]);
        ctx.write(table(["SERVICE", "STATE", "RESTARTS", "SINCE", "NOTE"], rows));
        return;
      }
      if (action === "logs") {
        const lines = init.logs(30);
        ctx.write(lines.length ? lines.join("\n") : "(no init logs)");
        return;
      }
      if (!name) throw new CommandError(`usage: sys service ${action} <name>`, 2);
      switch (action) {
        case "up": {
          const status = await init.up(name);
          ctx.ok(`${name}: ${stateLabel(status.state)}`);
          return;
        }
        case "down": {
          const status = init.down(name);
          ctx.ok(`${name}: ${stateLabel(status.state)}`);
          return;
        }
        case "restart": {
          const status = await init.restart(name);
          ctx.ok(`${name}: ${stateLabel(status.state)}`);
          return;
        }
        case "enable": {
          await init.enable(name);
          ctx.ok(`${name}: enabled in /var/service`);
          return;
        }
        case "disable": {
          await init.disable(name);
          ctx.ok(`${name}: disabled`);
          return;
        }
        default:
          throw new CommandError(`unknown service action ${action}`, 2);
      }
    },
  },
  {
    name: "sys log",
    domain: "sys",
    aliases: ["dmesg", "log"],
    summary: "Read the kernel/init log.",
    usage: "sys log [-n N] [--init]",
    async run(ctx) {
      const { flags, values } = parseArgs(ctx.argv, ["n"]);
      const count = Math.min(500, parseCount(values.get("n"), 30));
      if (flags.has("init")) {
        const lines = ctx.shell.options.spacenite.logs(count);
        ctx.write(lines.length ? lines.join("\n") : "(no init logs)");
        return;
      }
      try {
        const text = await kernel.read("/var/log/kernel.log");
        const lines = text.replace(/\n$/, "").split("\n");
        ctx.write(lines.slice(-count).join("\n"));
      } catch {
        ctx.dim("kernel log is empty — syslog may not have started");
      }
    },
  },
  {
    name: "sys kernel",
    domain: "sys",
    aliases: ["kernel"],
    summary: "Kernel version and driver state; select a kernel variant profile.",
    usage: "sys kernel [list|current|set <variant>]",
    detail:
      "Without arguments this prints the live cosmos-kernel version and drivers. `set` persists a Linux kernel variant profile (Atlas package com.cosmos.kernel.<variant>) to ~/.cosmos-kernel; it is shown in fastfetch and the boot log. The running kernel is still the Rust cosmos-kernel crate — variants are profiles, not binary swaps.",
    examples: ["sys kernel", "sys kernel list", "sys kernel set zen"],
    async run(ctx) {
      const action = ctx.argv[0];
      if (action === "list") {
        const saved = await readKernelVariant();
        ctx.write(
          KERNEL_VARIANTS.map(
            (variant) => `${variant.name.padEnd(12)} ${variant.label}${saved === variant.name ? "  (current)" : ""} — ${variant.blurb}`,
          ).join("\n"),
        );
        return;
      }
      if (action === "current") {
        const saved = await readKernelVariant();
        ctx.write(saved ? `${saved}\n${KERNEL_PREF_PATH}` : `vanilla (default)\n${KERNEL_PREF_PATH} not set`);
        return;
      }
      if (action === "set") {
        const name = (ctx.argv[1] ?? "").trim().toLowerCase();
        if (!name) throw new CommandError("usage: sys kernel set <variant>", 2);
        if (!isKernelVariant(name)) {
          throw new CommandError(
            `unknown kernel variant ${name}; known: ${KERNEL_VARIANTS.map((v) => v.name).join(" ")}`,
            2,
          );
        }
        await kernel.writeAtomic(KERNEL_PREF_PATH, `${name}\n`);
        ctx.ok(`kernel ${name}`);
        ctx.dim("applies to fastfetch and the boot log from the next boot");
        return;
      }
      if (action !== undefined) {
        throw new CommandError(`unknown action ${action}; use list, current or set <variant>`, 2);
      }
      const status = await kernel.status();
      const variant = await readKernelVariant();
      ctx.write(
        `cosmos-kernel ${status.version}${variant ? ` (${variant})` : ""} · started ${timestamp(status.startedAt)}`,
      );
      const rows = status.drivers.map((driver) => [driver.name, driver.state, driver.detail]);
      ctx.write(table(["DRIVER", "STATE", "DETAIL"], rows));
      ctx.dim(`git ${status.gitAvailable ? "available" : "absent"} · watched ${status.watchedPaths.length} path(s)`);
    },
  },
  {
    name: "sys boot",
    domain: "sys",
    aliases: ["boot"],
    summary: "Show the boot mode and Spacenite stages.",
    usage: "sys boot",
    run(ctx) {
      const init = ctx.shell.options.spacenite;
      ctx.write(`mode ${ctx.shell.options.mode} · phase ${init.phase}`);
      const entries = init.entries().slice(-12);
      ctx.write(
        entries
          .map((entry) => `${new Date(entry.at).toLocaleTimeString()} [${entry.stage}] ${entry.level}: ${entry.message}`)
          .join("\n"),
      );
    },
  },
  {
    name: "sys off",
    domain: "sys",
    aliases: ["poweroff", "shutdown", "halt"],
    summary: "Power off the Cosmos session.",
    usage: "sys off --yes",
    detail:
      "This halts the Cosmos session and shows the power screen. It does not power down the physical host — the kernel has no authority over host power.",
    run(ctx) {
      if (!ctx.argv.includes("--yes") && !ctx.argv.includes("-y")) {
        ctx.warn("sys off stops the Cosmos session, not the host. Re-run as `sys off --yes`.");
        return;
      }
      ctx.shell.end("poweroff");
    },
  },
  {
    name: "sys reboot",
    domain: "sys",
    aliases: ["reboot"],
    summary: "Restart Cosmos from the Space bootloader.",
    usage: "sys reboot [--yes]",
    detail:
      "Like a real reboot: Spacenite stage 3 stops every service and is awaited, volatile caches (/var/atlas/cache, /var/atlas/tmp) are cleared, then the session returns to SpaceBootLoader for a fresh boot. Persistent data (home, history, installed apps, registry checkouts) survives, as on a real machine. --yes is accepted for compatibility; plain `reboot` works too. The host is not rebooted.",
    run(ctx) {
      ctx.shell.end("reboot");
    },
  },
  {
    name: "sys probe",
    domain: "sys",
    aliases: ["probe"],
    summary: "Show the CPU sampling interval.",
    usage: "sys probe",
    async run(ctx) {
      const interval = await kernel.probeInterval();
      ctx.write(`sysinfo sampling interval: ${interval}s`);
    },
  },
];

function stateLabel(state: string): string {
  switch (state) {
    case "run":
      return "running";
    case "start":
      return "starting";
    case "down":
      return "down";
    case "fail":
      return "failed";
    case "finish":
      return "finished";
    default:
      return state;
  }
}
