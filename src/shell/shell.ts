import { Atlas } from "../atlas/atlas";
import { kernel } from "../lib/bridge";
import { basename, dirname, join, normalize } from "../lib/vfs";
import { parseScript } from "./parser";
import {
  CommandError,
  type CommandContext,
  type CommandSpec,
  type ShellIO,
  type ShellOptions,
  type Tone,
} from "./types";

const HISTORY_PATH = "/home/cosmos/.csh_history";
export const SHELL_PREF_PATH = "/home/cosmos/.cosmos-shell";
const MAX_HISTORY = 500;
const MAX_LINES = 5000;

export const KNOWN_SHELLS = [
  "zsh",
  "bash",
  "fish",
  "dash",
  "sh",
  "ksh",
  "csh",
  "tcsh",
  "elvish",
  "xonsh",
  "nushell",
] as const;

/** Builtin prompt templates = upstream default prompts, Cosmos placeholders {user} {host} {cwd} {shell}. An installed shell package's shell.json overrides. */
const BUILTIN_PROMPTS: Record<string, string> = {
  zsh: "{host}%", // upstream PS1 default: %m%#
  bash: "{shell}$", // upstream PS1 default: \s-\v\$ (version segment dropped)
  dash: "$", // POSIX PS1 default
  sh: "$", // POSIX PS1 default
  ksh: "$", // ksh93 PS1 default
  xonsh: "{user}@{host} {cwd}@", // upstream default ends with prompt_end (@ non-root)
  fish: "{user}@{host} {cwd}>", // upstream fish_prompt default
  elvish: "{cwd}>", // upstream edit:prompt default (user@host is the rprompt)
  nushell: "{cwd}>", // upstream PROMPT_COMMAND default + PROMPT_INDICATOR >
  csh: "%", // upstream prompt default
  tcsh: "{host}%", // upstream prompt default: %m%#
};

export function isKnownShell(name: string): boolean {
  return (KNOWN_SHELLS as readonly string[]).includes(name);
}

export interface Completion {
  line: string;
  candidates: string[];
}

class Collector implements ShellIO {
  readonly parts: string[] = [];

  constructor(private readonly terminal: ShellIO) {}

  write(text: string, tone: Tone = "out"): void {
    if (tone === "err" || tone === "warn") {
      this.terminal.write(text, tone);
      return;
    }
    this.parts.push(text.endsWith("\n") ? text : `${text}\n`);
  }

  error(text: string): void {
    this.terminal.error(text);
  }

  warn(text: string): void {
    this.terminal.warn(text);
  }

  ok(text: string): void {
    this.write(text, "ok");
  }

  dim(text: string): void {
    this.write(text, "dim");
  }

  output(): string {
    return this.parts.join("");
  }
}

export class Shell {
  readonly options: ShellOptions;
  cwd = "/home/cosmos";
  env: Record<string, string> = {};
  aliases = new Map<string, string>();
  shellName = "zsh";
  promptTemplate = BUILTIN_PROMPTS.zsh!;
  history: string[] = [];
  lines = 0;

  private commands = new Map<string, CommandSpec>();
  private byAlias = new Map<string, string>();
  private lastCwd = "/home/cosmos";
  private onChange: (() => void) | null = null;
  private atlasInstance: Atlas | null = null;
  private atlasEmit: ((line: string, level?: "ok" | "warn" | "err" | "dim") => void) | null = null;

  constructor(options: ShellOptions) {
    this.options = options;
    this.env = {
      HOME: "/home/cosmos",
      USER: options.user,
      LOGNAME: options.user,
      SHELL: "/bin/zsh",
      HOSTNAME: options.hostname,
      PWD: this.cwd,
      PATH: "/bin:/apps",
      TERM: "cosmos-256",
      LANG: "en_US.UTF-8",
    };
  }

  register(...specs: CommandSpec[]): void {
    for (const spec of specs) {
      this.commands.set(spec.name, spec);
      for (const alias of spec.aliases ?? []) {
        this.byAlias.set(alias, spec.name);
      }
    }
  }

