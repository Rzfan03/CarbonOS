// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  bridgeAvailable: () => false,
  kernel: { read: vi.fn(async () => "") },
}));

import { classifyInstalledApp } from "./InstalledApp";

describe("classifyInstalledApp (de-apps skill)", () => {
  it("treats bootloader/kernel/shell packages as profiles, never windows", () => {
    expect(classifyInstalledApp({ id: "com.cosmos.bootloader.grub2", kind: "tool" })).toBe("profile");
    expect(classifyInstalledApp({ id: "com.cosmos.kernel.zen", kind: "tool" })).toBe("profile");
    expect(classifyInstalledApp({ id: "com.cosmos.shell.zsh", kind: "shell" })).toBe("profile");
    expect(classifyInstalledApp({ id: "com.example.thing", kind: "shell" })).toBe("profile");
  });

  it("keeps real apps launchable and libraries hidden", () => {
    expect(classifyInstalledApp({ id: "com.cosmos.calc", kind: "app" })).toBe("app");
    expect(classifyInstalledApp({ id: "com.cosmos.orbit-login-manager", kind: "app" })).toBe("app");
    expect(classifyInstalledApp({ id: "cosmos.runtime", kind: "lib" })).toBe("library");
    expect(classifyInstalledApp({ id: "cosmos.theme.observatory", kind: "theme" })).toBe("library");
  });

  it("puts CLI tools in their own class", () => {
    expect(classifyInstalledApp({ id: "com.cosmos.eza", kind: "tool" })).toBe("cli");
    expect(classifyInstalledApp({ id: "com.cosmos.fastfetch", kind: "tool" })).toBe("cli");
  });
});
