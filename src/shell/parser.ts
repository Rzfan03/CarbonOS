import type { Segment } from "./types";

export interface Redirect {
  op: ">" | ">>";
  path: string;
}

/** Tokenise a command line with quotes and backslash escapes. */
function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (quote) {
      if (character === quote) {
        quote = null;
      } else if (character === "\\" && quote === '"' && index + 1 < input.length) {
        index += 1;
        current += input[index]!;
      } else {
        current += character;
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      started = true;
      continue;
    }
    if (character === "\\" && index + 1 < input.length) {
      index += 1;
      current += input[index]!;
      started = true;
      continue;
    }
    if (character === " " || character === "\t") {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }
    current += character;
    started = true;
  }
  if (started) tokens.push(current);
  return tokens;
}

function splitTopLevel(input: string, separator: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (quote) {
      current += character;
      if (character === quote && input[index - 1] !== "\\") quote = null;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === separator) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current);
  return parts;
}

function parseSegment(text: string): Segment {
  let redirect: Redirect | null = null;
  const pieces = splitTopLevel(text.trim(), ">");
  if (pieces.length > 2) throw new Error("malformed redirection");
  let body = pieces[0] ?? "";
  if (pieces.length === 2) {
    const append = pieces[1]!.startsWith(">");
    const target = (append ? pieces[1]!.slice(1) : pieces[1]!).trim();
    if (!target) throw new Error("redirection needs a file path");
    redirect = { op: append ? ">>" : ">", path: target };
    body = body.trimEnd();
  }
  const argv = tokenize(body);
  if (argv.length === 0) throw new Error("empty command");
  return { argv, redirect };
}

/** Parse a script into pipeline-safe segments, honouring `;` at top level. */
export function parseScript(input: string): Segment[][] {
  const lines = splitTopLevel(input, ";")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.map((line) => splitTopLevel(line, "|").map(parseSegment));
}
