import { kernel } from "../lib/bridge";
import type { FsEntry, KernelStatus, LogEvent, RepoHead } from "../lib/types";
import { basename, dirname, join, normalize } from "../lib/vfs";
import { compareVersions, isNewer, parseVersion, satisfies } from "./semver";

export interface PackageEntry {
  id: string;
  name: string;
  version: string;
  kind: string;
  summary: string;
  description: string;
  author: string;
  license: string;
  tags: string[];
  depends: Record<string, string>;
  conflicts: string[];
  provides: string[];
  entry: string;
  permissions: string[];
  published: string | null;
  changelog: string | null;
  artifact: string;
  sha256: string;
  size: number;
}

export interface RepoPackage extends PackageEntry {
  repo: string;
}

export interface AtlasIndex {
  schema: number;
  name: string;
  description: string;
  maintainer: string;
  homepage: string;
  generatedAt: string;
  packages: PackageEntry[];
}

export interface RepoConfig {
  name: string;
  url: string;
  branch: string;
  path: string;
  enabled: boolean;
  seed?: boolean;
  kind?: string;
}

export interface RepoConfigFile {
  schema: 1;
  repos: RepoConfig[];
}

export interface InstalledPackage {
  id: string;
  name: string;
  version: string;
  kind: string;
  repo: string;
  artifact: string;
  sha256: string;
  installedAt: string;
  size: number;
  files: number;
  dependencies: Record<string, string>;
  entry: string;
}

export interface InstalledDb {
  schema: 1;
  updatedAt: string;
  packages: Record<string, InstalledPackage>;
}

export interface HistoryEntry {
  at: string;
  action: string;
  id: string | null;
  version: string | null;
  previous: string | null;
  status: "ok" | "error";
  detail: string;
}

export interface Resolution {
  selected: Map<string, RepoPackage>;
  order: RepoPackage[];
}

export interface InstallResult {
  installed: Array<{ id: string; version: string }>;
  skipped: string[];
}

export interface InstallPlan {
  /** Requested packages that are not installed yet. */
  install: RepoPackage[];
  /** Packages whose installed version differs from the resolved one. */
  upgrade: RepoPackage[];
  /** Resolution entries already at the resolved version. */
  skipped: string[];
  /** Subset of install+upgrade pulled in only as dependencies. */
  dependencies: RepoPackage[];
  downloadBytes: number;
  diskBytes: number;
}

export interface VerifyFinding {
  id: string;
  level: "ok" | "warn" | "error";
  message: string;
}

export interface CacheCleanResult {
  removed: number;
  bytes: number;
}

const CONFIG_DIR = "/etc/atlas";
const REPOS_FILE = `${CONFIG_DIR}/repos.json`;
const SOURCES_FILE = `${CONFIG_DIR}/sources.json`;
const DB_FILE = "/var/atlas/db/installed.json";
const HISTORY_FILE = "/var/atlas/db/history.json";
const LOCK_FILE = "/var/atlas/lock";
const CACHE_DIR = "/var/atlas/cache";
const APPS_DIR = "/apps";
const STALE_LOCK_MS = 15 * 60 * 1000;

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const REPO_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export interface AtlasSource {
  name: string;
  url: string;
  branch: string;
  enabled?: boolean;
}

/** Distro defaults: known registries/repos merged into `repos.json` automatically. */
const DEFAULT_SOURCES: AtlasSource[] = [
  { name: "cosmos-env", url: "https://github.com/cosmos-env", branch: "main" },
];

export class AtlasError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AtlasError";
  }
}

type Emit = (line: string, level?: "ok" | "warn" | "err" | "dim") => void;

export class Atlas {
  private emit: Emit;
  private cache: RepoPackage[] | null = null;
  private lockHeld = false;

  constructor(emit: Emit) {
    this.emit = emit;
  }

  // ---------------------------------------------------------------- bootstrap

  async ensureBootstrap(): Promise<void> {
    await kernel.mkdir(CONFIG_DIR);
    await kernel.mkdir("/var/atlas/db");
    await kernel.mkdir(CACHE_DIR);
    await kernel.mkdir("/var/atlas/tmp");
    try {
      await kernel.stat(REPOS_FILE);
    } catch {
      const config: RepoConfigFile = {
        schema: 1,
        repos: [
          {
            name: "cosmos",
            url: "seed",
            branch: "main",
            path: "/var/atlas/repos/cosmos",
            enabled: true,
            seed: true,
          },
        ],
      };
      await kernel.writeAtomic(REPOS_FILE, JSON.stringify(config, null, 2) + "\n");
    }
    try {
      await kernel.stat(DB_FILE);
    } catch {
      await kernel.writeAtomic(
        DB_FILE,
        JSON.stringify({ schema: 1, updatedAt: new Date().toISOString(), packages: {} }, null, 2) +
          "\n",
      );
    }
    try {
      await kernel.stat(HISTORY_FILE);
    } catch {
      await kernel.writeAtomic(HISTORY_FILE, JSON.stringify({ schema: 1, entries: [] }, null, 2) + "\n");
    }
    await this.mergeDefaultSources();
  }

  /** Add any new default remote sources without touching user-added repos. */
  private async mergeDefaultSources(): Promise<void> {
    try {
      await kernel.stat(SOURCES_FILE);
    } catch {
      await kernel.writeAtomic(
        SOURCES_FILE,
        JSON.stringify({ schema: 1, sources: DEFAULT_SOURCES }, null, 2) + "\n",
      );
    }
    let sources: AtlasSource[] = [...DEFAULT_SOURCES];
    try {
      const raw = JSON.parse(await kernel.read(SOURCES_FILE)) as { sources?: AtlasSource[] };
      if (Array.isArray(raw.sources)) sources = [...DEFAULT_SOURCES, ...raw.sources];
    } catch {
      // keep distro defaults
    }
    // No login manager is a default source; it is installed on demand.
    sources = sources.filter(
      (source) =>
        !(
          source.name === "orbit-login-manager" &&
          source.url === "https://github.com/cosmos-env/orbit-login-manager"
        ),
    );
    let repos: RepoConfig[] = [];
    try {
      repos = (JSON.parse(await kernel.read(REPOS_FILE)) as RepoConfigFile).repos ?? [];
    } catch {
      repos = [];
    }
    let changed = false;
    const before = repos.length;
    repos = repos.filter(
      (repo) =>
        !(
          repo.name === "orbit-login-manager" &&
          repo.url === "https://github.com/cosmos-env/orbit-login-manager" &&
          !repo.seed
        ),
    );
    if (repos.length !== before) changed = true;
    for (const source of sources) {
      if (!source || typeof source.name !== "string" || typeof source.url !== "string") continue;
      if (!REPO_PATTERN.test(source.name)) continue;
      if (source.enabled === false) continue;
      if (githubOrg(source.url)) continue; // org sources expand via discovery, not as a single repo
      if (repos.some((repo) => repo.name === source.name || repo.url === source.url)) continue;
      repos.push({
        name: source.name,
        url: source.url,
        branch: source.branch || "main",
        path: `/var/atlas/repos/${source.name}`,
        enabled: true,
        seed: false,
      });
      changed = true;
    }
    if (changed) await this.saveRepos(repos);
  }

