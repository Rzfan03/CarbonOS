use std::path::PathBuf;

pub type Result<T> = std::result::Result<T, KernelError>;

#[derive(Debug, thiserror::Error)]
pub enum KernelError {
    #[error("invalid path: {0}")]
    InvalidPath(String),
    #[error("not found: {0}")]
    NotFound(String),
    #[error("permission denied: {0}")]
    Denied(String),
    #[error("i/o error: {0}")]
    Io(String),
    #[error("archive error: {0}")]
    Archive(String),
    #[error("network error: {0}")]
    Network(String),
    #[error("git error: {0}")]
    Git(String),
    #[error("unsupported: {0}")]
    Unsupported(String),
    #[error("invalid request: {0}")]
    Invalid(String),
    #[error("internal error: {0}")]
    Internal(String),
}

impl KernelError {
    pub fn io(path: &std::path::Path, error: std::io::Error) -> Self {
        if error.kind() == std::io::ErrorKind::NotFound {
            KernelError::NotFound(path.display().to_string())
        } else if error.kind() == std::io::ErrorKind::PermissionDenied {
            KernelError::Denied(path.display().to_string())
        } else {
            KernelError::Io(format!("{}: {error}", path.display()))
        }
    }

    pub fn at(self, path: PathBuf) -> Self {
        match self {
            KernelError::NotFound(_) => KernelError::NotFound(path.display().to_string()),
            other => other,
        }
    }
}

impl From<std::io::Error> for KernelError {
    fn from(value: std::io::Error) -> Self {
        KernelError::Io(value.to_string())
    }
}
