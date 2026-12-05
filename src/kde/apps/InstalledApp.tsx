import { Show, createSignal, onMount } from "solid-js";
import { bridgeAvailable, kernel } from "../../lib/bridge";

export interface InstalledAppInfo {
  id: string;
  name: string;
  kind: string;
  version: string;
  entry: string;
  path: string;
  size: number;
}

export type InstalledPkgClass = "app" | "profile" | "cli" | "library";

/**
 * DE classification (skill de-apps): system-layer packages are profiles,
 * never launchable windows. Order matters: id prefixes win over kind.
 */
export function classifyInstalledApp(pkg: { id: string; kind: string }): InstalledPkgClass {
  if (
    pkg.id.startsWith("com.cosmos.shell.") ||
    pkg.id.startsWith("com.cosmos.bootloader.") ||
    pkg.id.startsWith("com.cosmos.kernel.")
  ) {
    return "profile";
  }
  if (pkg.kind === "shell") return "profile";
  if (pkg.kind === "lib" || pkg.kind === "theme") return "library";
  if (pkg.kind === "app") return "app";
  return "cli";
}

/** Read Atlas installed DB + current pointers; skip the DE itself. */
export async function loadInstalledApps(): Promise<InstalledAppInfo[]> {
  if (!bridgeAvailable()) return [];
  let db: { packages?: Record<string, { name?: string; kind?: string; version?: string; entry?: string; size?: number }> };
  try {
    db = JSON.parse(await kernel.read("/var/atlas/db/installed.json")) as typeof db;
  } catch {
    return [];
  }
  const apps: InstalledAppInfo[] = [];
  for (const [id, pkg] of Object.entries(db.packages ?? {})) {
    if (id === "com.cosmos.pluto" || id === "com.cosmos.kde") continue;
    let version = pkg.version ?? "";
    try {
      version = (await kernel.read(`/apps/${id}/current`)).trim() || version;
    } catch {
      // fall back to DB version
    }
    if (!version) continue;
    apps.push({
      id,
      name: pkg.name ?? id,
      kind: pkg.kind ?? "app",
      version,
      entry: pkg.entry ?? "index.html",
      path: `/apps/${id}/${version}`,
      size: pkg.size ?? 0,
    });
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name));
}

/** Generic window content for an installed Atlas bundle: entry HTML in a sandboxed frame. */
export function InstalledAppFrame(props: { app: InstalledAppInfo }) {
  const [html, setHtml] = createSignal<string | null>(null);
  const [failed, setFailed] = createSignal(false);

  onMount(() => {
    void (async () => {
      try {
        setHtml(await kernel.read(`${props.app.path}/${props.app.entry}`));
      } catch {
        setFailed(true);
      }
    })();
  });

  return (
    <div class="h-full bg-[#0b0e16]">
      <Show
        when={!failed()}
        fallback={
          <div class="grid h-full place-items-center px-6 text-center text-[13px] text-white/50">
            <span>
              Could not load {props.app.name} entry ({props.app.entry}).
              <br />
              Run `atlas verify {props.app.id}` in the TTY.
            </span>
          </div>
        }
      >
        <Show
          when={html() !== null}
          fallback={<div class="grid h-full place-items-center text-[13px] text-white/40">Loading…</div>}
        >
          <iframe
            title={props.app.name}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            srcdoc={html() ?? ""}
            class="h-full w-full bg-white"
          />
        </Show>
      </Show>
    </div>
  );
}
