// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => 0),
    mkdir: vi.fn(async () => undefined),
    exists: vi.fn(async () => false),
    status: vi.fn(async () => ({
      version: "0.1.0",
      startedAt: 0,
      uptimeSecs: 0,
      gitAvailable: true,
      drivers: [],
      watchedPaths: [],
    })),
    appInfo: vi.fn(async () => ({ appVersion: "0.1.0", kernelVersion: "0.1.0", platform: "linux", arch: "x86_64" })),
    snapshot: vi.fn(async () => ({})),
  },
}));

import { kernel } from "../../lib/bridge";
import { KERNEL_PREF_PATH, KERNEL_VARIANTS, normalizeKernelVariant } from "../../lib/kernelVariant";
import { sysCommands } from "./sys";
import type { CommandContext } from "../types";

function fakeContext(argv: string[]): { ctx: CommandContext; out: string[]; ended: string[] } {
  const out: string[] = [];
  const ended: string[] = [];
  const ctx = {
    argv,
    env: {},
    shell: {
      end: (reason: string) => ended.push(reason),
    },
    write: (text: string) => out.push(text),
    error: (text: string) => out.push(text),
    warn: (text: string) => out.push(text),
    ok: (text: string) => out.push(text),
    dim: (text: string) => out.push(text),
  } as unknown as CommandContext;
  return { ctx, out, ended };
}

describe("sys kernel variants", () => {
  const spec = sysCommands.find((s) => s.name === "sys kernel")!;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(kernel.read).mockImplementation(async () => "");
  });

  it("knows all thirteen variants", () => {
    expect(KERNEL_VARIANTS.map((v) => v.name)).toEqual([
      "vanilla", "lts", "hardened", "rt", "zen", "liquorix", "xanmod",
      "tkg", "cachyos", "tachyon", "pf", "vfio", "libre",
    ]);
    expect(normalizeKernelVariant(" Zen\n")).toBe("zen");
    expect(normalizeKernelVariant("nope")).toBeNull();
  });

  it("set persists the variant preference", async () => {
    const { ctx, out } = fakeContext(["set", "zen"]);
    await spec.run(ctx);
    expect(vi.mocked(kernel.writeAtomic)).toHaveBeenCalledWith(KERNEL_PREF_PATH, "zen\n");
    expect(out.join("\n")).toContain("kernel zen");
  });

  it("set rejects unknown variants without writing", async () => {
    const { ctx } = fakeContext(["set", "unknown"]);
    await expect(spec.run(ctx)).rejects.toThrow(/unknown kernel variant/);
    expect(vi.mocked(kernel.writeAtomic)).not.toHaveBeenCalled();
  });

  it("current reads the persisted variant", async () => {
    vi.mocked(kernel.read).mockImplementation(async () => "cachyos\n");
    const { ctx, out } = fakeContext(["current"]);
    await spec.run(ctx);
    expect(out.join("\n")).toContain("cachyos");
  });
});

describe("sys reboot", () => {
  const reboot = sysCommands.find((s) => s.name === "sys reboot")!;

  it("plain reboot restarts immediately (no --yes gate)", async () => {
    const { ctx, ended } = fakeContext([]);
    await reboot.run(ctx);
    expect(ended).toEqual(["reboot"]);
  });

  it("--yes reboot restarts too", async () => {
    const { ctx, ended } = fakeContext(["--yes"]);
    await reboot.run(ctx);
    expect(ended).toEqual(["reboot"]);
  });
});
