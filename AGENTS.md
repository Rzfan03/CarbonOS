# CarbonOS — AGENTS.md

## Konteks 30 detik (baca ini dulu)

CarbonOS adalah OS Linux asli yang bisa di-boot, dibangun di atas
**Arch Linux x86_64**. Namanya dari *carbon* yang ringan — selaras
dengan tujuan project ini: **cepat dan stabil untuk daily driver
sekaligus gaming**. Repo GitHub: `Rzfan03/CarbonOS`, branch `main`.

Riwayat singkat supaya tidak salah konteks:

- Nama awal project ini **Cosmos**, dan prototipe pertamanya adalah
  OS simulasi berbasis web (Tauri + SolidJS + Rust). Prototipe itu
  **sudah dihapus total** dari repo; jangan dihidupkan lagi kecuali
  user meminta eksplisit. Satu aturan lamanya tetap berlaku:
  bootloader, kernel, dan init **bukan** aplikasi desktop.
- Yang dibangun sekarang adalah OS Linux sungguhan, bukan simulasi:
  ISO yang di-boot mesin/VM, dengan kernel Linux asli.

## Status saat ini (fakta, bukan rencana)

- Repo berisi file ini, profil `iso/` (turunan profil `releng`
  upstream, dikurasi untuk CarbonOS), workflow
  `.github/workflows/build-iso.yml`, dan `.gitignore`. Artefak ISO
  dihasilkan CI sebagai artifact, tidak disimpan di repo.
- **Belum ada:** installer, PKGBUILD, test suite, DE, paket kustom.
  Kernel di ISO saat ini baru `linux-lts` — kernel gaming kedua
  adalah milestone berikutnya, belum masuk profil.
- Jangan mengarang perintah yang belum ada (`make iso`,
  `npm run build`, dll. tidak berlaku — itu sisa proyek lama).
- Perintah build (lokal butuh Arch Linux + `archiso` terinstall):

  ```bash
  sudo mkarchiso -v -r -w /tmp/archiso-tmp -o out/ iso/
  ```

  CI menjalankan build yang sama di container
  `archlinux/archlinux` (privileged) pada push ke `main`,
  dilanjutkan smoke-boot QEMU.

## Keputusan terkunci (jangan diubah tanpa user)

| Hal | Keputusan |
|---|---|
| Base | Arch Linux, x86_64, profil `archiso` turunan `releng` |
| Tujuan | Performa + stabilitas hardware; daily driver dan gaming |
| Boot pertama | Berakhir di TTY/login. DE bersifat opsional, diinstall belakangan |
| Kernel | Dua pilihan di bootloader: LTS (default harian) + satu kernel gaming (opt-in) |
| Init | systemd bawaan Arch. Jangan membuat init system sendiri |
| Build | GitHub Actions; artefak rilis = ISO + `sha256` + daftar paket |

## Belum diputuskan (jangan dikunci sendiri)

Keputusan di bawah ini sengaja **belum** dipilih. Jangan mengklaim
salah satunya sudah final; putuskan dengan bukti, catat sebagai ADR
di `docs/`, lalu pindahkan ke tabel keputusan di atas.

- **Kernel gaming:** `linux-zen` vs CachyOS — pilih lewat benchmark
  boot + game nyata. Tanpa data fps/1% low, jangan klaim "lebih cepat".
- **Bootloader:** GRUB vs systemd-boot — pilih satu, kunci di ADR.
- **Installer:** Calamares vs skrip instalasi kustom — belum dipilih.
  Live ISO yang bisa boot ≠ sistem terinstall yang benar; keduanya
  harus diuji terpisah.
- **Secure Boot:** hanya bila bootloader/kernel/module ditandatangani.
  ISO yang tidak menandatangani apa pun harus dinyatakan begitu,
  bukan diklaim aman.
- **Desktop environment:** belum ada di ISO. KDE Plasma kandidat
  utama, tapi nanti — sebagai paket opsional, bukan bawaan.

## Peta sistem target

```text
UEFI firmware
  → bootloader (GRUB / systemd-boot)        [habis sebelum kernel jalan]
  → kernel: linux-lts (default) | kernel gaming (opt-in)   [Ring 0]
  → init: systemd (PID 1)
  → TTY/login + shell                        [user space]
  → (opsional) display server + DE           [user space]
```

Batasannya: kernel space (Ring 0) memegang hardware; user space
(Ring 3) hanya meminta layanan lewat syscall/DBus. DE adalah kumpulan
aplikasi user space — ia tidak pernah menyentuh Ring 0, dan tidak
pernah menjalankan bootloader/kernel/init sebagai "window".

## Layout repo

Profil `archiso` turunan `releng` dari ArchWiki adalah struktur
resminya; file-file berikut sumber kebenarannya:

- `iso/packages.x86_64` — satu paket per baris; daftar inilah yang
  menentukan isi dan ukuran ISO. Tambah paket = tambah baris.
