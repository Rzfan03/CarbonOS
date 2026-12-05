import { kernel } from "../../lib/bridge";
import { isKnownShell, KNOWN_SHELLS } from "../shell";
import { CommandError, type CommandSpec } from "../types";
import { parseArgs, requireArgs } from "./util";

const DOMAIN_ORDER = ["fs", "text", "pack", "sys", "user", "perm", "net", "os", "atlas"];

export const DE_PREF_PATH = "/home/cosmos/.cosmos-pluto";

export const osCommands: CommandSpec[] = [
  {
    name: "os help",
    domain: "os",
    aliases: ["help", "man", "?"],
    summary: "Show the command map or a command reference.",
    usage: "os help [command|domain]",
    async run(ctx) {
      const query = ctx.argv[0];
      const shell = ctx.shell;
      if (!query) {
        const lines: string[] = [];
        lines.push("COSMOS COMMAND MAP");
        lines.push("  <domain> <action> is canonical; short aliases are listed next to each command.");
        lines.push("");
        for (const domain of DOMAIN_ORDER) {
          const specs = shell
            .all()
            .filter((spec) => spec.domain === domain && domain !== "atlas")
            .map((spec) => spec.name.split(" ")[1] ?? spec.name);
          if (domain === "atlas") {
            lines.push("atlas");
            lines.push("  install  remove  update  search  info  list  verify  repo  sync  db  history  lock  clean  doctor");
            lines.push("");
            continue;
          }
          if (specs.length === 0) continue;
          lines.push(domain);
          lines.push(`  ${[...new Set(specs)].join("  ")}`);
          lines.push("");
        }
        lines.push("aliases");
        const aliases = shell
          .all()
          .filter((spec) => (spec.aliases?.length ?? 0) > 0)
          .map((spec) => `${spec.aliases!.join("/")} → ${spec.name}`);
        lines.push(`  ${aliases.join("   ")}`);
        lines.push("");
        lines.push("Start with `sys info`, `fs list`, or `atlas search`. `os help <command>` has the details.");
        ctx.write(lines.join("\n"));
        return;
      }

      const spec = shell.find(query);
      if (spec) {
        const lines = [
          spec.name.toUpperCase(),
          `  ${spec.summary}`,
          "",
          `usage   ${spec.usage}`,
        ];
        if (spec.aliases?.length) lines.push(`aliases ${spec.aliases.join(", ")}`);
        lines.push(`domain  ${spec.domain}`);
        if (spec.detail) {
          lines.push("");
          lines.push(...spec.detail.split("\n").map((line) => `  ${line}`));
        }
        if (spec.examples?.length) {
          lines.push("");
          lines.push("examples");
          for (const example of spec.examples) lines.push(`  ${example}`);
        }
        ctx.write(lines.join("\n"));
        return;
      }

      const domainSpecs = shell.all().filter((item) => item.domain === query);
      if (domainSpecs.length > 0) {
        const rows = domainSpecs.map((item) => `${item.name.padEnd(18)} ${item.summary}`);
        ctx.write(`${query.toUpperCase()}\n${rows.map((row) => `  ${row}`).join("\n")}`);
        return;
      }

      throw new CommandError(`no help for ${query}; try \`os help\``);
    },
  },
  {
    name: "os clear",
    domain: "os",
    aliases: ["clear", "cls"],
    summary: "Clear the terminal.",
    usage: "os clear",
    run(ctx) {
      ctx.shell.clear();
    },
  },
  {
    name: "os history",
    domain: "os",
    aliases: ["history"],
    summary: "Show or clear command history.",
    usage: "os history [-c] [n]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (flags.has("c")) {
        await ctx.shell.clearHistory();
        ctx.ok("history cleared");
        return;
      }
      const limit = Number(args[0] ?? 40) || 40;
      const entries = ctx.shell.history.slice(-limit);
      if (entries.length === 0) {
        ctx.dim("history is empty");
        return;
      }
      const width = String(ctx.shell.history.length).length;
      const offset = ctx.shell.history.length - entries.length + 1;
      ctx.write(entries.map((line, index) => `${String(offset + index).padStart(width)}  ${line}`).join("\n"));
    },
  },
  {
    name: "os echo",
    domain: "os",
    aliases: ["echo"],
    summary: "Print arguments.",
    usage: "os echo [text…]",
    run(ctx) {
      ctx.write(ctx.argv.join(" "));
    },
  },
  {
    name: "os date",
    domain: "os",
    aliases: ["date"],
    summary: "Show the current date and time.",
    usage: "os date",
    run(ctx) {
      ctx.write(new Date().toString());
    },
  },
  {
    name: "os env",
    domain: "os",
    aliases: ["env", "printenv"],
    summary: "Show environment variables.",
    usage: "os env [name]",
    run(ctx) {
      if (ctx.argv[0]) {
        const value = ctx.env[ctx.argv[0]];
        if (value === undefined) throw new CommandError(`${ctx.argv[0]} is not set`);
        ctx.write(value);
        return;
      }
      const entries = Object.entries(ctx.env).sort(([a], [b]) => a.localeCompare(b));
      ctx.write(entries.map(([key, value]) => `${key}=${value}`).join("\n"));
    },
  },
  {
    name: "os export",
    domain: "os",
    aliases: ["export", "set"],
    summary: "Set an environment variable.",
    usage: "os export NAME=value",
    run(ctx) {
      requireArgs(ctx, 1, "os export NAME=value");
      for (const token of ctx.argv) {
        const equals = token.indexOf("=");
        if (equals <= 0) throw new CommandError(`expected NAME=value, got ${token}`, 2);
        const name = token.slice(0, equals);
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new CommandError(`invalid variable name ${name}`);
        ctx.shell.env[name] = token.slice(equals + 1);
      }
      ctx.shell.notify();
    },
  },
  {
    name: "os unset",
    domain: "os",
    aliases: ["unset"],
    summary: "Remove an environment variable.",
    usage: "os unset NAME…",
    run(ctx) {
      requireArgs(ctx, 1, "os unset NAME…");
      for (const name of ctx.argv) delete ctx.shell.env[name];
      ctx.shell.notify();
    },
  },
  {
    name: "os alias",
    domain: "os",
    aliases: ["alias"],
    summary: "List or create command aliases.",
    usage: "os alias [name=value]",
    run(ctx) {
      if (ctx.argv.length === 0) {
        const rows = [...ctx.shell.aliases.entries()].sort(([a], [b]) => a.localeCompare(b));
        if (rows.length === 0) {
          ctx.dim("no aliases");
          return;
        }
        ctx.write(rows.map(([name, value]) => `${name}=${value}`).join("\n"));
        return;
      }
      for (const token of ctx.argv) {
        const equals = token.indexOf("=");
        if (equals <= 0) {
          const value = ctx.shell.aliases.get(token);
          if (!value) throw new CommandError(`${token}: no such alias`);
          ctx.write(`${token}=${value}`);
          continue;
        }
        ctx.shell.aliases.set(token.slice(0, equals), token.slice(equals + 1));
      }
    },
  },
  {
    name: "os unalias",
    domain: "os",
    aliases: ["unalias"],
    summary: "Delete an alias.",
    usage: "os unalias <name…>",
    run(ctx) {
      requireArgs(ctx, 1, "os unalias <name…>");
      for (const name of ctx.argv) ctx.shell.aliases.delete(name);
    },
  },
  {
    name: "os shell",
    domain: "os",
    summary: "Show or switch the TTY shell (zsh default).",
    usage: "os shell [list|current|set <name>]",
    detail:
      "Each shell is an Atlas package com.cosmos.shell.<name> (kind shell, repo cosmos-env/cosmos-<name>). `set` persists to ~/.cosmos-shell and applies immediately; if the package is installed its shell.json prompt is used, otherwise the builtin prompt for that shell. Install with `atlas install <name>`.",
    examples: ["os shell list", "os shell set fish", "atlas install fish"],
    async run(ctx) {
      const action = ctx.argv[0] ?? "current";
      const shell = ctx.shell;
      if (action === "list") {
        const db = await ctx.atlas().installed();
        ctx.write(
          KNOWN_SHELLS.map((name) => {
            const installed = db.packages[`com.cosmos.shell.${name}`];
            return installed ? `${name}  installed ${installed.version}` : name;
          }).join("\n"),
        );
        return;
      }
      if (action === "set") {
        const name = ctx.argv[1];
        if (!name) throw new CommandError("usage: os shell set <name>", 2);
        if (!isKnownShell(name)) {
          throw new CommandError(`unknown shell ${name}; known: ${KNOWN_SHELLS.join(" ")}`, 2);
        }
        if (!(await shell.applyShell(name))) {
          throw new CommandError(`cannot switch to ${name}`, 1);
        }
        await shell.persistShell();
        const db = await ctx.atlas().installed();
        ctx.ok(`shell ${name}`);
        if (!db.packages[`com.cosmos.shell.${name}`]) {
          ctx.dim(`not installed — run \`atlas install ${name}\` for its package prompt; builtin prompt active`);
        }
        return;
      }
      ctx.write(`${shell.shellName}\nSHELL=${shell.env.SHELL}\nbackend=cosmos-custom`);
    },
  },
  {
    name: "os which",
    domain: "os",
    aliases: ["which", "whereis"],
    summary: "Locate a command in the shell registry.",
    usage: "os which <command>",
    run(ctx) {
      requireArgs(ctx, 1, "os which <command>");
      for (const name of ctx.argv) {
        const spec = ctx.shell.find(name);
        if (!spec) {
          ctx.warn(`${name}: not found`);
          continue;
        }
        const alias = spec.name !== name ? ` (alias of ${spec.name})` : "";
        ctx.write(`${name}: /bin/${spec.name.split(" ").join("-")} — ${spec.domain}${alias}`);
      }
    },
  },
  {
    name: "os version",
    domain: "os",
    aliases: ["version", "uname"],
    summary: "Show Cosmos and kernel versions.",
    usage: "os version",
    async run(ctx) {
      const [app, status] = await Promise.all([kernel.appInfo(), kernel.status()]);
      ctx.write(`Cosmos ${app.appVersion} · kernel ${app.kernelVersion} · ${app.platform}/${app.arch}`);
      ctx.dim(`kernel uptime ${status.uptimeSecs}s · ${status.drivers.length} drivers · git ${status.gitAvailable ? "ready" : "absent"}`);
    },
  },
  {
    name: "os about",
    domain: "os",
    aliases: ["about", "credits"],
    summary: "About this machine.",
    usage: "os about",
    run(ctx) {
      ctx.write(
        [
          "Cosmos — a small, deliberate operating environment.",
          "",
          "The kernel is a Rust crate that owns the sandboxed VFS, drivers, event bus,",
          "and the syscall surface. Space is the bootloader. Spacenite supervises",
          "userspace services the way runit does. This console is the whole session:",
          "the desktop environment is a separate project and will install through Atlas.",
          "",
          "The host filesystem is not exposed; every path you see lives under the",
          "Tauri app data directory.",
        ].join("\n"),
      );
    },
  },
  {
    name: "os de",
    domain: "os",
    aliases: ["de"],
    summary: "Desktop environment: list, select, or start Pluto.",
    usage: "os de [list|current|set <name>|start]",
    detail:
      "Pluto is the Cosmos desktop environment (Atlas package com.cosmos.pluto) with Venus file manager, Calculator and Web Browser. `set` persists the selection to ~/.cosmos-pluto; `start` opens Pluto now (return via its Switch to TTY button; services keep running). `tty` selects no desktop.",
    examples: ["os de list", "os de set pluto", "os de start"],
    async run(ctx) {
      const action = ctx.argv[0] ?? "current";
      if (action === "list") {
        ctx.write("pluto  Pluto desktop (Venus files, Calculator, Web Browser)\ntty    TTY only (no desktop)");
        return;
      }
      if (action === "current") {
        let saved = "tty";
        try {
          const raw = (await kernel.read(DE_PREF_PATH)).trim().toLowerCase();
          if (raw === "pluto" || raw === "tty") saved = raw;
        } catch {
          // no preference stored
        }
        ctx.write(`${saved}\n${DE_PREF_PATH}`);
        return;
      }
      if (action === "set") {
        const name = (ctx.argv[1] ?? "").trim().toLowerCase();
        if (!name) throw new CommandError("usage: os de set <pluto|tty>", 2);
        if (name !== "pluto" && name !== "tty") {
          throw new CommandError(`unknown desktop ${name}; use pluto or tty`, 2);
        }
        await kernel.writeAtomic(DE_PREF_PATH, `${name}\n`);
        ctx.ok(`de ${name}`);
        ctx.dim(name === "pluto" ? "start it with `os de start`" : "tty will be the session surface");
        return;
      }
      if (action === "start") {
        ctx.shell.end("de");
        return;
      }
      throw new CommandError(`unknown action ${action}; use list, current, set <name> or start`, 2);
    },
  },
  {
    name: "os exit",
    domain: "os",
    aliases: ["exit", "logout"],
    summary: "End the session and return to Space.",
    usage: "os exit",
    detail: "Services are stopped cleanly through Spacenite stage 3 before the boot menu returns.",
    run(ctx) {
      ctx.shell.end("logout");
    },
  },
];
