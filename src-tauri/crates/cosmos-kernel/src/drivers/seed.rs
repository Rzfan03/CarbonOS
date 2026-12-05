use crate::error::{KernelError, Result};
use crate::event::EventBus;
use crate::drivers::GitDriver;
use crate::uapi::SeedReport;
use include_dir::{include_dir, Dir};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

static SEED: Dir<'_> = include_dir!("$CARGO_MANIFEST_DIR/../../resources/registry");

pub struct SeedDriver {
    events: EventBus,
    git: GitDriver,
}

impl SeedDriver {
    pub fn new(events: EventBus) -> Self {
        Self {
            git: GitDriver::new(events.clone()),
            events,
        }
    }

    pub async fn seed(&self, root: &Path) -> Result<SeedReport> {
        let dest = root.join("var/atlas/repos/cosmos");
        let digest_path = root.join("var/atlas/seed.digest");
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }

        let mut hasher = Sha256::new();
        let mut embedded_files: Vec<(PathBuf, &'static [u8])> = Vec::new();
        collect_seed_files(&SEED, &mut hasher, &mut embedded_files);
        let digest: String = hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect();
        let previous = fs::read_to_string(&digest_path).ok();
        let index_present = dest.join("atlas-index.json").exists();

        let mut copied = 0u64;
        let seeded = previous.as_deref() != Some(digest.as_str()) || !index_present;
        if seeded {
            for (relative, contents) in &embedded_files {
                let target = dest.join(relative);
                if let Some(parent) = target.parent() {
                    fs::create_dir_all(parent)
                        .map_err(|error| KernelError::io(parent, error))?;
                }
                fs::write(&target, contents).map_err(|error| KernelError::io(&target, error))?;
                copied += 1;
            }
            if let Some(parent) = digest_path.parent() {
                fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
            }
            fs::write(&digest_path, &digest).map_err(|error| KernelError::io(&digest_path, error))?;
            self.events.log(
                "info",
                "seed",
                format!("seed registry refreshed ({copied} files, {})", &digest[..12]),
            );
        }

        let mut message = if seeded {
            format!("seeded {copied} files")
        } else {
            "seed registry already current".into()
        };
        let mut git_ready = false;
        let mut commit = None;
        if GitDriver::available() {
            match self.git.seed(&dest, &format!("seed registry {}", &digest[..12])).await {
                Ok(report) => {
                    git_ready = report.git;
                    commit = report.commit;
                    if !seeded {
                        message = report.message;
                    }
                }
                Err(error) => {
                    message = format!("seed files ready; git unavailable: {error}");
                    self.events.log("warn", "seed", message.clone());
                }
            }
        } else {
            message = "seed files ready; install git for registry sync".into();
            self.events.log("warn", "seed", message.clone());
        }

        Ok(SeedReport {
            seeded,
            files: copied,
            digest,
            git: git_ready,
            commit,
            message,
        })
    }
}

/// Walk the embedded seed tree recursively. `Dir::files()` only yields direct
/// children, which would silently skip `packages/`.
fn collect_seed_files(
    dir: &Dir<'static>,
    hasher: &mut Sha256,
    output: &mut Vec<(PathBuf, &'static [u8])>,
) {
    for entry in dir.entries() {
        match entry {
            include_dir::DirEntry::File(file) => {
                hasher.update(file.path().to_string_lossy().as_bytes());
                hasher.update([0]);
                hasher.update(file.contents());
                hasher.update([0]);
                output.push((file.path().to_path_buf(), file.contents()));
            }
            include_dir::DirEntry::Dir(child) => collect_seed_files(child, hasher, output),
        }
    }
}
