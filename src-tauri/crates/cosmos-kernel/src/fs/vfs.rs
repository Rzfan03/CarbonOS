use crate::error::{KernelError, Result};
use crate::fs::path;
use crate::security;
use crate::uapi::{FsDu, FsEntry, FsKind, FsStat, FsWalkEntry};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn millis(time: std::io::Result<SystemTime>) -> Option<u64> {
    time.ok()
        .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
        .map(|value| value.as_millis() as u64)
}

fn kind_of(metadata: &fs::Metadata) -> FsKind {
    let file_type = metadata.file_type();
    if file_type.is_symlink() {
        FsKind::Link
    } else if file_type.is_dir() {
        FsKind::Dir
    } else if file_type.is_file() {
        FsKind::File
    } else {
        FsKind::Other
    }
}

fn entry_for(root: &Path, path: &Path) -> Result<FsEntry> {
    let metadata = fs::symlink_metadata(path).map_err(|error| KernelError::io(path, error))?;
    let kind = kind_of(&metadata);
    let link_target = if kind == FsKind::Link {
        fs::read_link(path)
            .ok()
            .map(|target| path::vpath_for(root, &target).unwrap_or_else(|| target.display().to_string()))
    } else {
        None
    };
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "/".into());
    Ok(FsEntry {
        name,
        path: path::vpath_for(root, path).unwrap_or_else(|| "/".into()),
        kind,
        size: if kind == FsKind::Link { 0 } else { metadata.len() },
        modified: millis(metadata.modified()),
        mode: metadata.mode() & 0o777,
        link_target,
    })
}

pub struct Vfs {
    root: PathBuf,
}

impl Vfs {
    pub fn new(root: PathBuf) -> Result<Self> {
        fs::create_dir_all(&root).map_err(|error| KernelError::io(&root, error))?;
        let root = root
            .canonicalize()
            .map_err(|error| KernelError::io(&root, error))?;
        let vfs = Self { root };
        vfs.ensure_layout()?;
        Ok(vfs)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn host(&self, vpath: &str) -> Result<PathBuf> {
        let path = path::host_path(&self.root, vpath)?;
        path::ensure_inside(&self.root, &path)?;
        Ok(path)
    }

    fn write_if_missing(&self, vpath: &str, content: &str) -> Result<()> {
        let path = self.host(vpath)?;
        if !path.exists() {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
            }
            fs::write(&path, content).map_err(|error| KernelError::io(&path, error))?;
        }
        Ok(())
    }

    pub fn ensure_layout(&self) -> Result<()> {
        for dir in [
            "/etc/atlas",
            "/etc/sv",
            "/var/service",
            "/var/atlas/repos",
            "/var/atlas/cache",
            "/var/atlas/tmp",
            "/var/atlas/db",
            "/var/log",
            "/home/cosmos",
            "/home/cosmos/.trash",
            "/home/cosmos/documents",
            "/home/cosmos/downloads",
            "/home/cosmos/projects",
            "/apps",
            "/usr/share/cosmos",
        ] {
            let path = self.host(dir)?;
            fs::create_dir_all(&path).map_err(|error| KernelError::io(&path, error))?;
        }

        self.write_if_missing(
            "/etc/motd",
            "Cosmos 0.1.0 \"Aster\"\nA small, deliberate operating environment.\n\nType `help` to see the command map. Start with `atlas search`.\n",
        )?;
        self.write_if_missing(
            "/etc/os-release",
            "NAME=\"Cosmos\"\nPRETTY_NAME=\"Cosmos 0.1.0 \\\"Aster\\\"\"\nID=cosmos\nVERSION=0.1.0\nVERSION_CODENAME=Aster\nHOME_URL=\"https://cosmos.local\"\nLOGO=cosmos\n",
        )?;
        self.write_if_missing(
            "/usr/share/cosmos/logo.txt",
            "    .-~~~-.\n .'  .-.  '.\n/   ( @ )   \\\n|     '-'     |\n \\           /\n  '.       .'\n    '-...-'\n",
        )?;
        self.write_if_missing(
            "/home/cosmos/welcome.md",
            "# Welcome to Cosmos\n\nThis filesystem is a sandbox owned by the Cosmos kernel.\nMounts: /etc, /var, /home, /apps.\n\n- `fs list --long`  inspect this directory\n- `atlas search notes`  browse the package registry\n- `sys info`  look at the machine underneath\n",
        )?;
        self.write_if_missing(
            "/etc/users.json",
            "{\n  \"schema\": 1,\n  \"users\": [\n    {\n      \"name\": \"cosmos\",\n      \"uid\": 1000,\n      \"groups\": [\"cosmos\", \"wheel\"],\n      \"home\": \"/home/cosmos\",\n      \"shell\": \"/bin/csh\",\n      \"passwordHash\": null,\n      \"passwordSalt\": null\n    }\n  ]\n}\n",
        )?;
        self.write_if_missing(
            "/etc/atlas/atlas.conf",
            "{\n  \"schema\": 1,\n  \"autoSync\": false,\n  \"keepVersions\": 1,\n  \"verifyOnInstall\": true\n}\n",
        )?;
        Ok(())
    }

