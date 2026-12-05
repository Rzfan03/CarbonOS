export function bytes(value: number, precision = 1): string {
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  const scaled = value / 1024 ** exponent;
  return `${scaled.toFixed(exponent === 0 ? 0 : precision)} ${units[exponent]}`;
}

export function duration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${rest}s`;
  if (minutes > 0) return `${minutes}m ${rest}s`;
  return `${rest}s`;
}

export function timestamp(ms: number | null | undefined): string {
  if (!ms) return "—";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function clock(ms: number | null | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString(undefined, { hour12: false });
}

export function modeString(mode: number, kind: string): string {
  const prefix = kind === "dir" ? "d" : kind === "link" ? "l" : "-";
  const bits = ["r", "w", "x"];
  let output = prefix;
  for (const shift of [6, 3, 0]) {
    const chunk = (mode >> shift) & 0o7;
    output += bits.map((bit, index) => (chunk & (1 << (2 - index)) ? bit : "-")).join("");
  }
  return output;
}

export function pad(value: string | number, width: number, align: "left" | "right" = "left"): string {
  const text = String(value);
  if (text.length >= width) return text;
  const fill = " ".repeat(width - text.length);
  return align === "left" ? text + fill : fill + text;
}

export function shortPath(path: string, cwd: string): string {
  if (cwd !== "/" && path.startsWith(`${cwd}/`)) return `.${path.slice(cwd.length)}`;
  return path;
}
