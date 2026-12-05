#!/usr/bin/env node
/**
 * Builds the seed Atlas registry:
 *   registry-src/  ->  src-tauri/resources/registry/
 *
 * Every package is packed into a real ZIP archive (stored, not deflated)
 * with a .atlas extension. The same artifact is what Atlas downloads and
 * verifies in production.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = join(root, "registry-src");
const out = join(root, "src-tauri", "resources", "registry");
const packagesRoot = join(src, "packages");
const CRLF = "\r\n";

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const time = ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | ((date.getSeconds() / 2) & 31);
  const day = (((date.getFullYear() - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31);
  return { time, day };
}

function walk(dir, root = dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full, root));
    else if (stat.isFile()) out.push({ full, rel: relative(root, full).split(sep).join("/"), stat });
  }
  return out;
}

function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.rel, "utf8");
    const data = readFileSync(file.full);
    const crc = crc32(data);
    const { time, day } = dosDateTime(file.stat.mtime);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, ...centrals, end]);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const idPattern = /^[a-z0-9][a-z0-9._-]*$/;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "packages"), { recursive: true });

const meta = JSON.parse(readFileSync(join(src, "index.meta.json"), "utf8"));
const entries = [];
const seen = new Set();

for (const id of readdirSync(packagesRoot).sort()) {
  assert(idPattern.test(id), `invalid package id: ${id}`);
  const versionsRoot = join(packagesRoot, id);
  for (const version of readdirSync(versionsRoot).sort()) {
    assert(semver.test(version), `invalid version ${version} for ${id}`);
    const dir = join(versionsRoot, version);
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    assert(manifest.id === id, `${id}/${version}: package.json id mismatch`);
    assert(manifest.version === version, `${id}/${version}: package.json version mismatch`);
    assert(!seen.has(`${id}@${version}`), `duplicate package ${id}@${version}`);
    seen.add(`${id}@${version}`);

    const payload = join(dir, "app");
    const files = walk(payload);
    const appManifestFile = files.find((f) => f.rel === "app.json");
    assert(appManifestFile, `${id}@${version}: app/app.json missing`);
    const appManifest = JSON.parse(readFileSync(appManifestFile.full, "utf8"));
    assert(appManifest.id === id && appManifest.version === version, `${id}@${version}: app.json mismatch`);
    assert(files.some((f) => f.rel === manifest.entry), `${id}@${version}: entry ${manifest.entry} not found`);

    const artifactName = `${id}-${version}.atlas`;
    const data = zip(files);
    writeFileSync(join(out, "packages", artifactName), data);

    const entry = {
      id,
      name: manifest.name,
      version,
      kind: manifest.kind ?? "app",
      summary: manifest.summary ?? "",
      description: manifest.description ?? "",
      author: manifest.author ?? "Unknown",
      license: manifest.license ?? "NOASSERTION",
      tags: manifest.tags ?? [],
      depends: manifest.depends ?? {},
      conflicts: manifest.conflicts ?? [],
      provides: manifest.provides ?? [],
      entry: manifest.entry,
      permissions: manifest.permissions ?? [],
      published: manifest.published ?? null,
      changelog: manifest.changelog ?? null,
      artifact: `packages/${artifactName}`,
      sha256: createHash("sha256").update(data).digest("hex"),
      size: data.length,
    };
    entries.push(entry);
    console.log(`  ${id}@${version}  ${(data.length / 1024).toFixed(1)} KiB  ${entry.sha256.slice(0, 12)}`);
  }
}

entries.sort((a, b) => (a.id === b.id ? b.version.localeCompare(a.version) : a.id.localeCompare(b.id)));

const index = {
  schema: 1,
  name: meta.name,
  description: meta.description,
  maintainer: meta.maintainer,
  homepage: meta.homepage,
  generatedAt: new Date().toISOString(),
  packages: entries,
};

writeFileSync(join(out, "atlas-index.json"), JSON.stringify(index, null, 2) + "\n");
writeFileSync(join(out, "seed.json"), JSON.stringify({ schema: 1, generatedAt: index.generatedAt, packages: entries.length }, null, 2) + "\n");
console.log(`\nregistry: ${entries.length} package versions -> ${relative(root, out)}`);
