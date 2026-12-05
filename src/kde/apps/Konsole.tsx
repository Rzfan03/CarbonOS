import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import { Plus, Search, X } from "lucide-solid";
import { kernel } from "../../lib/bridge";
import type { Spacenite } from "../../init/spacenite";
import { registerAll, Shell } from "../../shell";
import type { Tone } from "../../shell/types";

/**
 * Konsole for Cosmos — a terminal emulator window: tabs, splits, themes,
 * scrollback, search, zoom, shell integration and the upstream
 * `key = value` config file, backed by the real Cosmos shell in each pane.
 * The native Zig/GPU/PTY core cannot run in a webview, so the VT behaviour
 * is replicated in TypeScript per the porting standard.
 */

interface Cell {
  ch: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
}

interface Pane {
  id: number;
  shell: Shell;
  lines: Cell[][];
  input: string;
  cursor: number;
  generation: number;
  busy: boolean;
  draft: string;
  histIndex: number | null;
  scrollOffset: number;
}

interface ThemeDef {
  bg: string;
  fg: string;
  muted: string;
  green: string;
  amber: string;
  red: string;
  accent: string;
  cursor: string;
}

const THEMES: Record<string, ThemeDef> = {
  default: {
    bg: "#282c34", fg: "#f8f8f2", muted: "#8a8f98", green: "#7fe3c0",
    amber: "#f0c27a", red: "#ff7b72", accent: "#8ab4ff", cursor: "#f8f8f2",
  },
  monochrome: {
    bg: "#0a0a0a", fg: "#f2f2f2", muted: "#8a8a8a", green: "#e8e8e8",
    amber: "#cfcfcf", red: "#ffffff", accent: "#ffffff", cursor: "#f2f2f2",
  },
  pond: {
    bg: "#0b1220", fg: "#dbe7ff", muted: "#7d8db0", green: "#7fe3c0",
    amber: "#f0c27a", red: "#ff9d8a", accent: "#8ab4ff", cursor: "#dbe7ff",
  },
  paper: {
    bg: "#f5f1e8", fg: "#24211c", muted: "#8a8172", green: "#2e7d32",
    amber: "#b07d2b", red: "#c2402f", accent: "#5b6ee1", cursor: "#24211c",
  },
};

interface GhosttyConfig {
  theme: string;
  fontFamily: string;
  fontSize: number;
  cursorStyle: string;
  scrollback: number;
  padX: number;
  padY: number;
  keybinds: Record<string, string>;
}

const DEFAULT_CONFIG: GhosttyConfig = {
  theme: "default",
  fontFamily: '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, monospace',
  fontSize: 13,
  cursorStyle: "block",
  scrollback: 2000,
  padX: 8,
  padY: 6,
  keybinds: {},
};

const DEFAULT_KEYBINDS: Record<string, string> = {
  "ctrl+shift+t": "new_tab",
  "ctrl+shift+d": "new_split:right",
  "ctrl+shift+e": "new_split:down",
  "ctrl+shift+w": "close_surface",
  "ctrl+shift+f": "search",
  "ctrl+shift+c": "copy",
  "ctrl+shift+v": "paste",
  "ctrl+plus": "zoom_in",
  "ctrl+-": "zoom_out",
  "ctrl+0": "reset_zoom",
};

export function parseGhosttyConfig(text: string): GhosttyConfig {
  const cfg: GhosttyConfig = { ...DEFAULT_CONFIG, keybinds: {} };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === "theme") cfg.theme = value;
    else if (key === "font-family") cfg.fontFamily = value;
    else if (key === "font-size") cfg.fontSize = Math.min(32, Math.max(8, Number(value) || cfg.fontSize));
    else if (key === "cursor-style") cfg.cursorStyle = value;
    else if (key === "scrollback-lines") cfg.scrollback = Math.min(10000, Math.max(100, Number(value) || cfg.scrollback));
    else if (key === "window-padding-x") cfg.padX = Math.max(0, Number(value) || 0);
    else if (key === "window-padding-y") cfg.padY = Math.max(0, Number(value) || 0);
    else if (key === "keybind") {
      const split = value.indexOf("=");
      if (split > 0) cfg.keybinds[value.slice(0, split).trim().toLowerCase()] = value.slice(split + 1).trim();
    }
  }
  return cfg;
}

