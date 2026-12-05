#!/usr/bin/env node
/**
 * Scaffold a new Atlas package under registry-src/packages/<id>/<version>/.
 *
 *   node scripts/add-package.mjs --id com.cosmos.fastfetch --name Fastfetch \
 *     --kind tool --summary "System info summary." [--version 1.0.0] [--build]
 *
 * Writes package.json + app/app.json + app/<entry> stub, then refuses to
 * overwrite anything unless --force. --build runs scripts/build-registry.mjs
 * afterwards. Invariants mirror build-registry.mjs: id/version must match
 * between package.json and app/app.json, and entry must exist in app/.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const idPattern = /^[a-z0-9][a-z0-9._-]*$/;
const KINDS = ["app", "lib", "theme", "tool", "shell"];

function usage() {
  return [
    "usage: node scripts/add-package.mjs --id <id> --name <name> --summary <text> [options]",
    "  --version <x.y.z>   default 1.0.0",
    "  --kind <kind>       app|lib|theme|tool|shell (default app)",
    "  --entry <file>      payload entry in app/ (default index.html)",
    "  --author <name>     default Cosmos Project",
    "  --license <spdx>    default MIT",
    "  --tag <tag>         repeatable",
    "  --provides <name>   repeatable; shell/CLI names this package offers",
    "  --depends <id@range> repeatable, e.g. --depends cosmos.runtime@^1.0.0",
    "  --build             run scripts/build-registry.mjs after scaffolding",
    "  --force             overwrite an existing <id>/<version>",
    "  --help",
  ].join("\n");
}

function parseArgs(argv) {
  const out = { tag: [], provides: [], depends: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      const value = argv[(i += 1)];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--id") out.id = next();
    else if (arg === "--name") out.name = next();
    else if (arg === "--version") out.version = next();
    else if (arg === "--kind") out.kind = next();
    else if (arg === "--summary") out.summary = next();
    else if (arg === "--description") out.description = next();
    else if (arg === "--entry") out.entry = next();
    else if (arg === "--author") out.author = next();
    else if (arg === "--license") out.license = next();
    else if (arg === "--tag") out.tag.push(next());
    else if (arg === "--provides") out.provides.push(next());
    else if (arg === "--depends") out.depends.push(next());
    else if (arg === "--build") out.build = true;
    else if (arg === "--force") out.force = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

function fail(message) {
  console.error(`add-package: ${message}\n\n${usage()}`);
  process.exit(2);
}

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
if (args.help) {
  console.log(usage());
  process.exit(0);
}

const id = args.id ?? "";
const version = args.version ?? "1.0.0";
const kind = args.kind ?? "app";
const name = args.name ?? id;
const entry = args.entry ?? "index.html";

if (!idPattern.test(id)) fail(`invalid --id "${id}" (lowercase, digits, . _ -)`);
if (!semver.test(version)) fail(`invalid --version "${version}" (expected x.y.z)`);
if (!KINDS.includes(kind)) fail(`invalid --kind "${kind}" (expected ${KINDS.join(" | ")})`);
if (!args.summary) fail("missing --summary");
if (entry.startsWith("/") || entry.split("/").includes("..")) fail(`unsafe --entry "${entry}"`);

const depends = {};
for (const dep of args.depends) {
  const at = dep.lastIndexOf("@");
  if (at <= 0) fail(`--depends expects id@range, got "${dep}"`);
  depends[dep.slice(0, at)] = dep.slice(at + 1);
}

const dir = join(root, "registry-src", "packages", id, version);
const appDir = join(dir, "app");
if (existsSync(join(dir, "package.json")) && !args.force) {
  fail(`${id}@${version} already exists — pass --force to overwrite`);
}

mkdirSync(appDir, { recursive: true });

const manifest = {
  id,
  name,
  version,
  kind,
  summary: args.summary,
  description: args.description ?? args.summary,
  author: args.author ?? "Cosmos Project",
  license: args.license ?? "MIT",
  tags: args.tag,
  depends,
  conflicts: [],
  provides: args.provides,
  entry,
  permissions: [],
  published: new Date().toISOString().slice(0, 10),
};
writeFileSync(join(dir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);

const appManifest = { id, name, version, entry, permissions: [] };
writeFileSync(join(appDir, "app.json"), `${JSON.stringify(appManifest, null, 2)}\n`);

const entryPath = join(appDir, entry);
mkdirSync(dirname(entryPath), { recursive: true });
if (!existsSync(entryPath) || args.force) {
  const title = name.replace(/[<>&"]/g, "");
  const body = entry.endsWith(".html")
    ? `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n<meta name="viewport" content="width=device-width,initial-scale=1" />\n<title>${title}</title>\n<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#c6c6c6;font:14px/1.55 ui-monospace,monospace}main{max-width:60ch;padding:24px}h1{font-size:18px;color:#fff}p{color:#8a8a8a}</style>\n</head>\n<body>\n<main><h1>${title} ${version}</h1><p>${args.summary}</p></main>\n</body>\n</html>\n`
    : entry.endsWith(".json")
      ? `${JSON.stringify({ id, name, version }, null, 2)}\n`
      : `# ${title} ${version}\n\n${args.description ?? args.summary}\n`;
  writeFileSync(entryPath, body);
}

console.log(`scaffolded ${id}@${version} (${kind}) -> registry-src/packages/${id}/${version}/`);
console.log("next: edit app/ payload, then: npm run registry");

if (args.build) {
  execFileSync(process.execPath, [join(root, "scripts", "build-registry.mjs")], {
    cwd: root,
    stdio: "inherit",
  });
}
