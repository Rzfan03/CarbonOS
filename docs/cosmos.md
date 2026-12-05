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

## Desktop (Pluto)

Pluto adalah desktop environment Cosmos (`com.cosmos.pluto`, repo
`cosmos-env/cosmos-pluto`): wallpaper pegunungan senja, rail kaca di kiri
(jam, ikon aplikasi, sesi), launcher pencarian di tengah (tombol Search,
Ctrl+K, atau Meta), dan window yang bisa diseret. Bawaannya: **Venus**
(file manager — sidebar Places, breadcrumb, grid/list, membaca VFS asli
lewat kernel bridge), **Calculator** (evaluator aman tanpa `eval()`),
**Web Browser** (address bar + history + start page), **Dashboard**
(jam, kalender+event, cuaca, notifikasi), **Ghostty** (terminal emulator:
tabs, splits, tema, config `~/.config/ghostty/config`, shell Cosmos asli
per pane), dan **Settings**. Dari TTY:
`os de start`; kembali ke TTY dari tombol Switch to TTY di Pluto
(service tetap jalan). Paket Atlas-nya adalah snapshot portabel;
implementasi kanoniknya di `src/de/`. Launcher menampilkan aplikasi
bawaan **dan semua paket Atlas yang terinstall** (dari DB Atlas +
`/apps/<id>/current`) — klik untuk membukanya di window. Kustomisasi
penuh lewat Settings (persisten di `~/.config/pluto/settings.json`):
tema (default **monochrome**), warna aksen, wallpaper (vortex foto
default, pegunungan, aurora, solid, URL custom), opacity/blur kaca,
posisi rail, widget jam/sesi, format 24 jam, dan animasi GSAP.
Klasifikasi paket di launcher mengikuti `docs/linux-layers.md`:
bootloader/kernel/shell adalah profil lapisan bawah — tidak tampil di
DE sama sekali (bukan launcher, bukan Settings), dipilih dari TTY;
tool CLI membuka TTY. Settings Pluto hanya berisi pengaturan DE. Berpindah DE ↔ TTY menjaga sesi
yang sama: Terminal tetap ter-mount tersembunyi di belakang Pluto,
jadi tidak login ulang dan history/cwd utuh.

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
