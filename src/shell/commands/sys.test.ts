// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async (path: string) =>
      path.includes("installed")
        ? JSON.stringify({ schema: 1, packages: { "com.cosmos.fastfetch": {}, "com.cosmos.notes": {} } })
        : "",
    ),
    writeAtomic: vi.fn(async () => undefined),
    mkdir: vi.fn(async () => undefined),
    exists: vi.fn(async () => true),
    status: vi.fn(async () => ({
      version: "0.1.0",
      startedAt: 0,
      uptimeSecs: 61,
      gitAvailable: true,
      drivers: [],
      watchedPaths: [],
    })),
    appInfo: vi.fn(async () => ({
      appVersion: "0.1.0",
      kernelVersion: "0.1.0",
      platform: "linux",
      arch: "x86_64",
    })),
    snapshot: vi.fn(async () => ({
      hostname: "cosmos",
      os: "Linux",
      osVersion: "Linux (Void)",
      kernel: "6.12.0-cosmos",
      arch: "x86_64",
      uptimeSecs: 61,
      bootTime: 0,
      cpu: { brand: "Test CPU", count: 4, physical: 4, usage: 1, frequencyMhz: 3000, cores: [] },
      memory: { total: 1000, used: 500, free: 500, available: 500, percent: 50 },
      swap: { total: 0, used: 0, free: 0, available: 0, percent: 0 },
      disks: [
        { name: "/dev/sda", mount: "/", fileSystem: "ext4", total: 2000, available: 1000, used: 1000, percent: 50, removable: false, kind: "HDD" },
      ],
      components: [],
      processes: [],
      processCount: 1,
      load: [0, 0, 0],
      network: [
        { name: "lo", mac: null, ipv4: ["127.0.0.1"], ipv6: [], rxBytes: 0, txBytes: 0, state: "up" },
        { name: "wlan0", mac: "aa:bb", ipv4: ["192.168.1.2"], ipv6: [], rxBytes: 0, txBytes: 0, state: "up" },
      ],
    })),
  },
}));

import { kernel } from "../../lib/bridge";
import { Shell } from "../shell";
import type { ShellIO, ShellOptions } from "../types";
import { sysCommands } from "./sys";

function makeShell(): Shell {
  const shell = new Shell({
    hostname: "test",
    user: "cosmos",
    mode: "normal",
    spacenite: {} as ShellOptions["spacenite"],
    clearScreen: () => undefined,
    endSession: () => undefined,
    openEditor: async () => null,
  });
  shell.register(...sysCommands);
  return shell;
}

function makeIO(): ShellIO & { out: string[]; errors: string[] } {
  const out: string[] = [];
  const errors: string[] = [];
  return {
    out,
    errors,
    write: (text) => out.push(text),
    error: (text) => errors.push(text),
    warn: (text) => out.push(text),
    ok: (text) => out.push(text),
    dim: (text) => out.push(text),
  };
}

describe("sys fastfetch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists presets via the fastfetch alias", async () => {
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("fastfetch --list-presets", io)).toBe(0);
    expect(io.out.join("\n")).toContain("neofetch");
    expect(io.errors).toEqual([]);
  });

  it("renders modules from a JSONC user config", async () => {
    vi.mocked(kernel.read).mockImplementation(async (path: string) => {
      if (path.includes("config.jsonc")) {
        return `{
          // user config
          "display": { "separator": ": ", "key": { "width": 12 } },
          "modules": ["title", "separator", { "type": "os", "key": "OS" }, { "type": "shell" }],
        }`;
      }
      if (path.includes("installed")) {
        return JSON.stringify({ schema: 1, packages: { "com.cosmos.fastfetch": {} } });
      }
      return "";
    });
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("fastfetch", io)).toBe(0);
    const text = io.out.join("\n");
    expect(text).toContain("cosmos@cosmos");
    expect(text).toContain("─".repeat(24));
    expect(text).toContain('OS          : Cosmos 0.1.0 "Aster"');
    expect(text).toContain("Shell       : zsh");
  });

  it("renders the logo column when config has a logo section", async () => {
    vi.mocked(kernel.read).mockImplementation(async (path: string) => {
      if (path.includes("config.jsonc")) {
        return `{
          "logo": { "type": "auto", "source": "cosmos" },
          "display": { "separator": ": " },
          "modules": ["title", { "type": "os" }],
        }`;
      }
      if (path.includes("installed")) {
        return JSON.stringify({ schema: 1, packages: {} });
      }
      return "";
    });
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("fastfetch", io)).toBe(0);
    const text = io.out.join("\n");
    expect(text).toContain(".-~~~-.");
    expect(text).toContain("cosmos@cosmos");
    expect(text).toContain('Cosmos 0.1.0 "Aster"');
  });

  it("gen-config writes the default JSONC config", async () => {
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("fastfetch --gen-config", io)).toBe(0);
    const calls = vi.mocked(kernel.writeAtomic).mock.calls;
    const call = calls.find(([path]) => String(path).includes("config.jsonc"));
    expect(call).toBeTruthy();
    expect(String(call![1])).toContain("$schema");
    expect(String(call![1])).toContain('"modules"');
  });

  it("prints real snapshot fields, shell and atlas package count", async () => {
    const shell = makeShell();
    const io = makeIO();
    expect(await shell.execute("sys fastfetch", io)).toBe(0);
    const text = io.out.join("\n");
    expect(text).toContain('Cosmos 0.1.0 "Aster"');
    expect(text).toContain("cosmos-kernel 0.1.0");
    expect(text).not.toContain("Void");
    expect(text).toContain("Test CPU");
    expect(text).toContain("zsh (/bin/zsh)");
    expect(text).toContain("2 (atlas)");
  });
});

afterEach(() => {
  vi.mocked(kernel.read).mockImplementation(async (path: string) =>
    path.includes("installed")
      ? JSON.stringify({ schema: 1, packages: { "com.cosmos.fastfetch": {}, "com.cosmos.notes": {} } })
      : "",
  );
});
