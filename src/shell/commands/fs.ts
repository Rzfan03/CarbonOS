import { kernel } from "../../lib/bridge";
import { basename, dirname, globToRegExp, join } from "../../lib/vfs";
import { modeString, timestamp } from "../../lib/format";
import { CommandError, type CommandContext, type CommandSpec } from "../types";
import {
  humanBytes,
  parseArgs,
  readInputs,
  resolve,
  requireArgs,
  table,
  withSuffix,
} from "./util";

const MOUNTS = ["/", "/etc", "/var", "/home", "/home/cosmos", "/apps"];

function entryName(entry: { name: string; kind: string }): string {
  return withSuffix(entry.name, entry.kind);
}

// --------------------------------------------------------------------- eza

type EzaEntry = {
  name: string;
  path: string;
  kind: string;
  size: number;
  modified: number | null;
  mode: number;
  linkTarget: string | null;
};

interface EzaOptions {
  allCount: number;
  long: boolean;
  oneline: boolean;
  tree: boolean;
  recurse: boolean;
  across: boolean;
  reverse: boolean;
  treatDirsAsFiles: boolean;
  onlyDirs: boolean;
  onlyFiles: boolean;
  noSymlinks: boolean;
  gitIgnore: boolean;
  header: boolean;
  group: boolean;
  binary: boolean;
  bytes: boolean;
  dirsFirst: boolean;
  dirsLast: boolean;
  classify: string;
  color: string;
  icons: string;
  sort: string;
  timeStyle: string;
  level: number | null;
  width: number | null;
  ignoreGlobs: string[];
}

const EZA_SORT_FIELDS = [
  "name", "Name", "size", "modified", "date", "time", "newest", "age", "oldest",
  "extension", "Extension", "type", "inode", "accessed", "changed", "created", "none",
];
const EZA_TIME_FIELDS = ["modified", "changed", "accessed", "created"];
const EZA_TIME_STYLES = ["default", "iso", "long-iso", "full-iso", "relative"];

function ezaIconFor(entry: EzaEntry): string {
  if (entry.kind === "dir") return "▸";
  if (entry.kind === "link") return "↪";
  const lower = entry.name.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".") + 1) : "";
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "ico"].includes(ext)) return "▣";
  if (["mp3", "wav", "flac", "ogg", "m4a"].includes(ext)) return "♪";
  if (["mp4", "mkv", "webm", "mov", "avi"].includes(ext)) return "▶";
  if (["zip", "tar", "gz", "rar", "7z", "xz"].includes(ext)) return "▦";
  if (["md", "markdown", "txt", "rst"].includes(ext)) return "¶";
  if (["ini", "conf", "cfg", "toml", "yml", "yaml"].includes(ext)) return "⚙";
  if (["ts", "tsx", "js", "jsx", "py", "rs", "c", "h", "cpp", "java", "go", "html", "css", "json", "sh"].includes(ext)) return "‹›";
  if ((entry.mode & 0o111) !== 0) return "•";
  return "◇";
}

function ezaToneFor(entry: EzaEntry, colorOn: boolean): "out" | "dim" | "ok" | "accent" {
  if (!colorOn) return "out";
  if (entry.kind === "dir") return "accent";
  if (entry.kind === "link") return "dim";
  if (entry.kind === "file" && (entry.mode & 0o111) !== 0) return "ok";
  return "out";
}

