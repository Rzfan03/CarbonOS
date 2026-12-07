# CarbonOS — AGENTS.md

CarbonOS adalah OS Linux asli yang bisa di-boot (bukan simulasi web).
Namanya dari carbon yang ringan — selaras target performa project ini.
Repo GitHub saat ini masih `Rzfan03/Cosmos` (slug belum diganti).
Mulai dari nol: prototipe Tauri/web lama
(`src-tauri/`, `registry-src/`, simulasi DE) dibuang — jangan dihidupkan
lagi kecuali user meminta eksplisit. Aturan lapisannya tetap relevan:
bootloader/kernel/init bukan aplikasi DE.

## Keputusan terkunci

| Hal | Keputusan |
|---|---|
| Base | Arch Linux, x86_64, profil `archiso` turunan `releng` |
| Tujuan | Cepat + stabil di hardware nyata; daily driver dan gaming |
| Boot pertama | Berakhir di TTY/login. DE opsional, diinstall belakangan |
| Kernel | Dua pilihan di bootloader: LTS (default harian) + satu kernel gaming |
| Build | GitHub Actions; hasil rilis = ISO + `sha256` + daftar paket |
| Init | systemd (bawaan Arch). Jangan bikin init sendiri |

Kernel gaming Zen vs CachyOS **belum** dipilih: putuskan dengan
benchmark boot + game nyata, catat di `docs/` (ADR), lalu kunci di sini.
Jangan klaim "lebih cepat" tanpa data fps/1% low dari mesin uji.

## Belum ada — jangan diasumsikan

Repo masih kosong: belum ada profil archiso, workflow, Makefile,
PKGBUILD, installer, atau test. Jangan mengarang perintah (`make iso`,
`npm run build`, dsb. dari proyek lama sudah tidak berlaku).

Perintah build yang direncanakan, begitu profilnya dibuat:

```bash
mkarchiso -v -r -w /tmp/archiso-tmp -o out/ iso/   # iso/ = profil, belum ada
```

Saat entrypoint pertama benar-benar dibuat, tulis perintah persisnya
di file ini pada commit yang sama.

## Struktur profil archiso (target)

- `iso/packages.x86_64` — satu paket per baris; ini daftar paket live
  system sekaligus sumber kebenaran ukuran ISO. Tambah paket = tambah
  baris, bukan script install terpisah.
- `iso/airootfs/` — isi `/` live system; file di sini menimpa file paket.
- `iso/profiledef.sh` — `file_permissions` wajib benar untuk `/root`,
  `.ssh`, dan path sensitif lain (default `644` terlalu terbuka).
- `iso/pacman.conf` — hanya untuk build, bukan yang dipakai live system.
  Repo kustom ditaruh di atas repo Arch; `multilib` perlu untuk gaming.
- Multi-kernel didukung archiso: semua `vmlinuz-*`/`initramfs-*.img`
  masuk ISO dan FAT image UEFI — buat entry bootloader untuk keduanya.
- Naikkan `cow_spacesize=` di konfigurasi bootloader bila live system
  sesak (default 256 MiB); install dari live media cepat penuh.

## Build di GitHub Actions

- Arch itu rolling: ISO hari ini ≠ besok. Pin perilaku lewat daftar
  paket + tanggal mirror, dan rekam versi paket di catatan rilis.
  Update paket besar (kernel/Mesa) adalah perubahan yang diuji,
  bukan kejutan otomatis.
- `mkarchiso` butuh root, loop device, dan mount. **Uji kemampuan
  runner dulu** — jangan asumsikan `ubuntu-latest` biasa bisa.
  Jika tidak bisa, pakai runner VM/self-hosted; jangan pura-pura build
  berhasil hanya karena workflow hijau tanpa ISO.
- Jangan `rm -rf` work dir build yang terinterupsi sebelum memeriksa
  `findmnt` — mount bind di dalamnya bisa menghapus data host.