  all(): CommandSpec[] {
    return [...this.commands.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  find(name: string): CommandSpec | undefined {
    return this.commands.get(name) ?? this.commands.get(this.byAlias.get(name) ?? "");
  }

  /**
   * Commands are registered by full name (`fs touch`, `sys status`). Resolve the
   * longest matching prefix so `fs touch` runs the two-word spec while `atlas
   * install` still resolves the single-word `atlas` command.
   */
  private resolveArgv(argv: string[]): { spec: CommandSpec | undefined; name: string; args: string[] } {
    const first = argv[0] ?? "";
    const second = argv[1];
    if (second !== undefined) {
      const qualified = `${first} ${second}`;
      const qualifiedSpec = this.find(qualified);
      if (qualifiedSpec) return { spec: qualifiedSpec, name: qualified, args: argv.slice(2) };
    }
    return { spec: this.find(first), name: first, args: argv.slice(1) };
  }

  resolveName(name: string): string {
    return this.byAlias.get(name) ?? name;
  }

  onUpdate(listener: () => void): void {
    this.onChange = listener;
  }

  notify(): void {
    this.onChange?.();
  }

  promptPath(): string {
    if (this.cwd === "/home/cosmos") return "~";
    if (this.cwd.startsWith("/home/cosmos/")) return `~${this.cwd.slice("/home/cosmos".length)}`;
    return this.cwd;
  }

  prompt(): string {
    return this.promptTemplate
      .replaceAll("{user}", this.options.user)
      .replaceAll("{host}", this.options.hostname)
      .replaceAll("{cwd}", this.promptPath())
      .replaceAll("{shell}", this.shellName);
  }

  /**
   * Switch shell identity: name, $SHELL, and prompt. If the Atlas package
   * com.cosmos.shell.<name> is installed, its shell.json prompt wins.
   */
  async applyShell(name: string): Promise<boolean> {
    if (!isKnownShell(name)) return false;
    this.shellName = name;
    this.env.SHELL = `/bin/${name}`;
    this.promptTemplate = BUILTIN_PROMPTS[name] ?? BUILTIN_PROMPTS.zsh!;
    try {
      const version = (await kernel.read(`/apps/com.cosmos.shell.${name}/current`)).trim();
      if (version) {
        const raw = JSON.parse(
          await kernel.read(`/apps/com.cosmos.shell.${name}/${version}/shell.json`),
        ) as { prompt?: unknown };
        if (typeof raw.prompt === "string" && raw.prompt) this.promptTemplate = raw.prompt;
      }
    } catch {
      // not installed (or unreadable): builtin prompt stands
    }
    this.notify();
    return true;
  }

  async persistShell(): Promise<void> {
    try {
      await kernel.writeAtomic(SHELL_PREF_PATH, `${this.shellName}\n`);
    } catch {
      // read-only home should not break the shell
    }
  }

  clear(): void {
    this.options.clearScreen();
  }

  end(reason: "logout" | "reboot" | "poweroff" | "de"): void {
    this.options.endSession(reason);
  }

  openEditor(path: string, content: string): Promise<string | null> {
    return this.options.openEditor(path, content);
  }

  /** Ask the user one line of input; null when cancelled or no TTY prompt is wired. */
  async ask(label: string): Promise<string | null> {
    if (!this.options.promptInput) return null;
    return this.options.promptInput(label);
  }

  atlas(): Atlas {
    if (!this.atlasInstance) {
      this.atlasInstance = new Atlas((line, level) => {
        this.atlasEmit?.(line, level);
      });
    }
    return this.atlasInstance;
  }

  async init(): Promise<void> {
    try {
      await kernel.stat("/home/cosmos");
    } catch {
      this.cwd = "/";
    }
    try {
      const raw = await kernel.read(HISTORY_PATH);
      this.history = raw
        .split("\n")
        .map((line) => line.trimEnd())
        .filter(Boolean)
        .slice(-MAX_HISTORY);
    } catch {
      this.history = [];
    }
    try {
      const saved = (await kernel.read(SHELL_PREF_PATH)).trim();
      if (saved) await this.applyShell(saved);
    } catch {
      // no saved shell preference; default zsh stands
    }
  }

  async cd(target: string): Promise<void> {
    if (!target) target = this.env.HOME ?? "/home/cosmos";
    if (target === "-") target = this.lastCwd;
    const resolved = join(this.cwd, target);
    const stat = await kernel.stat(resolved);
    if (stat.kind !== "dir") throw new CommandError(`${resolved}: not a directory`);
    this.lastCwd = this.cwd;
    this.cwd = resolved;
    this.env.PWD = resolved;
    this.env.OLDPWD = this.lastCwd;
    this.notify();
  }

  async execute(line: string, terminal: ShellIO): Promise<number> {
    const trimmed = line.trim();
    if (!trimmed) return 0;
    this.lines += 1;
    this.pushHistory(trimmed);
    let pipelines: ReturnType<typeof parseScript>;
    try {
      pipelines = parseScript(trimmed);
    } catch (error) {
      terminal.error(error instanceof Error ? error.message : String(error));
      return 2;
    }

    let code = 0;
    for (const pipeline of pipelines) {
      code = await this.runPipeline(pipeline, terminal);
      if (code !== 0) break;
    }
    await this.persistHistory();
    this.notify();
    return code;
  }

  private async runPipeline(
    segments: Array<{ argv: string[]; redirect: { op: ">" | ">>"; path: string } | null }>,
    terminal: ShellIO,
  ): Promise<number> {
    let stdin = "";
    for (let index = 0; index < segments.length; index += 1) {
      const segment = segments[index]!;
      const argv = this.expandAlias(segment.argv);
      const resolved = this.resolveArgv(argv);
      const { spec, name } = resolved;
      const isLast = index === segments.length - 1;
      if (!spec) {
        terminal.error(`${name}: command not found — try \`help\` or \`help ${name}\``);
        return 127;
      }
      const collector = new Collector(terminal);
      const target = isLast && !segment.redirect ? terminal : collector;
      const context = this.context(spec, resolved.args, target, stdin);
      let code = 0;
      try {
        code = (await spec.run(context)) ?? 0;
      } catch (error) {
        if (error instanceof CommandError) {
          target.error(error.message);
          code = error.code;
        } else {
          target.error(`${spec.name}: ${error instanceof Error ? error.message : String(error)}`);
          code = 1;
        }
      }
      const output = collector.output();
      if (segment.redirect) {
        try {
          const path = join(this.cwd, segment.redirect.path);
          if (segment.redirect.op === ">>") {
            let previous = "";
            try {
              previous = await kernel.read(path);
            } catch {
              previous = "";
            }
            await kernel.writeAtomic(path, previous + output);
          } else {
            await kernel.writeAtomic(path, output);
          }
          terminal.dim(`→ ${normalize(path)} (${output.split("\n").filter(Boolean).length} lines)`);
        } catch (error) {
          terminal.error(`redirection failed: ${error instanceof Error ? error.message : String(error)}`);
          return 1;
        }
      }
      if (code !== 0) return code;
      stdin = output;
    }
    return 0;
  }

  private expandAlias(argv: string[]): string[] {
    const first = argv[0]!;
    const alias = this.aliases.get(first);
    if (!alias) return argv;
    const words = alias.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return argv.slice(1);
    return [...words, ...argv.slice(1)];
  }

  private context(spec: CommandSpec, args: string[], io: ShellIO, stdin: string): CommandContext {
    const write = (text: string, tone: Tone = "out"): void => {
      const normalized = text.replace(/\r\n/g, "\n").replace(/\n+$/, "");
      if (!normalized) return;
      for (const line of normalized.split("\n")) io.write(line, tone);
    };
    this.atlasEmit = (line, level) => {
      const tone: Tone =
        level === "ok" ? "ok" : level === "warn" ? "warn" : level === "err" ? "err" : level === "dim" ? "dim" : "out";
      write(line, tone);
    };
    return {
      name: spec.name,
      argv: [...args],
      cwd: this.cwd,
      env: { ...this.env },
      stdin,
      shell: this,
      atlas: () => this.atlas(),
      write,
      error: (text) => write(text, "err"),
      warn: (text) => write(text, "warn"),
      ok: (text) => write(text, "ok"),
      dim: (text) => write(text, "dim"),
    };
  }

  async complete(input: string): Promise<Completion> {
    const endsWithSpace = input.endsWith(" ");
    const match = /(\S*)$/.exec(input);
    const token = endsWithSpace ? "" : (match?.[1] ?? "");
    const head = input.slice(0, input.length - token.length);

    if (!endsWithSpace && head.trim() === "") {
      const names = new Set<string>([...this.commands.keys(), ...this.byAlias.keys()]);
      const candidates = [...names]
        .filter((name) => name.startsWith(token))
        .sort((a, b) => a.localeCompare(b));
      if (candidates.length === 1) return { line: `${candidates[0]} `, candidates };
      const common = commonPrefix(candidates);
      return { line: common.length > token.length ? head + common : input, candidates };
    }

    const slash = token.lastIndexOf("/");
    const directoryPart = slash >= 0 ? token.slice(0, slash + 1) : "";
    const base = slash >= 0 ? token.slice(slash + 1) : token;
    const directory = directoryPart ? join(this.cwd, directoryPart) : this.cwd;
    let entries: Array<{ name: string; kind: string }> = [];
    try {
      entries = await kernel.list(directory);
    } catch {
      return { line: input, candidates: [] };
    }
    const candidates = entries
      .filter((entry) => entry.name.startsWith(base))
      .filter((entry) => base.startsWith(".") || !entry.name.startsWith("."))
      .map((entry) => `${directoryPart}${entry.name}${entry.kind === "dir" ? "/" : ""}`)
      .sort((a, b) => a.localeCompare(b));
    if (candidates.length === 1) {
      return { line: head + candidates[0]!, candidates };
    }
    const common = commonPrefix(candidates);
    const prefix = candidates.length > 1 && common.length > base.length ? head + directoryPart + common : input;
    return { line: prefix, candidates };
  }

  private pushHistory(line: string): void {
    if (this.history[this.history.length - 1] === line) return;
    this.history.push(line);
    if (this.history.length > MAX_HISTORY) this.history.splice(0, this.history.length - MAX_HISTORY);
  }

  private async persistHistory(): Promise<void> {
    try {
      await kernel.writeAtomic(HISTORY_PATH, this.history.slice(-MAX_HISTORY).join("\n") + "\n");
    } catch {
      // read-only home should not break the shell
    }
  }

  async clearHistory(): Promise<void> {
    this.history = [];
    await this.persistHistory();
  }

  clampLines(lines: number): void {
    this.lines = Math.min(this.lines, MAX_LINES);
  }
}

function commonPrefix(values: string[]): string {
  if (values.length === 0) return "";
  let prefix = values[0]!;
  for (const value of values.slice(1)) {
    while (!value.startsWith(prefix) && prefix.length > 0) {
      prefix = prefix.slice(0, -1);
    }
    if (prefix.length === 0) break;
  }
  return prefix;
}

export { basename, dirname };
