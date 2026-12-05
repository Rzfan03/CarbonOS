// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => 0),
  },
}));

import { kernel } from "../../lib/bridge";
import { DE_PREF_PATH, osCommands } from "./os";
import type { CommandContext } from "../types";

function fakeContext(argv: string[]) {
  const out: string[] = [];
  const ended: string[] = [];
  const ctx = {
    argv,
    env: {},
    shell: {
      end: (reason: string) => ended.push(reason),
      prompt: async () => null,
      ask: async () => null,
    },
    write: (text: string) => out.push(text),
    error: (text: string) => out.push(text),
    warn: (text: string) => out.push(text),
    ok: (text: string) => out.push(text),
    dim: (text: string) => out.push(text),
  } as unknown as CommandContext;
  return { ctx, out, ended };
}

describe("os de", () => {
  const spec = osCommands.find((s) => s.name === "os de")!;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(kernel.read).mockImplementation(async () => "");
  });

  it("lists pluto and tty", async () => {
    const { ctx, out } = fakeContext(["list"]);
    await spec.run(ctx);
    const text = out.join("\n");
    expect(text).toContain("pluto");
    expect(text).toContain("tty");
  });

  it("set pluto persists the preference", async () => {
    const { ctx } = fakeContext(["set", "pluto"]);
    await spec.run(ctx);
    expect(vi.mocked(kernel.writeAtomic)).toHaveBeenCalledWith(DE_PREF_PATH, "pluto\n");
  });

  it("set rejects unknown desktops without writing", async () => {
    const { ctx } = fakeContext(["set", "gnome"]);
    await expect(spec.run(ctx)).rejects.toThrow(/unknown desktop/);
    expect(vi.mocked(kernel.writeAtomic)).not.toHaveBeenCalled();
  });

  it("start ends the session into the DE", async () => {
    const { ctx, ended } = fakeContext(["start"]);
    await spec.run(ctx);
    expect(ended).toEqual(["de"]);
  });

  it("current defaults to tty and reads the stored preference", async () => {
    const a = fakeContext(["current"]);
    await spec.run(a.ctx);
    expect(a.out.join("\n")).toContain("tty");

    vi.mocked(kernel.read).mockImplementation(async () => "pluto\n");
    const b = fakeContext(["current"]);
    await spec.run(b.ctx);
    expect(b.out.join("\n")).toContain("pluto");
  });
});
