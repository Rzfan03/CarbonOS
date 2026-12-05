// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const ENTRIES = [
  { name: "docs", path: "/home/cosmos/docs", kind: "dir", size: 0, modified: 1700000000000, mode: 0o755, linkTarget: null },
  { name: "README.md", path: "/home/cosmos/README.md", kind: "file", size: 1000, modified: 1700000000000, mode: 0o644, linkTarget: null },
  { name: ".hidden", path: "/home/cosmos/.hidden", kind: "file", size: 10, modified: 1700000000000, mode: 0o644, linkTarget: null },
  { name: "run.sh", path: "/home/cosmos/run.sh", kind: "file", size: 20, modified: 1700000000000, mode: 0o755, linkTarget: null },
];

vi.mock("../../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async () => ""),
    writeAtomic: vi.fn(async () => 0),
    mkdir: vi.fn(async () => undefined),
    exists: vi.fn(async () => true),
    list: vi.fn(async (path: string) => (path === "/home/cosmos" ? ENTRIES : [])),
    stat: vi.fn(async (path: string) => {
      if (path === "/home/cosmos" || path.endsWith("/docs")) {
        return { kind: "dir", size: 0, modified: 1700000000000, mode: 0o755, linkTarget: null };
      }
      const entry = ENTRIES.find((e) => e.path === path);
      if (!entry) throw new Error("not found");
      return { kind: entry.kind, size: entry.size, modified: entry.modified, mode: entry.mode, linkTarget: entry.linkTarget };
    }),
  },
}));

import { fsCommands } from "./fs";
import type { CommandContext } from "../types";

function fakeContext(argv: string[]) {
  const lines: Array<{ text: string; tone: string }> = [];
  const ctx = {
    argv,
    cwd: "/home/cosmos",
    env: { HOME: "/home/cosmos" },
    write: (text: string, tone = "out") => lines.push({ text, tone }),
    error: (text: string) => lines.push({ text, tone: "err" }),
    warn: (text: string) => lines.push({ text, tone: "warn" }),
    ok: (text: string) => lines.push({ text, tone: "ok" }),
    dim: (text: string) => lines.push({ text, tone: "dim" }),
  } as unknown as CommandContext;
  return { ctx, lines, text: () => lines.map((l) => l.text).join("\n") };
}

const spec = fsCommands.find((s) => s.name === "fs eza")!;

describe("fs eza", () => {
  it("defaults to a grid without hidden files, with icons", async () => {
    const { ctx, text } = fakeContext([]);
    await spec.run(ctx);
    expect(text()).toContain("▸ docs");
    expect(text()).toContain("README.md");
    expect(text()).not.toContain(".hidden");
  });

  it("-a shows hidden files, -1 puts one entry per line", async () => {
    const { ctx, lines } = fakeContext(["-a", "-1"]);
    await spec.run(ctx);
    const texts = lines.map((l) => l.text);
    expect(texts.some((t) => t.includes(".hidden"))).toBe(true);
    expect(texts.some((t) => t === "¶ README.md")).toBe(true);
  });

  it("-l long view shows perms, user, decimal size and dash for dirs", async () => {
    const { ctx, text } = fakeContext(["-l"]);
    await spec.run(ctx);
    const out = text();
    expect(out).toContain("drwxr-xr-x");
    expect(out).toContain("cosmos");
    expect(out).toContain("1.0 KB");
  });

  it("--sort=size orders ascending, -r reverses", async () => {
    const a = fakeContext(["-1", "--sort=size"]);
    await spec.run(a.ctx);
    const joined = a.text();
    expect(joined.indexOf("run.sh")).toBeLessThan(joined.indexOf("README.md"));

    const b = fakeContext(["-1", "--sort=size", "-r"]);
    await spec.run(b.ctx);
    const joinedB = b.text();
    expect(joinedB.indexOf("README.md")).toBeLessThan(joinedB.indexOf("run.sh"));
  });

  it("--color=never disables tones; unknown options error", async () => {
    const { ctx, lines } = fakeContext(["-1", "--color=never"]);
    await spec.run(ctx);
    expect(lines.every((l) => l.tone === "out")).toBe(true);
    const bad = fakeContext(["--nope"]);
    await expect(spec.run(bad.ctx)).rejects.toThrow(/unknown option/);
  });
});