    pub fn list(&self, vpath: &str) -> Result<Vec<FsEntry>> {
        let dir = self.host(vpath)?;
        let metadata = fs::metadata(&dir).map_err(|error| KernelError::io(&dir, error))?;
        if !metadata.is_dir() {
            return Err(KernelError::Invalid(format!(
                "not a directory: {}",
                path::normalize(vpath)?
            )));
        }
        let mut entries = Vec::new();
        for item in fs::read_dir(&dir).map_err(|error| KernelError::io(&dir, error))? {
            let item = item.map_err(|error| KernelError::io(&dir, error))?;
            entries.push(entry_for(&self.root, &item.path())?);
        }
        entries.sort_by(|a, b| {
            let dir_a = a.kind == FsKind::Dir;
            let dir_b = b.kind == FsKind::Dir;
            dir_b
                .cmp(&dir_a)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(entries)
    }

    pub fn stat(&self, vpath: &str) -> Result<FsStat> {
        let path = self.host(vpath)?;
        let metadata = fs::symlink_metadata(&path).map_err(|error| KernelError::io(&path, error))?;
        let kind = kind_of(&metadata);
        let link_target = if kind == FsKind::Link {
            fs::read_link(&path)
                .ok()
                .map(|target| path::vpath_for(&self.root, &target).unwrap_or_else(|| target.display().to_string()))
        } else {
            None
        };
        Ok(FsStat {
            path: path::normalize(vpath)?,
            kind,
            size: if kind == FsKind::Link { 0 } else { metadata.len() },
            mode: metadata.mode() & 0o777,
            modified: millis(metadata.modified()),
            created: millis(metadata.created()),
            accessed: millis(metadata.accessed()),
            readonly: metadata.permissions().readonly(),
            link_target,
        })
    }

    pub fn exists(&self, vpath: &str) -> bool {
        self.host(vpath).map(|path| path.exists()).unwrap_or(false)
    }

    pub fn read_text(&self, vpath: &str, max_bytes: u64) -> Result<String> {
        let path = self.host(vpath)?;
        let metadata = fs::metadata(&path).map_err(|error| KernelError::io(&path, error))?;
        if metadata.is_dir() {
            return Err(KernelError::Invalid(format!(
                "{} is a directory",
                path::normalize(vpath)?
            )));
        }
        if metadata.len() > max_bytes {
            return Err(KernelError::Invalid(format!(
                "file is {} bytes; limit is {} bytes",
                metadata.len(),
                max_bytes
            )));
        }
        let bytes = fs::read(&path).map_err(|error| KernelError::io(&path, error))?;
        Ok(String::from_utf8_lossy(&bytes).to_string())
    }

    pub fn write_text(&self, vpath: &str, content: &str, max_bytes: usize) -> Result<u64> {
        if content.len() > max_bytes {
            return Err(KernelError::Invalid(format!(
                "content is {} bytes; limit is {} bytes",
                content.len(),
                max_bytes
            )));
        }
        let path = self.host(vpath)?;
        if path.is_dir() {
            return Err(KernelError::Invalid(format!(
                "{} is a directory",
                path::normalize(vpath)?
            )));
        }
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        fs::write(&path, content).map_err(|error| KernelError::io(&path, error))?;
        Ok(content.len() as u64)
    }

    pub fn write_text_atomic(&self, vpath: &str, content: &str, max_bytes: usize) -> Result<u64> {
        if content.len() > max_bytes {
            return Err(KernelError::Invalid(format!(
                "content is {} bytes; limit is {} bytes",
                content.len(),
                max_bytes
            )));
        }
        let path = self.host(vpath)?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        let temp = path.with_file_name(format!(
            ".{}.tmp-{}",
            path.file_name().unwrap_or_default().to_string_lossy(),
            std::process::id()
        ));
        fs::write(&temp, content).map_err(|error| KernelError::io(&temp, error))?;
        fs::rename(&temp, &path).map_err(|error| KernelError::io(&path, error))?;
        Ok(content.len() as u64)
    }

    pub fn mkdir(&self, vpath: &str) -> Result<()> {
        let path = self.host(vpath)?;
        fs::create_dir_all(&path).map_err(|error| KernelError::io(&path, error))
    }

    pub fn remove(&self, vpath: &str, recursive: bool) -> Result<()> {
        let normalized = path::normalize(vpath)?;
        if security::is_protected_mount(&normalized) {
            return Err(KernelError::Denied(format!(
                "{normalized} is a protected mount"
            )));
        }
        let path = self.host(&normalized)?;
        let metadata = fs::symlink_metadata(&path).map_err(|error| KernelError::io(&path, error))?;
        if metadata.is_dir() {
            if recursive {
                fs::remove_dir_all(&path).map_err(|error| KernelError::io(&path, error))
            } else {
                fs::remove_dir(&path).map_err(|error| KernelError::io(&path, error))
            }
        } else {
            fs::remove_file(&path).map_err(|error| KernelError::io(&path, error))
        }
    }

    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        let source = self.host(from)?;
        let dest = self.host(to)?;
        if security::is_protected_mount(&path::normalize(from)?) {
            return Err(KernelError::Denied(format!(
                "{} is a protected mount",
                path::normalize(from)?
            )));
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        fs::rename(&source, &dest).map_err(|error| KernelError::io(&source, error))
    }

    pub fn copy(&self, from: &str, to: &str) -> Result<()> {
        let source = self.host(from)?;
        let dest = self.host(to)?;
        let source_meta =
            fs::symlink_metadata(&source).map_err(|error| KernelError::io(&source, error))?;
        let effective_dest = if dest.is_dir() {
            dest.join(
                source
                    .file_name()
                    .ok_or_else(|| KernelError::InvalidPath(from.into()))?,
            )
        } else {
            dest
        };
        if source == effective_dest {
            return Err(KernelError::Invalid("source and destination are the same".into()));
        }
        if source_meta.is_dir() && effective_dest.starts_with(&source) {
            return Err(KernelError::Invalid(
                "cannot copy a directory into itself".into(),
            ));
        }
        let mut budget = CopyBudget {
            entries: 0,
            bytes: 0,
        };
        self.copy_inner(&source, &effective_dest, &mut budget)
    }

    fn copy_inner(&self, source: &Path, dest: &Path, budget: &mut CopyBudget) -> Result<()> {
        budget.entries += 1;
        if budget.entries > 20_000 {
            return Err(KernelError::Invalid("copy exceeds 20,000 entries".into()));
        }
        let metadata =
            fs::symlink_metadata(source).map_err(|error| KernelError::io(source, error))?;
        if metadata.file_type().is_symlink() {
            let target = fs::read_link(source).map_err(|error| KernelError::io(source, error))?;
            let resolved = if target.is_absolute() {
                target.clone()
            } else {
                source.parent().unwrap_or(Path::new("/")).join(&target)
            };
            path::ensure_inside(&self.root, &resolved)?;
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
            }
            symlink(&target, dest).map_err(|error| KernelError::io(dest, error))?;
            return Ok(());
        }
        if metadata.is_dir() {
            fs::create_dir_all(dest).map_err(|error| KernelError::io(dest, error))?;
            for item in fs::read_dir(source).map_err(|error| KernelError::io(source, error))? {
                let item = item.map_err(|error| KernelError::io(source, error))?;
                self.copy_inner(&item.path(), &dest.join(item.file_name()), budget)?;
            }
            fs::set_permissions(dest, fs::Permissions::from_mode(metadata.mode() & 0o777))
                .map_err(|error| KernelError::io(dest, error))?;
        } else {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
            }
            budget.bytes = budget.bytes.saturating_add(metadata.len());
            if budget.bytes > 1_073_741_824 {
                return Err(KernelError::Invalid("copy exceeds 1 GiB".into()));
            }
            fs::copy(source, dest).map_err(|error| KernelError::io(source, error))?;
            fs::set_permissions(dest, fs::Permissions::from_mode(metadata.mode() & 0o777))
                .map_err(|error| KernelError::io(dest, error))?;
        }
        Ok(())
    }

