// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const written: string[] = [];

vi.mock("../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => undefined),
  },
}));

import { kernel } from "../lib/bridge";
import { Shell } from "./shell";
import type { CommandContext, CommandSpec, ShellIO, ShellOptions } from "./types";

function makeShell(): Shell {
  return new Shell({
    hostname: "test",
    user: "cosmos",
    mode: "normal",
    spacenite: {} as ShellOptions["spacenite"],
    clearScreen: () => undefined,
    endSession: () => undefined,
    openEditor: async () => null,
  });
}

function makeIO(): ShellIO & { errors: string[] } {
  const errors: string[] = [];
  return {
    errors,
    write: (text) => written.push(text),
    error: (text) => errors.push(text),
    warn: (text) => written.push(text),
    ok: (text) => written.push(text),
    dim: (text) => written.push(text),
  };
}

function recorder(
  name: string,
  aliases?: string[],
): { spec: CommandSpec; calls: string[][] } {
  const calls: string[][] = [];
  return {
    calls,
    spec: {
      name,
      domain: name.split(" ")[0]!,
      aliases,
      summary: "test",
      usage: name,
      run: (context: CommandContext) => {
        calls.push([...context.argv]);
        return 0;
      },
    },
  };
}

describe("Shell command resolution", () => {
  beforeEach(() => {
    written.length = 0;
  });

  it("runs two-word domain commands and strips both words from argv", async () => {
    const shell = makeShell();
    const { spec, calls } = recorder("fs touch");
    shell.register(spec);

    const io = makeIO();
    expect(await shell.execute("fs touch test.md", io)).toBe(0);
    expect(calls).toEqual([["test.md"]]);
    expect(io.errors).toEqual([]);
  });

  it("still resolves single-word commands and aliases", async () => {
    const shell = makeShell();
    const atlas = recorder("atlas");
    const list = recorder("fs list", ["ls"]);
    shell.register(atlas.spec, list.spec);

    expect(await shell.execute("atlas install com.cosmos.notes", makeIO())).toBe(0);
    expect(atlas.calls).toEqual([["install", "com.cosmos.notes"]]);

    expect(await shell.execute("ls /apps", makeIO())).toBe(0);
    expect(list.calls).toEqual([["/apps"]]);
  });

  it("reports unknown commands with exit 127", async () => {
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("fs nope", io)).toBe(127);
    expect(io.errors[0]).toContain("command not found");
  });

  it("switches shell name, $SHELL and builtin prompt", async () => {
    const shell = makeShell();
    expect(await shell.applyShell("fish")).toBe(true);
    expect(shell.shellName).toBe("fish");
    expect(shell.env.SHELL).toBe("/bin/fish");
    expect(shell.prompt().endsWith(">")).toBe(true);
    expect(await shell.applyShell("nope")).toBe(false);
    expect(shell.shellName).toBe("fish");
  });

  it("uses the installed shell package prompt when present", async () => {
    vi.mocked(kernel.read).mockImplementation(async (path: string) => {
      if (path === "/apps/com.cosmos.shell.csh/current") return "1.0.0\n";
      if (path === "/apps/com.cosmos.shell.csh/1.0.0/shell.json") return '{"prompt":"{host}% "}';
      return "";
    });
    const shell = makeShell();
    expect(await shell.applyShell("csh")).toBe(true);
    expect(shell.prompt()).toBe("test% ");
  });

  it("loads the persisted shell on init", async () => {
    vi.mocked(kernel.read).mockImplementation(async (path: string) =>
      path === "/home/cosmos/.cosmos-shell" ? "tcsh\n" : "",
    );
    const shell = makeShell();
    await shell.init();
    expect(shell.shellName).toBe("tcsh");
    expect(shell.env.SHELL).toBe("/bin/tcsh");
  });

  it("ask delegates to promptInput and defaults to null without one", async () => {
    expect(await makeShell().ask("Continue? [Y/n]")).toBeNull();
    const shell = new Shell({
      hostname: "test",
      user: "cosmos",
      mode: "normal",
      spacenite: {} as ShellOptions["spacenite"],
      clearScreen: () => undefined,
      endSession: () => undefined,
      openEditor: async () => null,
      promptInput: async (label) => (label.includes("[Y/n]") ? "y" : null),
    });
    expect(await shell.ask("Continue? [Y/n]")).toBe("y");
  });
});

afterEach(() => {
  vi.mocked(kernel.read).mockImplementation(async () => "");
});