  // -------------------------------------------------------------------- repos

  async repos(): Promise<RepoConfig[]> {
    await this.ensureBootstrap();
    const raw = JSON.parse(await kernel.read(REPOS_FILE)) as Partial<RepoConfigFile>;
    if (!Array.isArray(raw.repos)) throw new AtlasError("repos.json is malformed");
    return raw.repos
      .filter((repo) => repo && typeof repo.name === "string")
      .map((repo) => ({
        name: String(repo.name),
        url: String(repo.url ?? ""),
        branch: String(repo.branch ?? "main"),
        path: normalize(String(repo.path ?? `/var/atlas/repos/${repo.name}`)),
        enabled: repo.enabled !== false,
        seed: Boolean(repo.seed) || repo.url === "seed",
        kind: repo.kind ? String(repo.kind) : undefined,
      }));
  }

  private async saveRepos(repos: RepoConfig[]): Promise<void> {
    const config: RepoConfigFile = { schema: 1, repos };
    await kernel.writeAtomic(REPOS_FILE, JSON.stringify(config, null, 2) + "\n");
  }

  async repoAdd(name: string, url: string, branch = "main", sync = true): Promise<RepoConfig> {
    if (!REPO_PATTERN.test(name)) {
      throw new AtlasError("repo name must be 1-32 chars: a-z, 0-9, _ or -");
    }
    if (!url) throw new AtlasError("repo URL is required");
    const repos = await this.repos();
    if (repos.some((repo) => repo.name === name)) {
      throw new AtlasError(`repo ${name} already exists`);
    }
    const repo: RepoConfig = {
      name,
      url,
      branch,
      path: `/var/atlas/repos/${name}`,
      enabled: true,
    };
    repos.push(repo);
    await this.saveRepos(repos);
    if (sync) await this.syncRepo(repo);
    return repo;
  }

  async repoRemove(name: string, purge = false): Promise<void> {
    const repos = await this.repos();
    const repo = repos.find((item) => item.name === name);
    if (!repo) throw new AtlasError(`no such repo: ${name}`);
    if (repo.seed) throw new AtlasError("the bundled cosmos repo cannot be removed");
    await this.saveRepos(repos.filter((item) => item.name !== name));
    if (purge) {
      try {
        await kernel.remove(repo.path, true);
      } catch {
        // checkout may never have been created
      }
    }
    this.cache = null;
  }

  // -------------------------------------------------------------------- index

  async index(force = false): Promise<RepoPackage[]> {
    await this.ensureBootstrap();
    // Realtime: re-scan sources every call; no stale cache.
    await this.mergeGithubOrgSources();
    this.cache = null;
    const repos = await this.repos();
    const enabled = repos.filter((repo) => repo.enabled);
    if (enabled.length === 0) throw new AtlasError("no enabled repos — add one with atlas repo add");
    const merged = new Map<string, RepoPackage>();
    let loaded = 0;
    for (const repo of enabled) {
      try {
        if (!repo.seed && !(await this.hasManifest(repo))) {
          try {
            await this.syncRepo(repo);
          } catch (error) {
            this.emit(
              `warn: ${repo.name}: sync failed (${error instanceof Error ? error.message : String(error)})`,
              "warn",
            );
            continue;
          }
        }
        const packages = await this.readRepoIndex(repo);
        loaded += packages.length;
        for (const pkg of packages) {
          const key = `${pkg.id}@${pkg.version}`;
          const existing = merged.get(key);
          if (existing) {
            if (existing.sha256 !== pkg.sha256) {
              this.emit(
                `warn: ${key} differs between ${existing.repo} and ${repo.name}; keeping ${existing.repo}`,
                "warn",
              );
            }
            continue;
          }
          merged.set(key, { ...pkg, repo: repo.name });
        }
      } catch (error) {
        if (repo.seed) throw error;
        this.emit(
          `warn: ${repo.name}: ${error instanceof Error ? error.message : String(error)}`,
          "warn",
        );
      }
    }
    if (loaded === 0) {
      throw new AtlasError("registry indexes are empty — run `atlas sync`");
    }
    this.cache = [...merged.values()];
    return this.cache;
  }

  private async readRepoIndex(repo: RepoConfig): Promise<PackageEntry[]> {
    const path = `${repo.path}/atlas-index.json`;
    let text: string | null = null;
    try {
      text = await kernel.read(path);
    } catch {
      text = null;
    }
    if (text !== null) {
      let index: Partial<AtlasIndex>;
      try {
        index = JSON.parse(text) as Partial<AtlasIndex>;
      } catch (error) {
        throw new AtlasError(`${repo.name}: invalid atlas-index.json (${String(error)})`);
      }
      if (index.schema !== 1) throw new AtlasError(`${repo.name}: unsupported index schema ${index.schema}`);
      if (!Array.isArray(index.packages)) throw new AtlasError(`${repo.name}: index has no packages`);
      return index.packages.map((raw) => this.normalizeEntry(repo, raw));
    }
    return [await this.synthesizeSinglePackage(repo)];
  }

