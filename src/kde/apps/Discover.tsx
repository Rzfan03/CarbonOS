import { For, Show, createSignal, onMount } from "solid-js";
import { Atlas, latestByPackage, type RepoPackage } from "../../atlas/atlas";

export function DiscoverApp(props: { onPackagesChanged?: () => void }) {
  const [catalog, setCatalog] = createSignal<RepoPackage[]>([]);
  const [installedMap, setInstalledMap] = createSignal<Record<string, string>>({});
  const [query, setQuery] = createSignal("");
  const [hideInstalled, setHideInstalled] = createSignal(false);
  const [busyIds, setBusyIds] = createSignal<string[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [updateCount, setUpdateCount] = createSignal(0);
  let engine: Atlas | null = null;
  const atlas = (): Atlas => (engine ??= new Atlas(() => undefined));

  const load = async (): Promise<void> => {
    try {
      const [index, db, upgrades] = await Promise.all([
        atlas().index(),
        atlas().installed(),
        atlas().upgradable().catch(() => []),
      ]);
      setCatalog(latestByPackage(index));
      const map: Record<string, string> = {};
      for (const [id, pkg] of Object.entries(db.packages)) map[id] = pkg.version;
      setInstalledMap(map);
      setUpdateCount(upgrades.length);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  onMount(() => {
    void load();
  });

  const install = async (pkg: RepoPackage): Promise<void> => {
    if (busyIds().includes(pkg.id)) return;
    setBusyIds((prev) => [...prev, pkg.id]);
    try {
      await atlas().install([pkg.id], { offline: false });
      await load();
      props.onPackagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyIds((prev) => prev.filter((id) => id !== pkg.id));
    }
  };

  const updateAll = async (): Promise<void> => {
    try {
      await atlas().update([], { offline: false });
      await load();
      props.onPackagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const visible = () =>
    catalog()
      .filter((pkg) => {
        const q = query().trim().toLowerCase();
        const hit =
          !q ||
          pkg.name.toLowerCase().includes(q) ||
          pkg.id.toLowerCase().includes(q) ||
          pkg.summary.toLowerCase().includes(q);
        return hit && (!hideInstalled() || !installedMap()[pkg.id]);
      })
      .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div class="flex h-full flex-col bg-[#08080c] text-white">
      <div class="flex items-center gap-3 border-b border-white/[0.07] px-4 py-3">
        <h2 class="font-display text-[19px] font-medium">Discover</h2>
        <span class="text-[12px] text-white/40">Atlas software center</span>
        <div class="flex-1" />
        <button
          type="button"
          class="rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[12.5px] text-white/85 transition-colors hover:bg-white/[0.13] disabled:opacity-40"
          disabled={updateCount() === 0}
          onClick={() => void updateAll()}
        >
          Update All ({updateCount()})
        </button>
      </div>
      <div class="flex items-center gap-2 px-4 pt-3">
        <input
          value={query()}
          placeholder="Search plugins and apps…"
          class="min-w-0 flex-1 rounded-full border border-white/25 bg-transparent px-4 py-2 text-[13px] text-white outline-none placeholder:text-white/35"
          onInput={(event) => setQuery(event.currentTarget.value)}
          aria-label="Search software"
        />
        <button
          type="button"
          class={`rounded-full px-3 py-1.5 text-[12px] transition-colors ${hideInstalled() ? "bg-white/85 font-medium text-black" : "bg-white/[0.07] text-white/70 hover:bg-white/[0.12]"}`}
          aria-pressed={hideInstalled()}
          onClick={() => setHideInstalled((v) => !v)}
        >
          Hide installed
        </button>
      </div>
      <Show when={error()}>
        <div class="mx-4 mt-3 rounded-xl bg-[#ff7b72]/10 px-3.5 py-2.5 text-[12.5px] text-[#ffb3ab]">{error()}</div>
      </Show>
      <div class="min-h-0 flex-1 overflow-y-auto p-4">
        <Show
          when={visible().length > 0}
          fallback={
            <div class="grid h-full place-items-center text-[13px] text-white/40">
              {catalog().length === 0 && !error()
                ? "Loading catalog…"
                : "No software matches your search."}
            </div>
          }
        >
          <div class="grid grid-cols-3 gap-3">
            <For each={visible()}>
              {(pkg) => {
                const installedVer = () => installedMap()[pkg.id];
                const busy = () => busyIds().includes(pkg.id);
                const hue = Math.abs([...pkg.id].reduce((acc, ch) => acc + ch.charCodeAt(0), 0)) % 360;
                return (
                  <div class="overflow-hidden rounded-2xl bg-white/[0.04]">
                    <div
                      class="flex h-24 items-end p-3"
                      style={{ background: `linear-gradient(135deg, hsl(${hue} 45% 26%), hsl(${(hue + 60) % 360} 50% 14%))` }}
                    >
                      <span class="flex gap-1.5">
                        <Show when={pkg.repo !== "cosmos"}>
                          <span class="rounded-full bg-amber-500/85 px-2 py-0.5 text-[10px] font-medium text-black">3rd party</span>
                        </Show>
                        <Show when={installedVer()}>
                          <span class="rounded-full bg-white/85 px-2 py-0.5 text-[10px] font-medium text-black">installed {installedVer()}</span>
                        </Show>
                      </span>
                    </div>
                    <div class="p-3">
                      <div class="flex items-start justify-between gap-2">
                        <span class="min-w-0">
                          <span class="block truncate text-[13.5px] font-medium text-white/90">{pkg.name}</span>
                          <span class="block truncate text-[11px] text-white/40">by {pkg.author} · {pkg.kind}</span>
                        </span>
                        <button
                          type="button"
                          class="shrink-0 rounded-full bg-white/[0.08] px-3 py-1.5 text-[12px] text-white/85 transition-colors hover:bg-white/[0.14] disabled:opacity-40"
                          disabled={busy()}
                          onClick={() => void install(pkg)}
                        >
                          {busy() ? "…" : installedVer() ? "Reinstall" : "Install"}
                        </button>
                      </div>
                      <p class="mt-1.5 line-clamp-2 text-[12px] leading-relaxed text-white/50">{pkg.summary}</p>
                      <div class="mt-1 font-mono text-[10px] text-white/30">{pkg.id}@{pkg.version}</div>
                    </div>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
