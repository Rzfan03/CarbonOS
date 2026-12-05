import { Show, createSignal, onMount } from "solid-js";
import { bridgeAvailable, kernel } from "../../lib/bridge";

export function TextEditorApp(props: { path: string; name: string }) {
  const [content, setContent] = createSignal("");
  const [status, setStatus] = createSignal("Loading…");
  const demo = !bridgeAvailable();

  onMount(() => {
    void (async () => {
      if (demo) {
        setContent(`# ${props.name} (demo file)\n\nThe kernel bridge is unavailable in this preview, so this editor is read-only demo content. In Cosmos it opens the real file.\n`);
        setStatus("demo — not saved");
        return;
      }
      try {
        setContent(await kernel.read(props.path));
        setStatus("saved");
      } catch (error) {
        setStatus(`load failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();
  });

  const save = async (): Promise<void> => {
    if (demo) {
      setStatus("demo — not saved");
      return;
    }
    try {
      await kernel.writeAtomic(props.path, content());
      setStatus("saved");
    } catch (error) {
      setStatus(`save failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <div class="flex h-full flex-col bg-[#0b0e16]">
      <div class="flex items-center gap-3 border-b border-white/[0.07] px-3 py-2">
        <span class="min-w-0 flex-1 truncate font-mono text-[12px] text-white/60">{props.path}</span>
        <span class="text-[11px] text-white/40">{status()}</span>
        <button
          type="button"
          class="rounded-full bg-white/[0.08] px-3 py-1 text-[12px] text-white/85 transition-colors hover:bg-white/[0.14] disabled:opacity-40"
          disabled={demo}
          onClick={() => void save()}
        >
          Save
        </button>
      </div>
      <Show when={demo}>
        <div class="border-b border-white/[0.07] px-3 py-1.5 text-[11px] text-white/40">
          Demo preview — edits cannot be saved outside Cosmos.
        </div>
      </Show>
      <textarea
        value={content()}
        spellcheck={false}
        class="min-h-0 flex-1 resize-none bg-transparent px-4 py-3 font-mono text-[13px] leading-[1.55] text-white/90 outline-none"
        onInput={(event) => {
          setContent(event.currentTarget.value);
          setStatus("unsaved changes");
        }}
        aria-label={`Editing ${props.name}`}
      />
    </div>
  );
}
