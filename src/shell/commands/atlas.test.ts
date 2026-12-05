// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => 0),
    mkdir: vi.fn(async () => undefined),
    stat: vi.fn(async () => {
      throw new Error("not found");
    }),
    exists: vi.fn(async () => false),
  },
}));

import type { InstallPlan } from "../../atlas/atlas";
import { atlasCommands, packageListLines } from "./atlas";
import type { CommandContext } from "../types";

const PLAN: InstallPlan = {
  install: [
    { id: "cosmos.runtime", version: "1.1.0", size: 500 } as InstallPlan["install"][number],
    { id: "com.cosmos.files", version: "0.9.0", size: 2000 } as InstallPlan["install"][number],
  ],
  upgrade: [],
  skipped: [],
  dependencies: [{ id: "cosmos.runtime", version: "1.1.0", size: 500 } as InstallPlan["install"][number]],
  downloadBytes: 2500,
  diskBytes: 2500,
};

function fakeContext(argv: string[], answer: string | null) {
  const out: string[] = [];
  const install = vi.fn(async () => ({
    installed: [{ id: "com.cosmos.files", version: "0.9.0" }],
    skipped: [] as string[],
  }));
  const prompt = vi.fn(async () => answer);
  const ctx = {
    argv,
    env: {},
    write: (text: string) => out.push(text),
    error: (text: string) => out.push(text),
    warn: (text: string) => out.push(text),
    ok: (text: string) => out.push(text),
    dim: (text: string) => out.push(text),
    atlas: () => ({ plan: async () => PLAN, install }),
    shell: { ask: prompt },
  } as unknown as CommandContext;
  return { ctx, out, install, prompt };
}

describe("atlas install confirm", () => {
  const spec = atlasCommands[0]!;

  it("aborts without installing when the user answers n", async () => {
    const { ctx, out, install } = fakeContext(["install", "com.cosmos.files"], "n");
    const code = await spec.run(ctx);
    expect(code).toBe(1);
    expect(install).not.toHaveBeenCalled();
    const text = out.join("\n");
    expect(text).toContain("The following additional packages will be installed:");
    expect(text).toContain("cosmos.runtime");
    expect(text).toContain("The following NEW packages will be installed:");
    expect(text).toContain("Abort.");
  });

  it("installs after an empty (default yes) answer", async () => {
    const { ctx, install } = fakeContext(["install", "com.cosmos.files"], "");
    await spec.run(ctx);
    expect(install).toHaveBeenCalledWith(["com.cosmos.files"], { offline: false, skipSync: true });
  });

  it("--yes skips the prompt entirely", async () => {
    const { ctx, prompt, install } = fakeContext(["install", "com.cosmos.files", "--yes"], null);
    await spec.run(ctx);
    expect(prompt).not.toHaveBeenCalled();
    expect(install).toHaveBeenCalled();
  });
});

describe("packageListLines", () => {
  const pkg = (id: string, kind: string, summary: string) =>
    ({ id, kind, version: "1.0.0", size: 1024, summary }) as unknown as InstallPlan["install"][number];

  it("groups by kind with a two-line entry per package", () => {
    const lines = packageListLines(
      [
        pkg("com.cosmos.shell.fish", "shell", "Friendly Interactive Shell."),
        pkg("com.cosmos.files", "app", "Browse the Cosmos filesystem."),
        pkg("com.cosmos.shell.zsh", "shell", "Z Shell."),
      ],
      {
        "com.cosmos.shell.fish": { version: "1.0.0" },
      } as never,
    );
    const texts = lines.map((line) => line.text);
    expect(texts[0]).toBe("SHELL · 2");
    expect(texts).toContain("com.cosmos.shell.fish  1.0.0  1.0 KiB  ✓ installed");
    expect(texts).toContain("  Friendly Interactive Shell.");
    // summary never shares a line with the id (the old table overflowed)
    for (const line of texts) {
      if (line.includes("com.cosmos.files")) expect(line).not.toContain("Browse");
    }
    expect(texts.indexOf("APP · 1")).toBeGreaterThan(texts.indexOf("SHELL · 2"));
  });
});
