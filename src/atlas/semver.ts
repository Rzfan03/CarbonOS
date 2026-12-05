export interface Version {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

export function parseVersion(input: string): Version | null {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    input.trim(),
  );
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] ? match[4].split(".") : [],
  };
}

export function compareVersions(a: string, b: string): number {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return a.localeCompare(b);
  for (const key of ["major", "minor", "patch"] as const) {
    if (left[key] !== right[key]) return left[key] - right[key];
  }
  if (left.pre.length === 0 && right.pre.length === 0) return 0;
  if (left.pre.length === 0) return 1;
  if (right.pre.length === 0) return -1;
  const length = Math.max(left.pre.length, right.pre.length);
  for (let index = 0; index < length; index += 1) {
    const one = left.pre[index];
    const two = right.pre[index];
    if (one === undefined) return -1;
    if (two === undefined) return 1;
    if (one === two) continue;
    const oneNumber = /^\d+$/.test(one);
    const twoNumber = /^\d+$/.test(two);
    if (oneNumber && twoNumber) return Number(one) - Number(two);
    if (oneNumber) return -1;
    if (twoNumber) return 1;
    return one.localeCompare(two);
  }
  return 0;
}

export function satisfies(version: string, range: string): boolean {
  const trimmed = range.trim();
  if (!trimmed || trimmed === "*" || trimmed === "x" || trimmed === "latest") return true;

  const candidate = parseVersion(version);
  if (!candidate) return false;

  const alternatives = trimmed.split("||").map((part) => part.trim());
  return alternatives.some((alternative) => satisfiesAll(version, alternative));
}

function satisfiesAll(version: string, range: string): boolean {
  const tokens = range.split(/\s+/).filter(Boolean);
  return tokens.every((token) => satisfiesToken(version, token));
}

function satisfiesToken(version: string, token: string): boolean {
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(token);
  if (!match) return false;
  const operator = match[1] ?? "";
  const raw = match[2]!.trim();

  if (raw === "*" || raw === "x") return true;

  const parts = raw.split(".").map((part) => part.trim());
  const partial = parts.some((part) => part === "x" || part === "X" || part === "*");
  const filled = parts.map((part) =>
    part === "x" || part === "X" || part === "*" ? "0" : part,
  );
  while (filled.length < 3) filled.push("0");
  const target = filled.slice(0, 3).join(".");
  if (!parseVersion(target)) return false;

  const relation = compareVersions(version, target);
  switch (operator) {
    case ">=":
      return relation >= 0;
    case "<=":
      return relation <= 0;
    case ">":
      return relation > 0;
    case "<":
      return relation < 0;
    case "=":
      return relation === 0;
    case "^": {
      if (relation < 0) return false;
      const base = parseVersion(target)!;
      if (base.major > 0) return sameMajor(version, base.major);
      if (base.minor > 0) return sameMinor(version, base.minor);
      return samePatch(version, base);
    }
    case "~": {
      if (relation < 0) return false;
      const base = parseVersion(target)!;
      if (partial) return sameMinor(version, base.minor);
      return sameMinor(version, base.minor) && sameMajor(version, base.major);
    }
    default:
      if (partial) {
        return version.startsWith(raw.replace(/\.(x|X|\*)$/, ""));
      }
      return relation === 0;
  }
}

function sameMajor(version: string, major: number): boolean {
  const parsed = parseVersion(version);
  return Boolean(parsed && parsed.major === major);
}

function sameMinor(version: string, minor: number): boolean {
  const parsed = parseVersion(version);
  return Boolean(parsed && parsed.minor === minor);
}

function samePatch(version: string, base: Version): boolean {
  const parsed = parseVersion(version);
  return Boolean(parsed && parsed.major === base.major && parsed.minor === base.minor);
}

export function sortVersions(values: string[]): string[] {
  return [...values].sort(compareVersions);
}

export function isNewer(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}
