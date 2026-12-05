use crate::error::{KernelError, Result};

/// Mount points that userspace may read and write inside, but never remove.
pub fn is_protected_mount(vpath: &str) -> bool {
    matches!(
        vpath,
        "/" | "/etc" | "/var" | "/home" | "/home/cosmos" | "/apps" | "/bin"
    )
}

pub fn validate_http_url(url: &str) -> Result<()> {
    let url = url.trim();
    if url.is_empty() || url.len() > 2048 {
        return Err(KernelError::Invalid("URL is empty or too long".into()));
    }
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(KernelError::Invalid(
            "only http:// and https:// URLs are allowed".into(),
        ));
    }
    if url.chars().any(char::is_control) {
        return Err(KernelError::Invalid("URL contains control characters".into()));
    }
    Ok(())
}

pub fn validate_host(host: &str) -> Result<()> {
    if host.is_empty()
        || host.len() > 253
        || host.starts_with('-')
        || host
            .chars()
            .any(|character| !(character.is_ascii_alphanumeric() || ".:-_%".contains(character)))
    {
        return Err(KernelError::Invalid(format!("invalid host {host:?}")));
    }
    Ok(())
}

pub fn validate_registry_url(url: &str) -> Result<()> {
    let url = url.trim();
    if url.is_empty() || url.len() > 2048 {
        return Err(KernelError::Invalid("registry URL is empty or too long".into()));
    }
    if url.starts_with('-') || url.chars().any(char::is_control) {
        return Err(KernelError::Invalid("registry URL contains invalid characters".into()));
    }
    let allowed = ["https://", "ssh://", "git://", "file://"];
    if !allowed.iter().any(|prefix| url.starts_with(prefix)) {
        return Err(KernelError::Invalid(
            "registry URL must use https, ssh, git, or file".into(),
        ));
    }
    Ok(())
}

pub fn validate_branch(branch: &str) -> Result<()> {
    if branch.is_empty()
        || branch.len() > 200
        || branch.starts_with('-')
        || branch.chars().any(char::is_whitespace)
        || branch.chars().any(char::is_control)
    {
        return Err(KernelError::Invalid("invalid git branch name".into()));
    }
    Ok(())
}

pub fn validate_ssid(ssid: &str) -> Result<()> {
    if ssid.trim().is_empty()
        || ssid.len() > 64
        || ssid.starts_with('-')
        || ssid.chars().any(char::is_control)
    {
        return Err(KernelError::Invalid("invalid Wi-Fi SSID".into()));
    }
    Ok(())
}
