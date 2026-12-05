/** Client-side mirror of the kernel path rules. The kernel re-validates everything. */

export function normalize(input: string): string {
  const parts: string[] = [];
  for (const part of input.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.length ? `/${parts.join("/")}` : "/";
}

export function join(cwd: string, input: string): string {
  if (input.startsWith("/")) return normalize(input);
  return normalize(`${cwd.replace(/\/+$/, "")}/${input}`);
}

export function basename(path: string): string {
  const clean = normalize(path);
  if (clean === "/") return "/";
  return clean.slice(clean.lastIndexOf("/") + 1);
}

export function dirname(path: string): string {
  const clean = normalize(path);
  if (clean === "/") return "/";
  const index = clean.lastIndexOf("/");
  return index <= 0 ? "/" : clean.slice(0, index);
}

export function extname(path: string): string {
  const name = basename(path).toLowerCase();
  if (name.endsWith(".tar.gz")) return ".tar.gz";
  if (name.endsWith(".tar.xz")) return ".tar.xz";
  const index = name.lastIndexOf(".");
  return index <= 0 ? "" : name.slice(index);
}

export function expandHome(path: string, cwd: string): string {
  if (path === "~") return "/home/cosmos";
  if (path.startsWith("~/")) return `/home/cosmos/${path.slice(2)}`;
  return join(cwd, path);
}

export function globToRegExp(glob: string): RegExp {
  let source = "^";
  for (const character of glob) {
    if (character === "*") source += "[^/]*";
    else if (character === "?") source += "[^/]";
    else source += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(source + "$");
}
