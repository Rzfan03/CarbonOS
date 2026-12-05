import type { Atlas } from "../atlas/atlas";
import type { Spacenite } from "../init/spacenite";
import type { Shell } from "./shell";

export type Tone = "out" | "err" | "warn" | "ok" | "dim" | "accent";

export interface ShellIO {
  write(text: string, tone?: Tone): void;
  error(text: string): void;
  warn(text: string): void;
  ok(text: string): void;
  dim(text: string): void;
}

export interface CommandContext extends ShellIO {
  name: string;
  argv: string[];
  cwd: string;
  env: Record<string, string>;
  stdin: string;
  shell: Shell;
  atlas: () => Atlas;
}

export interface CommandSpec {
  name: string;
  domain: string;
  aliases?: string[];
  summary: string;
  usage: string;
  detail?: string;
  examples?: string[];
  run: (context: CommandContext) => Promise<number | void> | number | void;
  complete?: (context: { argv: string[]; cwd: string }) => string[] | Promise<string[]>;
}

export interface Segment {
  argv: string[];
  redirect: { op: ">" | ">>"; path: string } | null;
}

export interface ShellOptions {
  hostname: string;
  user: string;
  mode: "normal" | "safe" | "rescue";
  spacenite: Spacenite;
  initialCwd?: string;
  openEditor: (path: string, content: string) => Promise<string | null>;
  /** Interactive line prompt (e.g. apt-style [Y/n] confirm); resolves null on cancel. */
  promptInput?: (label: string) => Promise<string | null>;
  clearScreen: () => void;
  endSession: (reason: "logout" | "reboot" | "poweroff" | "de") => void;
  openApp?: (path: string) => void;
}

export class CommandError extends Error {
  constructor(
    message: string,
    readonly code = 1,
  ) {
    super(message);
    this.name = "CommandError";
  }
}
