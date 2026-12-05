import { For, Show, batch, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import { kernel } from "../lib/bridge";
import { onKernelEvent } from "../lib/events";
import { bytes } from "../lib/format";
import type { RunMode, Spacenite } from "../init/spacenite";
import { registerAll, Shell } from "../shell";
import type { Tone } from "../shell/types";

interface TerminalProps {
  spacenite: Spacenite;
  mode: RunMode;
  onExit: (reason: "logout" | "reboot" | "poweroff" | "de") => void;
  /** True while the KDE desktop covers the TTY; returning refocuses the input without remounting. */
  hidden?: boolean;
}

interface Line {
  text: string;
  tone: Tone;
}

type Stage = "login" | "shell";

interface EditorState {
  path: string;
  value: string;
  original: string;
  confirm: boolean;
}

const TONE: Record<Tone, string> = {
  out: "text-ice-300",
  dim: "text-ice-500",
  ok: "text-phosphor",
  warn: "text-amber",
  err: "text-flare",
  accent: "text-amber",
};

export function Terminal(props: TerminalProps) {
  const [lines, setLines] = createSignal<Line[]>([]);
  const [input, setInput] = createSignal("");
  const [stage, setStage] = createSignal<Stage>("login");
  const [busy, setBusy] = createSignal(false);
  const [promptLabel, setPromptLabel] = createSignal<string | null>(null);
  const [editor, setEditor] = createSignal<EditorState | null>(null);
  const [cwdVersion, setCwdVersion] = createSignal(0);
  const [autoScroll, setAutoScroll] = createSignal(true);
  const [historyCursor, setHistoryCursor] = createSignal<number | null>(null);
  let draft = "";
  let generation = 0;
  let scrollTarget: HTMLDivElement | undefined;
  let inputTarget: HTMLInputElement | undefined;
  let editorTarget: HTMLTextAreaElement | undefined;
  let editorResolve: ((value: string | null) => void) | null = null;
  let promptResolve: ((value: string | null) => void) | null = null;

  const append = (text: string, tone: Tone = "out"): void => {
    const incoming = text.replace(/\r\n/g, "\n").split("\n");
    batch(() => {
      setLines((previous) => {
        const next = previous.concat(incoming.map((line) => ({ text: line, tone })));
        if (next.length > 6000) next.splice(0, next.length - 6000);
        return next;
      });
    });
  };

  const openEditor = (path: string, content: string): Promise<string | null> => {
    if (editorResolve) {
      editorResolve(null);
      editorResolve = null;
    }
    setEditor({ path, value: content, original: content, confirm: false });
    return new Promise((resolve) => {
      editorResolve = resolve;
    });
  };

  const endSession = (reason: "logout" | "reboot" | "poweroff" | "de"): void => {
    props.onExit(reason);
  };

  const openPrompt = (label: string): Promise<string | null> => {
    if (promptResolve) {
      promptResolve(null);
      promptResolve = null;
    }
    setPromptLabel(label);
    queueMicrotask(() => inputTarget?.focus());
    return new Promise((resolve) => {
      promptResolve = resolve;
    });
  };

  const shell = new Shell({
    hostname: "cosmos",
    user: "cosmos",
    mode: props.mode,
    spacenite: props.spacenite,
    openEditor,
    promptInput: openPrompt,
    clearScreen: () => setLines([]),
    endSession,
  });
  registerAll(shell);
  shell.onUpdate(() => setCwdVersion((value) => value + 1));

  const prompt = (): string => {
    void cwdVersion();
    const activePrompt = promptLabel();
    if (activePrompt) return activePrompt;
    if (stage() === "login") return "cosmos login:";
    return shell.prompt();
  };

  const finishEditor = (value: string | null): void => {
    const resolve = editorResolve;
    editorResolve = null;
    setEditor(null);
    resolve?.(value);
    queueMicrotask(() => inputTarget?.focus());
  };

  const submit = async (): Promise<void> => {
    if (promptResolve) {
      const answer = input();
      const label = promptLabel() ?? "";
      const resolve = promptResolve;
      promptResolve = null;
      setPromptLabel(null);
      setInput("");
      append(`${label} ${answer}`, "out");
      resolve(answer);
      queueMicrotask(() => inputTarget?.focus());
      return;
    }
    if (busy()) return;
    if (stage() === "login") {
      const answer = input().trim();
      setInput("");
      if (answer && answer !== "cosmos") {
        append("Login incorrect. Only the cosmos account exists in this build.", "err");
        return;
      }
      setStage("shell");
      try {
        const motd = await kernel.read("/etc/motd");
        append(motd.trim(), "out");
      } catch {
        append("Cosmos — welcome.", "out");
      }
      append("");
      queueMicrotask(() => inputTarget?.focus());
      return;
    }
    const command = input();
    setInput("");
    setHistoryCursor(null);
    append(`${prompt()} ${command}`, "out");
    if (!command.trim()) return;
    const current = ++generation;
    const io = {
      write: (text: string, tone: Tone = "out") => {
        if (current === generation) append(text, tone);
      },
      error: (text: string) => {
        if (current === generation) append(text, "err");
      },
      warn: (text: string) => {
        if (current === generation) append(text, "warn");
      },
      ok: (text: string) => {
        if (current === generation) append(text, "ok");
      },
      dim: (text: string) => {
        if (current === generation) append(text, "dim");
      },
    };
    setBusy(true);
    try {
      await shell.execute(command, io);
    } catch (error) {
      if (current === generation) {
        append(error instanceof Error ? error.message : String(error), "err");
      }
    } finally {
      if (current === generation) {
        setBusy(false);
        setCwdVersion((value) => value + 1);
        queueMicrotask(() => inputTarget?.focus());
      }
    }
  };

  const keydown = async (event: KeyboardEvent): Promise<void> => {
    if (editor()) return;
    if (event.key === "Enter") {
      event.preventDefault();
      await submit();
      return;
    }
    if (event.ctrlKey && (event.key === "l" || event.key === "L")) {
      event.preventDefault();
      setLines([]);
      return;
    }
    if (event.ctrlKey && (event.key === "c" || event.key === "C")) {
      event.preventDefault();
      if (busy()) {
        generation += 1;
        setBusy(false);
        if (promptResolve) {
          const resolve = promptResolve;
          promptResolve = null;
          setPromptLabel(null);
          resolve(null);
        }
        append("^C", "warn");
      } else {
        const line = input();
        setInput("");
        append(`${prompt()} ${line}`, "dim");
        append("^C", "warn");
      }
      return;
    }
    if (event.ctrlKey && (event.key === "d" || event.key === "D") && input() === "") {
      if (stage() === "shell") {
        event.preventDefault();
        endSession("logout");
      }
      return;
    }
    if (promptLabel()) return;
    if (event.key === "Tab") {
      event.preventDefault();
      if (stage() !== "shell" || busy()) return;
      const completion = await shell.complete(input());
      if (completion.candidates.length === 0) return;
      if (completion.line !== input()) setInput(completion.line);
      if (completion.candidates.length > 1 && completion.line === input()) {
        append(completion.candidates.join("   "), "dim");
      }
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      const history = shell.history;
      if (history.length === 0) return;
      const current = historyCursor();
      if (current === null) {
        draft = input();
        setHistoryCursor(history.length - 1);
      } else if (current > 0) {
        setHistoryCursor(current - 1);
      }
      const index = historyCursor();
      if (index !== null) setInput(history[index] ?? "");
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const history = shell.history;
      const current = historyCursor();
      if (current === null) return;
      if (current < history.length - 1) {
        setHistoryCursor(current + 1);
        setInput(history[current + 1] ?? "");
      } else {
        setHistoryCursor(null);
        setInput(draft);
      }
    }
  };

  onMount(() => {
    // Login Enter fallback: if the hidden input lost focus, Enter still logs in.
    const onGlobalKey = (event: KeyboardEvent): void => {
      if (event.key !== "Enter") return;
      if (props.hidden || editor()) return;
      if (stage() !== "login") return;
      if (document.activeElement === inputTarget) return;
      event.preventDefault();
      void submit();
    };
    window.addEventListener("keydown", onGlobalKey);
    onCleanup(() => window.removeEventListener("keydown", onGlobalKey));
    void shell.init();
    const start = async (): Promise<void> => {
      append("");
      append("No password is set. Press Enter.", "dim");
      try {
        const snapshot = await kernel.snapshot();
        shell.options.hostname = snapshot.hostname;
        shell.env.HOSTNAME = snapshot.hostname;
        setCwdVersion((value) => value + 1);
      } catch {
        // hostname stays default
      }
      setStage("login");
      queueMicrotask(() => inputTarget?.focus());
    };
    void start();

    let cancelled = false;
    void onKernelEvent((event) => {
      if (cancelled) return;
      if (event.type === "download") {
        const data = event.data;
        if (data.phase === "start") append(`↓ ${data.url}`, "dim");
        else if (data.phase === "done") append(`✓ ${data.url} · ${bytes(data.downloaded)}`, "ok");
        else if (data.phase === "error") append(`✗ ${data.url}`, "err");
      }
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else onCleanup(unlisten);
    });

    onCleanup(() => {
      cancelled = true;
      if (editorResolve) {
        editorResolve(null);
        editorResolve = null;
      }
      if (promptResolve) {
        promptResolve(null);
        promptResolve = null;
      }
    });
  });

  createEffect(() => {
    lines().length;
    if (!autoScroll()) return;
    queueMicrotask(() => {
      if (scrollTarget) scrollTarget.scrollTop = scrollTarget.scrollHeight;
    });
  });

  createEffect(() => {
    if (props.hidden) return;
    queueMicrotask(() => inputTarget?.focus());
  });

  createEffect(() => {
    if (editor()) {
      queueMicrotask(() => editorTarget?.focus());
      return;
    }
    queueMicrotask(() => inputTarget?.focus());
  });

  const onScroll = (): void => {
    if (!scrollTarget) return;
    const distance = scrollTarget.scrollHeight - scrollTarget.scrollTop - scrollTarget.clientHeight;
    setAutoScroll(distance < 60);
  };

  const editorKeydown = (event: KeyboardEvent): void => {
    const state = editor();
    if (!state) return;
    if (event.ctrlKey && (event.key === "s" || event.key === "S")) {
      event.preventDefault();
      finishEditor(editorTarget?.value ?? state.value);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      const value = editorTarget?.value ?? state.value;
      if (value !== state.original && !state.confirm) {
        setEditor({ ...state, value, confirm: true });
        return;
      }
      finishEditor(null);
    }
  };

  const lineCount = (): number => {
    const value = editor()?.value ?? "";
    return value ? value.split("\n").length : 1;
  };

  return (
    <div
      class="relative flex h-full flex-col overflow-hidden bg-black text-[#c6c6c6]"
      onClick={() => {
        if (!editor()) inputTarget?.focus();
      }}
    >
      <div
        ref={scrollTarget}
        onScroll={onScroll}
        class="relative z-0 flex-1 overflow-y-auto px-5 pt-5 pb-2 text-[13px] leading-[1.55] sm:px-8 sm:text-[13.5px]"
      >
        <For each={lines()}>
          {(line) => <div class={`whitespace-pre-wrap break-words ${TONE[line.tone]}`}>{line.text || "\u00a0"}</div>}
        </For>
        <div class="flex items-baseline gap-2 text-ice-300">
          <span class="shrink-0">
            <span class="text-amber">{prompt()}</span>
          </span>
          <span class="min-w-0 break-all whitespace-pre-wrap">
            {input()}
            <span class="blink ml-0.5 inline-block h-[1.05em] w-[0.58em] translate-y-[0.16em] bg-ice-300/80 align-baseline" />
          </span>
          <input
            ref={inputTarget}
            value={input()}
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck={false}
            aria-label="Terminal input"
            class="absolute h-px w-px opacity-0"
            onInput={(event) => setInput(event.currentTarget.value)}
            onKeyDown={(event) => void keydown(event)}
          />
        </div>
        <Show when={busy()}>
          <div class="mt-1 text-[12px] text-ice-500">running · ctrl+c to cancel</div>
        </Show>
        <div class="h-4" />
      </div>

      <Show when={editor()}>
        {(state) => (
          <div class="absolute inset-0 z-20 flex flex-col bg-black">
            <div class="flex items-center justify-between border-b border-white/10 px-5 py-3 text-[12px]">
              <span class="text-amber">editing</span>
              <span class="truncate px-4 text-ice-300">{state().path}</span>
              <span class="text-ice-500">{lineCount()} lines</span>
            </div>
            <textarea
              ref={editorTarget}
              value={state().value}
              spellcheck={false}
              class="min-h-0 flex-1 resize-none bg-transparent px-5 py-4 font-mono text-[13px] leading-[1.55] text-[#c6c6c6] outline-none"
              onInput={(event) => setEditor({ ...state(), value: event.currentTarget.value })}
              onKeyDown={editorKeydown}
            />
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-5 py-3 text-[12px]">
              <span class={state().confirm ? "text-flare" : "text-ice-500"}>
                {state().confirm ? "unsaved changes — esc again to discard" : "ctrl+s save · esc close"}
              </span>
              <span class="text-ice-500">kernel write is atomic</span>
            </div>
          </div>
        )}
      </Show>
    </div>
  );
}
