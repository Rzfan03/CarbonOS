use crate::error::{KernelError, Result};
use crate::security;
use crate::event::EventBus;
use crate::uapi::{RepoHead, SeedReport};
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};
use tokio::process::Command;

pub struct GitDriver {
    events: EventBus,
}

impl GitDriver {
    pub fn new(events: EventBus) -> Self {
        Self { events }
    }

    pub fn available() -> bool {
        std::process::Command::new("git")
            .arg("--version")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    pub async fn sync(&self, dest: &Path, url: &str, branch: &str) -> Result<RepoHead> {
        security::validate_registry_url(url)?;
        security::validate_branch(branch)?;
        let is_repo = dest.join(".git").is_dir();
        if !is_repo && dest.exists() {
            let has_content = std::fs::read_dir(dest)
                .map(|mut entries| entries.next().is_some())
                .unwrap_or(false);
            if has_content {
                return Err(KernelError::Git(format!(
                    "{} exists and is not a git checkout",
                    dest.display()
                )));
            }
        }
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| KernelError::io(parent, error))?;
        }

        self.events
            .log("info", "git", format!("fetching {branch} from registry"));
        if is_repo {
            run_git(
                Some(dest),
                &["fetch", "--depth", "1", "origin", branch],
                Duration::from_secs(120),
            )
            .await?;
            run_git(
                Some(dest),
                &["reset", "--hard", "FETCH_HEAD"],
                Duration::from_secs(30),
            )
            .await?;
            run_git(
                Some(dest),
                &["clean", "-fdx"],
                Duration::from_secs(30),
            )
            .await?;
        } else {
            let dest_text = dest
                .to_str()
                .ok_or_else(|| KernelError::InvalidPath(dest.display().to_string()))?;
            run_git(
                None,
                &[
                    "clone",
                    "--depth",
                    "1",
                    "--single-branch",
                    "--branch",
                    branch,
                    "--",
                    url,
                    dest_text,
                ],
                Duration::from_secs(180),
            )
            .await?;
        }
        let commit = run_git(
            Some(dest),
            &["rev-parse", "HEAD"],
            Duration::from_secs(15),
        )
        .await?;
        let short = run_git(
            Some(dest),
            &["rev-parse", "--short", "HEAD"],
            Duration::from_secs(15),
        )
        .await?;
        let current_branch = run_git(
            Some(dest),
            &["rev-parse", "--abbrev-ref", "HEAD"],
            Duration::from_secs(15),
        )
        .await?;
        self.events.log(
            "info",
            "git",
            format!("registry at {} ({})", short.trim(), current_branch.trim()),
        );
        Ok(RepoHead {
            commit: commit.trim().to_string(),
            short: short.trim().to_string(),
            branch: current_branch.trim().to_string(),
            path: dest.display().to_string(),
        })
    }

    /// Initialise the bundled seed registry as a real local git repository.
    pub async fn seed(&self, dest: &Path, summary: &str) -> Result<SeedReport> {
        let initialized = dest.join(".git").is_dir();
        if !initialized {
            if let Some(parent) = dest.parent() {
                tokio::fs::create_dir_all(parent)
                    .await
                    .map_err(|error| KernelError::io(parent, error))?;
            }
            run_git(None, &["init", "-b", "main", "--", &dest.display().to_string()], Duration::from_secs(20))
                .await?;
        }
        run_git(Some(dest), &["add", "-A"], Duration::from_secs(30)).await?;
        let commit_message = format!("atlas: {summary}");
        let commit = run_git(
            Some(dest),
            &[
                "-c",
                "user.name=Atlas",
                "-c",
                "user.email=atlas@cosmos.local",
                "commit",
                "-m",
                &commit_message,
            ],
            Duration::from_secs(30),
        )
        .await;
        let head = run_git(Some(dest), &["rev-parse", "HEAD"], Duration::from_secs(15)).await;
        match (commit, head) {
            (Ok(_), Ok(head)) => {
                self.events
                    .log("info", "git", format!("seed registry committed at {}", head.trim()));
                Ok(SeedReport {
                    seeded: false,
                    files: 0,
                    digest: String::new(),
                    git: true,
                    commit: Some(head.trim().to_string()),
                    message: "seed registry is a git checkout".into(),
                })
            }
            (Err(error), Ok(head)) => {
                // No changes to commit is a successful, stable seed.
                let message = error.to_string();
                if message.contains("nothing to commit") || message.contains("no changes added") {
                    Ok(SeedReport {
                        seeded: false,
                        files: 0,
                        digest: String::new(),
                        git: true,
                        commit: Some(head.trim().to_string()),
                        message: "seed registry already current".into(),
                    })
                } else {
                    Ok(SeedReport {
                        seeded: false,
                        files: 0,
                        digest: String::new(),
                        git: true,
                        commit: Some(head.trim().to_string()),
                        message,
                    })
                }
            }
            (_, Err(error)) => Ok(SeedReport {
                seeded: false,
                files: 0,
                digest: String::new(),
                git: true,
                commit: None,
                message: error.to_string(),
            }),
        }
    }

    pub async fn head(&self, dest: &Path) -> Result<Option<RepoHead>> {
        if !dest.join(".git").is_dir() {
            return Ok(None);
        }
        let commit = run_git(Some(dest), &["rev-parse", "HEAD"], Duration::from_secs(10)).await?;
        let short = run_git(
            Some(dest),
            &["rev-parse", "--short", "HEAD"],
            Duration::from_secs(10),
        )
        .await?;
        let branch = run_git(
            Some(dest),
            &["rev-parse", "--abbrev-ref", "HEAD"],
            Duration::from_secs(10),
        )
        .await?;
        Ok(Some(RepoHead {
            commit: commit.trim().into(),
            short: short.trim().into(),
            branch: branch.trim().into(),
            path: dest.display().to_string(),
        }))
    }
}

async fn run_git(cwd: Option<&Path>, args: &[&str], timeout: Duration) -> Result<String> {
    let started = Instant::now();
    let mut command = Command::new("git");
    command
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "true")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }
    let output = tokio::time::timeout(timeout, command.output())
        .await
        .map_err(|_| {
            KernelError::Git(format!(
                "git {} timed out after {}s",
                args.first().unwrap_or(&""),
                started.elapsed().as_secs()
            ))
        })?
        .map_err(|error| KernelError::Git(format!("could not run git: {error}")))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if stderr.is_empty() { stdout } else { stderr };
        return Err(KernelError::Git(format!(
            "git {} failed: {}",
            args.join(" "),
            if detail.is_empty() {
                format!("exit {}", output.status)
            } else {
                detail
            }
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}
