import { For, Show, createMemo, createSignal, onMount } from "solid-js";
import {
  ArrowUp,
  ChevronRight,
  File,
  FileCode2,
  FilePlus2,
  Folder,
  FolderPlus,
  Home,
  LayoutGrid,
  LayoutList,
  Link2,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-solid";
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

const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "json", "ts", "tsx", "js", "jsx", "py", "rs", "c", "h",
  "cpp", "java", "go", "html", "css", "yml", "yaml", "toml", "sh", "ini", "conf", "cfg", "log",
]);

const DEMO: Record<string, VenusEntry[]> = {
  "/": [
    { name: "home", path: "/home", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "apps", path: "/apps", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
    { name: "etc", path: "/etc", kind: "dir", size: 0, modified: null, mode: 0o755, linkTarget: null },
  ],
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

type Dialog =
  | { mode: "new-folder"; value: string }
  | { mode: "new-file"; value: string }
  | { mode: "rename"; value: string; target: VenusEntry }
  | null;

export function VenusApp(props: { onOpenFile?: (path: string, name: string) => void }) {
  const [cwd, setCwd] = createSignal("/home/cosmos");
  const [entries, setEntries] = createSignal<VenusEntry[]>([]);
  const [rawEntries, setRawEntries] = createSignal<VenusEntry[]>([]);
  const [selected, setSelected] = createSignal<string | null>(null);
  const [view, setView] = createSignal<"grid" | "list">("grid");
  const [demo, setDemo] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [dialog, setDialog] = createSignal<Dialog>(null);
  const [notice, setNotice] = createSignal<string | null>(null);

  const sortEntries = (list: VenusEntry[]): VenusEntry[] =>
    [...list].sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

  const visible = createMemo(() => {
    const q = query().trim().toLowerCase();
    const all = entries();
    return q ? all.filter((e) => e.name.toLowerCase().includes(q)) : all;
  });

  const load = async (path: string): Promise<void> => {
    setCwd(path);
    setSelected(null);
    setNotice(null);
    if (!bridgeAvailable()) {
      setDemo(true);
      const list = sortEntries(DEMO[path] ?? []);
      setRawEntries(list);
      setEntries(list);
      return;
    }
    try {
      const listed = (await kernel.list(path)) as VenusEntry[];
      setDemo(false);
      const sorted = sortEntries(listed.filter((e) => !e.name.startsWith(".")));
      setRawEntries(sorted);
      setEntries(sorted);
    } catch {
      setDemo(true);
      const list = sortEntries(DEMO[path] ?? []);
      setRawEntries(list);
      setEntries(list);
    }
  };

  const open = (entry: VenusEntry): void => {
    setSelected(entry.path);
    if (entry.kind === "dir") {
      void load(entry.path);
      return;
    }
    const ext = entry.name.includes(".") ? entry.name.slice(entry.name.lastIndexOf(".") + 1).toLowerCase() : "";
    if (TEXT_EXTS.has(ext)) props.onOpenFile?.(entry.path, entry.name);
  };

  const parentOf = (path: string): string => {
    const parent = path.split("/").slice(0, -1).join("/");
    return parent === "" ? "/" : parent;
  };

  const submitDialog = async (): Promise<void> => {
    const state = dialog();
    if (!state) return;
    const value = state.value.trim();
    if (!value || value.includes("/")) {
      setNotice("Name cannot be empty or contain /");
      return;
    }
    if (demo()) {
      applyDemo(state, value);
      setDialog(null);
      return;
    }
    try {
      if (state.mode === "new-folder") {
        await kernel.mkdir(`${cwd()}/${value}`);
      } else if (state.mode === "new-file") {
        await kernel.writeAtomic(`${cwd()}/${value}`, "");
      } else {
        await kernel.rename(state.target.path, `${cwd()}/${value}`);
      }
      setDialog(null);
      await load(cwd());
    } catch (error) {
      setNotice(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const applyDemo = (state: NonNullable<Dialog>, value: string): void => {
    const list = [...rawEntries()];
    if (state.mode === "new-folder" || state.mode === "new-file") {
      list.push({
        name: value,
        path: `${cwd()}/${value}`,
        kind: state.mode === "new-folder" ? "dir" : "file",
        size: 0,
        modified: null,
        mode: state.mode === "new-folder" ? 0o755 : 0o644,
        linkTarget: null,
      });
    } else {
      const idx = list.findIndex((e) => e.path === state.target.path);
      if (idx >= 0) list[idx] = { ...list[idx]!, name: value, path: `${cwd()}/${value}` };
    }
    const sorted = sortEntries(list);
    setRawEntries(sorted);
    setEntries(sorted);
    if (state.mode !== "rename") {
      (DEMO[cwd()] ??= []).push(sorted.find((e) => e.name === value)!);
    }
  };

  const deleteSelected = async (): Promise<void> => {
    const entry = entries().find((e) => e.path === selected());
    if (!entry) return;
    if (demo()) {
      const list = rawEntries().filter((e) => e.path !== entry.path);
      setRawEntries(list);
      setEntries(list);
      (DEMO[cwd()] = (DEMO[cwd()] ?? []).filter((e) => e.path !== entry.path));
      setSelected(null);
      return;
    }
    try {
      await kernel.mkdir("/home/cosmos/.trash");
      let dest = `/home/cosmos/.trash/${entry.name}`;
      let n = 1;
      while (await kernel.exists(dest).catch(() => false)) dest = `/home/cosmos/.trash/${entry.name}.${(n += 1)}`;
      await kernel.rename(entry.path, dest);
      setNotice(`Moved ${entry.name} to trash`);
      await load(cwd());
    } catch (error) {
      setNotice(`Delete failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  const segments = (): Array<{ label: string; path: string }> => {
    if (cwd() === "/") return [{ label: "/", path: "/" }];
    const parts = cwd().split("/").filter(Boolean);
    const out = [{ label: "/", path: "/" }];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      out.push({ label: acc === "/home/cosmos" ? "Home" : part, path: acc });
    }
    return out;
  };

  onMount(() => {
    void load("/home/cosmos");
  });

  const selectedEntry = (): VenusEntry | undefined =>
    entries().find((e) => e.path === selected());

  const toolbarButton = "rounded-md p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30";

  return (
    <div class="flex h-full bg-[#0b0e16] text-white">
      <aside class="flex w-[150px] shrink-0 flex-col gap-0.5 border-r border-white/[0.07] p-2">
        <div class="px-2 pb-1.5 pt-1 text-[10px] uppercase tracking-[0.18em] text-white/35">Places</div>
        <For each={PLACES}>
          {(place) => (
            <button
              type="button"
              class={`flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                cwd() === place.path ? "text-white" : "text-white/60 hover:bg-white/[0.05] hover:text-white"
              }`}
              style={cwd() === place.path ? { background: "color-mix(in srgb, var(--pluto-accent, #e8e8e8) 16%, transparent)" } : undefined}
              onClick={() => void load(place.path)}
            >
              <Home size={14} class="shrink-0 opacity-70" />
              {place.label}
            </button>
          )}
        </For>
        <Show when={demo()}>
          <div class="mt-auto px-2 pb-1 text-[10px] leading-relaxed text-white/30">
            Demo files — create/delete work in the demo tree only.
          </div>
        </Show>
      </aside>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex items-center gap-1.5 border-b border-white/[0.07] px-3 py-2">
          <button type="button" class={toolbarButton} onClick={() => void load(parentOf(cwd()))} aria-label="Up">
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
          <div class="flex min-w-0 items-center gap-1.5 rounded-full bg-white/[0.05] px-2.5 py-1">
            <Search size={13} class="shrink-0 text-white/40" />
            <input
              value={query()}
              placeholder="Search"
              class="w-20 min-w-0 bg-transparent text-[12px] text-white outline-none placeholder:text-white/30"
              onInput={(event) => setQuery(event.currentTarget.value)}
              aria-label="Search files"
            />
          </div>
          <div class="flex items-center gap-0.5">
            <button type="button" class={toolbarButton} title="New folder" aria-label="New folder" onClick={() => setDialog({ mode: "new-folder", value: "" })}>
              <FolderPlus size={15} />
            </button>
            <button type="button" class={toolbarButton} title="New file" aria-label="New file" onClick={() => setDialog({ mode: "new-file", value: "" })}>
              <FilePlus2 size={15} />
            </button>
            <button
              type="button"
              class={toolbarButton}
              title="Rename selected"
              aria-label="Rename selected"
              disabled={selected() === null}
              onClick={() => {
                const entry = selectedEntry();
                if (entry) setDialog({ mode: "rename", value: entry.name, target: entry });
              }}
            >
              <Pencil size={15} />
            </button>
            <button
              type="button"
              class={toolbarButton}
              title="Move selected to trash"
              aria-label="Move selected to trash"
              disabled={selected() === null}
              onClick={() => void deleteSelected()}
            >
              <Trash2 size={15} />
            </button>
            <button type="button" class={toolbarButton} title="Refresh" aria-label="Refresh" onClick={() => void load(cwd())}>
              <RefreshCw size={15} />
            </button>
          </div>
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

        <Show when={dialog()}>
          {(state) => (
            <form
              class="flex items-center gap-2 border-b border-white/[0.07] bg-white/[0.03] px-3 py-2"
              onSubmit={(event) => {
                event.preventDefault();
                void submitDialog();
              }}
            >
              <span class="text-[12px] text-white/60">
                {state().mode === "rename" ? "Rename to" : state().mode === "new-folder" ? "New folder" : "New file"}
              </span>
              <input
                value={state().value}
                autofocus
                class="min-w-0 flex-1 rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-[13px] text-white outline-none"
                onInput={(event) => setDialog({ ...state(), value: event.currentTarget.value })}
                aria-label="Name"
              />
              <button type="submit" class="rounded-full bg-white/[0.1] px-3 py-1.5 text-[12px] text-white transition-colors hover:bg-white/[0.16]">
                {state().mode === "rename" ? "Rename" : "Create"}
              </button>
              <button
                type="button"
                class="rounded-full px-3 py-1.5 text-[12px] text-white/50 transition-colors hover:bg-white/[0.08]"
                onClick={() => setDialog(null)}
              >
                Cancel
              </button>
            </form>
          )}
        </Show>

        <Show when={notice()}>
          <div class="border-b border-white/[0.07] px-3 py-1.5 text-[12px] text-[#f0c27a]">{notice()}</div>
        </Show>

        <div class="min-h-0 flex-1 overflow-y-auto p-3">
          <Show
            when={visible().length > 0}
            fallback={<div class="grid h-full place-items-center text-[13px] text-white/35">Empty folder</div>}
          >
            <Show
              when={view() === "grid"}
              fallback={
                <div>
                  <For each={visible()}>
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
                <For each={visible()}>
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
          <span>{visible().length} items{demo() ? " (demo)" : ""}</span>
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
