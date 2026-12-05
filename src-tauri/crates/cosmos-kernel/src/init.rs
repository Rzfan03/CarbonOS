use crate::drivers::watch;
use crate::drivers::{ArchiveDriver, GitDriver, NetDriver, SeedDriver, SysDriver};
use crate::error::Result;
use crate::event::{now_ms, EventBus};
use crate::fs::Vfs;
use crate::kernel::Kernel;
use std::path::PathBuf;
use std::sync::Mutex;

/// Kernel init: mount the sandbox, bring up every driver, and return the
/// syscall object used by the host. This mirrors the job of `init/main.c` in a
/// Unix kernel, without pretending to manage hardware that WebKit/Tauri owns.
pub fn start(root: PathBuf) -> Result<Kernel> {
    let events = EventBus::new(1024);
    let vfs = Vfs::new(root)?;
    let sys = SysDriver::new()?;
    let net = NetDriver::new(events.clone())?;
    let git_available = GitDriver::available();

    events.log("info", "kernel", format!("Cosmos kernel {} mounted", crate::VERSION));
    events.log(
        "info",
        "kernel",
        format!("sandbox root: {}", vfs.root().display()),
    );

    Ok(Kernel {
        seed: SeedDriver::new(events.clone()),
        git: GitDriver::new(events.clone()),
        net,
        sys,
        archive: ArchiveDriver,
        watcher: Mutex::new(watch::FileWatcher::new()),
        vfs,
        events,
        started_at: now_ms(),
        git_available,
    })
}
