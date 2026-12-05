// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

const INDEX = {
  schema: 1,
  name: "test",
  packages: [
    {
      id: "cosmos.runtime", name: "Runtime", version: "1.1.0", kind: "lib",
      summary: "", description: "", author: "t", license: "MIT", tags: [],
      depends: {}, conflicts: [], provides: [], entry: "README.md", permissions: [],
      published: null, changelog: null,
      artifact: "packages/cosmos.runtime-1.1.0.atlas", sha256: "b".repeat(64), size: 500,
    },
    {
      id: "com.cosmos.files", name: "Files", version: "0.9.0", kind: "app",
      summary: "", description: "", author: "t", license: "MIT", tags: [],
      depends: { "cosmos.runtime": ">=1.0.0 <2.0.0" }, conflicts: [], provides: [],
      entry: "index.html", permissions: [], published: null, changelog: null,
      artifact: "packages/com.cosmos.files-0.9.0.atlas", sha256: "a".repeat(64), size: 2000,
    },
    {
      id: "com.cosmos.notes", name: "Notes", version: "1.2.0", kind: "app",
      summary: "", description: "", author: "t", license: "MIT", tags: [],
      depends: { "cosmos.runtime": "^1.0.0" }, conflicts: [], provides: [],
      entry: "index.html", permissions: [], published: null, changelog: null,
      artifact: "packages/com.cosmos.notes-1.2.0.atlas", sha256: "c".repeat(64), size: 3000,
    },
  ],
};

vi.mock("../lib/bridge", () => ({
  kernel: {
    read: vi.fn(async (path: string) => {
      if (path.endsWith("/etc/atlas/repos.json")) {
        return JSON.stringify({
          schema: 1,
          repos: [{ name: "cosmos", url: "seed", branch: "main", path: "/var/atlas/repos/cosmos", enabled: true, seed: true }],
        });
      }
      if (path.endsWith("/var/atlas/repos/cosmos/atlas-index.json")) return JSON.stringify(INDEX);
      if (path.endsWith("/var/atlas/db/installed.json")) {
        return JSON.stringify({
          schema: 1,
          packages: {
            "com.cosmos.notes": { id: "com.cosmos.notes", version: "1.1.0", size: 1000 },
          },
        });
      }
      return "";
    }),
    writeAtomic: vi.fn(async () => 0),
    mkdir: vi.fn(async () => undefined),
    stat: vi.fn(async () => {
      throw new Error("not found");
    }),
    exists: vi.fn(async () => false),
  },
}));

import { Atlas } from "./atlas";

describe("Atlas.plan", () => {
  it("classifies fresh installs and their dependencies", async () => {
    const atlas = new Atlas(() => undefined);
    const plan = await atlas.plan(["com.cosmos.files"], { offline: true });
    expect(plan.install.map((pkg) => pkg.id).sort()).toEqual(["com.cosmos.files", "cosmos.runtime"]);
    expect(plan.dependencies.map((pkg) => pkg.id)).toEqual(["cosmos.runtime"]);
    expect(plan.upgrade).toEqual([]);
    expect(plan.downloadBytes).toBe(2500);
    expect(plan.diskBytes).toBe(2500);
  });

  it("classifies upgrades with net disk delta", async () => {
    const atlas = new Atlas(() => undefined);
    const plan = await atlas.plan(["com.cosmos.notes"], { offline: true });
    expect(plan.upgrade.map((pkg) => pkg.id)).toEqual(["com.cosmos.notes"]);
    expect(plan.install.map((pkg) => pkg.id)).toEqual(["cosmos.runtime"]);
    expect(plan.diskBytes).toBe(3000 - 1000 + 500);
  });
});
