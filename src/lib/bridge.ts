import { invoke } from "@tauri-apps/api/core";
import type {
  AppInfo,
  ArchiveEntry,
  CommandReport,
  CreateReport,
  DownloadReport,
  ExtractionReport,
  FsDu,
  FsEntry,
  FsStat,
  FsWalkEntry,
  HttpResponse,
  KernelStatus,
  NetInterface,
  RepoHead,
  SeedReport,
  SysSnapshot,
  WatchReport,
} from "./types";

export class BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeError";
  }
}

export function bridgeAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function requireBridge(): void {
  if (!bridgeAvailable()) {
    throw new BridgeError(
      "kernel bridge unavailable — this UI is running outside Tauri. Launch with `npm run tauri dev`.",
    );
  }
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  requireBridge();
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    const message =
      typeof error === "string"
        ? error
        : error instanceof Error
          ? error.message
          : JSON.stringify(error);
    throw new BridgeError(message);
  }
}

export const kernel = {
  appInfo: () => call<AppInfo>("app_info"),
  status: () => call<KernelStatus>("kernel_status"),

  list: (path: string) => call<FsEntry[]>("fs_list", { path }),
  stat: (path: string) => call<FsStat>("fs_stat", { path }),
  exists: (path: string) => call<boolean>("fs_exists", { path }),
  read: (path: string) => call<string>("fs_read", { path }),
  write: (path: string, content: string) => call<number>("fs_write", { path, content }),
  writeAtomic: (path: string, content: string) =>
    call<number>("fs_write_atomic", { path, content }),
  mkdir: (path: string) => call<void>("fs_mkdir", { path }),
  remove: (path: string, recursive: boolean) => call<void>("fs_remove", { path, recursive }),
  rename: (from: string, to: string) => call<void>("fs_rename", { from, to }),
  copy: (from: string, to: string) => call<void>("fs_copy", { from, to }),
  walk: (path: string, maxDepth = 16) => call<FsWalkEntry[]>("fs_walk", { path, maxDepth }),
  link: (target: string, link: string) => call<void>("fs_link", { target, link }),
  chmod: (path: string, mode: number) => call<void>("fs_chmod", { path, mode }),
  du: (path: string) => call<FsDu>("fs_du", { path }),
  hash: (path: string) => call<string>("fs_hash", { path }),

  snapshot: () => call<SysSnapshot>("sys_snapshot"),
  probeInterval: () => call<number>("sys_probe_interval"),

  interfaces: () => call<NetInterface[]>("net_interfaces"),
  publicIp: () => call<string>("net_public_ip"),
  http: (method: string, url: string, headers?: Record<string, string>, body?: string) =>
    call<HttpResponse>("net_http", { method, url, headers: headers ?? {}, body }),
  download: (url: string, dest: string) => call<DownloadReport>("net_download", { url, dest }),
  ping: (host: string, count = 4) => call<CommandReport>("net_ping", { host, count }),
  trace: (host: string) => call<CommandReport>("net_trace", { host }),
  ports: () => call<CommandReport>("net_ports"),
  wifiScan: () => call<CommandReport>("net_wifi_scan"),
  wifiJoin: (ssid: string, password?: string) =>
    call<CommandReport>("net_wifi_join", { ssid, password }),

  archivePeek: (path: string) => call<ArchiveEntry[]>("archive_peek", { path }),
  archiveExtract: (archive: string, dest: string) =>
    call<ExtractionReport>("archive_extract", { archive, dest }),
  archiveCreate: (archive: string, cwd: string, sources: string[]) =>
    call<CreateReport>("archive_create", { archive, cwd, sources }),
  archiveCreateAtlas: (archive: string, source: string) =>
    call<CreateReport>("archive_create_atlas", { archive, source }),

  gitSync: (dest: string, url: string, branch: string) =>
    call<RepoHead>("git_sync", { dest, url, branch }),
  gitHead: (dest: string) => call<RepoHead | null>("git_head", { dest }),
  atlasSeed: () => call<SeedReport>("atlas_seed"),

  watchStart: (paths: string[]) => call<WatchReport>("watch_start", { paths }),
  watchStop: () => call<WatchReport>("watch_stop"),
};