  /**
   * Single-package repo convention. A git repository that has no
   * `atlas-index.json` but has `atlas-package.json` (+ `app/`) is itself one
   * Atlas package. We pack `app/` into a `.atlas`, hash it, and synthesize an
   * index entry — no hand-written registry required.
   */
  private async synthesizeSinglePackage(repo: RepoConfig): Promise<PackageEntry> {
    const manifestPath = `${repo.path}/atlas-package.json`;
    let meta: Record<string, unknown>;
    try {
      meta = JSON.parse(await kernel.read(manifestPath)) as Record<string, unknown>;
    } catch {
      throw new AtlasError(
        `${repo.name}: no atlas-index.json and no ${manifestPath}; not an Atlas repo`,
      );
    }
    const appDirName = String(meta.appDir ?? "app");
    if (appDirName.startsWith("/") || appDirName.split("/").includes("..")) {
      throw new AtlasError(`${repo.name}: unsafe appDir ${appDirName}`);
    }
    const appDir = `${repo.path}/${appDirName}`;
    let appManifest: Record<string, unknown> = {};
    try {
      appManifest = JSON.parse(await kernel.read(`${appDir}/app.json`)) as Record<string, unknown>;
    } catch {
      throw new AtlasError(`${repo.name}: ${appDir}/app.json missing or invalid`);
    }
    const id = String(meta.id ?? appManifest.id ?? "").toLowerCase();
    if (!ID_PATTERN.test(id)) throw new AtlasError(`${repo.name}: invalid package id ${id}`);
    if (appManifest.id !== undefined && String(appManifest.id).toLowerCase() !== id) {
      throw new AtlasError(`${repo.name}: app.json id ${String(appManifest.id)} != ${id}`);
    }
    const version = String(meta.version ?? appManifest.version ?? "");
    if (!parseVersion(version)) throw new AtlasError(`${repo.name}/${id}: invalid version ${version}`);
    if (appManifest.version !== undefined && String(appManifest.version) !== version) {
      throw new AtlasError(`${repo.name}: app.json version ${String(appManifest.version)} != ${version}`);
    }

    const artifactRel = `.atlas-cache/${id}-${version}.atlas`;
    const artifactPath = `${repo.path}/${artifactRel}`;
    await kernel.archiveCreateAtlas(artifactPath, appDir);
    const sha256 = await kernel.hash(artifactPath);
    const stat = await kernel.stat(artifactPath);

    const depends: Record<string, string> = {};
    const rawDepends = (meta.depends ?? appManifest.depends ?? {}) as Record<string, string>;
    for (const [dep, range] of Object.entries(rawDepends ?? {})) {
      if (ID_PATTERN.test(dep)) depends[dep] = String(range || "*");
    }

    const entry: PackageEntry = {
      id,
      name: String(meta.name ?? appManifest.name ?? id),
      version,
      kind: repo.kind ?? String(meta.kind ?? appManifest.kind ?? "app"),
      summary: String(meta.summary ?? appManifest.summary ?? ""),
      description: String(meta.description ?? appManifest.description ?? ""),
      author: String(meta.author ?? appManifest.author ?? "Unknown"),
      license: String(meta.license ?? appManifest.license ?? "NOASSERTION"),
      tags: stringArray(meta.tags ?? appManifest.tags),
      depends,
      conflicts: stringArray(meta.conflicts ?? appManifest.conflicts),
      provides: stringArray(meta.provides ?? appManifest.provides),
      entry: String(meta.entry ?? appManifest.entry ?? "index.html"),
      permissions: stringArray(meta.permissions ?? appManifest.permissions),
      published: meta.published ? String(meta.published) : appManifest.published ? String(appManifest.published) : null,
      changelog: meta.changelog ? String(meta.changelog) : appManifest.changelog ? String(appManifest.changelog) : null,
      artifact: artifactRel,
      sha256,
      size: stat.size,
    };
    return this.normalizeEntry(repo, entry);
  }

  /**
   * Realtime GitHub org discovery. A source whose URL is a GitHub org/user
   * (https://github.com/<org>) is expanded into repos. We require GitHub
   * topics to be present AND carry an Atlas kind; no topics => not an
   * app/lib/tool and the repo is skipped.
   */
  private async mergeGithubOrgSources(): Promise<void> {
    let sources: AtlasSource[] = [...DEFAULT_SOURCES];
    try {
      const raw = JSON.parse(await kernel.read(SOURCES_FILE)) as { sources?: AtlasSource[] };
      if (Array.isArray(raw.sources)) sources = [...DEFAULT_SOURCES, ...raw.sources];
    } catch {
      // defaults still apply
    }
    // No login manager is a default; it is installable on demand.
    sources = sources.filter(
      (source) =>
        !(
          source.name === "orbit-login-manager" &&
          source.url === "https://github.com/cosmos-env/orbit-login-manager"
        ),
    );
    if (sources.length === 0) return;

    let repos: RepoConfig[] = [];
    try {
      repos = (JSON.parse(await kernel.read(REPOS_FILE)) as RepoConfigFile).repos ?? [];
    } catch {
      repos = [];
    }
    const before = JSON.stringify(repos);
    for (const source of sources) {
      if (!source || source.enabled === false || typeof source.url !== "string") continue;
      const org = githubOrg(source.url);
      if (!org) continue;
      const discovered = await this.discoverGithubOrg(org);
      for (const repo of discovered) {
        if (repos.some((existing) => existing.name === repo.name || existing.url === repo.url)) continue;
        repos.push(repo);
      }
    }
    if (JSON.stringify(repos) !== before) await this.saveRepos(repos);
  }

  private async discoverGithubOrg(org: string): Promise<RepoConfig[]> {
    const headers = { Accept: "application/vnd.github+json", "User-Agent": "Cosmos-Atlas" };
    const urls = [
      `https://api.github.com/orgs/${org}/repos?per_page=100&type=public`,
      `https://api.github.com/users/${org}/repos?per_page=100&type=public`,
    ];
    let payload: GithubRepo[] | null = null;
    for (const url of urls) {
      try {
        const response = await kernel.http("GET", url, headers);
        if (response.status < 200 || response.status >= 300) continue;
        const parsed = JSON.parse(response.body) as GithubRepo[];
        if (Array.isArray(parsed)) {
          payload = parsed;
          break;
        }
      } catch {
        // try next endpoint
      }
    }
    if (!payload) return [];

    const output: RepoConfig[] = [];
    for (const repo of payload) {
      if (repo.archived || repo.fork || repo.private) continue;
      const topics = Array.isArray(repo.topics) ? repo.topics.map(String) : [];
      if (topics.length === 0) continue; // no topics => not an app/lib/tool
      const kind = kindFromTopics(topics);
      if (!kind) continue; // topics present but no Atlas kind => not an app/lib/tool
      const name = repo.name.toLowerCase();
      if (!REPO_PATTERN.test(name)) continue;
      const url = repo.clone_url || repo.html_url;
      if (!url) continue;
      output.push({
        name,
        url,
        branch: repo.default_branch || "main",
        path: `/var/atlas/repos/${name}`,
        enabled: true,
        seed: false,
        kind,
      });
    }
    return output;
  }

