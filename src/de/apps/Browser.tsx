import { Show, createSignal } from "solid-js";
import { ArrowLeft, ArrowRight, Globe, Lock, RotateCw, Search } from "lucide-solid";

function normalizeUrl(raw: string): string {
  const value = raw.trim();
  if (!value) return "";
  if (/^https?:\/\//i.test(value)) return value;
  if (!value.includes(" ") && value.includes(".")) return `https://${value}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(value)}`;
}

const SHORTCUTS = [
  { label: "DuckDuckGo", url: "https://duckduckgo.com/" },
  { label: "Wikipedia", url: "https://en.wikipedia.org/" },
  { label: "Example", url: "https://example.com/" },
];

export function BrowserApp() {
  const [address, setAddress] = createSignal("");
  const [current, setCurrent] = createSignal("");
  const [history, setHistory] = createSignal<string[]>([]);
  const [cursor, setCursor] = createSignal(-1);
  let frame: HTMLIFrameElement | undefined;

  const navigate = (url: string): void => {
    const target = normalizeUrl(url);
    if (!target) return;
    const next = [...history().slice(0, cursor() + 1), target];
    setHistory(next);
    setCursor(next.length - 1);
    setCurrent(target);
    setAddress(target);
  };

  const go = (delta: number): void => {
    const next = cursor() + delta;
    if (next < 0 || next >= history().length) return;
    setCursor(next);
    setCurrent(history()[next]!);
    setAddress(history()[next]!);
  };

  const submit = (event: SubmitEvent): void => {
    event.preventDefault();
    navigate(address());
  };

  return (
    <div class="flex h-full flex-col bg-[#0b0e16]">
      <div class="flex items-center gap-1.5 border-b border-white/[0.07] px-2 py-2">
        <button
          type="button"
          class="rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/10 disabled:opacity-30"
          disabled={cursor() <= 0}
          onClick={() => go(-1)}
          aria-label="Back"
        >
          <ArrowLeft size={15} />
        </button>
        <button
          type="button"
          class="rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/10 disabled:opacity-30"
          disabled={cursor() >= history().length - 1}
          onClick={() => go(1)}
          aria-label="Forward"
        >
          <ArrowRight size={15} />
        </button>
        <button
          type="button"
          class="rounded-md p-1.5 text-white/70 transition-colors hover:bg-white/10 disabled:opacity-30"
          disabled={!current()}
          onClick={() => {
            if (frame) frame.src = current();
          }}
          aria-label="Reload"
        >
          <RotateCw size={15} />
        </button>
        <form class="flex min-w-0 flex-1 items-center gap-2" onSubmit={submit}>
          <div class="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-white/[0.06] px-3 py-1.5">
            <Lock size={12} class="shrink-0 text-white/40" />
            <input
              value={address()}
              placeholder="Search or enter address"
              class="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-white/35"
              onInput={(event) => setAddress(event.currentTarget.value)}
              aria-label="Address"
            />
            <button type="submit" class="text-white/50 transition-colors hover:text-white" aria-label="Go">
              <Search size={14} />
            </button>
          </div>
        </form>
      </div>

      <Show
        when={current()}
        fallback={
          <div class="flex flex-1 flex-col items-center justify-center gap-5 px-6">
            <Globe size={36} class="text-white/25" stroke-width={1.25} />
            <div class="text-center">
              <div class="font-display text-[19px] text-white">Cosmos Browser</div>
              <p class="mt-1 text-[12px] text-white/45">Search the web or open a site. Some sites refuse embedding and stay blank.</p>
            </div>
            <div class="flex gap-2">
              {SHORTCUTS.map((shortcut) => (
                <button
                  type="button"
                  class="rounded-xl bg-white/[0.06] px-4 py-2.5 text-[13px] text-white/80 transition-colors hover:bg-white/[0.11]"
                  onClick={() => navigate(shortcut.url)}
                >
                  {shortcut.label}
                </button>
              ))}
            </div>
          </div>
        }
      >
        <iframe
          ref={frame}
          src={current()}
          title="Web page"
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          class="min-h-0 flex-1 bg-white"
        />
      </Show>
    </div>
  );
}
