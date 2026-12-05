# Arsitektur Berlapis Linux — dan Pemetaannya ke Cosmos

Dokumen ini pegangan tetap: alasan mengapa bootloader, kernel, dan shell
**tidak pernah** menjadi aplikasi di dalam Desktop Environment (DE), dan
bagaimana lapisan-lapisan itu dipetakan di Cosmos.

Sistem operasi Linux bekerja dengan arsitektur berlapis: setiap lapisan
memiliki tugas spesifik dan hanya berkomunikasi dengan lapisan di bawah
atau di atasnya. Ruang kerjanya terbagi tegas menjadi dua dunia:

- **Kernel Space (Ring 0)** — hak akses penuh ke perangkat keras.
- **User Space (Ring 3)** — ruang aplikasi biasa dengan hak akses terbatas
  demi keamanan; aplikasi meminta layanan kernel lewat **syscall**.

| Lapisan | Lokasi memori | Contoh komponen | Bisa dijalankan/ditutup dari DE? |
| --- | --- | --- | --- |
| 1. Hardware & Firmware | Chip motherboard | CPU, RAM, UEFI | Tidak (fisik & pra-OS) |
| 2. Bootloader | RAM (sementara) | GRUB, systemd-boot | Tidak (selesai sebelum kernel aktif) |
| 3. Kernel | Kernel Space (Ring 0) | vmlinuz, driver, DRM | Tidak (pengendali utama sistem) |
| 4. Init System | User Space (Ring 3) | systemd (PID 1) | Tidak (mematikannya = sistem crash) |
| 5. TTY & Shell | User Space (Ring 3) | /dev/tty1, agetty, bash/zsh | Berjalan paralel; dari DE via terminal emulator (pty) |
| 6. Display Server / WM | User Space (Ring 3) | Xorg, Wayland (KWin/Mutter) | Ya (restart = seluruh sesi grafis reset) |
| 7. Desktop Environment | User Space (Ring 3) | plasmashell, gnome-shell, file manager | Ya (kumpulan proses aplikasi biasa) |

## Fase 1: Pra-OS & Kernel Space (Ring 0)

Semua komponen fase ini berjalan sebelum sistem operasi siap digunakan.
Mereka tidak memiliki antarmuka aplikasi biasa dan tidak terikat DE.

### Firmware (BIOS / UEFI)

- Saat tombol power ditekan, CPU membaca instruksi pertama dari chip ROM.
  Firmware melakukan POST (Power-On Self-Test): memeriksa RAM, CPU,
  perangkat keras lain.
- UEFI mencari EFI System Partition (ESP, FAT32) lalu mengeksekusi file
  biner `.efi` milik bootloader.

### Bootloader (GRUB / systemd-boot / rEFInd / Limine)

- Tugasnya berakhir tepat sebelum kernel berjalan; ia hidup di lingkungan
  tanpa OS (bare-metal dengan bantuan layanan dasar UEFI).
- Cara kerja: membaca konfigurasi partisi disk → memuat kernel image
  terkompresi (`vmlinuz`) dan initramfs dari penyimpanan ke alamat RAM
  tertentu → menyerahkan parameter boot (`root=...`, `quiet splash`)
  → menghapus dirinya dari eksekusi aktif.
- Karena itu bootloader **tidak berjalan di dalam DE** dan tidak pernah
  terdaftar sebagai aplikasi.

### Kernel Linux (vmlinuz & initramfs)

- Kernel adalah pengelola aplikasi itu sendiri (Ring 0). Aplikasi di DE
  berjalan di Ring 3 dan harus meminta izin lewat syscall. Kernel tidak
  bisa menjadi "aplikasi" di DE karena DE-lah yang berjalan di atasnya.
- Cara kerja:
  1. **Dekompresi** — kernel mengekstrak dirinya di RAM.
  2. **Inisialisasi subsistem** — paging, interrupt controller, scheduler CPU.
  3. **Eksekusi initramfs** — sistem file sementara di memori berisi modul
     driver krusial (NVMe, RAID, dekripsi LUKS) agar bisa membaca disk utama.
  4. **Pivot root** — mount partisi utama (`/`) read-only sementara, buang
     initramfs dari RAM.
- Tugas permanennya: pengelolaan hardware & driver, penjadwalan proses,
  manajemen memori (RAM/swap), dan menyediakan syscall sebagai pintu
  komunikasi aplikasi ↔ perangkat keras.

## Fase 2: Transisi ke User Space (Ring 3)

### Init System (PID 1)

- Kernel mencari `/sbin/init` (symlink ke systemd pada distro modern) dan
  menjalankannya sebagai proses pertama (PID 1). PID 1 mati = kernel panic.
