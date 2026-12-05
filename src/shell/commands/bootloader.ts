import { CommandError, type CommandSpec } from "../types";

export interface BootloaderStyle {
  name: string;
  upstream: string;
  repo: string;
  screenshot: string;
  blurb: string;
}

/** Research reference: official upstreams + canonical screenshots (Wikimedia Commons). */
export const BOOTLOADERS: BootloaderStyle[] = [
  {
    name: "grub2",
    upstream: "GNU GRUB 2.12",
    repo: "https://git.savannah.gnu.org/cgit/grub.git/",
    screenshot:
      "https://upload.wikimedia.org/wikipedia/commons/5/51/GRUB_v2.12_screenshot%2C_Fedora_41.png",
    blurb: "Bordered menu box, `*` marks the highlighted entry, help text below the box.",
  },
  {
    name: "systemd-boot",
    upstream: "systemd-boot (systemd)",
    repo: "https://github.com/systemd/systemd",
    screenshot:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/82/Systemd-boot%27s_boot_menu.png/960px-Systemd-boot%27s_boot_menu.png",
    blurb: "Bare centered entry list on black; selected entry is a solid inverted bar. No header, no help text.",
  },
  {
    name: "refind",
    upstream: "rEFInd",
    repo: "https://sourceforge.net/projects/refind/",
    screenshot:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8b/REFInd_boot_selection_screenshot.png/960px-REFInd_boot_selection_screenshot.png",
    blurb: "Graphical icon row (OS tiles + tool tiles), cursor triangle under selection.",
  },
  {
    name: "limine",
    upstream: "Limine 10.3.0",
    repo: "https://github.com/Limine-Bootloader/Limine",
    screenshot:
      "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/cd/Limine_bootloader_screenshot.png/960px-Limine_bootloader_screenshot.png",
    blurb: "Version header on top, key-help row, centered tree entry list, countdown line at the bottom.",
  },
  {
    name: "efi-stub",
    upstream: "Linux EFI stub (libstub)",
    repo: "https://github.com/torvalds/linux/tree/master/drivers/firmware/efi/libstub",
    screenshot: "",
    blurb: "No menu at all: UEFI loads the kernel image directly (CONFIG_EFI_STUB); only the kernel log shows.",
  },
];

const ENTRIES = [
  'Cosmos 0.1.0 "Aster"',
  'Cosmos 0.1.0 "Aster" (safe mode)',
  'Cosmos 0.1.0 "Aster" (rescue shell)',
];

function center(text: string, width: number): string {
  if (text.length >= width) return text;
  const left = Math.floor((width - text.length) / 2);
  return " ".repeat(left) + text;
}

function renderGrub(): string[] {
  const lines: string[] = [];
  lines.push(center("GRUB version 2.12", 76));
  lines.push("");
  lines.push(` ${"─".repeat(74)}`);
  ENTRIES.forEach((entry, i) => {
    lines.push(`${i === 0 ? "*" : " "}${entry}`);
  });
  lines.push(" UEFI Firmware Settings");
  lines.push(` ${"─".repeat(74)}`);
  lines.push("");
  lines.push("Use the ▲ and ▼ keys to select which entry is highlighted.");
  lines.push("Press enter to boot the selected OS, `e' to edit the commands");
  lines.push("before booting or `c' for a command-line. ESC to return previous menu.");
  return lines;
}

function renderSystemdBoot(): string[] {
  const lines = ["", "", "", ""];
  ENTRIES.forEach((entry, i) => {
    lines.push(center(i === 0 ? `* ${entry} *` : entry, 76));
  });
  lines.push(center("Reboot Into Firmware Interface", 76));
  return lines;
}

function renderRefind(): string[] {
  return [
    center("◆      ●      ●", 76),
    center("   ▲", 76),
    center("⚿  ⚿  ⓘ  ∨  ∧  ⛭", 76),
    "",
    center("Use arrow keys to move cursor; Enter to boot;", 76),
    center("Insert, Tab, or F2 for more options; Esc or Backspace to refresh", 76),
  ];
}

function renderLimine(): string[] {
  return [
    center("Limine 10.3.0 (x86-64, UEFI)", 76),
    center("ARROWS Select   ENTER Boot   E Edit   S Firmware Setup   B Blank Entry", 76),
    "",
    "",
    ...ENTRIES.map((entry, i) => center(i === 0 ? `→ ${entry}` : `  ${entry}`, 76)),
    "",
    "",
    "Booting automatically in 3, press any key to stop the countdown...",
  ];
}

function renderEfiStub(): string[] {
  return [
    "EFI stub: no boot menu — UEFI loaded the kernel image directly.",
    "command line: root=/dev/sda2 ro cosmos.mode=normal",
    "(the kernel log follows; use SpaceBootLoader for a menu)",
  ];
}

const RENDERERS: Record<string, () => string[]> = {
  grub2: renderGrub,
  "systemd-boot": renderSystemdBoot,
  refind: renderRefind,
  limine: renderLimine,
  "efi-stub": renderEfiStub,
};

export function findBootloader(name: string): BootloaderStyle | undefined {
  const lower = name.trim().toLowerCase();
  return BOOTLOADERS.find((b) => b.name === lower);
}

export function renderBootloader(name: string): string[] | null {
  const renderer = RENDERERS[name.trim().toLowerCase()];
  return renderer ? renderer() : null;
}

export const bootloaderCommands: CommandSpec[] = [
  {
    name: "sys bootloader",
    domain: "sys",
    aliases: ["bootloader", "bootmenu"],
    summary: "Preview a bootloader menu style (grub2, systemd-boot, refind, limine, efi-stub).",
    usage: "sys bootloader [list|show <name>]",
    detail:
      "Cosmos itself boots via SpaceBootLoader (GRUB-style text menu). These Atlas packages (com.cosmos.bootloader.*) replicate each upstream boot manager's menu 1:1 from its canonical screenshot; official repos and screenshot sources are in each package README. This command only renders the menu — it never boots anything.",
    examples: ["bootloader list", "bootloader show grub2", "sys bootloader show limine"],
    run(ctx) {
      const action = ctx.argv[0] ?? "list";
      if (action === "list") {
        const rows = BOOTLOADERS.map((b) => `${b.name.padEnd(14)} ${b.upstream} — ${b.blurb}`);
        ctx.write(rows.join("\n"));
        return;
      }
      if (action === "show") {
        const name = ctx.argv[1];
        if (!name) throw new CommandError("usage: sys bootloader show <name>", 2);
        const style = findBootloader(name);
        const lines = renderBootloader(name);
        if (!style || !lines) {
          throw new CommandError(
            `unknown bootloader ${name}; known: ${BOOTLOADERS.map((b) => b.name).join(" ")}`,
            2,
          );
        }
        ctx.write(lines.join("\n"));
        ctx.dim(`upstream: ${style.upstream} — ${style.repo}`);
        if (style.screenshot) ctx.dim(`screenshot: ${style.screenshot}`);
        return;
      }
      throw new CommandError(`unknown action ${action}; use list or show <name>`, 2);
    },
  },
];
