import { kernel } from "../../lib/bridge";
import { CommandError, type CommandSpec } from "../types";
import { parseArgs, parseCount, readInputs, resolve, splitLines } from "./util";

function countFrom(ctx: { argv: string[] }, fallback = 10): number {
  const first = ctx.argv[0];
  if (first && /^\d+$/.test(first)) {
    ctx.argv.shift();
    return Number(first);
  }
  return fallback;
}

export const textCommands: CommandSpec[] = [
  {
    name: "text view",
    domain: "text",
    aliases: ["view", "less"],
    summary: "Print a file with line numbers.",
    usage: "text view [--no-numbers] [file]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args);
      const numbered = !flags.has("no-numbers") && !flags.has("N");
      const output = inputs
        .map((input) => {
          const lines = splitLines(input.text);
          if (!numbered) return lines.join("\n");
          const width = String(lines.length).length;
          return lines.map((line, index) => `${String(index + 1).padStart(width)} │ ${line}`).join("\n");
        })
        .join("\n");
      ctx.write(output);
    },
  },
  {
    name: "text head",
    domain: "text",
    aliases: ["head"],
    summary: "Print the first lines.",
    usage: "text head [-n N] [file]",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["n"]);
      const count = parseCount(values.get("n"), countFrom(ctx as { argv: string[] }));
      const inputs = await readInputs(ctx, args);
      for (const input of inputs) {
        ctx.write(splitLines(input.text).slice(0, count).join("\n"));
      }
    },
  },
  {
    name: "text tail",
    domain: "text",
    aliases: ["tail"],
    summary: "Print the last lines.",
    usage: "text tail [-n N] [file]",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["n"]);
      const count = parseCount(values.get("n"), countFrom(ctx as { argv: string[] }));
      const inputs = await readInputs(ctx, args);
      for (const input of inputs) {
        const lines = splitLines(input.text);
        ctx.write(lines.slice(Math.max(0, lines.length - count)).join("\n"));
      }
    },
  },
  {
    name: "text grep",
    domain: "text",
    aliases: ["grep"],
    summary: "Search lines with a regular expression.",
    usage: "text grep [-inv] <pattern> [file…]",
    detail: "Uses JavaScript regular expressions. With no file, filters stdin — so `fs read x | text grep foo` works.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (args.length === 0) throw new CommandError("usage: text grep [-inv] <pattern> [file…]", 2);
      const pattern = args[0]!;
      let expression: RegExp;
      try {
        expression = new RegExp(pattern, flags.has("i") ? "i" : "");
      } catch (error) {
        throw new CommandError(`invalid pattern: ${error instanceof Error ? error.message : String(error)}`);
      }
      const inputs = await readInputs(ctx, args.slice(1));
      const multiple = inputs.length > 1;
      const invert = flags.has("v");
      const numbered = flags.has("n");
      for (const input of inputs) {
        const lines = splitLines(input.text);
        lines.forEach((line, index) => {
          const matched = expression.test(line);
          if (matched === invert) return;
          const prefix = multiple ? `${input.path}:` : "";
          ctx.write(`${prefix}${numbered ? `${index + 1}:` : ""}${line}`);
        });
      }
    },
  },
  {
    name: "text wc",
    domain: "text",
    aliases: ["wc"],
    summary: "Count lines, words, and bytes.",
    usage: "text wc [-lwc] [file…]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args);
      const rows: string[][] = [];
      const totals = { lines: 0, words: 0, bytes: 0 };
      for (const input of inputs) {
        const lines = splitLines(input.text).length;
        const words = input.text.trim() ? input.text.trim().split(/\s+/).length : 0;
        const bytes = new TextEncoder().encode(input.text).length;
        totals.lines += lines;
        totals.words += words;
        totals.bytes += bytes;
        if (!(flags.has("l") || flags.has("w") || flags.has("c"))) {
          rows.push([String(lines), String(words), String(bytes), input.path]);
        } else {
          const cells: string[] = [];
          if (flags.has("l")) cells.push(String(lines));
          if (flags.has("w")) cells.push(String(words));
          if (flags.has("c")) cells.push(String(bytes));
          cells.push(input.path);
          rows.push(cells);
        }
      }
      if (inputs.length > 1) {
        rows.push([String(totals.lines), String(totals.words), String(totals.bytes), "total"]);
      }
      for (const row of rows) ctx.write(row.join("  "));
    },
  },
  {
    name: "text sort",
    domain: "text",
    aliases: ["sort"],
    summary: "Sort lines.",
    usage: "text sort [-rnu] [file]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args.slice(0, 1));
      let lines = splitLines(inputs[0]?.text ?? "");
      if (flags.has("n")) {
        lines.sort((a, b) => (Number(a) || 0) - (Number(b) || 0));
      } else {
        lines.sort((a, b) => a.localeCompare(b));
      }
      if (flags.has("r")) lines.reverse();
      if (flags.has("u")) lines = [...new Set(lines)];
      ctx.write(lines.join("\n"));
    },
  },
  {
    name: "text uniq",
    domain: "text",
    aliases: ["uniq"],
    summary: "Collapse adjacent duplicate lines.",
    usage: "text uniq [-c] [file]",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args.slice(0, 1));
      const lines = splitLines(inputs[0]?.text ?? "");
      const output: string[] = [];
      let previous: string | null = null;
      let count = 0;
      const flush = (): void => {
        if (previous === null) return;
        output.push(flags.has("c") ? `${String(count).padStart(4)} ${previous}` : previous);
      };
      for (const line of lines) {
        if (line === previous) {
          count += 1;
        } else {
          flush();
          previous = line;
          count = 1;
        }
      }
      flush();
      ctx.write(output.join("\n"));
    },
  },
  {
    name: "text replace",
    domain: "text",
    aliases: ["replace", "sed"],
    summary: "Replace a pattern in a file or stdin.",
    usage: "text replace [-i] <pattern> <replacement> [file]",
    detail: "Without a file, writes to stdout. With a file, rewrites it atomically.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (args.length < 2) throw new CommandError("usage: text replace [-i] <pattern> <replacement> [file]", 2);
      const [pattern, replacement, file] = args;
      let expression: RegExp;
      try {
        expression = new RegExp(pattern!, flags.has("i") ? "gi" : "g");
      } catch (error) {
        throw new CommandError(`invalid pattern: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (!file) {
        ctx.write(ctx.stdin.replace(expression, replacement!));
        return;
      }
      const path = resolve(ctx, file);
      const original = await kernel.read(path);
      const next = original.replace(expression, replacement!);
      await kernel.writeAtomic(path, next);
      ctx.ok(`${path}: replaced ${(original.match(expression) ?? []).length} occurrence(s)`);
    },
  },
];
