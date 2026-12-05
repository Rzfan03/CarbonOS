import { kernel } from "../../lib/bridge";
import { basename, dirname, globToRegExp, join } from "../../lib/vfs";
import { modeString, timestamp } from "../../lib/format";
import { CommandError, type CommandContext, type CommandSpec } from "../types";
import {
  humanBytes,
  parseArgs,
  readInputs,
  resolve,
  requireArgs,
  table,
  withSuffix,
} from "./util";

const MOUNTS = ["/", "/etc", "/var", "/home", "/home/cosmos", "/apps"];

function entryName(entry: { name: string; kind: string }): string {
  return withSuffix(entry.name, entry.kind);
}

export const fsCommands: CommandSpec[] = [
  {
    name: "fs list",
    domain: "fs",
    aliases: ["ls", "dir"],
    summary: "List directory entries.",
    usage: "fs list [-la] [--json] [path…]",
    detail:
      "Reads the Cosmos VFS, not the host filesystem. Directories are marked with / and symlinks with @. -l adds mode, size, and mtime.",
    examples: ["fs list", "ls -la /apps", "fs list --json /etc"],
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const long = flags.has("l") || flags.has("long");
      const all = flags.has("a") || flags.has("all");
      const json = flags.has("json");
      const paths = args.length > 0 ? args : ["."];
      const sections: Array<{ path: string; entries: Array<{ name: string; path: string; kind: string; size: number; modified: number | null; mode: number; linkTarget: string | null }> }> = [];
      for (const path of paths) {
        const resolved = resolve(ctx, path);
        const stat = await kernel.stat(resolved);
        if (stat.kind !== "dir") {
          sections.push({
            path: resolved,
            entries: [
              {
                name: basename(resolved),
                path: resolved,
                kind: stat.kind,
                size: stat.size,
                modified: stat.modified,
                mode: stat.mode,
                linkTarget: stat.linkTarget,
              },
            ],
          });
          continue;
        }
        const entries = (await kernel.list(resolved))
          .filter((entry) => all || !entry.name.startsWith("."))
          .sort((a, b) => a.name.localeCompare(b.name));
        sections.push({ path: resolved, entries });
      }
      if (json) {
        ctx.write(JSON.stringify(sections.length === 1 ? sections[0]!.entries : sections, null, 2));
        return;
      }
      for (const section of sections) {
        if (paths.length > 1 || section.entries.length === 0) ctx.dim(`${section.path}:`);
        if (section.entries.length === 0) {
          ctx.dim("(empty)");
          continue;
        }
        if (!long) {
          ctx.write(section.entries.map(entryName).join("  "));
          continue;
        }
        const rows = section.entries.map((entry) => {
          const size = entry.kind === "dir" ? "—" : humanBytes(entry.size);
          const when = timestamp(entry.modified).replace(/,\s*/g, " ");
          const name = entryName(entry) + (entry.linkTarget ? ` → ${entry.linkTarget}` : "");
          return [modeString(entry.mode, entry.kind), size, when, name];
        });
        ctx.write(table(["MODE", "SIZE", "MODIFIED", "NAME"], rows, ["left", "right", "left", "left"]));
      }
    },
  },
  {
    name: "fs cd",
    domain: "fs",
    aliases: ["cd", "chdir"],
    summary: "Change the working directory.",
    usage: "fs cd [path|-]",
    detail: "With no argument, returns to /home/cosmos. `-` returns to the previous directory.",
    async run(ctx) {
      const target = ctx.argv[0] ?? "";
      await ctx.shell.cd(target);
      ctx.dim(ctx.shell.cwd);
    },
  },
  {
    name: "fs pwd",
    domain: "fs",
    aliases: ["pwd"],
    summary: "Print the working directory.",
    usage: "fs pwd",
    run(ctx) {
      ctx.write(ctx.cwd);
    },
  },
  {
    name: "fs read",
    domain: "fs",
    aliases: ["cat", "type"],
    summary: "Print file contents.",
    usage: "fs read [-n] [file…]",
    detail: "With no file, reads stdin. Multiple files are separated by a header.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args);
      const numbered = flags.has("n");
      let first = true;
      for (const input of inputs) {
        if (!first && input.path !== "-") ctx.dim(`==> ${input.path} <==`);
        first = false;
        const lines = input.text.replace(/\n$/, "").split("\n");
        if (numbered) {
          const width = String(lines.length).length;
          ctx.write(lines.map((line, index) => `${String(index + 1).padStart(width)}  ${line}`).join("\n"));
        } else {
          ctx.write(input.text.replace(/\n$/, ""));
        }
      }
    },
  },
  {
    name: "fs write",
    domain: "fs",
    summary: "Write text to a file.",
    usage: "fs write [-a] <path> [text…]",
    detail: "Without text arguments, writes stdin. -a appends instead of truncating.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (args.length === 0) throw new CommandError("usage: fs write [-a] <path> [text…]", 2);
      const path = resolve(ctx, args[0]!);
      let content = args.slice(1).join(" ");
      if (args.length > 1 && !content.endsWith("\n")) content += "\n";
      if (args.length === 1) content = ctx.stdin;
      if (flags.has("a")) {
        let previous = "";
        try {
          previous = await kernel.read(path);
        } catch {
          previous = "";
        }
        content = previous + content;
      }
      const bytes = await kernel.writeAtomic(path, content);
      ctx.ok(`${path}: wrote ${bytes} bytes`);
    },
  },
  {
    name: "fs touch",
    domain: "fs",
    aliases: ["touch"],
    summary: "Create an empty file.",
    usage: "fs touch <path…>",
    detail: "The kernel exposes no utime syscall, so existing files keep their mtime.",
    async run(ctx) {
      requireArgs(ctx, 1, "fs touch <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        try {
          await kernel.stat(path);
          ctx.warn(`${path}: already exists (mtime unchanged)`);
        } catch {
          await kernel.writeAtomic(path, "");
          ctx.ok(`${path}: created`);
        }
      }
    },
  },
  {
    name: "fs mkdir",
    domain: "fs",
    aliases: ["mkdir"],
    summary: "Create directories.",
    usage: "fs mkdir [-p] <path…>",
    detail: "Creates parents by default; -p is accepted for muscle memory.",
    async run(ctx) {
      const { args } = parseArgs(ctx.argv);
      requireArgs(ctx, 1, "fs mkdir [-p] <path…>");
      for (const arg of args) {
        const path = resolve(ctx, arg);
        await kernel.mkdir(path);
        ctx.ok(`${path}: created`);
      }
    },
  },
  {
    name: "fs remove",
    domain: "fs",
    aliases: ["rm", "delete"],
    summary: "Remove files or directories.",
    usage: "fs remove [-rf] <path…>",
    detail: "Protected mounts (/, /etc, /var, /home, /apps, /bin) cannot be removed.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const recursive = flags.has("r") || flags.has("R") || flags.has("recursive");
      const force = flags.has("f") || flags.has("force");
      requireArgs(ctx, 1, "fs remove [-rf] <path…>");
      for (const arg of args) {
        const path = resolve(ctx, arg);
        try {
          const stat = await kernel.stat(path);
          if (stat.kind === "dir" && !recursive) {
            throw new CommandError(`${path}: is a directory (use -r)`);
          }
          await kernel.remove(path, recursive);
          ctx.ok(`${path}: removed`);
        } catch (error) {
          if (force) {
            ctx.dim(`${path}: skipped`);
            continue;
          }
          throw error;
        }
      }
    },
  },
  {
    name: "fs copy",
    domain: "fs",
    aliases: ["cp"],
    summary: "Copy files or directory trees.",
    usage: "fs copy <source…> <dest>",
    async run(ctx) {
      requireArgs(ctx, 2, "fs copy <source…> <dest>");
      const sources = ctx.argv.slice(0, -1);
      const dest = resolve(ctx, ctx.argv[ctx.argv.length - 1]!);
      let destIsDir = false;
      try {
        destIsDir = (await kernel.stat(dest)).kind === "dir";
      } catch {
        destIsDir = false;
      }
      if (sources.length > 1 && !destIsDir) throw new CommandError("multiple sources require a directory destination");
      for (const source of sources) {
        const from = resolve(ctx, source);
        const to = destIsDir ? join(dest, basename(from)) : dest;
        await kernel.copy(from, to);
        ctx.ok(`${from} → ${to}`);
      }
    },
  },
  {
    name: "fs move",
    domain: "fs",
    aliases: ["mv"],
    summary: "Move or rename a path.",
    usage: "fs move <source…> <dest>",
    async run(ctx) {
      requireArgs(ctx, 2, "fs move <source…> <dest>");
      const sources = ctx.argv.slice(0, -1);
      const dest = resolve(ctx, ctx.argv[ctx.argv.length - 1]!);
      let destIsDir = false;
      try {
        destIsDir = (await kernel.stat(dest)).kind === "dir";
      } catch {
        destIsDir = false;
      }
      if (sources.length > 1 && !destIsDir) throw new CommandError("multiple sources require a directory destination");
      for (const source of sources) {
        const from = resolve(ctx, source);
        const to = destIsDir ? join(dest, basename(from)) : dest;
        await kernel.rename(from, to);
        ctx.ok(`${from} → ${to}`);
      }
    },
  },
  {
    name: "fs link",
    domain: "fs",
    aliases: ["ln"],
    summary: "Create a symbolic link.",
    usage: "fs link -s <target> <link>",
    detail: "Only relative-safe symlinks inside the sandbox are supported; hard links are not exposed.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (!flags.has("s")) throw new CommandError("only symbolic links are supported: fs link -s <target> <link>", 2);
      if (args.length < 2) throw new CommandError("usage: fs link -s <target> <link>", 2);
      const target = resolve(ctx, args[0]!);
      const link = resolve(ctx, args[1]!);
      await kernel.link(target, link);
      ctx.ok(`${link} → ${target}`);
    },
  },
  {
    name: "fs stat",
    domain: "fs",
    aliases: ["stat"],
    summary: "Show metadata for a path.",
    usage: "fs stat <path…>",
    async run(ctx) {
      requireArgs(ctx, 1, "fs stat <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        const stat = await kernel.stat(path);
        const rows: Array<[string, string]> = [
          ["path", stat.path],
          ["type", stat.kind],
          ["mode", `${modeString(stat.mode, stat.kind)}  ${(stat.mode & 0o777).toString(8).padStart(4, "0")}`],
          ["size", `${stat.size} bytes (${humanBytes(stat.size)})`],
          ["modified", timestamp(stat.modified)],
          ["created", timestamp(stat.created)],
          ["accessed", timestamp(stat.accessed)],
          ["readonly", String(stat.readonly)],
        ];
        if (stat.linkTarget) rows.push(["target", stat.linkTarget]);
        ctx.write(table(["FIELD", "VALUE"], rows.map(([key, value]) => [key, String(value)])));
      }
    },
  },
  {
    name: "fs tree",
    domain: "fs",
    aliases: ["tree"],
    summary: "Render a directory tree.",
    usage: "fs tree [--depth N] [path]",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["depth", "L"]);
      const depth = Math.min(12, Math.max(1, Number(values.get("depth") ?? values.get("L") ?? 4) || 4));
      const root = resolve(ctx, args[0] ?? ".");
      const entries = await kernel.walk(root, depth);
      if (entries.length === 0) {
        ctx.dim(`${root}: empty`);
        return;
      }
      const lines = [root];
      for (const entry of entries.slice(0, 600)) {
        lines.push(`${"  ".repeat(Math.max(0, entry.depth - 1))}├─ ${entryName(entry)}`);
      }
      if (entries.length > 600) lines.push(`… ${entries.length - 600} more entries`);
      ctx.write(lines.join("\n"));
    },
  },
  {
    name: "fs find",
    domain: "fs",
    aliases: ["find"],
    summary: "Find paths by name pattern.",
    usage: "fs find [pattern] [path] [--depth N]",
    detail: "Patterns support * and ?. Without a pattern, lists everything under the path.",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["depth"]);
      const pattern = args[0] ?? "*";
      const root = resolve(ctx, args[1] ?? ".");
      const depth = Math.min(24, Math.max(1, Number(values.get("depth") ?? 12) || 12));
      const matcher = pattern.includes("*") || pattern.includes("?")
        ? globToRegExp(pattern)
        : null;
      const entries = await kernel.walk(root, depth);
      const matches = entries.filter((entry) =>
        matcher ? matcher.test(entry.name) || matcher.test(entry.path) : entry.name.includes(pattern),
      );
      if (matches.length === 0) {
        ctx.dim("no matches");
        return;
      }
      ctx.write(matches.slice(0, 1000).map((entry) => entry.path).join("\n"));
      if (matches.length > 1000) ctx.dim(`… ${matches.length - 1000} more`);
    },
  },
  {
    name: "fs du",
    domain: "fs",
    aliases: ["du"],
    summary: "Measure disk usage of a subtree.",
    usage: "fs du [path…]",
    async run(ctx) {
      const paths = ctx.argv.length > 0 ? ctx.argv : ["."];
      const rows: string[][] = [];
      for (const path of paths) {
        const du = await kernel.du(resolve(ctx, path));
        rows.push([du.path, humanBytes(du.bytes), String(du.files), String(du.dirs)]);
      }
      ctx.write(table(["PATH", "SIZE", "FILES", "DIRS"], rows, ["left", "right", "right", "right"]));
    },
  },
  {
    name: "fs df",
    domain: "fs",
    aliases: ["df"],
    summary: "Show host disks and sandbox mounts.",
    usage: "fs df",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      const diskRows = snapshot.disks.map((disk) => [
        disk.mount,
        disk.fileSystem,
        humanBytes(disk.total),
        humanBytes(disk.used),
        humanBytes(disk.available),
        `${disk.percent.toFixed(0)}%`,
      ]);
      ctx.write(table(["HOST MOUNT", "FS", "TOTAL", "USED", "FREE", "USE%"], diskRows, ["left", "left", "right", "right", "right", "right"]));
      const mountRows: string[][] = [];
      for (const mount of MOUNTS) {
        const du = await kernel.du(mount);
        mountRows.push([mount, humanBytes(du.bytes), String(du.files), String(du.dirs)]);
      }
      ctx.dim("cosmos vfs");
      ctx.write(table(["SANDBOX MOUNT", "SIZE", "FILES", "DIRS"], mountRows, ["left", "right", "right", "right"]));
    },
  },
  {
    name: "fs mount",
    domain: "fs",
    aliases: ["mounts"],
    summary: "List sandbox mounts.",
    usage: "fs mount",
    async run(ctx) {
      const rows: string[][] = [];
      for (const mount of MOUNTS) {
        const du = await kernel.du(mount);
        rows.push([mount, "cosmos-vfs", humanBytes(du.bytes), String(du.dirs)]);
      }
      ctx.write(table(["MOUNT", "TYPE", "SIZE", "DIRS"], rows, ["left", "left", "right", "right"]));
      ctx.dim("all mounts live under the Tauri app data dir; the host root is never exposed");
    },
  },
  {
    name: "fs edit",
    domain: "fs",
    aliases: ["edit", "nano", "vi"],
    summary: "Open a file in the TTY editor.",
    usage: "fs edit <path>",
    detail: "Ctrl+S saves, Esc closes. The editor writes atomically through the kernel.",
    async run(ctx) {
      requireArgs(ctx, 1, "fs edit <path>");
      const path = resolve(ctx, ctx.argv[0]!);
      let content = "";
      try {
        const stat = await kernel.stat(path);
        if (stat.kind === "dir") throw new CommandError(`${path}: is a directory`);
        content = await kernel.read(path);
      } catch (error) {
        if (error instanceof CommandError) throw error;
        content = "";
      }
      const next = await ctx.shell.openEditor(path, content);
      if (next === null) {
        ctx.warn("no changes written");
        return;
      }
      const bytes = await kernel.writeAtomic(path, next);
      ctx.ok(`${path}: saved ${bytes} bytes`);
    },
  },
];
