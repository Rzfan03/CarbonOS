import { kernel } from "../../lib/bridge";
import { basename, dirname, extname } from "../../lib/vfs";
import { CommandError, type CommandSpec } from "../types";
import { humanBytes, parseArgs, resolve, table } from "./util";

function stripArchiveExt(name: string): string {
  const lower = name.toLowerCase();
  for (const suffix of [".tar.gz", ".tar.xz", ".atlas", ".zip", ".tar", ".tgz", ".gz"]) {
    if (lower.endsWith(suffix)) return name.slice(0, name.length - suffix.length);
  }
  return name;
}

export const packCommands: CommandSpec[] = [
  {
    name: "pack peek",
    domain: "pack",
    aliases: ["peek"],
    summary: "List archive contents without extracting.",
    usage: "pack peek <archive>",
    detail: "Supports .zip, .atlas, .tar, .tar.gz/.tgz, and single-file .gz archives.",
    async run(ctx) {
      if (ctx.argv.length !== 1) throw new CommandError("usage: pack peek <archive>", 2);
      const archive = resolve(ctx, ctx.argv[0]!);
      const entries = await kernel.archivePeek(archive);
      const rows = entries.map((entry) => [
        entry.isDir ? `${entry.name}/` : entry.name,
        entry.isDir ? "dir" : humanBytes(entry.size),
        entry.isDir ? "—" : String(entry.size),
      ]);
      ctx.write(table(["NAME", "SIZE", "BYTES"], rows, ["left", "right", "right"]));
      ctx.dim(`${entries.length} entries · ${archive}`);
    },
  },
  {
    name: "pack extract",
    domain: "pack",
    aliases: ["extract", "unpack"],
    summary: "Extract an archive into a directory.",
    usage: "pack extract <archive> [dest]",
    detail: "Refuses path traversal, symlink entries, and archives above the kernel limits.",
    async run(ctx) {
      if (ctx.argv.length < 1) throw new CommandError("usage: pack extract <archive> [dest]", 2);
      const archive = resolve(ctx, ctx.argv[0]!);
      const defaultName = stripArchiveExt(basename(archive));
      const dest = resolve(ctx, ctx.argv[1] ?? defaultName);
      const report = await kernel.archiveExtract(archive, dest);
      ctx.ok(`${archive}`);
      ctx.ok(`→ ${report.dest}: ${report.files} files · ${humanBytes(report.bytes)}`);
    },
  },
  {
    name: "pack create",
    domain: "pack",
    aliases: ["pack", "compress"],
    summary: "Create an archive from files or directories.",
    usage: "pack create <archive> <source…>",
    detail:
      "The extension selects the format (.zip, .atlas, .tar, .tar.gz, .gz). Directory trees are stored with their base name.",
    async run(ctx) {
      const { args } = parseArgs(ctx.argv);
      if (args.length < 2) throw new CommandError("usage: pack create <archive> <source…>", 2);
      const archive = resolve(ctx, args[0]!);
      const format = extname(archive);
      if (![".zip", ".atlas", ".tar", ".tar.gz", ".tgz", ".gz"].includes(format)) {
        throw new CommandError(`unsupported archive format ${format || "(none)"}; use .zip, .tar, .tar.gz, or .gz`);
      }
      const report = await kernel.archiveCreate(archive, ctx.cwd, args.slice(1));
      ctx.ok(`${report.archive}: ${report.files} files · ${humanBytes(report.bytes)} → ${humanBytes(report.size)}`);
    },
  },
  {
    name: "pack tar",
    domain: "pack",
    aliases: ["tarball"],
    summary: "Create a .tar.gz from paths (shortcut).",
    usage: "pack tar <archive.tar.gz> <source…>",
    async run(ctx) {
      if (ctx.argv.length < 2) throw new CommandError("usage: pack tar <archive.tar.gz> <source…>", 2);
      const archive = resolve(ctx, ctx.argv[0]!);
      if (!archive.endsWith(".tar.gz") && !archive.endsWith(".tgz")) {
        throw new CommandError("pack tar needs a .tar.gz or .tgz destination", 2);
      }
      const report = await kernel.archiveCreate(archive, ctx.cwd, ctx.argv.slice(1));
      ctx.ok(`${report.archive}: ${report.files} files · ${humanBytes(report.size)}`);
    },
  },
  {
    name: "pack reveal",
    domain: "pack",
    aliases: ["atlas-inspect"],
    summary: "Inspect a .atlas bundle manifest.",
    usage: "pack reveal <bundle.atlas>",
    detail: "Reads app.json from the archive via extraction into /var/atlas/tmp.",
    async run(ctx) {
      if (ctx.argv.length !== 1) throw new CommandError("usage: pack reveal <bundle.atlas>", 2);
      const archive = resolve(ctx, ctx.argv[0]!);
      const temp = `/var/atlas/tmp/inspect-${Date.now()}`;
      try {
        await kernel.archiveExtract(archive, temp);
        const manifest = await kernel.read(`${temp}/app.json`);
        ctx.write(manifest.trim());
      } finally {
        await kernel.remove(temp, true).catch(() => {});
      }
    },
  },
];
