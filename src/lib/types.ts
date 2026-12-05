/** Wire types mirrored from `cosmos_kernel::uapi`. */

export type FsKind = "file" | "dir" | "link" | "other";

export interface FsEntry {
  name: string;
  path: string;
  kind: FsKind;
  size: number;
  modified: number | null;
  mode: number;
  linkTarget: string | null;
}

export interface FsStat {
  path: string;
  kind: FsKind;
  size: number;
  mode: number;
  modified: number | null;
  created: number | null;
  accessed: number | null;
  readonly: boolean;
  linkTarget: string | null;
}

export interface FsWalkEntry {
  path: string;
  name: string;
  kind: FsKind;
  size: number;
  depth: number;
}

export interface FsDu {
  path: string;
  bytes: number;
  files: number;
  dirs: number;
}

export interface CpuCore {
  id: number;
  name: string;
  usage: number;
  frequencyMhz: number;
}

export interface CpuInfo {
  brand: string;
  count: number;
  physical: number;
  usage: number;
  frequencyMhz: number;
  cores: CpuCore[];
}

export interface MemoryInfo {
  total: number;
  used: number;
  free: number;
  available: number;
  percent: number;
}

export interface DiskInfo {
  name: string;
  mount: string;
  fileSystem: string;
  total: number;
  available: number;
  used: number;
  percent: number;
  removable: boolean;
  kind: string;
}

export interface ComponentInfo {
  label: string;
  temperature: number | null;
  max: number | null;
  critical: number | null;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpu: number;
  memory: number;
  status: string;
  runTime: number;
}

export interface NetInterface {
  name: string;
  mac: string | null;
  ipv4: string[];
  ipv6: string[];
  rxBytes: number;
  txBytes: number;
  state: string;
}

export interface SysSnapshot {
  hostname: string;
  os: string;
  osVersion: string;
  kernel: string;
  arch: string;
  uptimeSecs: number;
  bootTime: number;
  cpu: CpuInfo;
  memory: MemoryInfo;
  swap: MemoryInfo;
  disks: DiskInfo[];
  components: ComponentInfo[];
  processes: ProcessInfo[];
  processCount: number;
  load: [number, number, number];
  network: NetInterface[];
}

export interface DriverStatus {
  name: string;
  state: string;
  detail: string;
}

export interface KernelStatus {
  version: string;
  startedAt: number;
  uptimeSecs: number;
  gitAvailable: boolean;
  drivers: DriverStatus[];
  watchedPaths: string[];
}

export interface AppInfo {
  appVersion: string;
  kernelVersion: string;
  platform: string;
  arch: string;
}

export interface ArchiveEntry {
  name: string;
  size: number;
  isDir: boolean;
}

export interface ExtractionReport {
  dest: string;
  files: number;
  bytes: number;
}

export interface CreateReport {
  archive: string;
  files: number;
  bytes: number;
  size: number;
}

export interface DownloadReport {
  id: string;
  url: string;
  path: string;
  bytes: number;
  sha256: string;
}

export interface HttpResponse {
  status: number;
  reason: string;
  url: string;
  headers: Record<string, string>;
  body: string;
  truncated: boolean;
}

export interface CommandReport {
  program: string;
  args: string[];
  code: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface RepoHead {
  commit: string;
  short: string;
  branch: string;
  path: string;
}

export interface SeedReport {
  seeded: boolean;
  files: number;
  digest: string;
  git: boolean;
  commit: string | null;
  message: string;
}

export interface WatchReport {
  active: boolean;
  paths: string[];
}

export interface LogEvent {
  level: "debug" | "info" | "warn" | "error" | string;
  source: string;
  message: string;
  at: number;
}

export interface FileEvent {
  path: string;
  action: string;
  at: number;
}

export interface DownloadEvent {
  id: string;
  url: string;
  phase: string;
  downloaded: number;
  total: number | null;
}

export type KernelEvent =
  | { type: "log"; data: LogEvent }
  | { type: "file"; data: FileEvent }
  | { type: "download"; data: DownloadEvent };
