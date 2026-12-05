import { kernel } from "../../lib/bridge";
import { CommandError, type CommandSpec } from "../types";

export const BOOTLOADER_PREF_PATH = "/home/cosmos/.cosmos-bootloader";

export const BOOTLOADER_STYLES = [
  "space",
  "grub2",
  "systemd-boot",
  "refind",
  "limine",
  "efi-stub",
] as const;

export interface BootloaderInfo {
  name: string;
  upstream: string;
  blurb: string;
}

/** Upstream boot managers whose menu styles SpaceBootLoader can adopt. */
export const BOOTLOADERS: BootloaderInfo[] = [
  { name: "space", upstream: "SpaceBootLoader (Cosmos default)", blurb: "Plain Cosmos text menu." },
  { name: "grub2", upstream: "GNU GRUB 2.12", blurb: "Bordered menu box, `*` on the highlighted entry, help below." },
  { name: "systemd-boot", upstream: "systemd-boot (systemd)", blurb: "Bare centered list, solid inverted selection bar." },
  { name: "refind", upstream: "rEFInd", blurb: "Graphical icon tiles with cursor triangle (light theme)." },
  { name: "limine", upstream: "Limine 10.3.0", blurb: "Version header, green key-help row, centered list, countdown line." },
  { name: "efi-stub", upstream: "Linux EFI stub (libstub)", blurb: "No menu: kernel loads directly via UEFI (stub lines only)." },
];

export function isBootloaderStyle(name: string): boolean {
  return (BOOTLOADER_STYLES as readonly string[]).includes(name);
}

export const bootloaderCommands: CommandSpec[] = [
  {
    name: "sys bootloader",
    domain: "sys",
    aliases: ["bootloader", "bootmenu"],
    summary: "List or select the SpaceBootLoader style (applies at next boot menu).",
    usage: "sys bootloader [list|current|set <name>]",
    detail:
      "`set` persists the choice to /home/cosmos/.cosmos-bootloader; SpaceBootLoader reads it on the next visit (logout/reboot back to Space). Styles replicate the upstream menus 1:1 — official repos, screenshots and .config templates live in each Atlas package (com.cosmos.bootloader.*). `space` resets to the Cosmos default menu.",
    examples: ["bootloader list", "bootloader set limine", "bootloader set space"],
    async run(ctx) {
      const action = ctx.argv[0] ?? "current";
      if (action === "list") {
        ctx.write(BOOTLOADERS.map((b) => `${b.name.padEnd(14)} ${b.upstream} — ${b.blurb}`).join("\n"));
        return;
      }
      if (action === "current") {
        let saved = "space";
        try {
          const raw = (await kernel.read(BOOTLOADER_PREF_PATH)).trim().toLowerCase();
          if (isBootloaderStyle(raw)) saved = raw;
        } catch {
          // no preference stored
        }
        ctx.write(`${saved}\n${BOOTLOADER_PREF_PATH}`);
        return;
      }
      if (action === "set") {
        const name = (ctx.argv[1] ?? "").trim().toLowerCase();
        if (!name) throw new CommandError("usage: sys bootloader set <name>", 2);
        if (!isBootloaderStyle(name)) {
          throw new CommandError(
            `unknown bootloader style ${name}; known: ${BOOTLOADER_STYLES.join(" ")}`,
            2,
          );
        }
        await kernel.writeAtomic(BOOTLOADER_PREF_PATH, `${name}\n`);
        ctx.ok(`bootloader ${name}`);
        ctx.dim("applies at the next SpaceBootLoader (logout or reboot to Space)");
        if (name !== "space") {
          const db = await ctx.atlas().installed();
          if (!db.packages[`com.cosmos.bootloader.${name}`]) {
            ctx.dim(`not installed — run \`atlas install ${name}\` for its package files`);
          }
        }
        return;
      }
      throw new CommandError(`unknown action ${action}; use list, current or set <name>`, 2);
    },
  },
];
