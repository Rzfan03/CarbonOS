use cosmos_kernel::uapi::{ArchiveEntry, CommandReport, CreateReport, DownloadReport, ExtractionReport, FsDu,
    FsEntry, FsStat, FsWalkEntry, HttpResponse, KernelStatus, NetInterface, RepoHead, SeedReport,
    SysSnapshot, WatchReport};
use cosmos_kernel::Kernel;
use std::collections::BTreeMap;
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

const MAX_WRITE: usize = 32 * 1024 * 1024;

struct KernelState {
    kernel: Arc<Kernel>,
}

fn fail(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    app_version: &'static str,
    kernel_version: &'static str,
    platform: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        app_version: env!("CARGO_PKG_VERSION"),
        kernel_version: cosmos_kernel::VERSION,
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[tauri::command]
async fn kernel_status(state: State<'_, KernelState>) -> Result<KernelStatus, String> {
    Ok(state.kernel.status())
}

#[tauri::command]
async fn fs_list(state: State<'_, KernelState>, path: String) -> Result<Vec<FsEntry>, String> {
    state.kernel.vfs().list(&path).map_err(fail)
}

#[tauri::command]
async fn fs_stat(state: State<'_, KernelState>, path: String) -> Result<FsStat, String> {
    state.kernel.vfs().stat(&path).map_err(fail)
}

#[tauri::command]
async fn fs_exists(state: State<'_, KernelState>, path: String) -> Result<bool, String> {
    Ok(state.kernel.vfs().exists(&path))
}

#[tauri::command]
async fn fs_read(state: State<'_, KernelState>, path: String) -> Result<String, String> {
    state
        .kernel
        .vfs()
        .read_text(&path, 8 * 1024 * 1024)
        .map_err(fail)
}

#[tauri::command]
async fn fs_write(state: State<'_, KernelState>, path: String, content: String) -> Result<u64, String> {
    state
        .kernel
        .vfs()
        .write_text(&path, &content, MAX_WRITE)
        .map_err(fail)
}

#[tauri::command]
async fn fs_write_atomic(
    state: State<'_, KernelState>,
    path: String,
    content: String,
) -> Result<u64, String> {
    state
        .kernel
        .vfs()
        .write_text_atomic(&path, &content, MAX_WRITE)
        .map_err(fail)
}

#[tauri::command]
async fn fs_mkdir(state: State<'_, KernelState>, path: String) -> Result<(), String> {
    state.kernel.vfs().mkdir(&path).map_err(fail)
}

#[tauri::command]
async fn fs_remove(
    state: State<'_, KernelState>,
    path: String,
    recursive: bool,
) -> Result<(), String> {
    state.kernel.vfs().remove(&path, recursive).map_err(fail)
}

#[tauri::command]
async fn fs_rename(state: State<'_, KernelState>, from: String, to: String) -> Result<(), String> {
    state.kernel.vfs().rename(&from, &to).map_err(fail)
}

#[tauri::command]
async fn fs_copy(state: State<'_, KernelState>, from: String, to: String) -> Result<(), String> {
    state.kernel.vfs().copy(&from, &to).map_err(fail)
}

#[tauri::command]
async fn fs_walk(
    state: State<'_, KernelState>,
    path: String,
    max_depth: usize,
) -> Result<Vec<FsWalkEntry>, String> {
    state
        .kernel
        .vfs()
        .walk(&path, max_depth)
        .map_err(fail)
}

#[tauri::command]
async fn fs_link(
    state: State<'_, KernelState>,
    target: String,
    link: String,
) -> Result<(), String> {
    state.kernel.vfs().link(&target, &link).map_err(fail)
}

#[tauri::command]
async fn fs_chmod(state: State<'_, KernelState>, path: String, mode: u32) -> Result<(), String> {
    state.kernel.vfs().chmod(&path, mode).map_err(fail)
}

#[tauri::command]
async fn fs_du(state: State<'_, KernelState>, path: String) -> Result<FsDu, String> {
    state.kernel.vfs().du(&path).map_err(fail)
}#[tauri::command]
async fn fs_hash(state: State<'_, KernelState>, path: String) -> Result<String, String> {
    state.kernel.vfs().sha256(&path).map_err(fail)
}

#[tauri::command]
async fn sys_snapshot(state: State<'_, KernelState>) -> Result<SysSnapshot, String> {
    state.kernel.sys_snapshot().map_err(fail)
}

#[tauri::command]
async fn sys_probe_interval(state: State<'_, KernelState>) -> Result<u64, String> {
    Ok(state.kernel.sys_probe_interval())
}

#[tauri::command]
async fn net_interfaces(state: State<'_, KernelState>) -> Result<Vec<NetInterface>, String> {
    Ok(state.kernel.net_interfaces())
}

#[tauri::command]
async fn net_public_ip(state: State<'_, KernelState>) -> Result<String, String> {
    state.kernel.net_public_ip().await.map_err(fail)
}

#[tauri::command]
async fn net_http(
    state: State<'_, KernelState>,
    method: String,
    url: String,
    headers: Option<BTreeMap<String, String>>,
    body: Option<String>,
) -> Result<HttpResponse, String> {
    state
        .kernel
        .net_http(&method, &url, headers.unwrap_or_default(), body)
        .await
        .map_err(fail)
}

#[tauri::command]
async fn net_download(
    state: State<'_, KernelState>,
    url: String,
    dest: String,
) -> Result<DownloadReport, String> {
    state.kernel.net_download(&url, &dest).await.map_err(fail)
}

#[tauri::command]
async fn net_ping(
    state: State<'_, KernelState>,
    host: String,
    count: Option<u8>,
) -> Result<CommandReport, String> {
    state
        .kernel
        .net_ping(&host, count.unwrap_or(4))
        .await
        .map_err(fail)
}

#[tauri::command]
async fn net_trace(state: State<'_, KernelState>, host: String) -> Result<CommandReport, String> {
    state.kernel.net_trace(&host).await.map_err(fail)
}

#[tauri::command]
async fn net_ports(state: State<'_, KernelState>) -> Result<CommandReport, String> {
    state.kernel.net_ports().await.map_err(fail)
}

#[tauri::command]
async fn net_wifi_scan(state: State<'_, KernelState>) -> Result<CommandReport, String> {
    state.kernel.net_wifi_scan().await.map_err(fail)
}

#[tauri::command]
async fn net_wifi_join(
    state: State<'_, KernelState>,
    ssid: String,
    password: Option<String>,
) -> Result<CommandReport, String> {
    state
        .kernel
        .net_wifi_join(&ssid, password.as_deref())
        .await
        .map_err(fail)
}

#[tauri::command]
async fn archive_peek(
    state: State<'_, KernelState>,
    path: String,
) -> Result<Vec<ArchiveEntry>, String> {
    state.kernel.archive_peek(&path).map_err(fail)
}

#[tauri::command]
async fn archive_extract(
    state: State<'_, KernelState>,
    archive: String,
    dest: String,
) -> Result<ExtractionReport, String> {
    state
        .kernel
        .archive_extract(&archive, &dest)
        .map_err(fail)
}

#[tauri::command]
async fn archive_create(
    state: State<'_, KernelState>,
    archive: String,
    cwd: String,
    sources: Vec<String>,
) -> Result<CreateReport, String> {
    state
        .kernel
        .archive_create(&archive, &cwd, &sources)
        .map_err(fail)
}

#[tauri::command]
async fn archive_create_atlas(
    state: State<'_, KernelState>,
    archive: String,
    source: String,
) -> Result<CreateReport, String> {
    state
        .kernel
        .archive_create_atlas(&archive, &source)
        .map_err(fail)
}

#[tauri::command]
async fn git_sync(
    state: State<'_, KernelState>,
    dest: String,
    url: String,
    branch: String,
) -> Result<RepoHead, String> {
    state
        .kernel
        .git_sync(&dest, &url, &branch)
        .await
        .map_err(fail)
}

#[tauri::command]
async fn git_head(
    state: State<'_, KernelState>,
    dest: String,
) -> Result<Option<RepoHead>, String> {
    state.kernel.git_head(&dest).await.map_err(fail)
}

#[tauri::command]
async fn atlas_seed(state: State<'_, KernelState>) -> Result<SeedReport, String> {
    state.kernel.seed_registry().await.map_err(fail)
}

#[tauri::command]
async fn watch_start(
    state: State<'_, KernelState>,
    paths: Vec<String>,
) -> Result<WatchReport, String> {
    state.kernel.watch_start(&paths).map_err(fail)
}

#[tauri::command]
async fn watch_stop(state: State<'_, KernelState>) -> Result<WatchReport, String> {
    Ok(state.kernel.watch_stop())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let kernel = cosmos_kernel::start(root)?;
            let mut events = kernel.events().subscribe();
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    match events.recv().await {
                        Ok(event) => {
                            let _ = handle.emit("cosmos:kernel", event);
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });
            app.manage(KernelState {
                kernel: Arc::new(kernel),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            kernel_status,
            fs_list,
            fs_stat,
            fs_exists,
            fs_read,
            fs_write,
            fs_write_atomic,
            fs_mkdir,
            fs_remove,
            fs_rename,
            fs_copy,
            fs_walk,
            fs_link,
            fs_chmod,
            fs_du,
            fs_hash,
            sys_snapshot,
            sys_probe_interval,
            net_interfaces,
            net_public_ip,
            net_http,
            net_download,
            net_ping,
            net_trace,
            net_ports,
            net_wifi_scan,
            net_wifi_join,
            archive_peek,
            archive_extract,
            archive_create,
            archive_create_atlas,
            git_sync,
            git_head,
            atlas_seed,
            watch_start,
            watch_stop
        ])
        .run(tauri::generate_context!())
        .expect("error while running Cosmos");
}
