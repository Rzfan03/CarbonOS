use crate::error::{KernelError, Result};
use crate::event::{now_ms, EventBus};
use crate::fs::path;
use crate::uapi::{FileEvent, KernelEvent, WatchReport};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::Path;

pub struct FileWatcher {
    watcher: Option<RecommendedWatcher>,
    paths: Vec<String>,
}

impl FileWatcher {
    pub fn new() -> Self {
        Self {
            watcher: None,
            paths: Vec::new(),
        }
    }

    pub fn active(&self) -> bool {
        self.watcher.is_some()
    }

    pub fn paths(&self) -> Vec<String> {
        self.paths.clone()
    }

    pub fn start(&mut self, root: &Path, events: &EventBus, vpaths: &[String]) -> Result<WatchReport> {
        self.stop();
        let bus = events.clone();
        let watch_root = root.to_path_buf();
        let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
            let Ok(event) = result else { return };
            let action = match event.kind {
                EventKind::Create(_) => "create",
                EventKind::Modify(_) => "modify",
                EventKind::Remove(_) => "remove",
                EventKind::Access(_) => "access",
                EventKind::Any => "any",
                EventKind::Other => "other",
            };
            for affected in event.paths {
                if affected
                    .components()
                    .any(|component| component.as_os_str() == ".git")
                {
                    continue;
                }
                if let Some(vpath) = path::vpath_for(&watch_root, &affected) {
                    bus.publish(KernelEvent::File(FileEvent {
                        path: vpath,
                        action: action.into(),
                        at: now_ms(),
                    }));
                }
            }
        })
        .map_err(|error| KernelError::Internal(format!("watcher: {error}")))?;

        let mut watched = Vec::new();
        for vpath in vpaths {
            let host = path::host_path(&root, vpath)?;
            if !host.exists() {
                continue;
            }
            let mode = if host.is_dir() {
                RecursiveMode::Recursive
            } else {
                RecursiveMode::NonRecursive
            };
            watcher
                .watch(&host, mode)
                .map_err(|error| KernelError::Io(format!("watch {}: {error}", host.display())))?;
            watched.push(path::normalize(vpath)?);
        }
        self.watcher = Some(watcher);
        self.paths = watched.clone();
        events.log(
            "info",
            "watch",
            format!("watching {}", watched.join(", ")),
        );
        Ok(WatchReport {
            active: true,
            paths: watched,
        })
    }

    pub fn stop(&mut self) {
        self.watcher = None;
        self.paths.clear();
    }

    pub fn report(&self) -> WatchReport {
        WatchReport {
            active: self.active(),
            paths: self.paths(),
        }
    }
}