function ezaSize(bytes: number, binary: boolean, raw: boolean): string {
  if (raw) return String(bytes);
  const base = binary ? 1024 : 1000;
  const units = binary ? ["B", "KiB", "MiB", "GiB", "TiB"] : ["B", "KB", "MB", "GB", "TB"];
  if (bytes < base) return `${bytes} B`;
  let value = bytes;
  let unit = 0;
  while (value >= base && unit < units.length - 1) {
    value /= base;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function ezaDate(modified: number | null, style: string): string {
  if (modified === null) return "-";
  const d = new Date(modified);
  const recent = Date.now() - modified < 183 * 24 * 60 * 60 * 1000;
  if (style === "iso") return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  if (style === "long-iso") {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  if (style === "full-iso") {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }
  if (style === "relative") {
    const seconds = Math.max(0, Math.floor((Date.now() - modified) / 1000));
    if (seconds < 60) return "just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 2592000) return `${Math.floor(seconds / 86400)}d ago`;
    if (seconds < 31104000) return `${Math.floor(seconds / 2592000)}mo ago`;
    return `${Math.floor(seconds / 31104000)}y ago`;
  }
  if (style.startsWith("+")) {
    return style
      .slice(1)
      .replaceAll("%Y", String(d.getFullYear()))
      .replaceAll("%m", pad2(d.getMonth() + 1))
      .replaceAll("%d", pad2(d.getDate()))
      .replaceAll("%e", String(d.getDate()).padStart(2, " "))
      .replaceAll("%H", pad2(d.getHours()))
      .replaceAll("%M", pad2(d.getMinutes()))
      .replaceAll("%S", pad2(d.getSeconds()))
      .replaceAll("%b", MONTHS[d.getMonth()]!);
  }
  const day = MONTHS[d.getMonth()] ? `${pad2(d.getDate())} ${MONTHS[d.getMonth()]}` : "";
  return recent
    ? `${day} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    : `${day}  ${d.getFullYear()}`;
}

function ezaSortEntries(entries: EzaEntry[], opts: EzaOptions): EzaEntry[] {
  const byName = (a: EzaEntry, b: EzaEntry): number =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  const byNameCase = (a: EzaEntry, b: EzaEntry): number => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const byModifiedDesc = (a: EzaEntry, b: EzaEntry): number =>
    (b.modified ?? 0) - (a.modified ?? 0) || byName(a, b);
  const extOf = (e: EzaEntry): string => {
    const i = e.name.lastIndexOf(".");
    return i > 0 ? e.name.slice(i + 1).toLowerCase() : "";
  };
  let sorted = [...entries];
  switch (opts.sort) {
    case "name":
      sorted.sort(byName);
      break;
    case "Name":
      sorted.sort(byNameCase);
      break;
    case "size":
      sorted.sort((a, b) => a.size - b.size || byName(a, b));
      break;
    case "modified":
    case "date":
    case "time":
    case "newest":
    case "accessed":
    case "changed":
    case "created":
      sorted.sort(byModifiedDesc);
      break;
    case "age":
    case "oldest":
      sorted.sort((a, b) => (a.modified ?? 0) - (b.modified ?? 0) || byName(a, b));
      break;
    case "extension":
      sorted.sort((a, b) => extOf(a).localeCompare(extOf(b)) || byName(a, b));
      break;
    case "Extension":
      sorted.sort((a, b) => (extOf(a) < extOf(b) ? -1 : extOf(a) > extOf(b) ? 1 : byNameCase(a, b)));
      break;
    case "type":
      sorted.sort((a, b) => a.kind.localeCompare(b.kind) || byName(a, b));
      break;
    case "inode":
      sorted.sort(byName);
      break;
    case "none":
      break;
  }
  if (opts.reverse) sorted.reverse();
  if (opts.dirsFirst) {
    sorted = [...sorted.filter((e) => e.kind === "dir"), ...sorted.filter((e) => e.kind !== "dir")];
  } else if (opts.dirsLast) {
    sorted = [...sorted.filter((e) => e.kind !== "dir"), ...sorted.filter((e) => e.kind === "dir")];
  }
  return sorted;
}

function ezaParseArgs(argv: string[], env: Record<string, string>): { opts: EzaOptions; paths: string[] } {
  const opts: EzaOptions = {
    allCount: 0,
    long: false,
    oneline: false,
    tree: false,
    recurse: false,
    across: false,
    reverse: false,
    treatDirsAsFiles: false,
    onlyDirs: false,
    onlyFiles: false,
    noSymlinks: false,
    gitIgnore: false,
    header: false,
    group: false,
    binary: false,
    bytes: false,
    dirsFirst: false,
    dirsLast: false,
    classify: "auto",
    color: env.NO_COLOR !== undefined ? "never" : "auto",
    icons: env.EZA_ICONS_AUTO !== undefined ? "auto" : "auto",
    sort: "name",
    timeStyle: "default",
    level: null,
    width: null,
    ignoreGlobs: [],
  };
  const paths: string[] = [];
  const valueFlags = new Set(["sort", "color", "colour", "time-style", "width", "level", "ignore-glob"]);
  const requireValue = (flag: string, inline: string | undefined, next: () => string): string => {
    if (inline !== undefined && inline !== "") return inline;
    if (valueFlags.has(flag)) return next();
    return inline ?? "";
  };
  let i = 0;
  const nextToken = (): string => {
    i += 1;
    return argv[i] ?? "";
  };
  for (; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === "--") {
      paths.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--") && token.length > 2) {
      const body = token.slice(2);
      const eq = body.indexOf("=");
      const name = eq >= 0 ? body.slice(0, eq) : body;
      const inline = eq >= 0 ? body.slice(eq + 1) : undefined;
      switch (name) {
        case "oneline": opts.oneline = true; break;
        case "grid": opts.oneline = false; break;
        case "long": opts.long = true; break;
        case "recurse": opts.recurse = true; break;
        case "tree": opts.tree = true; break;
        case "across": opts.across = true; break;
        case "all": opts.allCount += 1; break;
        case "treat-dirs-as-files": opts.treatDirsAsFiles = true; break;
        case "reverse": opts.reverse = true; break;
        case "group-directories-first": opts.dirsFirst = true; break;
        case "group-directories-last": opts.dirsLast = true; break;
        case "only-dirs": opts.onlyDirs = true; break;
        case "only-files": opts.onlyFiles = true; break;
        case "no-symlinks": opts.noSymlinks = true; break;
        case "show-symlinks": break;
        case "git-ignore": opts.gitIgnore = true; break;
        case "header": opts.header = true; break;
        case "group": opts.group = true; break;
        case "binary": opts.binary = true; break;
        case "bytes": opts.bytes = true; break;
        case "blocksize": break;
        case "dereference": break;
        case "git": case "git-repos": case "git-repos-no-status": case "no-git": break;
        case "hyperlink": break;
        case "classify": opts.classify = inline ?? "auto"; break;
        case "icons": opts.icons = inline ?? "auto"; break;
        case "no-icons": opts.icons = "never"; break;
        case "color": case "colour": opts.color = requireValue(name, inline, nextToken); break;
        case "sort": {
          const v = requireValue(name, inline, nextToken);
          if (!EZA_SORT_FIELDS.includes(v)) throw new CommandError(`eza: invalid sort field '${v}'`, 2);
          opts.sort = v;
          break;
        }
        case "time": {
          const v = requireValue(name, inline, () => inline ?? "modified");
          if (inline !== undefined && !EZA_TIME_FIELDS.includes(v)) {
            throw new CommandError(`eza: invalid time field '${v}'`, 2);
          }
          break;
        }
        case "time-style": {
          const v = requireValue(name, inline, nextToken);
          if (!EZA_TIME_STYLES.includes(v) && !v.startsWith("+")) {
            throw new CommandError(`eza: invalid time style '${v}'`, 2);
          }
          opts.timeStyle = v;
          break;
        }
        case "width": opts.width = Number(requireValue(name, inline, nextToken)) || null; break;
        case "level": opts.level = Number(requireValue(name, inline, nextToken)) || null; break;
        case "ignore-glob": opts.ignoreGlobs.push(requireValue(name, inline, nextToken)); break;
        default:
          throw new CommandError(`eza: unknown option '--${name}'`, 2);
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1 && token !== "-") {
      const chars = token.slice(1);
      for (let c = 0; c < chars.length; c += 1) {
        const ch = chars[c]!;
        switch (ch) {
          case "1": opts.oneline = true; break;
          case "G": opts.oneline = false; break;
          case "l": opts.long = true; break;
          case "R": opts.recurse = true; break;
          case "T": opts.tree = true; break;
          case "x": opts.across = true; break;
          case "a": opts.allCount += 1; break;
          case "d": opts.treatDirsAsFiles = true; break;
          case "r": opts.reverse = true; break;
          case "D": opts.onlyDirs = true; break;
          case "f": opts.onlyFiles = true; break;
          case "h": opts.header = true; break;
          case "g": opts.group = true; break;
          case "b": opts.binary = true; break;
          case "B": opts.bytes = true; break;
          case "S": break;
          case "s": {
            const rest = chars.slice(c + 1);
            const v = rest || nextToken();
            if (!EZA_SORT_FIELDS.includes(v)) throw new CommandError(`eza: invalid sort field '${v}'`, 2);
            opts.sort = v;
            c = chars.length;
            break;
          }
          case "t": case "m": case "u": case "U": break;
          case "F": opts.classify = chars.slice(c + 1) ? chars.slice(c + 1).replace(/^=/, "") : "auto"; c = chars.length; break;
          case "w": {
            const rest = chars.slice(c + 1).replace(/^=/, "");
            opts.width = Number(rest || nextToken()) || null;
            c = chars.length;
            break;
          }
          case "L": {
            const rest = chars.slice(c + 1).replace(/^=/, "");
            opts.level = Number(rest || nextToken()) || null;
            c = chars.length;
            break;
          }
          case "I": {
            const rest = chars.slice(c + 1);
            opts.ignoreGlobs.push(rest || nextToken());
            c = chars.length;
            break;
          }
          default:
            throw new CommandError(`eza: unknown option '-${ch}'`, 2);
        }
      }
      continue;
    }
    paths.push(token);
  }
  return { opts, paths };
}


export const fsCommands: CommandSpec[] = [
  {
    name: "fs list",
    domain: "fs",
    aliases: ["ls", "dir"],
    summary: "List directory entries.",
    usage: "fs list [-la] [--json] [path…]",
    detail:
      "Reads the Cosmos VFS, not the host filesystem. Directories are marked with / and symlinks with @. -l adds mode, size, and mtime.",
    examples: ["fs list", "ls -la /apps", "fs list --json /etc"],
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const long = flags.has("l") || flags.has("long");
      const all = flags.has("a") || flags.has("all");
      const json = flags.has("json");
      const paths = args.length > 0 ? args : ["."];
      const sections: Array<{ path: string; entries: Array<{ name: string; path: string; kind: string; size: number; modified: number | null; mode: number; linkTarget: string | null }> }> = [];
      for (const path of paths) {
        const resolved = resolve(ctx, path);
        const stat = await kernel.stat(resolved);
        if (stat.kind !== "dir") {
          sections.push({
            path: resolved,
            entries: [
              {
                name: basename(resolved),
                path: resolved,
                kind: stat.kind,
                size: stat.size,
                modified: stat.modified,
                mode: stat.mode,
                linkTarget: stat.linkTarget,
              },
            ],
          });
          continue;
        }
        const entries = (await kernel.list(resolved))
          .filter((entry) => all || !entry.name.startsWith("."))
          .sort((a, b) => a.name.localeCompare(b.name));
        sections.push({ path: resolved, entries });
      }
      if (json) {
        ctx.write(JSON.stringify(sections.length === 1 ? sections[0]!.entries : sections, null, 2));
        return;
      }
      for (const section of sections) {
        if (paths.length > 1 || section.entries.length === 0) ctx.dim(`${section.path}:`);
        if (section.entries.length === 0) {
          ctx.dim("(empty)");
          continue;
        }
        if (!long) {
          ctx.write(section.entries.map(entryName).join("  "));
          continue;
        }
        const rows = section.entries.map((entry) => {
          const size = entry.kind === "dir" ? "—" : humanBytes(entry.size);
          const when = timestamp(entry.modified).replace(/,\s*/g, " ");
          const name = entryName(entry) + (entry.linkTarget ? ` → ${entry.linkTarget}` : "");
          return [modeString(entry.mode, entry.kind), size, when, name];
        });
        ctx.write(table(["MODE", "SIZE", "MODIFIED", "NAME"], rows, ["left", "right", "left", "left"]));
      }
    },
  },
  {
    name: "fs eza",
    domain: "fs",
    aliases: ["eza"],
    summary: "Modern ls replacement (eza): grid/long/tree listings with colours and icons.",
    usage: "fs eza [options] [path…]",
    detail:
      "Defaults mirror upstream eza on a TTY: grid view (one per line when piped/long), colours and icons on, hidden files hidden, sort by name. Flags: -1/--oneline, -G/--grid, -l/--long, -a/--all (twice shows . and ..), -d, -T/--tree, -R/--recurse, -x/--across, -r/--reverse, -s/--sort=<field>, --group-directories-first/last, -D/--only-dirs, -f/--only-files, --no-symlinks, --git-ignore, -I/--ignore-glob=<pipes>, -L/--level, -w/--width, -F/--classify, --color/--colour, --icons/--no-icons, long-view: -b/-B sizes, -g group, -h header, --time-style. Icons use widely-available glyphs instead of Nerd Font codepoints (bundled font lacks them). Colours are per-entry tones (directory/link/executable), not per-column.",
    examples: ["eza", "eza -la", "eza -l --sort=size", "eza -T", "eza --color=never /apps"],
    async run(ctx) {
      const { opts, paths } = ezaParseArgs(ctx.argv, ctx.env);
      const operands = paths.length > 0 ? paths : ["."];
      const colorOn = opts.color !== "never";
      const iconsOn = opts.icons === "always" || opts.icons === "auto";
      const width = opts.width ?? (Number.parseInt(ctx.env.COLUMNS ?? "", 10) || 80);
      let failures = 0;

      const classifySuffix = (entry: EzaEntry): string => {
        if (opts.classify === "never") return "";
        if (entry.kind === "dir") return "/";
        if (entry.kind === "link") return "@";
        if (entry.kind === "file" && (entry.mode & 0o111) !== 0) return "*";
        return "";
      };
      const displayName = (entry: EzaEntry): string =>
        `${iconsOn ? `${ezaIconFor(entry)} ` : ""}${entry.name}${classifySuffix(entry)}`;

      const loadGitignore = async (dirPath: string): Promise<string[]> => {
        if (!opts.gitIgnore) return [];
        try {
          const text = await kernel.read(join(dirPath, ".gitignore"));
          return text
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line && !line.startsWith("#"));
        } catch {
          return [];
        }
      };

      const filterEntries = (entries: EzaEntry[], ignorePatterns: string[]): EzaEntry[] => {
        const globs = opts.ignoreGlobs.flatMap((g) => g.split("|")).filter(Boolean);
        return entries.filter((entry) => {
          if (opts.allCount === 0 && entry.name.startsWith(".")) return false;
          if (opts.onlyDirs && entry.kind !== "dir") return false;
          if (opts.onlyFiles && entry.kind !== "file") return false;
          if (opts.noSymlinks && entry.kind === "link") return false;
          if (globs.some((glob) => globToRegExp(glob).test(entry.name))) return false;
          if (
            ignorePatterns.some((pattern) => {
              const p = pattern.replace(/\/$/, "");
              return entry.name === p || globToRegExp(p).test(entry.name);
            })
          ) {
            return false;
          }
          return true;
        });
      };

      const dotEntries = (dirPath: string, modified: number | null): EzaEntry[] => {
        if (opts.allCount < 2) return [];
        const mk = (name: string, path: string): EzaEntry => ({
          name, path, kind: "dir", size: 0, modified, mode: 0o755, linkTarget: null,
        });
        return [mk(".", dirPath), mk("..", dirname(dirPath))];
      };

      const renderLong = (entries: EzaEntry[]): void => {
        const columns = entries.map((entry) => {
          const size =
            entry.kind === "dir" ? "-" : ezaSize(entry.size, opts.binary, opts.bytes);
          const cells = [modeString(entry.mode, entry.kind), "cosmos"];
          if (opts.group) cells.push("cosmos");
          cells.push(size, ezaDate(entry.modified, opts.timeStyle));
          let name = displayName(entry);
          if (entry.kind === "link" && entry.linkTarget) name += ` -> ${entry.linkTarget}`;
          cells.push(name);
          return { entry, cells };
        });
        const widths = [0, 0, 0, 0, 0].map((_, col) => {
          if (col === 4) return 0;
          const headerLen = opts.header
            ? ["Permissions", "User", "Group", "Size", "Date"][opts.group ? col : col === 3 ? 3 : col]?.length ?? 0
            : 0;
          return Math.max(headerLen, ...columns.map((c) => (c.cells[col] ?? "").length));
        });
        if (opts.header) {
          const labels = opts.group
            ? ["Permissions", "User", "Group", "Size", "Date", "Name"]
            : ["Permissions", "User", "Size", "Date", "Name"];
          ctx.write(
            labels.map((label, i) => (i < labels.length - 1 ? label.padEnd(widths[i]!) : label)).join("  "),
            "dim",
          );
        }
        for (const { entry, cells } of columns) {
          const line = cells
            .map((cell, i) => (i < cells.length - 1 ? cell.padEnd(widths[i]!) : cell))
            .join("  ");
          ctx.write(line, ezaToneFor(entry, colorOn));
        }
      };

      const renderEntries = (entries: EzaEntry[]): void => {
        if (entries.length === 0) return;
        if (opts.long) {
          renderLong(entries);
          return;
        }
        if (opts.oneline) {
          for (const entry of entries) ctx.write(displayName(entry), ezaToneFor(entry, colorOn));
          return;
        }
        const names = entries.map(displayName);
        const cellWidth = Math.max(1, ...names.map((n) => [...n].length)) + 2;
        const cols = Math.max(1, Math.min(names.length, Math.floor(width / cellWidth) || 1));
        if (opts.across) {
          for (let r = 0; r < names.length; r += cols) {
            ctx.write(
              names.slice(r, r + cols).map((n) => n.padEnd(cellWidth)).join("").trimEnd(),
              "out",
            );
          }
          return;
        }
        const rows = Math.ceil(names.length / cols);
        for (let r = 0; r < rows; r += 1) {
          const cells: string[] = [];
          for (let c = 0; c < cols; c += 1) {
            const idx = c * rows + r;
            if (idx < names.length) cells.push(names[idx]!.padEnd(cellWidth));
          }
          ctx.write(cells.join("").trimEnd(), "out");
        }
      };

      const renderTree = async (dirPath: string, prefix: string, depth: number): Promise<void> => {
        if (opts.level !== null && depth > opts.level) return;
        let raw: EzaEntry[];
        try {
          raw = (await kernel.list(dirPath)) as EzaEntry[];
        } catch {
          return;
        }
        const ignore = await loadGitignore(dirPath);
        const entries = ezaSortEntries(filterEntries(raw, ignore), opts);
        for (let idx = 0; idx < entries.length; idx += 1) {
          const entry = entries[idx]!;
          const last = idx === entries.length - 1;
          ctx.write(`${prefix}${last ? "└── " : "├── "}${displayName(entry)}`, ezaToneFor(entry, colorOn));
          if (entry.kind === "dir") {
            await renderTree(entry.path, prefix + (last ? "    " : "│   "), depth + 1);
          }
        }
      };

      const operandEntries = async (
        arg: string,
      ): Promise<{ header: string | null; entries: EzaEntry[]; dirPath: string | null; modified: number | null } | null> => {
        const resolved = resolve(ctx, arg);
        let stat;
        try {
          stat = await kernel.stat(resolved);
        } catch {
          ctx.error(`eza: ${arg}: No such file or directory`);
          failures += 1;
          return null;
        }
        if (stat.kind !== "dir" || opts.treatDirsAsFiles) {
          return {
            header: null,
            entries: [
              {
                name: arg,
                path: resolved,
                kind: opts.treatDirsAsFiles && stat.kind === "dir" ? "dir" : stat.kind,
                size: stat.size,
                modified: stat.modified,
                mode: stat.mode,
                linkTarget: stat.linkTarget,
              },
            ],
            dirPath: null,
            modified: stat.modified,
          };
        }
        const ignore = await loadGitignore(resolved);
        const listed = (await kernel.list(resolved)) as EzaEntry[];
        const entries = ezaSortEntries(
          [...dotEntries(resolved, stat.modified), ...filterEntries(listed, ignore)],
          opts,
        );
        return { header: operands.length > 1 ? arg : null, entries, dirPath: resolved, modified: stat.modified };
      };

      const showHeader = operands.length > 1;
      let firstSection = true;
      for (const arg of operands) {
        const section = await operandEntries(arg);
        if (!section) continue;
        if (showHeader && !firstSection) ctx.write("");
        firstSection = false;
        if (opts.tree && section.dirPath) {
          if (showHeader) ctx.write(`${arg}:`);
          ctx.write(arg.replace(/\/$/, "") || arg);
          await renderTree(section.dirPath, "", 1);
          continue;
        }
        if (section.header) ctx.write(`${section.header}:`);
        renderEntries(section.entries);
        if (opts.recurse && section.dirPath) {
          const subdirs = section.entries.filter((e) => e.kind === "dir" && e.name !== "." && e.name !== "..");
          for (const sub of subdirs) {
            ctx.write("");
            ctx.write(`${sub.path}:`);
            const subSection = await operandEntries(sub.path);
            if (subSection) renderEntries(subSection.entries);
          }
        }
      }
      if (failures > 0) return 2;
      return 0;
    },
  },
  {
    name: "fs cd",
    domain: "fs",
    aliases: ["cd", "chdir"],
    summary: "Change the working directory.",
    usage: "fs cd [path|-]",
    detail: "With no argument, returns to /home/cosmos. `-` returns to the previous directory.",
    async run(ctx) {
      const target = ctx.argv[0] ?? "";
      await ctx.shell.cd(target);
      ctx.dim(ctx.shell.cwd);
    },
  },
  {
    name: "fs pwd",
    domain: "fs",
    aliases: ["pwd"],
    summary: "Print the working directory.",
    usage: "fs pwd",
    run(ctx) {
      ctx.write(ctx.cwd);
    },
  },
  {
    name: "fs read",
    domain: "fs",
    aliases: ["cat", "type"],
    summary: "Print file contents.",
    usage: "fs read [-n] [file…]",
    detail: "With no file, reads stdin. Multiple files are separated by a header.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const inputs = await readInputs(ctx, args);
      const numbered = flags.has("n");
      let first = true;
      for (const input of inputs) {
        if (!first && input.path !== "-") ctx.dim(`==> ${input.path} <==`);
        first = false;
        const lines = input.text.replace(/\n$/, "").split("\n");
        if (numbered) {
          const width = String(lines.length).length;
          ctx.write(lines.map((line, index) => `${String(index + 1).padStart(width)}  ${line}`).join("\n"));
        } else {
          ctx.write(input.text.replace(/\n$/, ""));
        }
      }
    },
  },
  {
    name: "fs write",
    domain: "fs",
    summary: "Write text to a file.",
    usage: "fs write [-a] <path> [text…]",
    detail: "Without text arguments, writes stdin. -a appends instead of truncating.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (args.length === 0) throw new CommandError("usage: fs write [-a] <path> [text…]", 2);
      const path = resolve(ctx, args[0]!);
      let content = args.slice(1).join(" ");
      if (args.length > 1 && !content.endsWith("\n")) content += "\n";
      if (args.length === 1) content = ctx.stdin;
      if (flags.has("a")) {
        let previous = "";
        try {
          previous = await kernel.read(path);
        } catch {
          previous = "";
        }
        content = previous + content;
      }
      const bytes = await kernel.writeAtomic(path, content);
      ctx.ok(`${path}: wrote ${bytes} bytes`);
    },
  },
  {
    name: "fs touch",
    domain: "fs",
    aliases: ["touch"],
    summary: "Create an empty file.",
    usage: "fs touch <path…>",
    detail: "The kernel exposes no utime syscall, so existing files keep their mtime.",
    async run(ctx) {
      requireArgs(ctx, 1, "fs touch <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        try {
          await kernel.stat(path);
          ctx.warn(`${path}: already exists (mtime unchanged)`);
        } catch {
          await kernel.writeAtomic(path, "");
          ctx.ok(`${path}: created`);
        }
      }
    },
  },
  {
    name: "fs mkdir",
    domain: "fs",
    aliases: ["mkdir"],
    summary: "Create directories.",
    usage: "fs mkdir [-p] <path…>",
    detail: "Creates parents by default; -p is accepted for muscle memory.",
    async run(ctx) {
      const { args } = parseArgs(ctx.argv);
      requireArgs(ctx, 1, "fs mkdir [-p] <path…>");
      for (const arg of args) {
        const path = resolve(ctx, arg);
        await kernel.mkdir(path);
        ctx.ok(`${path}: created`);
      }
    },
  },
  {
    name: "fs remove",
    domain: "fs",
    aliases: ["rm", "delete"],
    summary: "Remove files or directories.",
    usage: "fs remove [-rf] <path…>",
    detail: "Protected mounts (/, /etc, /var, /home, /apps, /bin) cannot be removed.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      const recursive = flags.has("r") || flags.has("R") || flags.has("recursive");
      const force = flags.has("f") || flags.has("force");
      requireArgs(ctx, 1, "fs remove [-rf] <path…>");
      for (const arg of args) {
        const path = resolve(ctx, arg);
        try {
          const stat = await kernel.stat(path);
          if (stat.kind === "dir" && !recursive) {
            throw new CommandError(`${path}: is a directory (use -r)`);
          }
          await kernel.remove(path, recursive);
          ctx.ok(`${path}: removed`);
        } catch (error) {
          if (force) {
            ctx.dim(`${path}: skipped`);
            continue;
          }
          throw error;
        }
      }
    },
  },
  {
    name: "fs copy",
    domain: "fs",
    aliases: ["cp"],
    summary: "Copy files or directory trees.",
    usage: "fs copy <source…> <dest>",
    async run(ctx) {
      requireArgs(ctx, 2, "fs copy <source…> <dest>");
      const sources = ctx.argv.slice(0, -1);
      const dest = resolve(ctx, ctx.argv[ctx.argv.length - 1]!);
      let destIsDir = false;
      try {
        destIsDir = (await kernel.stat(dest)).kind === "dir";
      } catch {
        destIsDir = false;
      }
      if (sources.length > 1 && !destIsDir) throw new CommandError("multiple sources require a directory destination");
      for (const source of sources) {
        const from = resolve(ctx, source);
        const to = destIsDir ? join(dest, basename(from)) : dest;
        await kernel.copy(from, to);
        ctx.ok(`${from} → ${to}`);
      }
    },
  },
  {
    name: "fs move",
    domain: "fs",
    aliases: ["mv"],
    summary: "Move or rename a path.",
    usage: "fs move <source…> <dest>",
    async run(ctx) {
      requireArgs(ctx, 2, "fs move <source…> <dest>");
      const sources = ctx.argv.slice(0, -1);
      const dest = resolve(ctx, ctx.argv[ctx.argv.length - 1]!);
      let destIsDir = false;
      try {
        destIsDir = (await kernel.stat(dest)).kind === "dir";
      } catch {
        destIsDir = false;
      }
      if (sources.length > 1 && !destIsDir) throw new CommandError("multiple sources require a directory destination");
      for (const source of sources) {
        const from = resolve(ctx, source);
        const to = destIsDir ? join(dest, basename(from)) : dest;
        await kernel.rename(from, to);
        ctx.ok(`${from} → ${to}`);
      }
    },
  },
  {
    name: "fs link",
    domain: "fs",
    aliases: ["ln"],
    summary: "Create a symbolic link.",
    usage: "fs link -s <target> <link>",
    detail: "Only relative-safe symlinks inside the sandbox are supported; hard links are not exposed.",
    async run(ctx) {
      const { flags, args } = parseArgs(ctx.argv);
      if (!flags.has("s")) throw new CommandError("only symbolic links are supported: fs link -s <target> <link>", 2);
      if (args.length < 2) throw new CommandError("usage: fs link -s <target> <link>", 2);
      const target = resolve(ctx, args[0]!);
      const link = resolve(ctx, args[1]!);
      await kernel.link(target, link);
      ctx.ok(`${link} → ${target}`);
    },
  },
  {
    name: "fs stat",
    domain: "fs",
    aliases: ["stat"],
    summary: "Show metadata for a path.",
    usage: "fs stat <path…>",
    async run(ctx) {
      requireArgs(ctx, 1, "fs stat <path…>");
      for (const arg of ctx.argv) {
        const path = resolve(ctx, arg);
        const stat = await kernel.stat(path);
        const rows: Array<[string, string]> = [
          ["path", stat.path],
          ["type", stat.kind],
          ["mode", `${modeString(stat.mode, stat.kind)}  ${(stat.mode & 0o777).toString(8).padStart(4, "0")}`],
          ["size", `${stat.size} bytes (${humanBytes(stat.size)})`],
          ["modified", timestamp(stat.modified)],
          ["created", timestamp(stat.created)],
          ["accessed", timestamp(stat.accessed)],
          ["readonly", String(stat.readonly)],
        ];
        if (stat.linkTarget) rows.push(["target", stat.linkTarget]);
        ctx.write(table(["FIELD", "VALUE"], rows.map(([key, value]) => [key, String(value)])));
      }
    },
  },
  {
    name: "fs tree",
    domain: "fs",
    aliases: ["tree"],
    summary: "Render a directory tree.",
    usage: "fs tree [--depth N] [path]",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["depth", "L"]);
      const depth = Math.min(12, Math.max(1, Number(values.get("depth") ?? values.get("L") ?? 4) || 4));
      const root = resolve(ctx, args[0] ?? ".");
      const entries = await kernel.walk(root, depth);
      if (entries.length === 0) {
        ctx.dim(`${root}: empty`);
        return;
      }
      const lines = [root];
      for (const entry of entries.slice(0, 600)) {
        lines.push(`${"  ".repeat(Math.max(0, entry.depth - 1))}├─ ${entryName(entry)}`);
      }
      if (entries.length > 600) lines.push(`… ${entries.length - 600} more entries`);
      ctx.write(lines.join("\n"));
    },
  },
  {
    name: "fs find",
    domain: "fs",
    aliases: ["find"],
    summary: "Find paths by name pattern.",
    usage: "fs find [pattern] [path] [--depth N]",
    detail: "Patterns support * and ?. Without a pattern, lists everything under the path.",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["depth"]);
      const pattern = args[0] ?? "*";
      const root = resolve(ctx, args[1] ?? ".");
      const depth = Math.min(24, Math.max(1, Number(values.get("depth") ?? 12) || 12));
      const matcher = pattern.includes("*") || pattern.includes("?")
        ? globToRegExp(pattern)
        : null;
      const entries = await kernel.walk(root, depth);
      const matches = entries.filter((entry) =>
        matcher ? matcher.test(entry.name) || matcher.test(entry.path) : entry.name.includes(pattern),
      );
      if (matches.length === 0) {
        ctx.dim("no matches");
        return;
      }
      ctx.write(matches.slice(0, 1000).map((entry) => entry.path).join("\n"));
      if (matches.length > 1000) ctx.dim(`… ${matches.length - 1000} more`);
    },
  },
  {
    name: "fs du",
    domain: "fs",
    aliases: ["du"],
    summary: "Measure disk usage of a subtree.",
    usage: "fs du [path…]",
    async run(ctx) {
      const paths = ctx.argv.length > 0 ? ctx.argv : ["."];
      const rows: string[][] = [];
      for (const path of paths) {
        const du = await kernel.du(resolve(ctx, path));
        rows.push([du.path, humanBytes(du.bytes), String(du.files), String(du.dirs)]);
      }
      ctx.write(table(["PATH", "SIZE", "FILES", "DIRS"], rows, ["left", "right", "right", "right"]));
    },
  },
  {
    name: "fs df",
    domain: "fs",
    aliases: ["df"],
    summary: "Show host disks and sandbox mounts.",
    usage: "fs df",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      const diskRows = snapshot.disks.map((disk) => [
        disk.mount,
        disk.fileSystem,
        humanBytes(disk.total),
        humanBytes(disk.used),
        humanBytes(disk.available),
        `${disk.percent.toFixed(0)}%`,
      ]);
      ctx.write(table(["HOST MOUNT", "FS", "TOTAL", "USED", "FREE", "USE%"], diskRows, ["left", "left", "right", "right", "right", "right"]));
      const mountRows: string[][] = [];
      for (const mount of MOUNTS) {
        const du = await kernel.du(mount);
        mountRows.push([mount, humanBytes(du.bytes), String(du.files), String(du.dirs)]);
      }
      ctx.dim("cosmos vfs");
      ctx.write(table(["SANDBOX MOUNT", "SIZE", "FILES", "DIRS"], mountRows, ["left", "right", "right", "right"]));
    },
  },
  {
    name: "fs mount",
    domain: "fs",
    aliases: ["mounts"],
    summary: "List sandbox mounts.",
    usage: "fs mount",
    async run(ctx) {
      const rows: string[][] = [];
      for (const mount of MOUNTS) {
        const du = await kernel.du(mount);
        rows.push([mount, "cosmos-vfs", humanBytes(du.bytes), String(du.dirs)]);
      }
      ctx.write(table(["MOUNT", "TYPE", "SIZE", "DIRS"], rows, ["left", "left", "right", "right"]));
      ctx.dim("all mounts live under the Tauri app data dir; the host root is never exposed");
    },
  },
  {
    name: "fs edit",
    domain: "fs",
    aliases: ["edit", "nano", "vi"],
    summary: "Open a file in the TTY editor.",
    usage: "fs edit <path>",
    detail: "Ctrl+S saves, Esc closes. The editor writes atomically through the kernel.",
    async run(ctx) {
      requireArgs(ctx, 1, "fs edit <path>");
      const path = resolve(ctx, ctx.argv[0]!);
      let content = "";
      try {
        const stat = await kernel.stat(path);
        if (stat.kind === "dir") throw new CommandError(`${path}: is a directory`);
        content = await kernel.read(path);
      } catch (error) {
        if (error instanceof CommandError) throw error;
        content = "";
      }
      const next = await ctx.shell.openEditor(path, content);
      if (next === null) {
        ctx.warn("no changes written");
        return;
      }
      const bytes = await kernel.writeAtomic(path, next);
      ctx.ok(`${path}: saved ${bytes} bytes`);
    },
  },
];