    pub fn walk(&self, vpath: &str, max_depth: usize) -> Result<Vec<FsWalkEntry>> {
        let base = self.host(vpath)?;
        let mut output = Vec::new();
        self.walk_inner(&base, &base, 0, max_depth, &mut output)?;
        Ok(output)
    }

    fn walk_inner(
        &self,
        base: &Path,
        current: &Path,
        depth: usize,
        max_depth: usize,
        output: &mut Vec<FsWalkEntry>,
    ) -> Result<()> {
        if depth > max_depth || output.len() >= 20_000 {
            return Ok(());
        }
        let mut entries: Vec<_> = fs::read_dir(current)
            .map_err(|error| KernelError::io(current, error))?
            .filter_map(|item| item.ok())
            .collect();
        entries.sort_by_key(|item| item.file_name());
        for item in entries {
            let path = item.path();
            let metadata =
                fs::symlink_metadata(&path).map_err(|error| KernelError::io(&path, error))?;
            let kind = kind_of(&metadata);
            output.push(FsWalkEntry {
                path: path::vpath_for(&self.root, &path).unwrap_or_default(),
                name: item.file_name().to_string_lossy().to_string(),
                kind,
                size: if kind == FsKind::Link { 0 } else { metadata.len() },
                depth,
            });
            if kind == FsKind::Dir {
                self.walk_inner(base, &path, depth + 1, max_depth, output)?;
            }
        }
        let _ = base;
        Ok(())
    }

