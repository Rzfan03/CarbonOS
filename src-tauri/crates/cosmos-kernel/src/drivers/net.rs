use crate::error::{KernelError, Result};
use crate::event::{EventBus};
use crate::security;
use crate::uapi::{
    CommandReport, DownloadEvent, DownloadReport, HttpResponse, KernelEvent, NetInterface,
};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

const MAX_DOWNLOAD: u64 = 512 * 1024 * 1024;
const MAX_HTTP_BODY: usize = 1024 * 1024;

pub struct NetDriver {
    client: reqwest::Client,
    events: EventBus,
    downloads: AtomicU64,
}

impl NetDriver {
    pub fn new(events: EventBus) -> Result<Self> {
        let client = reqwest::Client::builder()
            .user_agent("Cosmos/0.1 (kernel; +https://cosmos.local)")
            .timeout(Duration::from_secs(30))
            .connect_timeout(Duration::from_secs(10))
            .gzip(true)
            .build()
            .map_err(|error| KernelError::Network(error.to_string()))?;
        Ok(Self {
            client,
            events,
            downloads: AtomicU64::new(1),
        })
    }

    pub async fn http_request(
        &self,
        method: &str,
        url: &str,
        headers: BTreeMap<String, String>,
        body: Option<String>,
    ) -> Result<HttpResponse> {
        security::validate_http_url(url)?;
        let method = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
            .map_err(|_| KernelError::Invalid(format!("unsupported HTTP method {method}")))?;
        let mut request = self.client.request(method, url);
        for (name, value) in headers {
            if name.eq_ignore_ascii_case("host") || name.eq_ignore_ascii_case("content-length") {
                continue;
            }
            request = request.header(name, value);
        }
        if let Some(body) = body {
            request = request.body(body);
        }
        let response = request
            .send()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?;
        let status = response.status();
        let final_url = response.url().to_string();
        let mut header_map = BTreeMap::new();
        for (name, value) in response.headers() {
            header_map.insert(
                name.to_string(),
                String::from_utf8_lossy(value.as_bytes()).to_string(),
            );
        }
        let mut response = response;
        let mut buffer: Vec<u8> = Vec::new();
        let mut truncated = false;
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?
        {
            if buffer.len() + chunk.len() > MAX_HTTP_BODY {
                let remaining = MAX_HTTP_BODY.saturating_sub(buffer.len());
                buffer.extend_from_slice(&chunk[..remaining.min(chunk.len())]);
                truncated = true;
                break;
            }
            buffer.extend_from_slice(&chunk);
        }
        Ok(HttpResponse {
            status: status.as_u16(),
            reason: status.canonical_reason().unwrap_or("").to_string(),
            url: final_url,
            headers: header_map,
            body: String::from_utf8_lossy(&buffer).to_string(),
            truncated,
        })
    }