- Tugasnya: membaca `/etc/fstab` untuk mount partisi read-write dan sistem
  file virtual (`/proc`, `/sys`, `/dev`), menjalankan udev untuk deteksi
  perangkat dinamis dan memuat modul kernel (`.ko)`, lalu menyalakan
  daemon latar belakang secara paralel berdasarkan target
  (`network.target`, `sound.target`, ..., `graphical.target`).
- Di Cosmos peran ini dipegang **Spacenite** (model runit: stage 1–3,
  `/etc/sv`, `/var/service`, respawn dengan backoff) — bukan systemd.

### TTY (Teletypewriter) & getty

- Kernel menyediakan emulator terminal virtual `/dev/tty1`–`/dev/tty63`;
  input keyboard diterjemahkan driver input subsystem menjadi karakter di
  buffer TTY. Pengguna berpindah konsol virtual dengan Ctrl+Alt+F1–F6.
- init menjalankan `agetty` pada tty1–tty6: membuka port TTY, menampilkan
  prompt `login:`, menunggu username.
- Otentikasi: `/bin/login` memverifikasi hash sandi lewat PAM; bila valid,
  shell (bash/zsh/…) dieksekusi sebagai proses anak. Semua aktivitas teks
  murni (CLI) terjadi di lapisan ini — tanpa elemen grafis.

## Fase 3: Lapisan Grafis (GUI Stack)

Antarmuka grafis bukan bagian wajib Linux; ia kumpulan program User Space
di atas subsistem grafis kernel (DRM/KMS).

### Display Manager (login screen grafis)

- Contoh: GDM (GNOME), SDDM (KDE), LightDM.
- Pada target `graphical.target`, display manager mengambil alih tty1/tty7
  menggantikan agetty biasa: login grafis, verifikasi PAM, memuat
  lingkungan pengguna, lalu meluncurkan display server + DE.

### Display Server & Compositor (X11 vs Wayland)

- **X11 (Xorg)** — model client-server server tunggal yang mengatur
  komunikasi aplikasi ↔ GPU/input (libinput), mendukung network
  transparency. Kelemahan: tidak bisa transparansi/animasi jendela modern
  secara native (perlu compositor tambahan seperti Picom), dan X client
  bisa mengintip input keyboard client lain (risiko keylogger).
- **Wayland** — protokol, bukan server tunggal. Fungsi display server,
  window manager, dan compositor dilebur menjadi satu Wayland compositor
  (Mutter di GNOME, KWin di KDE, Sway): aplikasi merender buffernya
  sendiri ke GPU lalu compositor menggabungkannya — lebih cepat, bebas
  screen tearing, terisolasi keamanan.

### Window Manager (WM)

- Program yang mengatur tampilan, posisi, ukuran, dekorasi, dan perilaku
  jendela: i3, Bspwm, Openbox, Sway. Di atas X11, WM mendaftar ke X Server
  dan mencegat permintaan jendela; di Wayland peran ini menyatu di
  compositor.

### Desktop Environment (DE)

- Paket lengkap: display server + window manager + panel/taskbar +
  file manager + ikon + tema + aplikasi bawaan menjadi satu kesatuan.
  Contoh: GNOME, KDE Plasma, Xfce, Cinnamon.
- Secara teknis DE hanya bundel proses aplikasi User Space yang berjalan
  bersamaan: WM/compositor, shell/panel (gnome-shell, plasmashell),
  session manager, IPC antar-aplikasi (D-Bus), dan toolkit GUI (GTK/Qt)
  agar tombol/menu/font seragam.
- Di sinilah pengguna berinteraksi secara visual dengan mouse.

## Pemetaan ke Cosmos

| Lapisan Linux | Padanan Cosmos | Boleh jadi aplikasi DE? |
| --- | --- | --- |
| Firmware (UEFI) | Host Tauri (WebKitGTK) | Tidak |
| Bootloader | SpaceBootLoader (`src/boot/SpaceBootLoader.tsx`) | **Tidak** — selesai sebelum kernel jalan |
| Kernel (Ring 0) | `cosmos-kernel` Rust crate (VFS, driver, syscall via bridge) | **Tidak** — pengendali utama; variannya profil (`sys kernel set`) |
| Init (PID 1) | Spacenite (`src/init/spacenite.ts`) | Tidak — mematikannya menghentikan sesi |
| TTY + getty + shell | Terminal tty1 (`src/ui/Terminal.tsx`) + shell TS (`src/shell/`) | Paralel: DE membuka TTY lewat Switch to TTY; shell adalah profil (`os shell set`) |
| Display manager | Belum ada (login masih di tty1) | — |
| Display server / WM | Belum ada: KDE merangkap keduanya di webview Tauri | Ya (User Space) |
| DE | KDE (`src/kde/`): panel Plasma, Kickoff, window layer | Ya — kumpulan aplikasi User Space |

### Aturan turunannya (jangan dilanggar)

1. Paket **bootloader** (`com.cosmos.bootloader.*`) dan **kernel**
   (`com.cosmos.kernel.*`) adalah **profil lapisan bawah**, bukan aplikasi:
   tidak pernah dibuka sebagai window DE, tidak muncul sebagai "app" yang
   bisa dijalankan, dan tidak tampil di launcher maupun Settings DE.
   Mereka dipilih dari layernya sendiri lewat TTY (`bootloader set`,
   `sys kernel set`, menulis `~/.cosmos-bootloader` / `~/.cosmos-kernel`).
2. Paket **shell** (`com.cosmos.shell.*`) adalah profil lapisan TTY/shell:
   dipilih lewat `os shell set` di TTY, tidak dibuka sebagai window dan
   tidak muncul di DE.
3. Paket **tool CLI** (eza, fastfetch) adalah utilitas User Space untuk
   TTY: di launcher DE tampil di grup Tools dengan aksi "buka di TTY",
   bukan window pura-pura.
4. Yang boleh menjadi **window DE** hanya aplikasi User Space berkind
   `app` (Dolphin, KCalc, Konsole, Kate, Discover bawaan KDE, dan bundle
   Atlas berkind app lain). `lib`/`theme` tidak pernah launchable.
5. DE berjalan di User Space: ia hanya boleh meminta layanan lewat
   bridge/syscall kernel (baca VFS, dsb.), tidak pernah menyentuh Ring 0.
