// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  BOOTLOADERS,
  bootloaderCommands,
  findBootloader,
  renderBootloader,
} from "./bootloader";
import type { CommandContext } from "../types";

function fakeContext(argv: string[]): { ctx: CommandContext; out: string[] } {
  const out: string[] = [];
  const ctx = {
    argv,
    write: (text: string) => out.push(text),
    error: (text: string) => out.push(text),
    warn: (text: string) => out.push(text),
    ok: (text: string) => out.push(text),
    dim: (text: string) => out.push(text),
  } as unknown as CommandContext;
  return { ctx, out };
}

describe("sys bootloader", () => {
  const spec = bootloaderCommands[0]!;

  it("lists all five bootloaders with upstream repos", () => {
    expect(BOOTLOADERS.map((b) => b.name)).toEqual([
      "grub2",
      "systemd-boot",
      "refind",
      "limine",
      "efi-stub",
    ]);
    for (const b of BOOTLOADERS) expect(b.repo).toMatch(/^https?:\/\//);
    expect(findBootloader("GRUB2")?.upstream).toContain("GRUB");
  });

  it("renders the GRUB menu 1:1 (header, box, help text)", () => {
    const lines = renderBootloader("grub2")!;
    const text = lines.join("\n");
    expect(text).toContain("GRUB version 2.12");
    expect(text).toContain("*Cosmos");
    expect(text).toContain("UEFI Firmware Settings");
    expect(text).toContain("Use the ▲ and ▼ keys");
    expect(text).toContain("ESC to return previous menu");
  });

  it("renders limine countdown and systemd-boot firmware entry", () => {
    expect(renderBootloader("limine")!.join("\n")).toContain(
      "press any key to stop the countdown",
    );
    expect(renderBootloader("systemd-boot")!.join("\n")).toContain(
      "Reboot Into Firmware Interface",
    );
    expect(renderBootloader("efi-stub")!.join("\n")).toContain("no boot menu");
    expect(renderBootloader("unknown")).toBeNull();
  });

  it("show prints the menu plus upstream reference", async () => {
    const { ctx, out } = fakeContext(["show", "grub2"]);
    await spec.run(ctx);
    const text = out.join("\n");
    expect(text).toContain("GRUB version 2.12");
    expect(text).toContain("savannah.gnu.org");
  });
});