- `iso/airootfs/` — isi `/` live system; file di sini menimpa file paket.
- `iso/profiledef.sh` — `file_permissions` wajib benar untuk
  `/root`, `.ssh`, dan path sensitif lain (default `644` terlalu terbuka).
- `iso/pacman.conf` — hanya dipakai saat build, bukan untuk live
  system. Repo kustom ditaruh di atas repo Arch; `multilib` wajib
  untuk jalur gaming (pustaka 32-bit).
- Multi-kernel didukung archiso: semua `vmlinuz-*` dan
  `initramfs-*.img` masuk ISO dan FAT image UEFI — buatkan entri
  bootloader untuk kedua kernel.
- Naikkan `cow_spacesize=` di konfigurasi bootloader bila live system
  sesak (default hanya 256 MiB; install dari live media cepat penuh).

## Build & rilis di GitHub Actions

- **Arch itu rolling:** ISO hari ini ≠ ISO besok. Pin perilaku lewat
  daftar paket + tanggal mirror, dan rekam versi paket di catatan
  rilis. Update besar (kernel/Mesa) adalah perubahan yang diuji,
  bukan kejutan otomatis.
- **`mkarchiso` butuh root, loop device, dan mount** — uji kemampuan
  runner sungguhan dulu; jangan asumsikan runner `ubuntu-latest`
  biasa bisa. Bila tidak bisa, pakai runner VM/self-hosted.
  Workflow hijau tanpa ISO yang ter-boot bukan bukti build berhasil.
- **Gotcha:** jangan `rm -rf` work dir build yang terinterupsi
  sebelum memeriksa `findmnt` — mount bind di dalamnya bisa
  menghapus data host.
- Secret (kunci signing ISO/paket) hanya di GitHub Secrets/
  environment, tidak pernah di repo. ISO unsigned tetap sah untuk
  pengujian QEMU.
- Work dir di `/tmp` (tmpfs) mempercepat build. Artefak antar-run
  hanya untuk hasil akhir, bukan jalan pintas melewati verifikasi.

## Aturan performa, gaming & stabilitas

- **Ukur dulu, tweak belakangan:** bandingkan fps + 1% low sebelum
  dan sesudah di game/skenario yang sama. Tanpa angka, perubahan
  belum terbukti — bukan "optimasi".
- Yang biasanya menentukan performa gaming: kernel/Mesa/driver
  terbaru **yang teruji**, Vulkan + `multilib`, Gamescope, GameMode,
  MangoHud. Jadikan itu profil opsional (`carbonos-gaming`), bukan
  bawaan ISO TTY — bawaan yang gemuk memperlambat boot dan update.
- **Hindari snake oil:** `sysctl` gaming acak dari internet,
  mematikan layanan systemd membabi buta, `-march=native` global
  (mengunci ke mesin build, merusak portabilitas dan rolling update).
- Kedua kernel butuh headers + DKMS (mis. modul NVIDIA). Kernel baru
  yang belum bisa memuat driver GPU dianggap belum selesai.
- Target filesystem: **btrfs + snapshot sebelum update sistem**,
  supaya update kernel/Mesa yang gagal bisa di-rollback. Status:
  target, **belum terimplementasi** — uji rollback sungguhan sebelum
  mengklaimnya di catatan rilis.
- Potong modul kernel hanya dengan matriks hardware uji (GPU
  Intel/AMD/NVIDIA, Wi-Fi, suspend/resume). Stabilitas mengalahkan
  hemat beberapa MB.
- zram boleh dipakai, ukurannya dari RAM nyata; jangan menggandakan
  swap btrfs + zram tanpa alasan terukur.

## Verifikasi sebelum klaim selesai

Belum ada test suite. Gerbang minimum untuk setiap perubahan
profil/CI, sebelum bilang "selesai":

1. `shellcheck` untuk semua script yang dibuat (profil, CI, installer).
2. Build ISO sukses di CI dari runner bersih, bukan hanya lokal.
3. Boot UEFI di QEMU (`run_archiso -i <iso>`) sampai prompt TTY,
   untuk **kedua** kernel; `systemctl --failed` kosong.
4. `sha256` ISO diterbitkan bersama artefak. ISO gagal boot = rilis gagal.
5. Sebelum rilis pertama: smoke test install di VM disk bersih +
   satu kali boot ulang dari disk, bukan hanya live boot.

## Langkah kerja berikutnya (urutan yang disarankan)

1. Profil `archiso` minimal: TTY, network, tool dasar, branding seperlunya.
2. Workflow GitHub Actions: build ISO + boot test QEMU + checksum.
3. Dua kernel + entri fallback di bootloader; uji DKMS/GPU di keduanya.
4. Instalasi nyata ke disk bersih, lalu snapshot/rollback btrfs.
5. Baru sesudah itu: profil `carbonos-gaming` opsional, lalu DE
   opsional sebagai paket — bukan bawaan ISO.
