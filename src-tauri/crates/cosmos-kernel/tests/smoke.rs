use cosmos_kernel::init;

#[tokio::test]
async fn boots_sandbox_seeds_registry_and_unpacks_a_bundle() {
    let dir = tempfile::tempdir().expect("tempdir");
    let kernel = init::start(dir.path().to_path_buf()).expect("kernel init");

    assert!(kernel.vfs().exists("/etc/atlas"));
    assert!(kernel.vfs().exists("/var/service"));
    assert!(kernel.vfs().exists("/apps"));

    let os_release = kernel
        .vfs()
        .read_text("/etc/os-release", 64 * 1024)
        .expect("os-release");
    assert!(os_release.contains("ID=cosmos"));
    assert!(os_release.contains("LOGO=cosmos"));
    let logo = kernel
        .vfs()
        .read_text("/usr/share/cosmos/logo.txt", 64 * 1024)
        .expect("logo");
    assert!(logo.contains("( @ )"));

    let _seed = kernel.seed_registry().await.expect("seed registry");
    let index_path = "/var/atlas/repos/cosmos/atlas-index.json";
    assert!(kernel.vfs().exists(index_path));
    let index = kernel.vfs().read_text(index_path, 1024 * 1024).expect("index");
    assert!(index.contains("\"com.cosmos.notes\""));
    assert!(index.contains("\"com.cosmos.calc\""));

    let bundle = "/var/atlas/repos/cosmos/packages/com.cosmos.notes-1.2.0.atlas";
    let entries = kernel.archive_peek(bundle).expect("peek bundle");
    assert!(entries.iter().any(|entry| entry.name == "app.json"));
    assert!(entries.iter().any(|entry| entry.name == "index.html"));

    let hash = kernel.vfs().sha256(bundle).expect("bundle hash");
    assert_eq!(hash.len(), 64);
    assert!(index.contains(&hash[..12]));

    let report = kernel
        .archive_extract(bundle, "/apps/smoke-notes")
        .expect("extract bundle");
    assert!(report.files >= 2);
    assert!(kernel.vfs().exists("/apps/smoke-notes/app.json"));
    assert!(kernel.vfs().exists("/apps/smoke-notes/index.html"));

    let manifest = kernel
        .vfs()
        .read_text("/apps/smoke-notes/app.json", 64 * 1024)
        .expect("manifest");
    assert!(manifest.contains("\"version\": \"1.2.0\""));
}

#[test]
fn refuses_paths_outside_the_sandbox() {
    let dir = tempfile::tempdir().expect("tempdir");
    let kernel = init::start(dir.path().to_path_buf()).expect("kernel init");
    assert!(kernel.vfs().read_text("/../../etc/passwd", 1024).is_err());
    assert!(kernel.vfs().remove("/etc", true).is_err());
    assert!(kernel.vfs().remove("/", true).is_err());
}
