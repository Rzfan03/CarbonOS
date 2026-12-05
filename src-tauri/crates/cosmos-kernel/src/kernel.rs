use crate::drivers::watch;
use crate::drivers::{ArchiveDriver, GitDriver, NetDriver, SeedDriver, SysDriver};
use crate::error::{KernelError, Result};
use crate::event::{now_ms, EventBus};
use crate::fs::{path, Vfs};
use crate::uapi::*;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub struct Kernel {
    pub(crate) events: EventBus,
    pub(crate) vfs: Vfs,
    pub(crate) sys: SysDriver,
    pub(crate) net: NetDriver,
    pub(crate) archive: ArchiveDriver,
    pub(crate) git: GitDriver,
    pub(crate) seed: SeedDriver,
    pub(crate) watcher: Mutex<watch::FileWatcher>,
    pub(crate) started_at: u64,
    pub(crate) git_available: bool,
}

impl Kernel {
    pub fn events(&self) -> &EventBus {
        &self.events
    }

    pub fn vfs(&self) -> &Vfs {
        &self.vfs
    }

    pub fn status(&self) -> KernelStatus {
        let snapshot = self.sys.snapshot().ok();
        let watch = self
            .watcher
            .lock()
            .map(|watcher| watcher.report())
            .unwrap_or(WatchReport {
                active: false,
                paths: Vec::new(),
            });
        let mut drivers = vec![
            DriverStatus {
                name: "vfs".into(),
                state: "ready".into(),
                detail: format!("sandbox at {}", self.vfs.root().display()),
            },
            DriverStatus {
                name: "sys".into(),
                state: if snapshot.is_some() { "ready" } else { "degraded" }.into(),
                detail: snapshot
                    .as_ref()
                    .map(|value| {
                        format!(
                            "{} cores · {} MiB · host {}",
                            value.cpu.count,
                            value.memory.total / 1024 / 1024,
                            value.hostname
                        )
                    })
                    .unwrap_or_else(|| "telemetry unavailable".into()),
            },
            DriverStatus {
                name: "net".into(),
                state: "ready".into(),
                detail: "HTTP, TLS, downloads, host probes".into(),
            },
            DriverStatus {
                name: "archive".into(),
                state: "ready".into(),
                detail: "zip, tar, tar.gz, gzip".into(),
            },
            DriverStatus {
                name: "git".into(),
                state: if self.git_available { "ready" } else { "absent" }.into(),
                detail: if self.git_available {
                    "registry sync available".into()
                } else {
                    "git is not installed on the host".into()
                },
            },
            DriverStatus {
                name: "watch".into(),
                state: if watch.active { "ready" } else { "idle" }.into(),
                detail: if watch.active {
                    format!("watching {}", watch.paths.join(", "))
                } else {
                    "no paths watched".into()
                },
            },
        ];
        drivers.shrink_to_fit();
        KernelStatus {
            version: env!("CARGO_PKG_VERSION").into(),
            started_at: self.started_at,
            uptime_secs: (now_ms().saturating_sub(self.started_at)) / 1000,
            git_available: self.git_available,
            drivers,
            watched_paths: watch.paths,
        }
    }

    fn host(&self, vpath: &str) -> Result<PathBuf> {
        let path = path::host_path(self.vfs.root(), vpath)?;
        path::ensure_inside(self.vfs.root(), &path)?;
        Ok(path)
    }

    pub fn archive_peek(&self, vpath: &str) -> Result<Vec<ArchiveEntry>> {
        self.archive.peek(&self.host(vpath)?)
    }

    pub fn archive_extract(&self, archive_vpath: &str, dest_vpath: &str) -> Result<ExtractionReport> {
        let archive = self.host(archive_vpath)?;
        let dest = self.host(dest_vpath)?;
        let mut report = self.archive.extract(&archive, &dest)?;
        report.dest = path::normalize(dest_vpath)?;
        Ok(report)
    }

