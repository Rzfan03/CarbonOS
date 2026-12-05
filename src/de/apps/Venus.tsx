import { For, Show, createSignal, onMount } from "solid-js";
import { ChevronRight, File, FileCode2, Folder, Home, LayoutGrid, LayoutList, Link2, ArrowUp } from "lucide-solid";
import { bridgeAvailable, kernel } from "../../lib/bridge";
import { bytes as humanBytes, timestamp } from "../../lib/format";

interface VenusEntry {
  name: string;
  path: string;
  kind: string;
  size: number;
  modified: number | null;
  mode: number;
  linkTarget: string | null;
}

const PLACES = [
  { label: "Home", path: "/home/cosmos" },
  { label: "Documents", path: "/home/cosmos/documents" },
  { label: "Downloads", path: "/home/cosmos/downloads" },
  { label: "Projects", path: "/home/cosmos/projects" },
  { label: "Apps", path: "/apps" },
];

const DEMO: Record<string, VenusEntry[]> = {
  "/home/cosmos": [
    { name: "documents", path: "/home/cosmos/documents", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "downloads", path: "/home/cosmos/downloads", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "projects", path: "/home/cosmos/projects", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "welcome.md", path: "/home/cosmos/welcome.md", kind: "file", size: 612, modified: null, mode: 0o644, linkTarget: null },
  ],
  "/apps": [
    { name: "com.cosmos.pluto", path: "/apps/com.cosmos.pluto", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "com.cosmos.eza", path: "/apps/com.cosmos.eza", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
  ],
};

function entryIcon(entry: VenusEntry) {
  if (entry.kind === "dir") return Folder;
  if (entry.kind === "link") return Link2;
  if (/\.(ts|tsx|js|jsx|py|rs|json|html|css)$/.test(entry.name)) return FileCode2;
  return File;
}

export function VenusApp() {
  const [cwd, setCwd] = createSignal("/home/cosmos");
  const [entries, setEntries] = createSignal<VenusEntry[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [view, setView] = createSignal<"grid" | "list">("grid");
  const [demo, setDemo] = createSignal(false);

  const load = async (path: string): Promise<void> => {
    setCwd(path);
    setSelected(null);
    if (!bridgeAvailable()) {
      setDemo(true);
      setEntries(sort(DEMO[path] ?? []));
      return;
    }
    try {
      const listed = (await kernel.list(path)) as VenusEntry[];
      setDemo(false);
      setEntries(sort(listed.filter((e) => !e.name.startsWith("."))));
    } catch {
      setDemo(true);
      setEntries(sort(DEMO[path] ?? []));
    }
  };

  const sort = (list: VenusEntry[]): VenusEntry[] =>
    [...list].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const open = (entry: VenusEntry): void => {
    setSelected(entry.path);
    if (entry.kind === "dir") void load(entry.path);
  };

  const segments = (): Array<{ label: string; path: string }> => {
    const parts = cwd().split("/").filter(Boolean);
    const out = [{ label: "Home", path: "/home/cosmos" }];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      if (acc === "/home" || acc === "/home/cosmos") continue;
      out.push({ label: part, path: acc });
    }
    if (cwd() === "/apps") return [{ label: "Apps", path: "/apps" }];
    return out;
  };

  onMount(() => {
    void load("/home/cosmos");
  });

  const selectedEntry = (): VenusEntry | undefined =>
    entries().find((e) => e.path === selected());

  return (
    <div class="flex h-full bg-[#0b0e16] text-white">
      <aside class="flex w-[150px] shrink-0 flex-col gap-0.5 border-r border-white/[0.07] p-2">
        <div class="px-2 pb-1.5 pt-1 text-[10px] uppercase tracking-[0.18em] text-white/35">Places</div>
        <For each={PLACES}>
          {(place) => (
            <button
              type="button"
              class={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                cwd() === place.path ? "bg-white/[0.09] text-white" : "text-white/60 hover:bg-white/[0.05] hover:text-white"
              }`}
              onClick={() => void load(place.path)}
            >
              <Home size={14} class="shrink-0 opacity-70" />
              {place.label}
            </button>
          )}
        </For>
        <Show when={demo()}>
          <div class="mt-auto px-2 pb-1 text-[10px] leading-relaxed text-white/30">
            Demo files — kernel bridge unavailable in this preview.
          </div>
        </Show>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex items-center gap-2 border-b border-white/[0.07] px-3 py-2">
          <button
            type="button"
            class="rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/10"
            onClick={() => {
              const parent = cwd().split("/").slice(0, -1).join("/") || "/";
              void load(parent === "" ? "/home/cosmos" : parent);
            }}
            aria-label="Up"
          >
            <ArrowUp size={15} />
          </button>
          <nav class="flex min-w-0 flex-1 items-center gap-0.5 text-[13px]" aria-label="Path">
            <For each={segments()}>
              {(segment, index) => (
                <>
                  <Show when={index() > 0}>
                    <ChevronRight size={13} class="text-white/25" />
                  </Show>
                  <button
                    type="button"
                    class="rounded px-1.5 py-0.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                    onClick={() => void load(segment.path)}
                  >
                    {segment.label}
                  </button>
                </>
              )}
            </For>
          </nav>
          <div class="flex items-center gap-1 rounded-lg bg-white/[0.05] p-0.5">
            <button
              type="button"
              class={`rounded-md p-1.5 transition-colors ${view() === "grid" ? "bg-white/[0.12] text-white" : "text-white/50 hover:text-white"}`}
              onClick={() => setView("grid")}
              aria-label="Grid view"
            >
              <LayoutGrid size={14} />
            </button>
            <button
              type="button"
              class={`rounded-md p-1.5 transition-colors ${view() === "list" ? "bg-white/[0.12] text-white" : "text-white/50 hover:text-white"}`}
              onClick={() => setView("list")}
              aria-label="List view"
            >
              <LayoutList size={14} />
            </button>
          </div>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto p-3">
          <Show
            when={entries().length > 0}
            fallback={<div class="grid h-full place-items-center text-[13px] text-white/35">Empty folder</div>}
          >
            <Show
              when={view() === "grid"}
              fallback={
                <div>
                  <For each={entries()}>
                    {(entry) => {
                      const Icon = entryIcon(entry);
                      return (
                        <button
                          type="button"
                          class={`flex w-full items-center gap-3 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                            selected() === entry.path ? "bg-white/[0.10]" : "hover:bg-white/[0.05]"
                          }`}
                          onClick={() => setSelected(entry.path)}
                          onDblClick={() => open(entry)}
                        >
                          <Icon size={16} class={entry.kind === "dir" ? "text-[#f0c27a]" : "text-white/60"} />
                          <span class="min-w-0 flex-1 truncate">{entry.name}</span>
                          <span class="text-[12px] tabular-nums text-white/40">
                            {entry.kind === "dir" ? "—" : humanBytes(entry.size)}
                          </span>
                          <span class="hidden text-[12px] text-white/40 sm:block">
                            {entry.modified ? timestamp(entry.modified) : "—"}
                          </span>
                        </button>
                      );
                    }}
                  </For>
                </div>
              }
            >
              <div class="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
                <For each={entries()}>
                  {(entry) => {
                    const Icon = entryIcon(entry);
                    return (
                      <button
                        type="button"
                        class={`flex flex-col items-center gap-1.5 rounded-xl px-2 py-3 text-center transition-colors ${
                          selected() === entry.path ? "bg-white/[0.10]" : "hover:bg-white/[0.05]"
                        }`}
                        onClick={() => setSelected(entry.path)}
                        onDblClick={() => open(entry)}
                      >
                        <Icon size={26} stroke-width={1.5} class={entry.kind === "dir" ? "text-[#f0c27a]" : "text-white/70"} />
                        <span class="w-full truncate text-[12px] text-white/85">{entry.name}</span>
                      </button>
                    );
                  }}
                </For>
              </div>
            </Show>
          </Show>
        </div>

        <div class="flex items-center justify-between border-t border-white/[0.07] px-3 py-1.5 text-[11px] text-white/40">
          <span>{entries().length} items</span>
          <Show when={selectedEntry()}>
            {(entry) => (
              <span class="truncate">
                {entry().name} · {entry().kind === "dir" ? "folder" : `${entry().kind} · ${humanBytes(entry().size)}`}
              </span>
            )}
          </Show>
        </div>
      </section>
    </div>
  );
}
