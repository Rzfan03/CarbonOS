import {
  Atlas,
  formatBytes,
  latestByPackage,
  type InstalledPackage,
  type RepoPackage,
} from "../../atlas/atlas";
import { timestamp } from "../../lib/format";
import { kernel } from "../../lib/bridge";
import { CommandError, type CommandSpec } from "../types";
import { parseArgs, requireArgs, table } from "./util";

const HELP = [
  "ATLAS — the Cosmos package manager",
  "",
  "usage  atlas <command> [options]",
  "",
  "commands",
  "  search [query]            browse the merged registry",
  "  info <id>                 package details and every version",
  "  list                      available packages (--installed, --upgradable, --all)",
  "  install <id[@range]…>     resolve, verify, and install bundles",
  "  remove <id…>              uninstall and drop app files",
  "  update [id…]              upgrade what is installed",
  "  verify [id…]              check hashes, manifests, and entries",
  "  repo list                 configured registries",
  "  repo add <name> <url>     add a git registry (--branch main)",
  "  repo remove <name>        drop a registry (--purge to delete its checkout)",
  "  sync [name]               refresh git registries / reseed the bundled one",
  "  db                        installed database",
  "  history                   transaction log",
  "  lock [--break]            inspect or clear the operation lock",
  "  clean                     drop unreferenced cached artifacts",
  "  doctor                    diagnose registry, index, DB, and git",
  "",
  "install is transactional: verify sha256 → extract to /apps/<id>/<version> → commit the DB.",
  "install shows an apt-style preview (dependencies, sizes) and asks [Y/n]; pass --yes to skip.",
  "ranges accept exact versions, ^1.2.0, ~1.2.0, >=1.0.0, and *.",
].join("\n");

export interface PackageListLine {
  text: string;
  tone: "out" | "dim" | "accent";
}

const KIND_ORDER = ["kernel", "shell", "tool", "app", "lib", "theme"];

/**
 * Two-line-per-package layout grouped by kind. The old flat table put the
 * free-text summary in one giant column; with dozens of packages that
 * overflowed the terminal. Now: group header, then id/version/size on one
 * line and the summary indented (tone dim) on the next.
 */
export function packageListLines(
  packages: RepoPackage[],
  installed: Record<string, InstalledPackage>,
): PackageListLine[] {
  const groups = new Map<string, RepoPackage[]>();
  for (const pkg of packages) {
    const group = groups.get(pkg.kind) ?? [];
    group.push(pkg);
    groups.set(pkg.kind, group);
  }
  const kinds = [...groups.keys()].sort((a, b) => {
    const ai = KIND_ORDER.indexOf(a);
    const bi = KIND_ORDER.indexOf(b);
    if (ai >= 0 || bi >= 0) return (ai >= 0 ? ai : KIND_ORDER.length) - (bi >= 0 ? bi : KIND_ORDER.length);
    return a.localeCompare(b);
  });

  const lines: PackageListLine[] = [];
  for (const kind of kinds) {
    const group = groups.get(kind)!.sort((a, b) => a.id.localeCompare(b.id));
    if (lines.length > 0) lines.push({ text: "", tone: "out" });
    lines.push({ text: `${kind.toUpperCase()} · ${group.length}`, tone: "accent" });
    for (const pkg of group) {
      const installedPkg = installed[pkg.id];
      const marker = installedPkg
        ? installedPkg.version === pkg.version
          ? "  ✓ installed"
          : `  ✓ installed ${installedPkg.version}`
        : "";
      lines.push({
        text: `${pkg.id}  ${pkg.version}  ${formatBytes(pkg.size)}${marker}`,
        tone: "out",
      });
      if (pkg.summary) lines.push({ text: `  ${pkg.summary}`, tone: "dim" });
    }
  }
  return lines;
}

