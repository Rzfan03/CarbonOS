/**
 * Canonical Cosmos logo: a mini ASCII black hole (accretion ring around the
 * event horizon). Single source of truth for every surface that renders the
 * mark: sys info / fastfetch banner, and the VFS copy at
 * /usr/share/cosmos/logo.txt referenced by /etc/os-release (LOGO=cosmos).
 */
export const COSMOS_LOGO_LINES: string[] = [
  "    .-~~~-.",
  " .'  .-.  '.",
  "/   ( @ )   \\",
  "|     '-'     |",
  " \\           /",
  "  '.       .'",
  "    '-...-'",
];

/** Logo lines padded to a common width so adjacent columns align. */
export const COSMOS_LOGO_WIDTH = Math.max(...COSMOS_LOGO_LINES.map((line) => line.length));

export const COSMOS_LOGO_PADDED: string[] = COSMOS_LOGO_LINES.map((line) =>
  line.padEnd(COSMOS_LOGO_WIDTH),
);

export const COSMOS_LOGO = COSMOS_LOGO_PADDED.join("\n");