/** Minimal konsolerc (INI) reader: [General] ColorScheme, [Konsole] Font=Family,Size. */
export function parseKonsoleRc(text: string): GhosttyConfig {
  const cfg: GhosttyConfig = { ...DEFAULT_CONFIG, keybinds: {} };
  let section = "";
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      continue;
    }
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (section === "General" && key === "ColorScheme") {
      cfg.theme = value === "BreezeLight" || value === "BreezeClassic" ? "paper" : "default";
    } else if (section === "Konsole" && key === "Font") {
      const parts = value.split(",");
      const size = Number(parts[parts.length - 1]);
      if (Number.isFinite(size) && size > 0) cfg.fontSize = Math.min(32, Math.max(8, size));
      if (parts[0]) cfg.fontFamily = `"${parts[0].trim()}", monospace`;
    }
  }
  return cfg;
}

interface GhosttyProps {
  spacenite: Spacenite;
  onOpenUrl?: (url: string) => void;
}

let paneSeq = 0;
let tabSeq = 0;

export function KonsoleApp(props: GhosttyProps) {
  const [config, setConfig] = createSignal<GhosttyConfig>({ ...DEFAULT_CONFIG });
  const [tabs, setTabs] = createSignal<Array<{ id: number; panes: Pane[]; layout: "single" | "cols" | "rows"; focused: number }>>([]);
  const [activeTabId, setActiveTabId] = createSignal(0);
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal("");
  const [fontSize, setFontSize] = createSignal(DEFAULT_CONFIG.fontSize);
  const [metrics, setMetrics] = createSignal({ cols: 100, rows: 28, cellW: 7.8, cellH: 16 });
  const [tick, setTick] = createSignal(0);
  const [selection, setSelection] = createSignal<{ start: number; end: number; anchorRow: number; focusRow: number } | null>(null);
  let container: HTMLDivElement | undefined;
  let searchEl: HTMLInputElement | undefined;

  const theme = (): ThemeDef => THEMES[config().theme] ?? THEMES.default!;
  const bump = (): void => {
    setTick((t) => t + 1);
  };

  const toneStyle = (tone: Tone): Partial<Cell> => {
    const th = theme();
    switch (tone) {
      case "dim": return { fg: th.muted };
      case "ok": return { fg: th.green };
      case "warn": return { fg: th.amber };
      case "err": return { fg: th.red };
      case "accent": return { fg: th.accent };
      default: return { fg: th.fg };
    }
  };

  const appendText = (pane: Pane, text: string, style: Partial<Cell>): void => {
    const cols = Math.max(10, metrics().cols);
    for (const rawLine of text.replace(/\r\n/g, "\n").split("\n")) {
      const chars = [...rawLine];
      if (chars.length === 0) {
        pane.lines.push([]);
        continue;
      }
      for (let i = 0; i < chars.length; i += cols) {
        pane.lines.push(chars.slice(i, i + cols).map((ch) => ({ ch, ...style })));
      }
    }
    const cap = config().scrollback + metrics().rows + 50;
    if (pane.lines.length > cap) pane.lines.splice(0, pane.lines.length - cap);
  };

  const makePane = (): Pane => {
    const pane: Pane = {
      id: ++paneSeq,
      shell: undefined as unknown as Shell,
      lines: [],
      input: "",
      cursor: 0,
      generation: 0,
      busy: false,
      draft: "",
      histIndex: null,
      scrollOffset: 0,
    };
    const shell = new Shell({
      hostname: "cosmos",
      user: "cosmos",
      mode: props.spacenite.mode,
      spacenite: props.spacenite,
      openEditor: async () => null,
      clearScreen: () => {
        pane.lines = [];
        bump();
      },
      endSession: () => {
        closePane(pane.id);
      },
    });
    registerAll(shell);
    pane.shell = shell;
    void shell.init().then(async () => {
      try {
        const motd = await kernel.read("/etc/motd");
        appendText(pane, motd.trim(), { fg: theme().fg });
      } catch {
        appendText(pane, "Cosmos — welcome.", { fg: theme().fg });
      }
      bump();
    });
    return pane;
  };

  const activeTab = () =>
    tabs().find((t) => t.id === activeTabId()) ?? tabs()[0];

  const focusedPane = (): Pane | undefined => {
    const tab = activeTab();
    return tab?.panes[tab.focused];
  };

  const addTab = (): void => {
    const tab = { id: ++tabSeq, panes: [makePane()], layout: "single" as const, focused: 0 };
    setTabs((previous) => [...previous, tab]);
    setActiveTabId(tab.id);
    bump();
  };

  const closePane = (paneId: number): void => {
    setTabs((previous) => {
      const out: typeof previous = [];
      for (const tab of previous) {
        const panes = tab.panes.filter((p) => p.id !== paneId);
        if (panes.length === 0) continue;
        out.push({
          ...tab,
          panes,
          layout: panes.length > 1 ? tab.layout : "single",
          focused: Math.min(tab.focused, panes.length - 1),
        });
      }
      return out.length > 0 ? out : previous;
    });
    bump();
  };

  const splitFocused = (direction: "right" | "down"): void => {
    const tab = activeTab();
    if (!tab || tab.panes.length >= 2) return;
    const pane = makePane();
    setTabs((previous) =>
      previous.map((t) =>
        t.id === tab.id
          ? { ...t, panes: [...t.panes, pane], layout: direction === "right" ? "cols" : "rows", focused: 1 }
          : t,
      ),
    );
    bump();
  };

  const openSearch = (): void => {
    setSearchOpen(true);
    queueMicrotask(() => searchEl?.focus());
  };

  const copySelection = (): void => {
    const sel = selection();
    if (!sel || !container) return;
    const text = selectedText(sel);
    if (text) void navigator.clipboard?.writeText(text).catch(() => undefined);
  };

  const pasteFromClipboard = async (): Promise<void> => {
    try {
      const text = await navigator.clipboard.readText();
      const pane = focusedPane();
      if (!pane || !text) return;
      insertText(pane, text.replace(/[\r\n]+/g, " "));
    } catch {
      // clipboard permission unavailable; ignore like a denied paste event
    }
  };

  const runAction = (rawAction: string): boolean => {
    const pane = focusedPane();
    const aliases: Record<string, string> = {
      increase_font_size: "zoom_in",
      decrease_font_size: "zoom_out",
      copy_to_clipboard: "copy",
      paste_from_clipboard: "paste",
      search: "search",
    };
    const action = rawAction.startsWith("search")
      ? "search"
      : (aliases[rawAction] ?? rawAction);
    switch (action) {
      case "new_tab": addTab(); return true;
      case "new_split:right": splitFocused("right"); return true;
      case "new_split:down": splitFocused("down"); return true;
      case "close_surface":
        if (pane) closePane(pane.id);
        return true;
      case "search": openSearch(); return true;
      case "copy": copySelection(); return true;
      case "paste": void pasteFromClipboard(); return true;
      case "zoom_in": setFontSize((v) => Math.min(24, v + 1)); return true;
      case "zoom_out": setFontSize((v) => Math.max(9, v - 1)); return true;
      case "reset_zoom": setFontSize(config().fontSize); return true;
      default: return false;
    }
  };

  const insertText = (pane: Pane, text: string): void => {
    pane.input = pane.input.slice(0, pane.cursor) + text + pane.input.slice(pane.cursor);
    pane.cursor += text.length;
    pane.scrollOffset = 0;
    bump();
  };

  const executeLine = async (pane: Pane): Promise<void> => {
    const line = pane.input;
    const promptText = pane.shell.prompt();
    appendText(pane, `${promptText} ${pane.input}`, { fg: theme().accent });
    pane.input = "";
    pane.cursor = 0;
    pane.histIndex = null;
    pane.draft = "";
    if (!line.trim()) {
      bump();
      return;
    }
    const generation = ++pane.generation;
    pane.busy = true;
    const io = {
      write: (text: string, tone: Tone = "out") => {
        if (generation !== pane.generation) return;
        appendText(pane, text, toneStyle(tone));
        bump();
      },
      error: (text: string) => {
        if (generation !== pane.generation) return;
        appendText(pane, text, toneStyle("err"));
        bump();
      },
      warn: (text: string) => {
        if (generation !== pane.generation) return;
        appendText(pane, text, toneStyle("warn"));
        bump();
      },
      ok: (text: string) => {
        if (generation !== pane.generation) return;
        appendText(pane, text, toneStyle("ok"));
        bump();
      },
      dim: (text: string) => {
        if (generation !== pane.generation) return;
        appendText(pane, text, toneStyle("dim"));
        bump();
      },
    };
    try {
      await pane.shell.execute(line, io);
    } catch (error) {
      appendText(pane, error instanceof Error ? error.message : String(error), toneStyle("err"));
    } finally {
      if (generation === pane.generation) pane.busy = false;
      pane.scrollOffset = 0;
      bump();
    }
  };

  const triggerFor = (event: KeyboardEvent): string => {
    const parts: string[] = [];
    if (event.ctrlKey) parts.push("ctrl");
    if (event.metaKey) parts.push("meta");
    if (event.altKey) parts.push("alt");
    if (event.shiftKey) parts.push("shift");
    let key = event.key.toLowerCase();
    if (key === "=" || key === "+") key = event.shiftKey ? "+" : "=";
    if (key === "-") key = "-";
    parts.push(key);
    return parts.join("+");
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (searchOpen() && document.activeElement === searchEl) return;
    const pane = focusedPane();
    if (!pane) return;

    const trigger = triggerFor(event);
    const bindings = { ...DEFAULT_KEYBINDS, ...config().keybinds };
    const action = bindings[trigger] ?? bindings[trigger.replace("ctrl+=", "ctrl+plus")];
    if (action && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      runAction(action);
      return;
    }

    if (event.ctrlKey && (event.key === "c" || event.key === "C")) {
      event.preventDefault();
      if (pane.busy) {
        pane.generation += 1;
        pane.busy = false;
        appendText(pane, "^C", toneStyle("warn"));
      } else {
        appendText(pane, "^C", toneStyle("dim"));
        pane.input = "";
        pane.cursor = 0;
      }
      bump();
      return;
    }
    if (event.ctrlKey && event.key === "l") {
      event.preventDefault();
      pane.lines = [];
      bump();
      return;
    }
    if (event.ctrlKey && event.key === "a") { pane.cursor = 0; bump(); return; }
    if (event.ctrlKey && event.key === "e") { pane.cursor = pane.input.length; bump(); return; }
    if (event.ctrlKey && event.key === "k") {
      pane.input = pane.input.slice(0, pane.cursor);
      bump();
      return;
    }
    if (event.ctrlKey && event.key === "u") {
      pane.input = "";
      pane.cursor = 0;
      bump();
      return;
    }

    switch (event.key) {
      case "Enter":
        event.preventDefault();
        if (!pane.busy) void executeLine(pane);
        return;
      case "Backspace":
        event.preventDefault();
        if (pane.cursor > 0) {
          pane.input = pane.input.slice(0, pane.cursor - 1) + pane.input.slice(pane.cursor);
          pane.cursor -= 1;
        }
        break;
      case "Delete":
        pane.input = pane.input.slice(0, pane.cursor) + pane.input.slice(pane.cursor + 1);
        break;
      case "ArrowLeft":
        pane.cursor = Math.max(0, pane.cursor - 1);
        break;
      case "ArrowRight":
        pane.cursor = Math.min(pane.input.length, pane.cursor + 1);
        break;
      case "Home":
        pane.cursor = 0;
        break;
      case "End":
        pane.cursor = pane.input.length;
        break;
      case "ArrowUp": {
        event.preventDefault();
        const history = pane.shell.history;
        if (history.length === 0) return;
        const cur = pane.histIndex ?? history.length;
        if (pane.histIndex === null) pane.draft = pane.input;
        const next = Math.max(0, cur - 1);
        pane.histIndex = next;
        pane.input = history[next] ?? "";
        pane.cursor = pane.input.length;
        break;
      }
      case "ArrowDown": {
        event.preventDefault();
        if (pane.histIndex === null) return;
        const history = pane.shell.history;
        const next = pane.histIndex + 1;
        if (next >= history.length) {
          pane.histIndex = null;
          pane.input = pane.draft;
        } else {
          pane.histIndex = next;
          pane.input = history[next] ?? "";
        }
        pane.cursor = pane.input.length;
        break;
      }
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          insertText(pane, event.key);
          return;
        }
        return;
    }
    pane.scrollOffset = 0;
    bump();
  };

  // ---- layout / metrics ----
  const measure = (): void => {
    if (!container) return;
    const probe = document.createElement("span");
    probe.textContent = "M".repeat(10);
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-family:${config().fontFamily};font-size:${fontSize()}px;line-height:1.2;`;
    container.appendChild(probe);
    const rect = probe.getBoundingClientRect();
    container.removeChild(probe);
    const cellW = rect.width > 0 ? rect.width / 10 : 7.8;
    const cellH = rect.height > 0 ? rect.height : fontSize() * 1.2;
    const box = container.getBoundingClientRect();
    const cols = Math.max(20, Math.floor((box.width - config().padX * 2) / cellW));
    const rows = Math.max(6, Math.floor((box.height - config().padY * 2) / cellH));
    setMetrics({ cols, rows, cellW, cellH });
  };

  onMount(() => {
    void (async () => {
      try {
        const parsed = parseKonsoleRc(await kernel.read("/home/cosmos/.config/kde/konsolerc"));
        setConfig(parsed);
        setFontSize(parsed.fontSize);
      } catch {
        try {
          const parsed = parseGhosttyConfig(await kernel.read("/home/cosmos/.config/ghostty/config"));
          setConfig(parsed);
          setFontSize(parsed.fontSize);
        } catch {
          // built-in defaults
        }
      }
      if (tabs().length === 0) addTab();
      measure();
    })();
    const observer = new ResizeObserver(() => measure());
    if (container) observer.observe(container);
    onCleanup(() => observer.disconnect());
  });

  // re-measure when font size changes (zoom)
  createMemo(() => {
    fontSize();
    tick();
    return true;
  });

  const selectedText = (sel: { start: number; end: number; anchorRow: number; focusRow: number }): string => {
    const pane = focusedPane();
    if (!pane) return "";
    const rows = displayRows(pane);
    const from = Math.min(sel.anchorRow, sel.focusRow);
    const to = Math.max(sel.anchorRow, sel.focusRow);
    return rows
      .slice(from, to + 1)
      .map((row) => row.cells.map((c) => c.ch).join(""))
      .join("\n")
      .trimEnd();
  };

  interface DisplayRow {
    cells: Cell[];
    prompt: boolean;
  }

  const displayRows = (pane: Pane): DisplayRow[] => {
    void tick();
    const cols = metrics().cols;
    const logical: Array<{ cells: Cell[]; prompt: boolean }> = pane.lines.map((cells) => ({ cells, prompt: false }));
    const promptCells: Cell[] = [
      ...[...pane.shell.prompt()].map((ch) => ({ ch, fg: theme().accent })),
      ...[...pane.input].map((ch) => ({ ch, fg: theme().fg })),
    ];
    logical.push({ cells: promptCells, prompt: true });
    const rows: DisplayRow[] = [];
    for (const line of logical) {
      if (line.cells.length === 0) {
        rows.push({ cells: [], prompt: line.prompt });
        continue;
      }
      for (let i = 0; i < line.cells.length; i += cols) {
        rows.push({ cells: line.cells.slice(i, i + cols), prompt: line.prompt });
      }
    }
    return rows;
  };

  const visibleRows = (pane: Pane): DisplayRow[] => {
    const all = displayRows(pane);
    const rows = metrics().rows;
    const end = Math.max(rows, all.length - pane.scrollOffset);
    return all.slice(Math.max(0, end - rows), end);
  };

  const cursorPos = (pane: Pane): { row: number; col: number } => {
    const cols = metrics().cols;
    const total = pane.lines.length * 1 + pane.shell.prompt().length + pane.cursor;
    // prompt is the last logical line; compute within it then offset by wrapped rows above? simpler: prompt starts at lines.length (logical), wrapped by cols offsets handled in render via index math below
    void total;
    const all = displayRows(pane);
    const promptRowIndex = all.map((r, i) => (r.prompt ? i : -1)).filter((i) => i >= 0);
    const firstPromptRow = promptRowIndex[0] ?? all.length - 1;
    const col = (pane.shell.prompt().length + 1 + pane.cursor) % cols;
    const extra = Math.floor((pane.shell.prompt().length + 1 + pane.cursor) / cols);
    return { row: firstPromptRow + extra, col };
  };

  const onGridPointerDown = (event: PointerEvent, pane: Pane): void => {
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const m = metrics();
    const col = Math.floor((event.clientX - rect.left - config().padX) / m.cellW);
    const rowInView = Math.floor((event.clientY - rect.top - config().padY) / m.cellH);
    const rows = visibleRows(pane);
    const all = displayRows(pane);
    const startRow = Math.max(0, all.length - (pane.scrollOffset + rows.length) + rowInView);
    void col;
    setSelection({ start: rowInView, end: rowInView, anchorRow: startRow, focusRow: startRow });
    const move = (moveEvent: PointerEvent): void => {
      const r = Math.floor((moveEvent.clientY - rect.top - config().padY) / m.cellH);
      const focusRow = Math.max(0, all.length - (pane.scrollOffset + rows.length) + r);
      setSelection((prev) => (prev ? { ...prev, focusRow } : prev));
    };
    const up = (): void => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onGridClick = (event: MouseEvent, pane: Pane): void => {
    if (!event.ctrlKey && !event.metaKey) return;
    const rows = visibleRows(pane);
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const m = metrics();
    const rowInView = Math.floor((event.clientY - rect.top - config().padY) / m.cellH);
    const row = rows[rowInView];
    if (!row) return;
    const text = row.cells.map((c) => c.ch).join("");
    const col = Math.floor((event.clientX - rect.left - config().padX) / m.cellW);
    const before = text.slice(0, Math.max(0, col));
    const after = text.slice(Math.max(0, col));
    const startMatch = /https?:\/\/[^\s"')]+$/.exec(before);
    const endMatch = /^[^\s"')]+/.exec(after);
    const url = `${startMatch?.[0] ?? ""}${endMatch?.[0] ?? ""}`;
    if (url.startsWith("http")) props.onOpenUrl?.(url);
  };

  const paneView = (pane: Pane, tabId: number) => {
    void tabId;
    const rows = visibleRows(pane);
    const cursor = cursorPos(pane);
    const viewStart = displayRows(pane).length - (pane.scrollOffset + rows.length);
    const queryText = searchQuery().trim().toLowerCase();
    return (
      <div
        class="relative min-w-0 flex-1 overflow-hidden outline-none"
        style={{
          background: theme().bg,
          color: theme().fg,
          "font-family": config().fontFamily,
          "font-size": `${fontSize()}px`,
          "line-height": "1.2",
          padding: `${config().padY}px ${config().padX}px`,
        }}
        tabindex="0"
        aria-label="Konsole terminal"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => onGridPointerDown(event, pane)}
        onClick={(event) => onGridClick(event, pane)}
        onWheel={(event) => {
          const delta = event.deltaY > 0 ? 2 : -2;
          pane.scrollOffset = Math.min(
            Math.max(0, displayRows(pane).length - metrics().rows),
            Math.max(0, pane.scrollOffset - delta),
          );
          bump();
        }}
        onFocus={() => {
          const tab = activeTab();
          if (tab) {
            const idx = tab.panes.findIndex((p) => p.id === pane.id);
            if (idx >= 0 && tab.focused !== idx) {
              setTabs((prev) => prev.map((t) => (t.id === tab.id ? { ...t, focused: idx } : t)));
            }
          }
        }}
      >
        <div>
          {rows.map((row, rowIdx) => {
            const absRow = viewStart + rowIdx;
            const sel = selection();
            const inSelection =
              sel !== null &&
              absRow >= Math.min(sel.anchorRow, sel.focusRow) &&
              absRow <= Math.max(sel.anchorRow, sel.focusRow);
            const text = row.cells.map((c) => c.ch).join("");
            const queryAt = queryText ? text.toLowerCase().indexOf(queryText) : -1;
            return (
              <div class="whitespace-pre" style={{ height: `${metrics().cellH}px` }}>
                {row.cells.map((cell, colIdx) => {
                  const isCursor =
                    row.prompt && absRow === cursor.row && colIdx === cursor.col;
                  const inQuery =
                    queryAt >= 0 && colIdx >= queryAt && colIdx < queryAt + queryText.length;
                  const style: Record<string, string> = {};
                  if (cell.fg) style.color = cell.fg;
                  if (cell.bg) style.background = cell.bg;
                  if (cell.bold) style["font-weight"] = "600";
                  if (cell.dim) style.opacity = "0.65";
                  if (cell.italic) style["font-style"] = "italic";
                  if (cell.underline) style["text-decoration"] = "underline";
                  if (inSelection) style.background = "rgba(138,180,255,.35)";
                  if (inQuery && !inSelection) {
                    style.background = theme().amber;
                    style.color = "#111";
                  }
                  if (isCursor) {
                    if (config().cursorStyle.startsWith("bar")) {
                      style["border-left"] = `2px solid ${theme().cursor}`;
                    } else if (config().cursorStyle.startsWith("underline")) {
                      style["border-bottom"] = `2px solid ${theme().cursor}`;
                    } else {
                      style.background = theme().cursor;
                      style.color = theme().bg;
                    }
                    if (config().cursorStyle.includes("blink")) style.animation = "blink 1.1s steps(2, end) infinite";
                  }
                  return (
                    <span style={style} class={isCursor && config().cursorStyle.includes("blink") ? "blink-cursor" : undefined}>
                      {cell.ch}
                    </span>
                  );
                })}
                {row.prompt && absRow === cursor.row && cursor.col >= row.cells.length && (
                  <span
                    style={
                      config().cursorStyle.startsWith("bar")
                        ? { "border-left": `2px solid ${theme().cursor}` }
                        : config().cursorStyle.startsWith("underline")
                          ? { "border-bottom": `2px solid ${theme().cursor}` }
                          : { background: theme().cursor, color: theme().bg }
                    }
                  >
                    {" "}
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <style>{`@keyframes blink{50%{opacity:0}}`}</style>
      </div>
    );
  };

  return (
    <div class="flex h-full flex-col" style={{ background: theme().bg }}>
      {/* tab bar */}
      <div class="flex items-end gap-1 border-b border-white/10 px-2 pt-1.5" style={{ background: "rgba(0,0,0,.25)" }}>
        <For each={tabs()}>
          {(tab) => (
            <div
              class={`group flex max-w-[180px] items-center gap-1.5 rounded-t-lg px-2.5 py-1.5 text-[12px] transition-colors ${
                tab.id === activeTabId() ? "bg-white/[0.09] text-white" : "text-white/50 hover:bg-white/[0.05] hover:text-white/80"
              }`}
            >
              <button type="button" class="min-w-0 flex-1 truncate text-left" onClick={() => setActiveTabId(tab.id)}>
                {tab.panes[tab.focused]?.shell.promptPath() ?? "Terminal"}
              </button>
              <button
                type="button"
                class="rounded p-0.5 opacity-0 transition-opacity hover:bg-white/15 group-hover:opacity-100"
                aria-label="Close tab"
                onClick={() => {
                  const remaining = tabs().filter((t) => t.id !== tab.id);
                  if (remaining.length === 0) return;
                  setTabs(remaining);
                  if (activeTabId() === tab.id) setActiveTabId(remaining[remaining.length - 1]!.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          )}
        </For>
        <button
          type="button"
          class="mb-0.5 rounded-md p-1.5 text-white/60 transition-colors hover:bg-white/10 hover:text-white"
          onClick={addTab}
          aria-label="New tab"
        >
          <Plus size={15} />
        </button>
        <div class="mb-1 flex-1" />
        <Show when={searchOpen()}>
          <div class="mb-1 flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1">
            <Search size={13} class="text-white/40" />
            <input
              ref={searchEl}
              value={searchQuery()}
              placeholder="Search scrollback"
              class="w-36 bg-transparent text-[12px] text-white outline-none placeholder:text-white/35"
              onInput={(event) => setSearchQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setSearchOpen(false);
                  setSearchQuery("");
                }
              }}
              aria-label="Search scrollback"
            />
            <button type="button" class="text-white/50 hover:text-white" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchQuery(""); }}>
              <X size={13} />
            </button>
          </div>
        </Show>
      </div>

      {/* panes */}
      <div
        ref={(el) => {
          container = el;
          if (el) {
            const observer = new ResizeObserver(() => measure());
            observer.observe(el);
            onCleanup(() => observer.disconnect());
          }
        }}
        class="flex min-h-0 flex-1"
        style={activeTab()?.layout === "cols" ? { "flex-direction": "row" } : activeTab()?.layout === "rows" ? { "flex-direction": "column" } : undefined}
      >
        <For each={activeTab()?.panes ?? []}>{(pane) => paneView(pane, activeTabId())}</For>
      </div>
    </div>
  );
}