export const atlasCommands: CommandSpec[] = [
  {
    name: "atlas",
    domain: "atlas",
    aliases: ["pkg", "apk"],
    summary: "Install, verify, and manage .atlas application bundles.",
    usage: "atlas <search|info|list|install|remove|update|verify|repo|sync|db|history|lock|clean|doctor>",
    detail:
      "Atlas is userspace, like apt or dpkg. The kernel only exposes VFS, hashing, archive, and git syscalls; the resolver, database, and policy live here.",
    examples: ["atlas search", "atlas install com.cosmos.notes", "atlas verify", "atlas repo add extras https://example.com/registry.git"],
    async run(ctx) {
      const action = ctx.argv[0];
      if (!action) {
        ctx.write(HELP);
        return;
      }
      const atlas = ctx.atlas();
      const rest = ctx.argv.slice(1);

      switch (action) {
        case "help":
        case "--help":
        case "-h":
          ctx.write(HELP);
          return;

        case "search": {
          const query = rest.join(" ");
          const packages = await atlas.search(query);
          if (packages.length === 0) {
            ctx.dim(`no packages match ${JSON.stringify(query)}`);
            return;
          }
          const db = await atlas.installed();
          for (const line of packageListLines(packages, db.packages)) {
            ctx.write(line.text, line.tone);
          }
          ctx.dim(`${packages.length} package(s) · latest versions shown`);
          return;
        }

        case "info": {
          requireArgs(ctx, 1, "atlas info <id>");
          const id = rest[0]!;
          const { versions, installed } = await atlas.info(id);
          const latest = versions[0]!;
          const lines = [
            `${latest.name}  ${latest.id}@${latest.version}`,
            `  ${latest.summary}`,
            "",
            `kind       ${latest.kind}`,
            `author     ${latest.author}`,
            `license    ${latest.license}`,
            `repo       ${latest.repo}`,
            `artifact   ${latest.artifact}`,
            `sha256     ${latest.sha256}`,
            `size       ${formatBytes(latest.size)}`,
            `entry      ${latest.entry}`,
            `published  ${latest.published ?? "—"}`,
            `installed  ${installed ? `${installed.version} (${installed.installedAt})` : "no"}`,
          ];
          if (latest.tags.length) lines.push(`tags       ${latest.tags.join(", ")}`);
          if (latest.permissions.length) lines.push(`permissions ${latest.permissions.join(", ")}`);
          const dependencies = Object.entries(latest.depends);
          lines.push(`depends    ${dependencies.length ? dependencies.map(([key, value]) => `${key} ${value}`).join(", ") : "none"}`);
          if (latest.conflicts.length) lines.push(`conflicts  ${latest.conflicts.join(", ")}`);
          if (latest.description) {
            lines.push("", latest.description);
          }
          if (latest.changelog) lines.push("", `changelog  ${latest.changelog}`);
          lines.push("", "versions");
          for (const version of versions) {
            const marker = installed?.version === version.version ? " ← installed" : "";
            lines.push(`  ${version.version.padEnd(10)} ${version.repo.padEnd(12)} ${formatBytes(version.size)}${marker}`);
          }
          ctx.write(lines.join("\n"));
          return;
        }

        case "list": {
          const { flags, args } = parseArgs(rest);
          const all = flags.has("all");
          if (flags.has("installed")) {
            const db = await atlas.installed();
            const packages = Object.values(db.packages);
            if (packages.length === 0) {
              ctx.dim("nothing installed");
              return;
            }
            const rows = packages.map((pkg) => [
              pkg.id,
              pkg.version,
              pkg.kind,
              formatBytes(pkg.size),
              timestamp(Date.parse(pkg.installedAt)),
              pkg.entry,
            ]);
            ctx.write(table(["ID", "VERSION", "KIND", "SIZE", "INSTALLED", "ENTRY"], rows));
            return;
          }
          if (flags.has("upgradable")) {
            const upgrades = await atlas.upgradable();
            if (upgrades.length === 0) {
              ctx.ok("everything is up to date");
              return;
            }
            const rows = upgrades.map(({ installed, next }) => [installed.id, installed.version, next.version, formatBytes(next.size)]);
            ctx.write(table(["ID", "CURRENT", "NEXT", "DOWNLOAD"], rows, ["left", "left", "left", "right"]));
            return;
          }
          let index: RepoPackage[];
          try {
            index = await atlas.index();
          } catch (error) {
            ctx.error(error instanceof Error ? error.message : String(error));
            return;
          }
          const db = await atlas.installed();
          const packages = all ? index : latestByPackage(index);
          const needle = args[0];
          const filtered = needle
            ? packages.filter((pkg) => pkg.id.includes(needle) || pkg.name.toLowerCase().includes(needle.toLowerCase()))
            : packages;
          if (filtered.length === 0) {
            ctx.dim("no packages");
            return;
          }
          const sorted = filtered.sort(
            (a, b) => a.id.localeCompare(b.id) || (a.version < b.version ? 1 : -1),
          );
          for (const line of packageListLines(sorted, db.packages)) {
            ctx.write(line.text, line.tone);
          }
          ctx.dim(`${filtered.length} package version(s)${all ? "" : " · latest only"}`);
          return;
        }

        case "install": {
          const { flags, args } = parseArgs(rest);
          if (args.length === 0) throw new CommandError("usage: atlas install <id[@range]…> [--offline] [--yes]", 2);
          const offline = flags.has("offline");
          const assumeYes = flags.has("y") || flags.has("yes");
          ctx.write("Reading package lists... Done");
          ctx.write("Building dependency tree");
          const plan = await atlas.plan(args, { offline });
          for (const skipped of plan.skipped) ctx.dim(skipped);
          if (plan.install.length === 0 && plan.upgrade.length === 0) {
            ctx.ok("nothing to do");
            return;
          }
          const wrapIds = (ids: string[]): string[] => {
            const lines: string[] = [];
            let line = "  ";
            for (const id of ids) {
              if (line.length + id.length + 1 > 78) {
                lines.push(line.trimEnd());
                line = "  ";
              }
              line += `${id} `;
            }
            if (line.trim()) lines.push(line.trimEnd());
            return lines;
          };
          const additional = plan.dependencies.filter((pkg) =>
            plan.install.some((other) => other.id === pkg.id && other.version === pkg.version),
          );
          const fresh = plan.install.filter(
            (pkg) => !plan.dependencies.some((dep) => dep.id === pkg.id && dep.version === pkg.version),
          );
          if (additional.length > 0) {
            ctx.write("The following additional packages will be installed:");
            for (const line of wrapIds(additional.map((pkg) => pkg.id))) ctx.write(line);
          }
          if (fresh.length > 0) {
            ctx.write("The following NEW packages will be installed:");
            for (const line of wrapIds(fresh.map((pkg) => pkg.id))) ctx.write(line);
          }
          if (plan.upgrade.length > 0) {
            ctx.write("The following packages will be upgraded:");
            for (const line of wrapIds(plan.upgrade.map((pkg) => pkg.id))) ctx.write(line);
          }
          ctx.write(
            `${plan.upgrade.length} upgraded, ${plan.install.length} newly installed, 0 to remove.`,
          );
          ctx.write(`Need to get ${formatBytes(plan.downloadBytes)} of archives.`);
          ctx.write(
            `After this operation, ${plan.diskBytes < 0 ? "-" : ""}${formatBytes(Math.abs(plan.diskBytes))} of additional disk space will be used.`,
          );
          if (!assumeYes) {
            const answer = await ctx.shell.ask("Do you want to continue? [Y/n]");
            const normalized = (answer ?? "").trim().toLowerCase();
            if (normalized !== "" && normalized !== "y" && normalized !== "yes") {
              ctx.warn("Abort.");
              return 1;
            }
          }
          const result = await atlas.install(args, { offline, skipSync: true });
          for (const skipped of result.skipped) ctx.dim(skipped);
          if (result.installed.length === 0) {
            ctx.ok("nothing to do");
          } else {
            ctx.ok(`committed ${result.installed.length} package(s): ${result.installed.map((pkg) => `${pkg.id}@${pkg.version}`).join(", ")}`);
          }
          return;
        }

        case "remove":
        case "uninstall":
        case "rm": {
          const { flags, args } = parseArgs(rest);
          if (args.length === 0) throw new CommandError("usage: atlas remove <id…> [--force]", 2);
          const removed = await atlas.remove(args, { force: flags.has("force") });
          ctx.ok(`removed ${removed.join(", ")}`);
          return;
        }

        case "update":
        case "upgrade": {
          const { flags, args } = parseArgs(rest);
          const result = await atlas.update(args, { offline: flags.has("offline") });
          for (const skipped of result.skipped) ctx.dim(skipped);
          if (result.installed.length > 0) {
            ctx.ok(`updated ${result.installed.map((pkg) => `${pkg.id}@${pkg.version}`).join(", ")}`);
          }
          return;
        }

        case "verify":
        case "check": {
          const findings = await atlas.verify(rest);
          const rows = findings.map((finding) => [finding.id, finding.level, finding.message]);
          ctx.write(table(["PACKAGE", "RESULT", "DETAIL"], rows));
          const errors = findings.filter((finding) => finding.level === "error").length;
          if (errors > 0) ctx.error(`${errors} package(s) failed verification`);
          else ctx.ok("verification complete");
          return;
        }

        case "repo": {
          const sub = rest[0];
          if (!sub || sub === "list") {
            const repos = await atlas.repos();
            const rows = await Promise.all(
              repos.map(async (repo) => {
                const head = await atlas.repoHead(repo);
                return [
                  repo.name,
                  repo.enabled ? "enabled" : "disabled",
                  repo.url,
                  repo.branch,
                  head ? `${head.branch}@${head.short}` : repo.seed ? "seed" : "not synced",
                  repo.path,
                ];
              }),
            );
            ctx.write(table(["NAME", "STATE", "URL", "BRANCH", "HEAD", "PATH"], rows));
            return;
          }
          if (sub === "add") {
            const { flags, values, args } = parseArgs(rest.slice(1), ["branch"]);
            if (args.length < 2) throw new CommandError("usage: atlas repo add <name> <url> [--branch main] [--no-sync]", 2);
            const repo = await atlas.repoAdd(args[0]!, args[1]!, values.get("branch") ?? "main", !flags.has("no-sync"));
            ctx.ok(`repo ${repo.name} → ${repo.path}`);
            return;
          }
          if (sub === "remove") {
            const { flags, args } = parseArgs(rest.slice(1));
            requireArgs(ctx, 1, "atlas repo remove <name> [--purge]");
            await atlas.repoRemove(args[0]!, flags.has("purge"));
            ctx.ok(`repo ${args[0]} removed`);
            return;
          }
          if (sub === "sync") {
            const lines = await atlas.sync(rest[1]);
            for (const line of lines) ctx.write(line);
            return;
          }
          throw new CommandError(`unknown repo action ${sub}`, 2);
        }

        case "sync": {
          const lines = await atlas.sync(rest[0]);
          for (const line of lines) ctx.write(line);
          ctx.ok("index refreshed");
          return;
        }

        case "db": {
          const db = await atlas.installed();
          const packages = Object.values(db.packages);
          if (packages.length === 0) {
            ctx.dim("database is empty");
            return;
          }
          const rows = packages
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((pkg) => [
              pkg.id,
              pkg.version,
              pkg.repo,
              formatBytes(pkg.size),
              timestamp(Date.parse(pkg.installedAt)),
              pkg.sha256.slice(0, 12),
            ]);
          ctx.write(table(["ID", "VERSION", "REPO", "SIZE", "INSTALLED", "SHA256"], rows));
          ctx.dim(`${packages.length} package(s) · database updated ${db.updatedAt || "never"}`);
          return;
        }

        case "history": {
          const entries = await atlas.history(30);
          if (entries.length === 0) {
            ctx.dim("no transactions yet");
            return;
          }
          const rows = entries.map((entry) => [
            timestamp(Date.parse(entry.at)),
            entry.action,
            entry.id ?? "—",
            entry.version ?? "—",
            entry.previous ?? "—",
            entry.status,
            entry.detail,
          ]);
          ctx.write(table(["WHEN", "ACTION", "ID", "VERSION", "PREVIOUS", "STATUS", "DETAIL"], rows));
          return;
        }

        case "lock": {
          const { flags } = parseArgs(rest);
          if (flags.has("break")) {
            await atlas.breakLock();
            ctx.ok("lock cleared");
            return;
          }
          const info = await atlas.lockInfo();
          if (!info.held) {
            ctx.ok("lock is free");
            return;
          }
          ctx.warn(`held by ${info.op ?? "unknown"} since ${info.at ?? "unknown"}${info.stale ? " (stale)" : ""}`);
          ctx.dim("run `atlas lock --break` only if no operation is running");
          return;
        }

        case "clean": {
          const result = await atlas.cleanCache();
          ctx.ok(`removed ${result.removed} cached artifact(s) · ${formatBytes(result.bytes)}`);
          return;
        }

        case "doctor": {
          const findings = await atlas.doctor();
          const rows = findings.map((finding) => [finding.check, finding.level, finding.detail]);
          ctx.write(table(["CHECK", "RESULT", "DETAIL"], rows));
          const errors = findings.filter((finding) => finding.level === "error").length;
          if (errors > 0) ctx.error(`${errors} check(s) failed`);
          else ctx.ok("atlas looks healthy");
          return;
        }

        case "config": {
          const repos = await atlas.repos();
          ctx.write(JSON.stringify({ schema: 1, repos }, null, 2));
          try {
            const conf = await kernel.read("/etc/atlas/atlas.conf");
            ctx.dim(conf.trim());
          } catch {
            // config is optional
          }
          return;
        }

        case "status": {
          const [repos, db, lock] = await Promise.all([atlas.repos(), atlas.installed(), atlas.lockInfo()]);
          let indexLine = "index unavailable";
          try {
            const index = await atlas.index();
            indexLine = `${new Set(index.map((pkg) => pkg.id)).size} packages · ${index.length} versions`;
          } catch (error) {
            indexLine = error instanceof Error ? error.message : String(error);
          }
          ctx.write(`repos      ${repos.length} (${repos.filter((repo) => repo.enabled).length} enabled)`);
          ctx.write(`index      ${indexLine}`);
          ctx.write(`installed  ${Object.keys(db.packages).length}`);
          ctx.write(`lock       ${lock.held ? `held by ${lock.op ?? "unknown"}` : "free"}`);
          return;
        }

        default:
          throw new CommandError(`unknown atlas command ${action} — run \`atlas help\``, 2);
      }
    },
  },
];
