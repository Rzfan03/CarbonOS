// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => undefined),
  },
}));

import { kernel } from "../../lib/bridge";
import {
  BOOTLOADER_PREF_PATH,
  BOOTLOADER_STYLES,
  bootloaderCommands,
  isBootloaderStyle,
} from "./bootloader";
import type { CommandContext } from "../types";

function fakeContext(argv: string[], installed: boolean): { ctx: CommandContext; out: string[] } {
  const out: string[] = [];
  const ctx = {
    argv,
    write: (text: string) => out.push(text),
    error: (text: string) => out.push(text),
    warn: (text: string) => out.push(text),
    ok: (text: string) => out.push(text),
    dim: (text: string) => out.push(text),
    atlas: () => ({
      installed: async () => ({
        schema: 1,
        updatedAt: "",
        packages: installed ? { "com.cosmos.bootloader.limine": {} } : {},
      }),
    }),
  } as unknown as CommandContext;
  return { ctx, out };
}

describe("sys bootloader", () => {
  const spec = bootloaderCommands[0]!;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(kernel.read).mockImplementation(async () => "");
    vi.mocked(kernel.writeAtomic).mockImplementation(async () => 0);
  });

  it("knows every style including the space default", () => {
    expect(BOOTLOADER_STYLES).toEqual(["space", "grub2", "systemd-boot", "refind", "limine", "efi-stub"]);
    expect(isBootloaderStyle("limine")).toBe(true);
    expect(isBootloaderStyle("unknown")).toBe(false);
  });

  it("set persists the choice and hints when the package is missing", async () => {
    const { ctx, out } = fakeContext(["set", "limine"], false);
    await spec.run(ctx);
    expect(vi.mocked(kernel.writeAtomic)).toHaveBeenCalledWith(BOOTLOADER_PREF_PATH, "limine\n");
    const text = out.join("\n");
    expect(text).toContain("bootloader limine");
    expect(text).toContain("atlas install limine");
  });

  it("set rejects unknown styles without writing", async () => {
    const { ctx } = fakeContext(["set", "unknown"], false);
    await expect(spec.run(ctx)).rejects.toThrow(/unknown bootloader style/);
    expect(vi.mocked(kernel.writeAtomic)).not.toHaveBeenCalled();
  });

  it("current reads the persisted preference", async () => {
    vi.mocked(kernel.read).mockImplementation(async () => "refind\n");
    const { ctx, out } = fakeContext(["current"], false);
    await spec.run(ctx);
    expect(out.join("\n")).toContain("refind");
  });
});