    pub fn archive_create(
        &self,
        archive_vpath: &str,
        cwd: &str,
        sources: &[String],
    ) -> Result<CreateReport> {
        let archive = self.host(archive_vpath)?;
        if sources.is_empty() {
            return Err(KernelError::Invalid("no source files given".into()));
        }
        let mut items = Vec::new();
        for source in sources {
            let resolved = path::join(cwd, source)?;
            if resolved == "/" {
                return Err(KernelError::Denied("cannot pack the root".into()));
            }
            let host = self.host(&resolved)?;
            if !host.exists() {
                return Err(KernelError::NotFound(resolved));
            }
            let base = Path::new(&resolved)
                .file_name()
                .map(|value| value.to_string_lossy().to_string())
                .ok_or_else(|| KernelError::InvalidPath(resolved.clone()))?;
            items.push((host, base));
        }
        let single_gz = archive_vpath.to_lowercase().ends_with(".gz");
        let mut report = self.archive.create(&archive, &items, single_gz)?;
        report.archive = path::normalize(archive_vpath)?;
        Ok(report)
    }

    /// Pack a directory's contents into a `.atlas` (ZIP) with entries at root.
    pub fn archive_create_atlas(&self, archive_vpath: &str, source_vpath: &str) -> Result<CreateReport> {
        let archive = self.host(archive_vpath)?;
        let source = self.host(source_vpath)?;
        if source == self.vfs.root() {
            return Err(KernelError::Denied("cannot pack the root".into()));
        }
        let mut report = self.archive.create_atlas(&archive, &source)?;
        report.archive = path::normalize(archive_vpath)?;
        Ok(report)
    }

    pub async fn seed_registry(&self) -> Result<SeedReport> {
        self.seed.seed(self.vfs.root()).await
    }

    pub async fn git_sync(&self, dest_vpath: &str, url: &str, branch: &str) -> Result<RepoHead> {
        let normalized = path::normalize(dest_vpath)?;
        if !normalized.starts_with("/var/atlas/repos/") {
            return Err(KernelError::Denied(
                "registry checkouts must live under /var/atlas/repos".into(),
            ));
        }
        let dest = self.host(&normalized)?;
        let mut report = self.git.sync(&dest, url, branch).await?;
        report.path = normalized;
        Ok(report)
    }

    pub async fn git_head(&self, dest_vpath: &str) -> Result<Option<RepoHead>> {
        let normalized = path::normalize(dest_vpath)?;
        let dest = self.host(&normalized)?;
        let mut report = self.git.head(&dest).await?;
        if let Some(report) = report.as_mut() {
            report.path = normalized;
        }
        Ok(report)
    }

    pub fn watch_start(&self, paths: &[String]) -> Result<WatchReport> {
        let mut watcher = self
            .watcher
            .lock()
            .map_err(|_| KernelError::Internal("watcher lock poisoned".into()))?;
        watcher.start(self.vfs.root(), &self.events, paths)
    }

    pub fn watch_stop(&self) -> WatchReport {
        if let Ok(mut watcher) = self.watcher.lock() {
            watcher.stop();
            watcher.report()
        } else {
            WatchReport {
                active: false,
                paths: Vec::new(),
            }
        }
    }

    pub fn sys_snapshot(&self) -> Result<SysSnapshot> {
        self.sys.snapshot()
    }

    pub fn sys_probe_interval(&self) -> u64 {
        self.sys.probe_interval().as_secs()
    }

    pub fn sys_uptime(&self) -> u64 {
        self.sys.driver_uptime()
    }

    pub fn net_interfaces(&self) -> Vec<NetInterface> {
        self.net.interfaces()
    }

    pub async fn net_public_ip(&self) -> Result<String> {
        self.net.public_ip().await
    }

    pub async fn net_http(
        &self,
        method: &str,
        url: &str,
        headers: BTreeMap<String, String>,
        body: Option<String>,
    ) -> Result<HttpResponse> {
        self.net.http_request(method, url, headers, body).await
    }

    pub async fn net_download(&self, url: &str, dest_vpath: &str) -> Result<DownloadReport> {
        let dest = self.host(dest_vpath)?;
        let mut report = self.net.download(url, &dest).await?;
        report.path = path::normalize(dest_vpath)?;
        Ok(report)
    }

    pub async fn net_ping(&self, host: &str, count: u8) -> Result<CommandReport> {
        self.net.ping(host, count).await
    }

    pub async fn net_trace(&self, host: &str) -> Result<CommandReport> {
        self.net.trace(host).await
    }

    pub async fn net_ports(&self) -> Result<CommandReport> {
        self.net.ports().await
    }

    pub async fn net_wifi_scan(&self) -> Result<CommandReport> {
        self.net.wifi_scan().await
    }

    pub async fn net_wifi_join(
        &self,
        ssid: &str,
        password: Option<&str>,
    ) -> Result<CommandReport> {
        self.net.wifi_join(ssid, password).await
    }
}