- Secret (kunci signing ISO/paket) hanya di GitHub Secrets/environment,
  tidak pernah di repo. ISO unsigned tetap boleh untuk pengujian QEMU.
- Cache: work dir `/tmp` di tmpfs mempercepat build; artefak antar-run
  hanya untuk hasil akhir, bukan jalan pintas melewati verifikasi.

## Lapisan & batasan

UEFI → bootloader (GRUB/systemd-boot; pilih satu, kunci di ADR) →
kernel LTS/gaming → systemd → TTY/getty + shell → (opsional) display
server + DE. DE hanya boleh aplikasi user-space; ia meminta layanan ke
kernel lewat syscall/DBus, tidak pernah menyentuh Ring 0.

- Boot default = kernel LTS. Kernel gaming adalah pilihan opt-in.
- Kedua kernel butuh headers + DKMS (mis. modul NVIDIA) — kernel baru
  yang belum bisa memuat driver GPU dianggap belum selesai.
- Target filesystem: btrfs + snapshot sebelum update sistem, supaya
  update kernel/Mesa yang gagal bisa di-rollback. Ini target, belum
  terimplementasi — uji rollback sebelum mengklaimnya di rilis.
- Installer belum diputuskan (Calamares vs skrip kustom). Live ISO yang
  boot ≠ sistem terinstall yang benar; keduanya diuji terpisah.
- Secure Boot: hanya bila bootloader/kernel/module ditandatangani.
  Jangan setengah jalan: ISO yang tidak menandatangani apa pun harus
  dikatakan begitu, bukan diklaim aman.

## Performa & gaming: aturan main

- Ukur dulu, tweak belakangan: bandingkan fps + 1% low sebelum/sesudah
  di game dan skenario yang sama. Tanpa angka, perubahan dianggap belum
  terbukti — bukan "optimasi".
- Yang biasanya menentukan: kernel/Mesa/driver terbaru yang teruji,
  Vulkan + pustaka 32-bit (`multilib`), Gamescope, GameMode, MangoHud.
  Jadikan itu profil opsional (`carbonos-gaming`), bukan bawaan ISO TTY
  yang menggelembungkan ukuran dan waktu boot.
- Hindari snake oil: `sysctl` gaming acak dari internet, mematikan
  layanan systemd membabi buta, `-march=native` global (mengunci ke
  mesin build, merusak portabilitas dan rolling update).
- Potong modul kernel hanya dengan matriks hardware uji (Intel/AMD GPU,
  NVIDIA, Wi-Fi, suspend/resume). Stabilitas > hemat beberapa MB.
- zram boleh, ukurannya dari RAM nyata; jangan gandakan swap btrfs/zram
  tanpa alasan terukur.

## Verifikasi sebelum klaim selesai

Belum ada test suite. Gerbang minimum untuk setiap perubahan profil:

1. `shellcheck` untuk semua script yang dibuat (profil, CI, installer).
2. Build ISO sukses di CI dari runner bersih, bukan hanya lokal.
3. Boot UEFI di QEMU (`run_archiso -i <iso>`) sampai prompt TTY,
   untuk **kedua** kernel; `systemctl --failed` kosong.
4. sha256 ISO diterbitkan bersama artefak; ISO gagal boot = rilis gagal.
5. Sebelum rilis pertama: install smoke test di VM disk bersih +
   satu boot ulang dari disk, bukan hanya live boot.

## Urutan kerja pertama

1. Profil archiso minimal: TTY, network, tool dasar, branding seperlunya.
2. Workflow GitHub Actions: build ISO + boot QEMU + checksum.
3. Dua kernel + entri fallback; uji DKMS/GPU di keduanya.
4. Instalasi nyata disk bersih, lalu snapshot/rollback btrfs.
5. Profil gaming opsional, baru DE opsional (KDE Plasma kandidat utama)
   sebagai paket, bukan bawaan.
