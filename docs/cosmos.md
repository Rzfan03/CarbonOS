# Cosmos

Cosmos adalah sistem operasi berbasis web: OS-nya sendiri (bootloader,
kernel, init, shell, package manager) berjalan sebagai aplikasi web yang
di-host Tauri, dengan kernel Rust sungguhan di balik IPC.

Arsitektur berlapisnya (firmware → bootloader → kernel → init → TTY/shell →
display → DE) dan pemetaannya ke komponen Cosmos didokumentasikan di
[`docs/linux-layers.md`](linux-layers.md) — pegangan tetap: paket
bootloader/kernel/shell adalah profil lapisan bawah, **bukan** aplikasi DE.

## Stack

| Lapis | Teknologi |
| --- | --- |
| UI | SolidJS + TypeScript |
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`) |
| Window/host | Tauri v2 (WebKitGTK di Linux) |
| Kernel | Rust crate `cosmos-kernel` (`sysinfo`, `tokio`, `notify`, `std::process::Command`) — dikompilasi native oleh host Tauri |
| Package manager | Atlas (bundle `.atlas` = ZIP `app/app.json` + payload, registry git/seed) |
| Init | Spacenite (`src/init/spacenite.ts`, model runit: 3 stage, `/etc/sv`, `/var/service`) |
| Bootloader | SpaceBootLoader (`src/boot/SpaceBootLoader.tsx`, teks full-width tengah) |
| Shell | Custom TS shell (`src/shell/`) bernama `zsh` secara default — bukan binary zsh host; lihat `os shell` |

Catatan jujur soal stack:

- **GSAP** pernah dipakai Space bootloader lama; dicabut saat pivot TTY-only
  (bootloader sekarang teks statis, tanpa animasi JS).
- **WASM** belum dipakai: kernel Rust jalan native di proses host Tauri,
  bukan wasm. Rencana wasm hanya bila kernel perlu pindah ke browser murni.

`sys reboot` (alias `reboot`, dengan atau tanpa `--yes`) berperilaku
seperti reboot asli: stage 3 Spacenite ditunggu selesai, cache volatile
(`/var/atlas/cache`, `/var/atlas/tmp`) dibersihkan, lalu kembali ke
SpaceBootLoader untuk boot baru. Data persisten (home, history, aplikasi
terpasang, checkout registry) tidak ikut terhapus.

## Identitas sistem (penting)

Yang terdeteksi sebagai OS adalah **Cosmos**, bukan OS host Tauri:

- `os` → `Cosmos 0.1.0 "Aster"` (dari `kernel.appInfo()`)
- `kernel` → `cosmos-kernel <versi>`
- `host` → hostname/arch mesin host (telemetri `sysinfo`, bukan identitas OS)

Logo resmi Cosmos adalah huruf C dari bintang dengan black hole `(@)`
di tengahnya (bentuk luar angkasa) — sumber tunggal di `src/lib/logo.ts`, dipakai banner
fastfetch/sys info. Kernel juga men-seed `/etc/os-release`
(`ID=cosmos`, `LOGO=cosmos`, `VERSION_CODENAME=Aster`) dan
`/usr/share/cosmos/logo.txt`, supaya alat yang membaca os-release
(fastfetch, dsb.) mendeteksi Cosmos, bukan OS host.

Sumber kebenaran: `kernel.appInfo()` / `kernel.status()` dari bridge
(`src/lib/bridge.ts`), bukan `snapshot.osVersion`/`snapshot.kernel` milik
host. Jangan tampilkan OS host (mis. Void/Ubuntu) sebagai OS Cosmos —
dijaga test di `src/shell/commands/sys.test.ts`.

## Arsitektur singkat

- `src/boot/SpaceBootLoader.tsx` — menu boot teks → tty1.
- `src/init/spacenite.ts` — init userspace: stage 1–3, supervisor, respawn/backoff.
- `src/ui/Terminal.tsx` — tty1: login `cosmos`, prompt per-shell, editor overlay.
- `src/shell/` — parser + command domains (`fs text pack sys user perm net os atlas`).
- `src/atlas/` — Atlas engine: repo git/seed, index, resolver semver, install transaction.
- `src/lib/bridge.ts` — typed IPC ke kernel Rust (`#[tauri::command]` di host).
- `src-tauri/crates/cosmos-kernel/` — kernel: VFS sandbox, drivers (sys/net/archive/git/seed/watch), syscall surface.
- `registry-src/` — sumber paket seed; `scripts/build-registry.mjs` → `src-tauri/resources/registry/`.
- Login manager (`orbit-login-manager`) dan desktop environment adalah
  paket/repo terpisah, bukan default: TTY adalah tampilan akhir Cosmos
  sampai user menginstallnya lewat Atlas.

## Bootloader

SpaceBootLoader sendiri bergaya GRUB secara default. Lima boot manager
upstream tersedia sebagai paket Atlas `com.cosmos.bootloader.*` (repo
`cosmos-env/cosmos-{grub2,systemd-boot,refind,limine,efi-stub}`, kind tool,
topics `bootloader atlas-tool`). Gayanya diganti dengan
`bootloader set <name>` — persisten di `/home/cosmos/.cosmos-bootloader`
dan diterapkan SpaceBootLoader pada kunjungan berikutnya, meniru menu
upstream-nya 1:1 dari screenshot kanonik (Wikimedia Commons; efi-stub
memang tidak punya menu). Template config upstream (`.config/`) ada di
tiap paket.

## Desktop (KDE)

KDE adalah desktop environment Cosmos (`com.cosmos.kde`, repo
`cosmos-env/cosmos-kde`): panel Plasma di bawah (Kickoff, task manager,
system tray, jam+kalender), wallpaper banana dari KDE Linux, ikon dan
skema warna **Breeze** resmi. Bawaannya: **Dolphin** (file manager),
**KCalc**, **Konsole** (terminal: tabs, splits, tema, config
`~/.config/kde/konsolerc`), **Kate** (editor), **Discover** (software
center Atlas), dan **System Settings** (Appearance, Wallpaper, Panel,
Widgets, Fonts & motion, Applications, About). Dari TTY: `os de start`;
bila `orbit-login-manager` terinstall, greeter orbit muncul dulu.
Kembali ke TTY dari Kickoff/tray tanpa login ulang — sesi TTY tetap
ter-mount di belakang DE. Kustomisasi (tema Breeze, aksen, wallpaper,
panel, widget, skala font, animasi GSAP) persisten di
`~/.config/kde/kde-settings.json`.

## Shell

Default `zsh` (nama + prompt upstream `%m%#`, dirender `{host}%`). Tiap shell adalah
paket Atlas `com.cosmos.shell.<name>` (repo `cosmos-env/cosmos-<name>`,
`kind: shell`, topics GitHub `shell atlas-shell cosmos-shell <name>`).
Gonta-ganti: `atlas install <name>` lalu `os shell set <name>` — persisten
di `/home/cosmos/.cosmos-shell`, prompt diambil dari `shell.json` paket
bila terinstall. Tiap repo shell juga membawa `.config/` berisi file config
default upstream-nya (mis. fish `config.fish`, elvish `rc.elv`, nushell
`config.nu`/`env.nu`); salinan terpasangnya ada di `app/.config/` paket. Tambah paket baru selalu lewat skill `add-package`
(+ repo baru di org `cosmos-env`).
