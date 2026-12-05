import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Lock, Plus, RotateCw, Search, X } from "lucide-solid";

function normalizeUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (!value.includes(" ") && value.includes(".")) return `https://${value}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

function tabTitle(url: string): string {
  if (!url) return "New Tab";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

interface Tab {
  id: number;
  history: string[];
  cursor: number;
  address: string;
}

const SHORTCUTS = [
  { label: "DuckDuckGo", url: "https://duckduckgo.com/" },
  { label: "Wikipedia", url: "https://en.wikipedia.org/" },
  { label: "Example", url: "https://example.com/" },
];

let nextTabId = 1;
function newTab(): Tab {
  return { id: nextTabId++, history: [], cursor: -1, address: "" };
}

export function BrowserApp() {
  const [tabs, setTabs] = createSignal<Tab[]>([newTab()]);
  const [activeId, setActiveId] = createSignal(tabs()[0]!.id);
  const active = createMemo(() => tabs().find((t) => t.id === activeId()) ?? tabs()[0]!);
  const currentUrl = createMemo(() => {
    const tab = active();
    return tab.cursor >= 0 ? tab.history[tab.cursor]! : "";
  });
  let frame: HTMLIFrameElement | undefined;

  const patchActive = (patch: Partial<Tab>): void => {
    setTabs((previous) => previous.map((t) => (t.id === activeId() ? { ...t, ...patch } : t)));
  };

  const navigate = (raw: string): void => {
    const target = normalizeUrl(raw);
    if (!target) return;
    const tab = active();
    const history = [...tab.history.slice(0, tab.cursor + 1), target];
    patchActive({ history, cursor: history.length - 1, address: target });
  };

  onMount(() => {
    const onOpenUrl = (event: Event): void => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) navigate(detail);
    };
    window.addEventListener("cosmos:open-url", onOpenUrl);
    onCleanup(() => window.removeEventListener("cosmos:open-url", onOpenUrl));
  });

  const go = (delta: number): void => {
    const tab = active();
    const next = tab.cursor + delta;
    if (next < 0 || next >= tab.history.length) return;
    patchActive({ cursor: next, address: tab.history[next]! });
  };

  const addTab = (): void => {
    const tab = newTab();
    setTabs((previous) => [...previous, tab]);
    setActiveId(tab.id);
  };

  const closeTab = (id: number): void => {
    const remaining = tabs().filter((t) => t.id !== id);
    if (remaining.length === 0) return;
    setTabs(remaining);
    if (activeId() === id) setActiveId(remaining[remaining.length - 1]!.id);
  };

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    navigate(active().address);
  };

  const navButton =
    "rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent";

  return (
    <div class="flex h-full flex-col bg-[#0b0e16]">
      <div class="flex items-end gap-1 border-b border-white/[0.07] px-2 pt-1.5">
        <For each={tabs()}>
          {(tab) => (
            <div
              class={`group flex max-w-[170px] items-center gap-1.5 rounded-t-lg px-2.5 py-1.5 text-[12px] transition-colors ${
                tab.id === activeId() ? "bg-white/[0.09] text-white" : "text-white/50 hover:bg-white/[0.05] hover:text-white/80"
              }`}
            >
              <button
                type="button"
                class="min-w-0 flex-1 truncate text-left"
                onClick={() => setActiveId(tab.id)}
              >
                {tabTitle(tab.cursor >= 0 ? tab.history[tab.cursor]! : "")}
              </button>
              <button
                type="button"
                class="rounded p-0.5 opacity-0 transition-opacity hover:bg-white/15 group-hover:opacity-100"
                aria-label="Close tab"
                onClick={() => closeTab(tab.id)}
              >
                <X size={12} />
              </button>
            </div>
          )}
        </For>
        <button type="button" class={`${navButton} mb-0.5`} onClick={addTab} aria-label="New tab">
          <Plus size={15} />
        </button>
      </div>

      <div class="flex items-center gap-1.5 border-b border-white/[0.07] px-2 py-2">
        <button type="button" class={navButton} disabled={active().cursor <= 0} onClick={() => go(-1)} aria-label="Back">
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          class={navButton}
          disabled={active().cursor >= active().history.length - 1}
          onClick={() => go(1)}
          aria-label="Forward"
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          class={navButton}
          disabled={!currentUrl()}
          onClick={() => {
            if (frame) frame.src = currentUrl();
          }}
          aria-label="Reload"
        >
          <RotateCw size={15} />
        </button>
        <form class="flex min-w-0 flex-1 items-center gap-2" onSubmit={submit}>
          <div class="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5">
            <Lock size={12} class="shrink-0 text-white/40" />
            <input
              value={active().address}
              placeholder="Search or enter address"
              class="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
              onInput={(event) => patchActive({ address: event.currentTarget.value })}
              aria-label="Address"
            />
            <button type="submit" class="text-white/50 transition-colors hover:text-white" aria-label="Go">
              <Search size={14} />
            </button>
          </div>
        </form>
        <button
          type="button"
          class={navButton}
          disabled={!currentUrl()}
          title="Open in external browser"
          aria-label="Open in external browser"
          onClick={() => window.open(currentUrl(), "_blank", "noopener")}
        >
          <ExternalLink size={14} />
        </button>
      </div>

      <Show
        when={currentUrl()}
        fallback={
          <div class="flex flex-1 flex-col items-center justify-center gap-5 px-6">
            <Globe size={36} class="text-white/25" stroke-width={1.25} />
            <div class="text-center">
              <div class="font-display text-[19px] text-white">Cosmos Browser</div>
              <p class="mt-1 text-[12px] text-white/45">Search the web or open a site. Some sites refuse embedding and stay blank.</p>
            </div>
            <div class="flex gap-2">
              <For each={SHORTCUTS}>
                {(shortcut) => (
                  <button
                    type="button"
                    class="rounded-xl bg-white/[0.06] px-4 py-2.5 text-[13px] text-white/80 transition-colors hover:bg-white/[0.11]"
                    onClick={() => navigate(shortcut.url)}
                  >
                    {shortcut.label}
                  </button>
                )}
              </For>
            </div>
          </div>
        }
      >
        <iframe
          ref={frame}
          src={currentUrl()}
          title="Web page"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          class="min-h-0 flex-1 bg-white"
        />
      </Show>
    </div>
  );
}
