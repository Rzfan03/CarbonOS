//! Cosmos kernel: sandboxed VFS, drivers, event bus, and the syscall surface
//! consumed by the Tauri host. This crate has no dependency on Tauri or any UI.

pub mod drivers;
pub mod error;
pub mod event;
pub mod fs;
pub mod init;
pub mod kernel;
pub mod security;
pub mod uapi;

pub use init::start;
pub use kernel::Kernel;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");
