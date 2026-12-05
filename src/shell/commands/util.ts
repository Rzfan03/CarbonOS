import { CommandError, type CommandContext } from "../types";
import { kernel } from "../../lib/bridge";
import { expandHome, join } from "../../lib/vfs";

export interface ParsedArgs {
  flags: Set<string>;
  values: Map<string, string>;
  args: string[];
}

export function parseArgs(argv: string[], valueFlags: string[] = []): ParsedArgs {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const args: string[] = [];
  const takesValue = new Set(valueFlags);
  let index = 0;
  let stopped = false;
  while (index < argv.length) {
    const token = argv[index]!;
    if (stopped) {
      args.push(token);
      index += 1;
      continue;
    }
    if (token === "--") {
      stopped = true;
      index += 1;
      continue;
    }
    if (token.startsWith("--") && token.length > 2) {
      const body = token.slice(2);
      const eq = body.indexOf("=");
      if (eq >= 0) {
        values.set(body.slice(0, eq), body.slice(eq + 1));
      } else if (takesValue.has(body)) {
        values.set(body, argv[index + 1] ?? "");
        index += 1;
      } else {
        flags.add(body);
      }
      index += 1;
      continue;
    }
    if (token.startsWith("-") && token.length > 1 && token !== "-") {
      const body = token.slice(1);
      if (takesValue.has(body)) {
        values.set(body, argv[index + 1] ?? "");
        index += 1;
        index += 0;
      } else {
        for (const character of body) flags.add(character);
      }
      index += 1;
      continue;
    }
    args.push(token);
    index += 1;
  }
  return { flags, values, args };
}

export function resolve(ctx: CommandContext, path: string): string {
  return expandHome(path, ctx.cwd);
}

export async function readInputs(
  ctx: CommandContext,
  paths: string[],
  options: { missingIsError?: boolean } = {},
): Promise<Array<{ path: string; text: string }>> {
  if (paths.length === 0) return [{ path: "-", text: ctx.stdin }];
  const output: Array<{ path: string; text: string }> = [];
  for (const path of paths) {
    if (path === "-") {
      output.push({ path: "-", text: ctx.stdin });
      continue;
    }
    const resolved = resolve(ctx, path);
    try {
      output.push({ path: resolved, text: await kernel.read(resolved) });
    } catch (error) {
      if (options.missingIsError === false) continue;
      throw new CommandError(`${resolved}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return output;
}

export function table(headers: string[], rows: string[][], aligns: Array<"left" | "right"> = []): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] ?? "").length)),
  );
  const format = (row: string[]): string =>
    row
      .map((cell, column) => {
        const align = aligns[column] ?? "left";
        return align === "right" ? cell.padStart(widths[column]!) : cell.padEnd(widths[column]!);
      })
      .join("  ")
      .trimEnd();
  const lines = [format(headers), widths.map((width) => "─".repeat(width)).join("  ")];
  for (const row of rows) lines.push(format(row));
  return lines.join("\n");
}

export function requireArgs(ctx: CommandContext, count: number, usage: string): void {
  if (ctx.argv.length < count) {
    throw new CommandError(`usage: ${usage}`, 2);
  }
}

export function parseCount(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new CommandError(`invalid count: ${value}`, 2);
  }
  return Math.floor(parsed);
}

export function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

export function humanBytes(value: number): string {
  return formatBytes(value);
}

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

export function pad(value: string, width: number): string {
  return value.length >= width ? value : value.padEnd(width);
}

export function joinPath(cwd: string, path: string): string {
  return join(cwd, path);
}

export function withSuffix(name: string, kind: string): string {
  if (kind === "dir") return `${name}/`;
  if (kind === "link") return `${name}@`;
  return name;
}