  /** Does a repo already advertise a manifest we can read? */
  private async hasManifest(repo: RepoConfig): Promise<boolean> {
    if (await kernel.exists(`${repo.path}/atlas-index.json`)) return true;
    return kernel.exists(`${repo.path}/atlas-package.json`);
  }

  private normalizeEntry(repo: RepoConfig, raw: PackageEntry): PackageEntry {
    if (!raw || typeof raw.id !== "string" || !ID_PATTERN.test(raw.id)) {
      throw new AtlasError(`${repo.name}: invalid package id ${String(raw?.id)}`);
    }
    if (typeof raw.version !== "string" || !parseVersion(raw.version)) {
      throw new AtlasError(`${repo.name}/${raw.id}: invalid version ${String(raw.version)}`);
    }
    if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256)) {
      throw new AtlasError(`${repo.name}/${raw.id}@${raw.version}: invalid sha256`);
    }
    if (typeof raw.artifact !== "string" || raw.artifact.startsWith("/") || raw.artifact.includes("..")) {
      throw new AtlasError(`${repo.name}/${raw.id}@${raw.version}: unsafe artifact path`);
    }
    if (typeof raw.entry !== "string" || raw.entry.startsWith("/") || raw.entry.includes("..")) {
      throw new AtlasError(`${repo.name}/${raw.id}@${raw.version}: unsafe entry path`);
    }
    const depends: Record<string, string> = {};
    for (const [id, range] of Object.entries(raw.depends ?? {})) {
      if (!ID_PATTERN.test(id)) {
        throw new AtlasError(`${repo.name}/${raw.id}@${raw.version}: bad dependency id ${id}`);
      }
      depends[id] = String(range || "*");
    }
    return {
      id: raw.id,
      name: String(raw.name ?? raw.id),
      version: raw.version,
      kind: String(raw.kind ?? "app"),
      summary: String(raw.summary ?? ""),
      description: String(raw.description ?? ""),
      author: String(raw.author ?? "Unknown"),
      license: String(raw.license ?? "NOASSERTION"),
      tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
      depends,
      conflicts: Array.isArray(raw.conflicts) ? raw.conflicts.map(String) : [],
      provides: Array.isArray(raw.provides) ? raw.provides.map(String) : [],
      entry: raw.entry,
      permissions: Array.isArray(raw.permissions) ? raw.permissions.map(String) : [],
      published: raw.published ? String(raw.published) : null,
      changelog: raw.changelog ? String(raw.changelog) : null,
      artifact: raw.artifact,
      sha256: raw.sha256,
      size: Number(raw.size ?? 0),
    };
  }

  async sync(only?: string): Promise<string[]> {
    await this.ensureBootstrap();
    const repos = await this.repos();
    const targets = only ? repos.filter((repo) => repo.name === only) : repos.filter((repo) => repo.enabled);
    if (targets.length === 0) throw new AtlasError(only ? `no such repo: ${only}` : "no enabled repos");
    const lines: string[] = [];
    for (const repo of targets) {
      const line = await this.syncRepo(repo);
      lines.push(line);
    }
    this.cache = null;
    await this.index(true);
    return lines;
  }

  private async syncRepo(repo: RepoConfig): Promise<string> {
    if (repo.seed || repo.url === "seed") {
      const report = await kernel.atlasSeed();
      const head = await kernel.gitHead(repo.path).catch(() => null);
      return `seed ${repo.name}: ${report.message}${head ? ` · ${head.short}` : ""}`;
    }
    const head: RepoHead = await kernel.gitSync(repo.path, repo.url, repo.branch);
    return `${repo.name}: ${head.branch}@${head.short}`;
  }

  async repoHead(repo: RepoConfig): Promise<RepoHead | null> {
    try {
      return await kernel.gitHead(repo.path);
    } catch {
      return null;
    }
  }

  // ----------------------------------------------------------------- database

  async installed(): Promise<InstalledDb> {
    await this.ensureBootstrap();
    const raw = JSON.parse(await kernel.read(DB_FILE)) as Partial<InstalledDb>;
    return {
      schema: 1,
      updatedAt: String(raw.updatedAt ?? ""),
      packages: raw.packages && typeof raw.packages === "object" ? raw.packages : {},
    };
  }

  private async saveInstalled(db: InstalledDb): Promise<void> {
    db.updatedAt = new Date().toISOString();
    await kernel.writeAtomic(DB_FILE, JSON.stringify(db, null, 2) + "\n");
  }

  async history(limit = 20): Promise<HistoryEntry[]> {
    await this.ensureBootstrap();
    const raw = JSON.parse(await kernel.read(HISTORY_FILE)) as { entries?: HistoryEntry[] };
    return Array.isArray(raw.entries) ? raw.entries.slice(0, limit) : [];
  }

  private async record(entry: HistoryEntry): Promise<void> {
    const entries = await this.history(500);
    entries.unshift(entry);
    await kernel.writeAtomic(
      HISTORY_FILE,
      JSON.stringify({ schema: 1, entries: entries.slice(0, 500) }, null, 2) + "\n",
    );
  }

  // ------------------------------------------------------------------- lock

  async lockInfo(): Promise<{ held: boolean; op?: string; at?: string; stale?: boolean }> {
    try {
      const stat = await kernel.stat(LOCK_FILE);
      const raw = JSON.parse(await kernel.read(LOCK_FILE)) as { op?: string; at?: string };
      const at = raw.at ?? (stat.modified ? new Date(stat.modified).toISOString() : undefined);
      const stale = Boolean(stat.modified && Date.now() - stat.modified > STALE_LOCK_MS);
      return { held: true, op: raw.op, at, stale };
    } catch {
      return { held: false };
    }
  }

  async breakLock(): Promise<void> {
    try {
      await kernel.remove(LOCK_FILE, false);
    } catch {
      // already clear
    }
  }

  private async acquire(op: string): Promise<void> {
    const info = await this.lockInfo();
    if (info.held) {
      if (info.stale) {
        await this.breakLock();
        this.emit(`stale lock from ${info.at ?? "unknown time"} cleared`, "warn");
      } else {
        throw new AtlasError(
          `atlas is locked by "${info.op ?? "unknown"}" since ${info.at ?? "unknown"}; ` +
            "wait or run `atlas lock --break`",
        );
      }
    }
    await kernel.writeAtomic(LOCK_FILE, JSON.stringify({ op, at: new Date().toISOString() }) + "\n");
    this.lockHeld = true;
  }

  private async release(): Promise<void> {
    if (!this.lockHeld) return;
    this.lockHeld = false;
    try {
      await kernel.remove(LOCK_FILE, false);
    } catch {
      // best effort
    }
  }

  // --------------------------------------------------------------- resolution

  async resolve(inputRequests: Array<{ id: string; range: string }>, packages?: RepoPackage[]): Promise<Resolution> {
    const index = packages ?? (await this.index());
    const byId = new Map<string, RepoPackage[]>();
    for (const pkg of index) {
      const list = byId.get(pkg.id) ?? [];
      list.push(pkg);
      byId.set(pkg.id, list);
    }
    for (const list of byId.values()) {
      list.sort((a, b) => compareVersions(b.version, a.version));
    }
    const requests = canonicalRequests(inputRequests, index);

    let previousKey = "";
    let selected = new Map<string, RepoPackage>();
    for (let pass = 0; pass < 64; pass += 1) {
      const constraints = new Map<string, { ranges: Array<{ range: string; source: string }> }>();
      const add = (id: string, range: string, source: string): void => {
        const bucket = constraints.get(id) ?? { ranges: [] };
        bucket.ranges.push({ range, source });
        constraints.set(id, bucket);
      };
      for (const request of requests) add(request.id, request.range, "request");

      const queue = [...new Set(requests.map((request) => request.id))].sort();
      const passSelected = new Map<string, RepoPackage>();
      let guard = 0;
      while (queue.length > 0) {
        if (guard++ > 4096) throw new AtlasError("dependency resolution did not converge");
        const id = queue.shift()!;
        const bucket = constraints.get(id);
        if (!bucket) continue;
        const candidates = byId.get(id) ?? [];
        if (candidates.length === 0) {
          throw new AtlasError(
            `missing package ${id} (required by ${bucket.ranges.map((r) => r.source).join(", ")})`,
          );
        }
        const chosen = candidates.find((candidate) =>
          bucket.ranges.every((constraint) => satisfies(candidate.version, constraint.range)),
        );
        if (!chosen) {
          const wanted = bucket.ranges
            .map((constraint) => `${constraint.range} (${constraint.source})`)
            .join(", ");
          throw new AtlasError(
            `no version of ${id} satisfies ${wanted}; available: ${candidates
              .slice(0, 6)
              .map((candidate) => candidate.version)
              .join(", ")}`,
          );
        }
        if (passSelected.get(id)?.version === chosen.version) continue;
        passSelected.set(id, chosen);
        for (const [dependency, range] of Object.entries(chosen.depends)) {
          add(dependency, range, `${id}@${chosen.version}`);
          if (passSelected.has(dependency)) passSelected.delete(dependency);
          if (!queue.includes(dependency)) queue.push(dependency);
        }
      }

      const key = [...passSelected.entries()]
        .map(([id, pkg]) => `${id}@${pkg.version}`)
        .sort()
        .join(",");
      selected = passSelected;
      if (key === previousKey) break;
      previousKey = key;
    }

    for (const [id, pkg] of selected) {
      for (const conflict of pkg.conflicts) {
        const targetId = conflict.split("@")[0]!;
        if (targetId !== id && selected.has(targetId)) {
          throw new AtlasError(`${id}@${pkg.version} conflicts with installed selection ${targetId}`);
        }
      }
    }

    const order: RepoPackage[] = [];
    const visiting = new Set<string>();
    const done = new Set<string>();
    const visit = (id: string): void => {
      if (done.has(id)) return;
      if (visiting.has(id)) throw new AtlasError(`dependency cycle at ${id}`);
      visiting.add(id);
      const pkg = selected.get(id);
      if (pkg) {
        for (const dependency of Object.keys(pkg.depends)) {
          if (selected.has(dependency)) visit(dependency);
        }
      }
      visiting.delete(id);
      done.add(id);
      if (pkg) order.push(pkg);
    };
    for (const id of [...selected.keys()].sort()) visit(id);

    return { selected, order };
  }

  // ------------------------------------------------------------------ install

  /** Resolve and classify an install without committing (apt-style preview). */
  async plan(specs: string[], options: { offline?: boolean } = {}): Promise<InstallPlan> {
    if (specs.length === 0) throw new AtlasError("nothing to install");
    await this.ensureBootstrap();
    if (!options.offline) {
      try {
        await this.sync();
      } catch (error) {
        this.emit(`sync skipped: ${error instanceof Error ? error.message : String(error)}`, "warn");
      }
    }
    const requests = specs.map((spec) => parseRequest(spec));
    const index = await this.index();
    const requestedIds = new Set(canonicalRequests(requests, index).map((request) => request.id));
    const resolution = await this.resolve(requests, index);
    const installed = await this.installed();

    const install: RepoPackage[] = [];
    const upgrade: RepoPackage[] = [];
    const skipped: string[] = [];
    let downloadBytes = 0;
    let diskBytes = 0;
    for (const pkg of resolution.order) {
      const current = installed.packages[pkg.id];
      if (!current) {
        install.push(pkg);
        downloadBytes += pkg.size;
        diskBytes += pkg.size;
      } else if (current.version !== pkg.version) {
        upgrade.push(pkg);
        downloadBytes += pkg.size;
        diskBytes += pkg.size - current.size;
      } else {
        skipped.push(`${pkg.id}@${pkg.version} already installed`);
      }
    }
    return {
      install,
      upgrade,
      skipped,
      dependencies: [...install, ...upgrade].filter((pkg) => !requestedIds.has(pkg.id)),
      downloadBytes,
      diskBytes,
    };
  }

  async install(specs: string[], options: { offline?: boolean; force?: boolean; skipSync?: boolean } = {}): Promise<InstallResult> {
    if (specs.length === 0) throw new AtlasError("nothing to install");
    await this.ensureBootstrap();
    if (!options.offline && !options.skipSync) {
      try {
        await this.sync();
      } catch (error) {
        this.emit(`sync skipped: ${error instanceof Error ? error.message : String(error)}`, "warn");
      }
    }
    const requests = specs.map((spec) => parseRequest(spec));
    const resolution = await this.resolve(requests);
    const installed = await this.installed();
    const plan = resolution.order.filter((pkg) => installed.packages[pkg.id]?.version !== pkg.version);
    if (plan.length === 0) {
      return {
        installed: [],
        skipped: resolution.order.map((pkg) => `${pkg.id}@${pkg.version} already installed`),
      };
    }

    await this.acquire(`install ${specs.join(" ")}`);
    const result: InstallResult = { installed: [], skipped: [] };
    try {
      for (const pkg of plan) {
        await this.installOne(pkg);
        const previous = installed.packages[pkg.id]?.version ?? null;
        installed.packages[pkg.id] = {
          id: pkg.id,
          name: pkg.name,
          version: pkg.version,
          kind: pkg.kind,
          repo: pkg.repo,
          artifact: pkg.artifact,
          sha256: pkg.sha256,
          installedAt: new Date().toISOString(),
          size: pkg.size,
          files: 0,
          dependencies: pkg.depends,
          entry: pkg.entry,
        };
        await this.saveInstalled(installed);
        await this.record({
          at: new Date().toISOString(),
          action: "install",
          id: pkg.id,
          version: pkg.version,
          previous,
          status: "ok",
          detail: `${pkg.repo}/${pkg.artifact}`,
        });
        result.installed.push({ id: pkg.id, version: pkg.version });
      }
      return result;
    } catch (error) {
      await this.record({
        at: new Date().toISOString(),
        action: "install",
        id: null,
        version: null,
        previous: null,
        status: "error",
        detail: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      await this.release();
    }
  }

  private async installOne(pkg: RepoPackage): Promise<void> {
    const repos = await this.repos();
    const repo = repos.find((item) => item.name === pkg.repo);
    if (!repo) throw new AtlasError(`repo ${pkg.repo} disappeared`);

    const artifact = join(repo.path, pkg.artifact);
    if (!artifact.startsWith(`${repo.path}/`)) {
      throw new AtlasError(`${pkg.id}: artifact escapes repo ${pkg.repo}`);
    }
    this.emit(`verify  ${pkg.id}@${pkg.version}  ${pkg.sha256.slice(0, 12)}`, "dim");
    let actual: string;
    try {
      actual = await kernel.hash(artifact);
    } catch {
      throw new AtlasError(`${pkg.id}: artifact missing at ${artifact} — run \`atlas sync ${pkg.repo}\``);
    }
    if (actual !== pkg.sha256) {
      throw new AtlasError(`${pkg.id}: sha256 mismatch (expected ${pkg.sha256}, got ${actual})`);
    }

    const cachePath = `${CACHE_DIR}/${pkg.id}-${pkg.version}.atlas`;
    try {
      const cached = await kernel.hash(cachePath);
      if (cached !== pkg.sha256) await kernel.copy(artifact, cachePath);
    } catch {
      await kernel.copy(artifact, cachePath);
    }

    const dest = `${APPS_DIR}/${pkg.id}/${pkg.version}`;
    try {
      await kernel.stat(dest);
      await kernel.remove(dest, true);
    } catch {
      // fresh install
    }
    const report = await kernel.archiveExtract(artifact, dest);
    const manifestPath = `${dest}/app.json`;
    let manifest: Record<string, unknown>;
    try {
      manifest = JSON.parse(await kernel.read(manifestPath)) as Record<string, unknown>;
    } catch {
      await kernel.remove(dest, true).catch(() => {});
      throw new AtlasError(`${pkg.id}: bundle has no readable app.json`);
    }
    if (manifest.id !== pkg.id || manifest.version !== pkg.version) {
      await kernel.remove(dest, true).catch(() => {});
      throw new AtlasError(
        `${pkg.id}: bundle manifest says ${String(manifest.id)}@${String(manifest.version)}`,
      );
    }
    if (!(await kernel.exists(`${dest}/${pkg.entry}`))) {
      await kernel.remove(dest, true).catch(() => {});
      throw new AtlasError(`${pkg.id}: entry ${pkg.entry} missing from bundle`);
    }
    const metadata = {
      id: pkg.id,
      name: pkg.name,
      version: pkg.version,
      kind: pkg.kind,
      entry: pkg.entry,
      sha256: pkg.sha256,
      repo: pkg.repo,
      installedAt: new Date().toISOString(),
      files: report.files,
      size: report.bytes,
      permissions: pkg.permissions,
      dependencies: pkg.depends,
    };
    await kernel.writeAtomic(`${APPS_DIR}/${pkg.id}/${pkg.version}/.atlas.json`, JSON.stringify(metadata, null, 2) + "\n");
    await kernel.writeAtomic(`${APPS_DIR}/${pkg.id}/current`, `${pkg.version}\n`);
    this.emit(
      `install ${pkg.id}@${pkg.version}  ${report.files} files · ${formatBytes(report.bytes)}`,
      "ok",
    );
  }

  // -------------------------------------------------------------------- remove

  async remove(ids: string[], options: { force?: boolean } = {}): Promise<string[]> {
    if (ids.length === 0) throw new AtlasError("nothing to remove");
    await this.ensureBootstrap();
    const db = await this.installed();
    const removing = new Set(ids);
    for (const id of ids) {
      if (!db.packages[id]) throw new AtlasError(`${id} is not installed`);
    }
    if (!options.force) {
      const dependents: string[] = [];
      for (const pkg of Object.values(db.packages)) {
        if (removing.has(pkg.id)) continue;
        if (Object.keys(pkg.dependencies).some((dependency) => removing.has(dependency))) {
          dependents.push(`${pkg.id}@${pkg.version}`);
        }
      }
      if (dependents.length > 0) {
        throw new AtlasError(
          `refusing to break dependencies: ${dependents.join(", ")} (use --force to override)`,
        );
      }
    }

    await this.acquire(`remove ${ids.join(" ")}`);
    const removed: string[] = [];
    try {
      for (const id of ids) {
        const pkg = db.packages[id]!;
        try {
          await kernel.remove(`${APPS_DIR}/${id}`, true);
        } catch (error) {
          if (!String(error).includes("not found")) throw error;
        }
        delete db.packages[id];
        await this.saveInstalled(db);
        await this.record({
          at: new Date().toISOString(),
          action: "remove",
          id,
          version: pkg.version,
          previous: pkg.version,
          status: "ok",
          detail: options.force ? "forced" : "",
        });
        removed.push(`${id}@${pkg.version}`);
      }
      return removed;
    } finally {
      await this.release();
    }
  }

  // -------------------------------------------------------------------- update

  async update(ids: string[] = [], options: { offline?: boolean } = {}): Promise<InstallResult> {
    await this.ensureBootstrap();
    if (!options.offline) {
      try {
        await this.sync();
      } catch (error) {
        this.emit(`sync skipped: ${error instanceof Error ? error.message : String(error)}`, "warn");
      }
    }
    const db = await this.installed();
    const targets = ids.length > 0 ? ids : Object.keys(db.packages);
    for (const id of targets) {
      if (!db.packages[id]) throw new AtlasError(`${id} is not installed`);
    }
    const index = await this.index();
    const requests: Array<{ id: string; range: string }> = [];
    for (const id of targets) {
      const current = db.packages[id]!;
      const dependents = Object.values(db.packages).filter(
        (pkg) => pkg.id !== id && Object.prototype.hasOwnProperty.call(pkg.dependencies, id),
      );
      const ranges = dependents.map((pkg) => pkg.dependencies[id]!);
      const candidates = index
        .filter((pkg) => pkg.id === id && ranges.every((range) => satisfies(pkg.version, range)))
        .sort((a, b) => compareVersions(b.version, a.version));
      const next = candidates[0];
      if (!next || !isNewer(next.version, current.version)) continue;
      requests.push({ id, range: `=${next.version}` });
    }
    if (requests.length === 0) return { installed: [], skipped: ["everything is up to date"] };
    const spec = requests.map((request) => `${request.id}@${request.range}`).join(" ");
    this.emit(`update  ${requests.length} package(s)`, "dim");
    const result = await this.install(
      requests.map((request) => `${request.id}@${request.range}`),
      { offline: true },
    );
    void spec;
    return result;
  }

  // -------------------------------------------------------------------- verify

  async verify(ids: string[] = []): Promise<VerifyFinding[]> {
    const db = await this.installed();
    const repos = await this.repos();
    const targets = ids.length > 0 ? ids : Object.keys(db.packages);
    const findings: VerifyFinding[] = [];
    for (const id of targets) {
      const pkg = db.packages[id];
      if (!pkg) {
        findings.push({ id, level: "error", message: "not installed" });
        continue;
      }
      const dest = `${APPS_DIR}/${id}/${pkg.version}`;
      if (!(await kernel.exists(dest))) {
        findings.push({ id, level: "error", message: `missing files at ${dest}` });
        continue;
      }
      if (!(await kernel.exists(`${dest}/app.json`))) {
        findings.push({ id, level: "error", message: "app.json missing" });
        continue;
      }
      if (!(await kernel.exists(`${dest}/${pkg.entry}`))) {
        findings.push({ id, level: "error", message: `entry ${pkg.entry} missing` });
      }
      const repo = repos.find((item) => item.name === pkg.repo);
      const artifact = repo ? join(repo.path, pkg.artifact) : null;
      let checked = false;
      for (const path of [`${CACHE_DIR}/${pkg.id}-${pkg.version}.atlas`, artifact]) {
        if (!path) continue;
        try {
          const hash = await kernel.hash(path);
          checked = true;
          if (hash !== pkg.sha256) {
            findings.push({ id, level: "error", message: `artifact hash mismatch at ${path}` });
          }
          break;
        } catch {
          continue;
        }
      }
      if (!checked) findings.push({ id, level: "warn", message: "no artifact available to hash" });
      if (findings.every((finding) => finding.id !== id)) {
        findings.push({ id, level: "ok", message: `${pkg.version} intact` });
      }
    }
    if (findings.length === 0) findings.push({ id: "*", level: "ok", message: "no packages installed" });
    return findings;
  }

  // -------------------------------------------------------------------- cache

  async cleanCache(): Promise<CacheCleanResult> {
    const db = await this.installed();
    const keep = new Set(
      Object.values(db.packages).map((pkg) => `${pkg.id}-${pkg.version}.atlas`),
    );
    let removed = 0;
    let bytes = 0;
    let entries: FsEntry[] = [];
    try {
      entries = await kernel.list(CACHE_DIR);
    } catch {
      entries = [];
    }
    for (const entry of entries) {
      if (entry.kind !== "file" || keep.has(entry.name)) continue;
      try {
        await kernel.remove(entry.path, false);
        removed += 1;
        bytes += entry.size;
      } catch {
        // ignore races
      }
    }
    try {
      const temp = await kernel.list("/var/atlas/tmp");
      for (const entry of temp) {
        await kernel.remove(entry.path, true).catch(() => {});
      }
    } catch {
      // no tmp
    }
    return { removed, bytes };
  }

  async cacheEntries(): Promise<FsEntry[]> {
    try {
      return await kernel.list(CACHE_DIR);
    } catch {
      return [];
    }
  }

  // ------------------------------------------------------------------ doctor

  async doctor(): Promise<Array<{ check: string; level: "ok" | "warn" | "error"; detail: string }>> {
    const output: Array<{ check: string; level: "ok" | "warn" | "error"; detail: string }> = [];
    let status: KernelStatus | null = null;
    try {
      status = await kernel.status();
      output.push({
        check: "kernel",
        level: "ok",
        detail: `${status.version} · ${status.drivers.filter((driver) => driver.state === "ready").length}/${status.drivers.length} drivers ready`,
      });
    } catch (error) {
      output.push({ check: "kernel", level: "error", detail: String(error) });
    }
    output.push({
      check: "git",
      level: status?.gitAvailable ? "ok" : "warn",
      detail: status?.gitAvailable ? "available for remote registries" : "host has no git binary",
    });
    const repos = await this.repos().catch(() => []);
    if (repos.length === 0) {
      output.push({ check: "repos", level: "error", detail: "no repos configured" });
    }
    for (const repo of repos) {
      const head = await this.repoHead(repo);
      output.push({
        check: `repo:${repo.name}`,
        level: head || repo.seed ? "ok" : "warn",
        detail: head ? `${head.branch}@${head.short}` : repo.seed ? "seed files (no git)" : "not synced",
      });
    }
    try {
      const index = await this.index();
      const packages = new Set(index.map((pkg) => pkg.id)).size;
      output.push({
        check: "index",
        level: "ok",
        detail: `${packages} packages · ${index.length} versions`,
      });
    } catch (error) {
      output.push({ check: "index", level: "error", detail: String(error) });
    }
    const db = await this.installed();
    output.push({
      check: "database",
      level: "ok",
      detail: `${Object.keys(db.packages).length} installed`,
    });
    const lock = await this.lockInfo();
    output.push({
      check: "lock",
      level: lock.held ? (lock.stale ? "warn" : "error") : "ok",
      detail: lock.held ? `${lock.op ?? "held"} since ${lock.at ?? "?"}` : "free",
    });
    return output;
  }

  // -------------------------------------------------------------------- query

  async search(query: string): Promise<RepoPackage[]> {
    const index = await this.index();
    const needle = query.trim().toLowerCase();
    const latest = latestByPackage(index);
    if (!needle) return latest;
    return latest.filter((pkg) =>
      [pkg.id, pkg.name, pkg.summary, pkg.description, pkg.tags.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }

  async info(id: string): Promise<{ versions: RepoPackage[]; installed: InstalledPackage | null }> {
    const index = await this.index();
    const versions = index
      .filter((pkg) => pkg.id === id)
      .sort((a, b) => compareVersions(b.version, a.version));
    if (versions.length === 0) throw new AtlasError(`no package ${id} in the index`);
    const db = await this.installed();
    return { versions, installed: db.packages[id] ?? null };
  }

  async upgradable(): Promise<Array<{ installed: InstalledPackage; next: RepoPackage }>> {
    const db = await this.installed();
    const index = await this.index();
    const output: Array<{ installed: InstalledPackage; next: RepoPackage }> = [];
    for (const pkg of Object.values(db.packages)) {
      const candidates = index
        .filter((candidate) => candidate.id === pkg.id && isNewer(candidate.version, pkg.version))
        .sort((a, b) => compareVersions(b.version, a.version));
      if (candidates[0]) output.push({ installed: pkg, next: candidates[0] });
    }
    return output;
  }
}

export function latestByPackage(index: RepoPackage[]): RepoPackage[] {
  const latest = new Map<string, RepoPackage>();
  for (const pkg of index) {
    const current = latest.get(pkg.id);
    if (!current || compareVersions(pkg.version, current.version) > 0) latest.set(pkg.id, pkg);
  }
  return [...latest.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function parseRequest(spec: string): { id: string; range: string } {
  const at = spec.lastIndexOf("@");
  if (at > 0) {
    const id = spec.slice(0, at);
    const range = spec.slice(at + 1);
    return { id, range: range || "*" };
  }
  return { id: spec, range: "*" };
}

interface GithubRepo {
  name: string;
  html_url?: string;
  clone_url?: string;
  default_branch?: string;
  archived?: boolean;
  fork?: boolean;
  private?: boolean;
  topics?: string[];
}

const APP_TOPICS = new Set(["app", "apps", "atlas-app", "atlas-apps", "cosmos-app"]);
const LIB_TOPICS = new Set(["lib", "library", "atlas-lib", "atlas-library", "cosmos-lib"]);
const TOOL_TOPICS = new Set(["tool", "tools", "cli", "atlas-tool", "atlas-tools", "cosmos-tool"]);
const SHELL_TOPICS = new Set(["shell", "atlas-shell", "cosmos-shell", "zsh", "bash", "fish", "nushell"]);

function kindFromTopics(topics: string[]): string | null {
  const normalized = topics.map((topic) => topic.trim().toLowerCase()).filter(Boolean);
  if (normalized.length === 0) return null;
  if (normalized.some((topic) => APP_TOPICS.has(topic))) return "app";
  if (normalized.some((topic) => LIB_TOPICS.has(topic))) return "lib";
  if (normalized.some((topic) => TOOL_TOPICS.has(topic))) return "tool";
  if (normalized.some((topic) => SHELL_TOPICS.has(topic))) return "shell";
  return null;
}

function githubOrg(url: string): string | null {
  let match: RegExpMatchArray | null;
  // https://github.com/<org>  (no repo path)
  match = url.trim().match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/?$/);
  if (match) return match[1]!;
  return null;
}

function canonicalRequests(
  requests: Array<{ id: string; range: string }>,
  index: RepoPackage[],
): Array<{ id: string; range: string }> {
  return requests.map((request) => ({ ...request, id: matchPackageId(index, request.id) }));
}

/** exact id > case-insensitive name > unique suffix > provided name. */
function matchPackageId(index: RepoPackage[], name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return name;
  const lower = trimmed.toLowerCase();

  const exact = index.filter((pkg) => pkg.id.toLowerCase() === lower);
  if (exact.length > 0) return latestId(exact);

  const byName = index.filter((pkg) => pkg.name.toLowerCase() === lower);
  if (byName.length > 0) return latestId(byName);

  const suffix = index.filter(
    (pkg) =>
      pkg.id.toLowerCase().endsWith(`.${lower}`) ||
      pkg.id.toLowerCase().endsWith(`-${lower}`) ||
      pkg.id.toLowerCase() === lower,
  );
  if (suffix.length > 0) {
    const uniqueIds = [...new Set(suffix.map((pkg) => pkg.id.toLowerCase()))];
    if (uniqueIds.length === 1) return latestId(suffix);
  }

  const provided = index.filter((pkg) => pkg.provides.some((value) => value.toLowerCase() === lower));
  if (provided.length > 0) return latestId(provided);

  return name; // leave as-is; resolver will report `missing package`
}

function latestId(pkgs: RepoPackage[]): string {
  const sorted = [...pkgs].sort((a, b) => compareVersions(b.version, a.version));
  return sorted[0]!.id;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

export function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** exponent).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

export function repoOf(path: string): string {
  const parts = normalize(path).split("/");
  return parts.length >= 2 ? (parts[parts.length - 1] ?? "") : basename(dirname(path));
}

export function logLine(event: LogEvent): string {
  return `${event.level} ${event.source}: ${event.message}`;
}
