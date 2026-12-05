import { kernel } from "../../lib/bridge";
import { modeString } from "../../lib/format";
import { CommandError, type CommandSpec } from "../types";
import { parseArgs, requireArgs, resolve, table } from "./util";

function parseMode(input: string, current: number): number {
  if (/^[0-7]{3,4}$/.test(input)) return Number.parseInt(input, 8) & 0o777;
  let mode = current & 0o777;
  for (const clause of input.split(",")) {
    const match = /^([ugoa]*)([+\-=])([rwx]*)$/.exec(clause.trim());
    if (!match) throw new CommandError(`invalid symbolic mode: ${clause}`, 2);
    const who = match[1] || "a";
    const operator = match[2]!;
    const permissions = match[3] ?? "";
    let mask = 0;
    for (const permission of permissions) {
      const bit = permission === "r" ? 4 : permission === "w" ? 2 : permission === "x" ? 1 : 0;
      if (who.includes("u") || who.includes("a")) mask |= bit << 6;
      if (who.includes("g") || who.includes("a")) mask |= bit << 3;
      if (who.includes("o") || who.includes("a")) mask |= bit;
    }
    if (operator === "+") mode |= mask;
    else if (operator === "-") mode &= ~mask;
    else mode = (mode & ~whoMask(who)) | mask;
  }
  return mode & 0o777;
}

function whoMask(who: string): number {
  let mask = 0;
  if (who.includes("u") || who.includes("a")) mask |= 0o700;
  if (who.includes("g") || who.includes("a")) mask |= 0o070;
  if (who.includes("o") || who.includes("a")) mask |= 0o007;
  return mask;
}

function explain(mode: number): string[] {
  const bits = ["read", "write", "execute"];
  const output: string[] = [];
  for (const [who, shift] of [["owner", 6], ["group", 3], ["others", 0]] as const) {
    const value = (mode >> shift) & 0o7;
    const granted = bits.filter((_, index) => value & (1 << (2 - index)));
    output.push(`${who.padEnd(7)} ${granted.length ? granted.join(", ") : "nothing"}`);
  }
  return output;
}

export const permCommands: CommandSpec[] = [
  {
    name: "perm inspect",
    domain: "perm",
    aliases: ["perms"],
    summary: "Show permission bits for a path.",
    usage: "perm inspect <path…>",
    async run(ctx) {
      requireArgs(ctx, 1, "perm inspect <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        const stat = await kernel.stat(path);
        ctx.write(`${path}  ${modeString(stat.mode, stat.kind)}  ${(stat.mode & 0o777).toString(8).padStart(4, "0")}`);
        ctx.dim(explain(stat.mode & 0o777).join("\n"));
      }
    },
  },
  {
    name: "perm chmod",
    domain: "perm",
    aliases: ["chmod"],
    summary: "Change permission bits.",
    usage: "perm chmod <mode> <path…>",
    detail: "Accepts octal (644, 0755) or symbolic (u+x, go-w, a=r, u=rwx,g+rx) modes.",
    async run(ctx) {
      const { args } = parseArgs(ctx.argv);
      if (args.length < 2) throw new CommandError("usage: perm chmod <mode> <path…>", 2);
      const spec = args[0]!;
      for (const arg of args.slice(1)) {
        const path = resolve(ctx, arg);
        const stat = await kernel.stat(path);
        const mode = parseMode(spec, stat.mode);
        await kernel.chmod(path, mode);
        ctx.ok(`${path}: ${(mode & 0o777).toString(8).padStart(4, "0")}`);
      }
    },
  },
  {
    name: "perm check",
    domain: "perm",
    summary: "Check effective access for the cosmos user.",
    usage: "perm check <path…>",
    async run(ctx) {
      requireArgs(ctx, 1, "perm check <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        const stat = await kernel.stat(path);
        const owner = (stat.mode >> 6) & 0o7;
        const checks = [
          ["read", Boolean(owner & 4)],
          ["write", Boolean(owner & 2)],
          ["execute", Boolean(owner & 1)],
        ] as const;
        ctx.write(
          `${path}: ${checks.map(([name, granted]) => `${granted ? "✓" : "✗"} ${name}`).join("  ")}`,
        );
        if (stat.kind === "dir" && !(owner & 1)) ctx.warn("directory is not searchable by its owner");
      }
    },
  },
  {
    name: "perm explain",
    domain: "perm",
    summary: "Explain a permission mode.",
    usage: "perm explain <mode>",
    run(ctx) {
      requireArgs(ctx, 1, "perm explain <mode>");
      const mode = parseMode(ctx.argv[0]!, 0);
      ctx.write(`${(mode & 0o777).toString(8).padStart(4, "0")}  ${modeString(mode, "file")}`);
      ctx.dim(explain(mode).join("\n"));
    },
  },
  {
    name: "perm audit",
    domain: "perm",
    aliases: ["audit"],
    summary: "Find writable-by-others files in app and home trees.",
    usage: "perm audit",
    detail: "Reads metadata only. Flags world-writable entries and directories without an owner execute bit.",
    async run(ctx) {
      const roots = ["/apps", "/home/cosmos"];
      const findings: string[][] = [];
      let scanned = 0;
      for (const root of roots) {
        let entries;
        try {
          entries = await kernel.walk(root, 10);
        } catch {
          continue;
        }
        for (const entry of entries.slice(0, 4000)) {
          scanned += 1;
          try {
            const stat = await kernel.stat(entry.path);
            const worldWritable = (stat.mode & 0o002) !== 0;
            const noOwnerExec = stat.kind === "dir" && (stat.mode & 0o100) === 0;
            if (!worldWritable && !noOwnerExec) continue;
            findings.push([
              entry.path,
              modeString(stat.mode, stat.kind),
              worldWritable ? "world-writable" : "",
              noOwnerExec ? "dir-not-searchable" : "",
            ]);
          } catch {
            continue;
          }
        }
      }
      if (findings.length === 0) {
        ctx.ok(`no findings across ${scanned} entries`);
        return;
      }
      ctx.write(table(["PATH", "MODE", "FINDING", "ALSO"], findings.slice(0, 200)));
      ctx.dim(`${findings.length} findings · scanned ${scanned} entries`);
    },
  },
];
