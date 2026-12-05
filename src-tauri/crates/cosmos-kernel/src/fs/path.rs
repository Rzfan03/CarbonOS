use crate::error::{KernelError, Result};
use std::path::{Component, Path, PathBuf};

/// Normalise an absolute virtual path. The result always starts with `/`.
pub fn normalize(input: &str) -> Result<String> {
    if input.as_bytes().contains(&0) {
        return Err(KernelError::InvalidPath("contains NUL byte".into()));
    }
    if !input.starts_with('/') {
        return Err(KernelError::InvalidPath(format!(
            "expected an absolute path, got {input:?}"
        )));
    }
    let mut parts: Vec<&str> = Vec::new();
    for part in input.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        Ok("/".into())
    } else {
        Ok(format!("/{}", parts.join("/")))
    }
}

/// Resolve `input` against a virtual working directory.
pub fn join(cwd: &str, input: &str) -> Result<String> {
    if input.starts_with('/') {
        normalize(input)
    } else {
        let base = normalize(cwd)?;
        normalize(&format!("{}/{}", base.trim_end_matches('/'), input))
    }
}

pub fn host_path(root: &Path, vpath: &str) -> Result<PathBuf> {
    let normalized = normalize(vpath)?;
    let mut path = root.to_path_buf();
    for component in Path::new(normalized.trim_start_matches('/')).components() {
        match component {
            Component::Normal(part) => path.push(part),
            Component::CurDir => {}
            _ => {
                return Err(KernelError::InvalidPath(format!(
                    "unexpected component in {vpath:?}"
                )))
            }
        }
    }
    Ok(path)
}

/// Follow every existing component of `path` and refuse symlinks that leave the
/// sandbox root. This also protects writes to new files inside a symlinked dir.
pub fn ensure_inside(root: &Path, path: &Path) -> Result<()> {
    if !path.starts_with(root) {
        return Err(KernelError::Denied(format!(
            "{} is outside the Cosmos root",
            path.display()
        )));
    }
    let mut probe = root.to_path_buf();
    let Ok(relative) = path.strip_prefix(root) else {
        return Err(KernelError::Denied(path.display().to_string()));
    };
    for component in relative.components() {
        probe.push(component);
        if probe.exists() {
            let real = probe
                .canonicalize()
                .map_err(|error| KernelError::io(&probe, error))?;
            if !real.starts_with(root) {
                return Err(KernelError::Denied(format!(
                    "{} resolves outside the Cosmos root",
                    probe.display()
                )));
            }
        } else {
            break;
        }
    }
    Ok(())
}

pub fn vpath_for(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let text = relative.to_string_lossy().replace('\\', "/");
    if text.is_empty() {
        Some("/".into())
    } else {
        Some(format!("/{text}"))
    }
}