    pub fn link(&self, target: &str, link: &str) -> Result<()> {
        let target_v = path::normalize(target)?;
        let target_host = path::host_path(&self.root, &target_v)?;
        if target_host.exists() {
            path::ensure_inside(&self.root, &target_host)?;
        }
        let link_path = self.host(link)?;
        if link_path.exists() {
            return Err(KernelError::Invalid(format!(
                "{} already exists",
                path::normalize(link)?
            )));
        }
        if let Some(parent) = link_path.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        symlink(&target_host, &link_path).map_err(|error| KernelError::io(&link_path, error))
    }

    pub fn sha256(&self, vpath: &str) -> Result<String> {
        let path = self.host(vpath)?;
        let metadata = fs::metadata(&path).map_err(|error| KernelError::io(&path, error))?;
        if !metadata.is_file() {
            return Err(KernelError::Invalid(format!(
                "{} is not a regular file",
                path::normalize(vpath)?
            )));
        }
        let mut file = fs::File::open(&path).map_err(|error| KernelError::io(&path, error))?;
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 64 * 1024];
        loop {
            let read = file
                .read(&mut buffer)
                .map_err(|error| KernelError::io(&path, error))?;
            if read == 0 {
                break;
            }
            hasher.update(&buffer[..read]);
        }
        Ok(hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect())
    }

    pub fn chmod(&self, vpath: &str, mode: u32) -> Result<()> {        let path = self.host(vpath)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(mode & 0o777))
            .map_err(|error| KernelError::io(&path, error))
    }

    pub fn du(&self, vpath: &str) -> Result<FsDu> {
        let path = self.host(vpath)?;
        let mut result = FsDu {
            path: path::normalize(vpath)?,
            bytes: 0,
            files: 0,
            dirs: 0,
        };
        self.du_inner(&path, &mut result, 0)?;
        Ok(result)
    }

    fn du_inner(&self, path: &Path, result: &mut FsDu, depth: usize) -> Result<()> {
        if depth > 64 {
            return Ok(());
        }
        let metadata = fs::symlink_metadata(path).map_err(|error| KernelError::io(path, error))?;
        if metadata.file_type().is_symlink() {
            return Ok(());
        }
        if metadata.is_dir() {
            result.dirs += 1;
            for item in fs::read_dir(path).map_err(|error| KernelError::io(path, error))? {
                let item = item.map_err(|error| KernelError::io(path, error))?;
                self.du_inner(&item.path(), result, depth + 1)?;
            }
        } else {
            result.files += 1;
            result.bytes = result.bytes.saturating_add(metadata.len());
        }
        Ok(())
    }
}

struct CopyBudget {
    entries: usize,
    bytes: u64,
}