    pub async fn download(&self, url: &str, dest: &Path) -> Result<DownloadReport> {
        security::validate_http_url(url)?;
        let id = format!("dl-{}", self.downloads.fetch_add(1, Ordering::Relaxed));
        if let Some(parent) = dest.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| KernelError::io(parent, error))?;
        }
        self.events.publish(KernelEvent::Download(DownloadEvent {
            id: id.clone(),
            url: url.to_string(),
            phase: "start".into(),
            downloaded: 0,
            total: None,
        }));

        let result = self.download_inner(&id, url, dest).await;
        match &result {
            Ok(report) => self.events.publish(KernelEvent::Download(DownloadEvent {
                id: id.clone(),
                url: url.to_string(),
                phase: "done".into(),
                downloaded: report.bytes,
                total: Some(report.bytes),
            })),
            Err(error) => {
                self.events.publish(KernelEvent::Download(DownloadEvent {
                    id: id.clone(),
                    url: url.to_string(),
                    phase: "error".into(),
                    downloaded: 0,
                    total: None,
                }));
                self.events.log("error", "net", error.to_string());
            }
        }
        result
    }

    async fn download_inner(&self, id: &str, url: &str, dest: &Path) -> Result<DownloadReport> {
        let response = self
            .client
            .get(url)
            .send()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?;
        if !response.status().is_success() {
            return Err(KernelError::Network(format!(
                "download failed with HTTP {}",
                response.status()
            )));
        }
        let total = response.content_length();
        if let Some(total) = total {
            if total > MAX_DOWNLOAD {
                return Err(KernelError::Network(format!(
                    "download is {} MiB; limit is {} MiB",
                    total / 1024 / 1024,
                    MAX_DOWNLOAD / 1024 / 1024
                )));
            }
        }
        let temp = dest.with_file_name(format!(
            ".{}.part-{}",
            dest.file_name().unwrap_or_default().to_string_lossy(),
            id
        ));
        let mut file = tokio::fs::File::create(&temp)
            .await
            .map_err(|error| KernelError::io(&temp, error))?;
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut response = response;
        let mut last_emit = Instant::now();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?
        {
            downloaded = downloaded.saturating_add(chunk.len() as u64);
            if downloaded > MAX_DOWNLOAD {
                let _ = tokio::fs::remove_file(&temp).await;
                return Err(KernelError::Network("download size limit exceeded".into()));
            }
            hasher.update(&chunk);
            file.write_all(&chunk)
                .await
                .map_err(|error| KernelError::io(&temp, error))?;
            if last_emit.elapsed() >= Duration::from_millis(120) || total == Some(downloaded) {
                self.events.publish(KernelEvent::Download(DownloadEvent {
                    id: id.into(),
                    url: url.into(),
                    phase: "progress".into(),
                    downloaded,
                    total,
                }));
                last_emit = Instant::now();
            }
        }
        file.flush()
            .await
            .map_err(|error| KernelError::io(&temp, error))?;
        file.sync_all()
            .await
            .map_err(|error| KernelError::io(&temp, error))?;
        tokio::fs::rename(&temp, dest)
            .await
            .map_err(|error| KernelError::io(dest, error))?;
        Ok(DownloadReport {
            id: id.into(),
            url: url.into(),
            path: dest.display().to_string(),
            bytes: downloaded,
            sha256: hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>(),
        })
    }

    pub async fn public_ip(&self) -> Result<String> {
        let response = self
            .client
            .get("https://api.ipify.org")
            .timeout(Duration::from_secs(6))
            .send()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?;
        if !response.status().is_success() {
            return Err(KernelError::Network(format!(
                "public IP lookup returned HTTP {}",
                response.status()
            )));
        }
        let body = response
            .text()
            .await
            .map_err(|error| KernelError::Network(error.to_string()))?;
        Ok(body.trim().to_string())
    }

    pub fn interfaces(&self) -> Vec<NetInterface> {
        crate::drivers::sys::network_interfaces()
    }

    pub async fn ping(&self, host: &str, count: u8) -> Result<CommandReport> {
        security::validate_host(host)?;
        let count = count.clamp(1, 20).to_string();
        self.run_tool(
            "ping",
            &["-n", "-c", count.as_str(), "-W", "2", host],
            Duration::from_secs(30),
        )
        .await
    }

    pub async fn trace(&self, host: &str) -> Result<CommandReport> {
        security::validate_host(host)?;
        let direct = self
            .run_tool(
                "traceroute",
                &["-n", "-m", "20", "-w", "2", host],
                Duration::from_secs(60),
            )
            .await;
        if direct.is_ok() {
            direct
        } else {
            self.run_tool(
                "tracepath",
                &["-n", host],
                Duration::from_secs(60),
            )
            .await
        }
    }

    pub async fn ports(&self) -> Result<CommandReport> {
        self.run_tool("ss", &["-tuln"], Duration::from_secs(15))
            .await
    }

    pub async fn wifi_scan(&self) -> Result<CommandReport> {
        self.run_tool(
            "nmcli",
            &[
                "-t",
                "-f",
                "IN-USE,SSID,SIGNAL,SECURITY",
                "device",
                "wifi",
                "list",
            ],
            Duration::from_secs(30),
        )
        .await
    }

    pub async fn wifi_join(&self, ssid: &str, password: Option<&str>) -> Result<CommandReport> {
        security::validate_ssid(ssid)?;
        let mut args: Vec<String> = vec![
            "--wait".into(),
            "45".into(),
            "device".into(),
            "wifi".into(),
            "connect".into(),
            ssid.into(),
        ];
        if let Some(password) = password {
            if !password.is_empty() {
                if password.chars().any(char::is_control) {
                    return Err(KernelError::Invalid("invalid Wi-Fi password".into()));
                }
                args.push("password".into());
                args.push(password.into());
            }
        }
        let refs: Vec<&str> = args.iter().map(String::as_str).collect();
        self.run_tool("nmcli", &refs, Duration::from_secs(60)).await
    }

    async fn run_tool(&self, program: &str, args: &[&str], timeout: Duration) -> Result<CommandReport> {
        let started = Instant::now();
        let mut command = Command::new(program);
        command
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let output = match tokio::time::timeout(timeout, command.output()).await {
            Ok(Ok(output)) => output,
            Ok(Err(error)) if error.kind() == std::io::ErrorKind::NotFound => {
                return Err(KernelError::Unsupported(format!(
                    "{program} is not installed on this host"
                )))
            }
            Ok(Err(error)) => return Err(KernelError::Internal(error.to_string())),
            Err(_) => {
                return Err(KernelError::Network(format!(
                    "{program} timed out after {}s",
                    timeout.as_secs()
                )))
            }
        };
        let report = CommandReport {
            program: program.into(),
            args: args.iter().map(|value| value.to_string()).collect(),
            code: output.status.code(),
            stdout: String::from_utf8_lossy(&output.stdout).to_string(),
            stderr: String::from_utf8_lossy(&output.stderr).to_string(),
            duration_ms: started.elapsed().as_millis() as u64,
        };
        if !output.status.success() && report.stdout.trim().is_empty() {
            return Err(KernelError::Network(if report.stderr.trim().is_empty() {
                format!("{program} exited with {}", output.status)
            } else {
                report.stderr.trim().to_string()
            }));
        }
        self.events.log(
            "info",
            "net",
            format!("{program} finished in {}ms", report.duration_ms),
        );
        Ok(report)
    }
}
