import { atlasCommands } from "./commands/atlas";
import { bootloaderCommands } from "./commands/bootloader";
import { fsCommands } from "./commands/fs";
import { netCommands } from "./commands/net";
import { osCommands } from "./commands/os";
import { packCommands } from "./commands/pack";
import { permCommands } from "./commands/perm";
import { sysCommands } from "./commands/sys";
import { textCommands } from "./commands/text";
import { userCommands } from "./commands/user";
import type { Shell } from "./shell";

export function registerAll(shell: Shell): void {
  shell.register(
    ...fsCommands,
    ...textCommands,
    ...packCommands,
    ...sysCommands,
    ...bootloaderCommands,
    ...userCommands,
    ...permCommands,
    ...netCommands,
    ...osCommands,
    ...atlasCommands,
  );
}

export { Shell } from "./shell";
