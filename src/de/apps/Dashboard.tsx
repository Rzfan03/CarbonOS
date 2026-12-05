import { For, Show, createMemo, createSignal, onCleanup, onMount } from "solid-js";
import {
  BellOff,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudDrizzle,
  CloudRain,
  CloudSun,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sun,
  Trash2,
} from "lucide-solid";
import { bridgeAvailable, kernel } from "../../lib/bridge";

export interface PlutoNotification {
  id: number;
  app: string;
  title: string;
  body: string;
  at: number;
}

interface CalEvent {
  date: string;
  title: string;
}

const EVENTS_PATH = "/home/cosmos/.config/pluto/calendar.json";
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function weatherLabel(code: number): { text: string; Icon: typeof Sun } {
  if (code === 0) return { text: "Clear", Icon: Sun };
  if (code <= 3) return { text: "Overcast", Icon: Cloud };
  if (code === 45 || code === 48) return { text: "Fog", Icon: Cloud };
  if (code >= 51 && code <= 57) return { text: "Drizzle", Icon: CloudDrizzle };
  if (code >= 80 && code <= 82) return { text: "Showers", Icon: CloudRain };
  if ((code >= 61 && code <= 67) || (code >= 71 && code <= 77) || (code >= 85 && code <= 86)) {
    return { text: code >= 71 && code <= 77 ? "Snow" : "Rain", Icon: CloudRain };
  }
  if (code >= 95) return { text: "Thunderstorm", Icon: CloudRain };
  return { text: "Partly cloudy", Icon: CloudSun };
}

export function DashboardApp(props: {
  notifications: PlutoNotification[];
  onDismiss: (id: number) => void;
  onClearAll: () => void;
}) {
  const [now, setNow] = createSignal(new Date());
  const [monthOffset, setMonthOffset] = createSignal(0);
  const [selectedDay, setSelectedDay] = createSignal(dateKey(new Date()));
  const [events, setEvents] = createSignal<CalEvent[]>([]);
  const [newEvent, setNewEvent] = createSignal("");
  const [weather, setWeather] = createSignal<{ temp: number; code: number } | null>(null);
  const [playing, setPlaying] = createSignal(false);
  const [progress, setProgress] = createSignal(0);
  let audioCtx: AudioContext | null = null;
  let oscillators: OscillatorNode[] = [];
  let gainNode: GainNode | null = null;
  let progressTimer: number | undefined;

  onMount(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    onCleanup(() => {
      window.clearInterval(timer);
      stopAudio();
    });
    void (async () => {
      if (bridgeAvailable()) {
        try {
          const parsed = JSON.parse(await kernel.read(EVENTS_PATH)) as { events?: CalEvent[] };
          if (Array.isArray(parsed.events)) setEvents(parsed.events);
        } catch {
          // no calendar file yet
        }
        try {
          const res = await kernel.http(
            "GET",
            "https://api.open-meteo.com/v1/forecast?latitude=-6.2088&longitude=106.8456&current=temperature_2m,weather_code",
            { Accept: "application/json" },
          );
          const data = JSON.parse(res.body) as { current?: { temperature_2m?: number; weather_code?: number } };
          if (data.current) {
            setWeather({ temp: data.current.temperature_2m ?? 0, code: data.current.weather_code ?? 0 });
          }
        } catch {
          // weather unavailable stays null
        }
      }
    })();
  });

  const saveEvents = (next: CalEvent[]): void => {
    setEvents(next);
    if (!bridgeAvailable()) return;
    void (async () => {
      try {
        await kernel.mkdir("/home/cosmos/.config/pluto");
        await kernel.writeAtomic(EVENTS_PATH, `${JSON.stringify({ events: next }, null, 2)}\n`);
      } catch {
        // read-only home: keep in-memory only
      }
    })();
  };

  const viewDate = (): Date => {
    const d = new Date(now());
    return new Date(d.getFullYear(), d.getMonth() + monthOffset(), 1);
  };

  const calendarCells = createMemo(() => {
    const base = viewDate();
    const first = new Date(base.getFullYear(), base.getMonth(), 1);
    const startOffset = first.getDay();
    const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
    const cells: Array<{ date: string; day: number } | null> = [];
    for (let i = 0; i < startOffset; i += 1) cells.push(null);
    for (let day = 1; day <= daysInMonth; day += 1) {
      cells.push({ date: dateKey(new Date(base.getFullYear(), base.getMonth(), day)), day });
    }
    return cells;
  });

  const eventsOn = (date: string): CalEvent[] => events().filter((e) => e.date === date);
  const todayKey = (): string => dateKey(now());

  const startAudio = (): void => {
    try {
      if (!audioCtx) {
        audioCtx = new AudioContext();
        gainNode = audioCtx.createGain();
        gainNode.gain.value = 0.06;
        gainNode.connect(audioCtx.destination);
      }
      void audioCtx.resume();
      stopOscillators();
      for (const freq of [220, 277.18, 329.63]) {
        const osc = audioCtx.createOscillator();
        osc.type = "sine";
        osc.frequency.value = freq;
        osc.connect(gainNode!);
        osc.start();
        oscillators.push(osc);
      }
      setPlaying(true);
      progressTimer = window.setInterval(() => {
        setProgress((p) => (p >= 100 ? 0 : p + 0.5));
      }, 500);
    } catch {
      // audio unavailable in this environment
    }
  };

  const stopOscillators = (): void => {
    for (const osc of oscillators) {
      try { osc.stop(); } catch { /* already stopped */ }
      osc.disconnect();
    }
    oscillators = [];
  };

  const stopAudio = (): void => {
    stopOscillators();
    if (progressTimer) window.clearInterval(progressTimer);
    progressTimer = undefined;
    setPlaying(false);
  };

  const WeatherIcon = (): typeof Sun => (weather() ? weatherLabel(weather()!.code).Icon : Cloud);

  return (
    <div class="grid h-full grid-cols-[1.25fr_1fr] gap-3 overflow-y-auto bg-[#08080c] p-4 text-white">
      <div class="flex min-w-0 flex-col gap-3">
        <div class="flex gap-3">
          <div
            class="flex flex-1 items-center justify-center rounded-2xl px-4 py-5"
            style={{ background: "color-mix(in srgb, var(--pluto-accent, #e8e8e8) 32%, #101014)" }}
          >
            <span class="font-display text-[44px] font-semibold leading-none tabular-nums">
              {now().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: true }).replace(/\s?[AP]M/i, "")}
            </span>
            <span class="ml-2 self-start pt-1.5 text-[12px] text-white/70">
              {now().toLocaleTimeString(undefined, { hour: "numeric", hour12: true }).match(/[AP]M/i)?.[0] ?? ""}
            </span>
          </div>
          <div class="flex w-[150px] flex-col justify-center rounded-2xl bg-white/[0.05] px-4 py-4">
            <Show
              when={weather()}
              fallback={<span class="text-[12px] text-white/45">Weather unavailable</span>}
            >
              {(w) => {
                const Icon = weatherLabel(w().code).Icon;
                return (
                  <>
                    <div class="flex items-center gap-2">
                      <Icon size={24} class="text-white/80" stroke-width={1.5} />
                      <span class="font-display text-[22px] tabular-nums">{Math.round(w().temp)}°C</span>
                    </div>
                    <div class="mt-1 text-[12px] text-white/50">{weatherLabel(w().code).text} · Jakarta</div>
                  </>
                );
              }}
            </Show>
          </div>
        </div>

        <div class="rounded-2xl bg-white/[0.04] p-4">
          <div class="mb-3 flex items-center justify-between">
            <button type="button" class="rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Previous month" onClick={() => setMonthOffset((o) => o - 1)}>
              <ChevronLeft size={16} />
            </button>
            <span class="font-display text-[15px] font-medium">
              {viewDate().toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            </span>
            <button type="button" class="rounded-md p-1 text-white/60 hover:bg-white/10 hover:text-white" aria-label="Next month" onClick={() => setMonthOffset((o) => o + 1)}>
              <ChevronRight size={16} />
            </button>
          </div>
          <div class="mb-1 grid grid-cols-7 text-center text-[10px] text-white/40">
            <For each={WEEKDAYS}>{(day) => <span>{day}</span>}</For>
          </div>
          <div class="grid grid-cols-7 gap-1">
            <For each={calendarCells()}>
              {(cell) => (
                <Show
                  when={cell}
                  fallback={<span />}
                >
                  {(c) => (
                    <button
                      type="button"
                      class={`relative rounded-lg py-1.5 text-[12.5px] tabular-nums transition-colors ${
                        c().date === todayKey()
                          ? "font-semibold text-black"
                          : selectedDay() === c().date
                            ? "bg-white/[0.14] text-white"
                            : "text-white/75 hover:bg-white/[0.07]"
                      }`}
                      style={c().date === todayKey() ? { background: "var(--pluto-accent, #e8e8e8)" } : undefined}
                      onClick={() => setSelectedDay(c().date)}
                    >
                      {c().day}
                      <Show when={eventsOn(c().date).length > 0}>
                        <span class="absolute bottom-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-current opacity-70" />
                      </Show>
                    </button>
                  )}
                </Show>
              )}
            </For>
          </div>
          <div class="mt-3 border-t border-white/[0.07] pt-3">
            <div class="mb-1.5 text-[11px] uppercase tracking-[0.14em] text-white/35">{selectedDay()}</div>
            <For each={eventsOn(selectedDay())}>
              {(event) => (
                <div class="flex items-center gap-2 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[12.5px]">
                  <span class="flex-1 truncate">{event.title}</span>
                  <button
                    type="button"
                    class="text-white/40 transition-colors hover:text-white"
                    aria-label={`Delete ${event.title}`}
                    onClick={() => saveEvents(events().filter((e) => e !== event))}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              )}
            </For>
            <Show when={eventsOn(selectedDay()).length === 0}>
              <div class="text-[12px] text-white/35">No events</div>
            </Show>
            <form
              class="mt-2 flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                const title = newEvent().trim();
                if (!title) return;
                saveEvents([...events(), { date: selectedDay(), title }]);
                setNewEvent("");
              }}
            >
              <input
                value={newEvent()}
                placeholder="Add event for this day…"
                class="min-w-0 flex-1 rounded-full bg-white/[0.06] px-3 py-1.5 text-[12.5px] text-white outline-none placeholder:text-white/30"
                onInput={(e) => setNewEvent(e.currentTarget.value)}
                aria-label="New event title"
              />
              <button type="submit" class="rounded-full bg-white/[0.1] px-3 py-1.5 text-[12px] text-white/85 transition-colors hover:bg-white/[0.16]">
                Add
              </button>
            </form>
          </div>
        </div>

        <div class="rounded-2xl bg-white/[0.04] px-4 py-3">
          <div class="text-[12px] text-white/45">Cosmos Ambient · generated tone</div>
          <div class="mt-2 h-1 overflow-hidden rounded-full bg-white/[0.08]">
            <div class="h-full rounded-full bg-[var(--pluto-accent)] transition-[width] duration-500" style={{ width: `${progress()}%` }} />
          </div>
          <div class="mt-2.5 flex items-center justify-center gap-2">
            <button type="button" class="rounded-full bg-white/[0.07] p-2 text-white/75 transition-colors hover:bg-white/[0.12]" aria-label="Restart" onClick={() => setProgress(0)}>
              <SkipBack size={15} />
            </button>
            <button
              type="button"
              class="rounded-full p-2.5 text-black transition-transform hover:scale-105"
              style={{ background: "var(--pluto-accent)" }}
              aria-label={playing() ? "Pause" : "Play"}
              onClick={() => (playing() ? stopAudio() : startAudio())}
            >
              {playing() ? <Pause size={16} /> : <Play size={16} />}
            </button>
            <button type="button" class="rounded-full bg-white/[0.07] p-2 text-white/75 transition-colors hover:bg-white/[0.12]" aria-label="Restart" onClick={() => setProgress(0)}>
              <SkipForward size={15} />
            </button>
          </div>
        </div>
      </div>

      <div class="flex min-w-0 flex-col rounded-2xl bg-white/[0.04] p-3">
        <div class="mb-2 flex items-center justify-between px-1">
          <span class="text-[13px] font-medium text-white/85">Notifications</span>
          <span class="rounded-full bg-white/[0.08] px-2 py-0.5 text-[11px] tabular-nums text-white/60">
            {props.notifications.length}
          </span>
        </div>
        <div class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
          <For each={props.notifications}>
            {(note) => (
              <div class="rounded-xl bg-white/[0.04] px-3 py-2.5">
                <div class="text-[10px] uppercase tracking-[0.14em] text-white/35">
                  {note.app} · {new Date(note.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
                </div>
                <div class="mt-1 text-[13px] font-medium text-white/90">{note.title}</div>
                <p class="mt-0.5 text-[12px] leading-relaxed text-white/50">{note.body}</p>
                <button
                  type="button"
                  class="mt-1.5 text-[12px] font-medium transition-colors hover:text-white"
                  style={{ color: "var(--pluto-accent)" }}
                  onClick={() => props.onDismiss(note.id)}
                >
                  Dismiss
                </button>
              </div>
            )}
          </For>
          <Show when={props.notifications.length === 0}>
            <div class="grid flex-1 place-items-center text-[12.5px] text-white/35">No notifications</div>
          </Show>
        </div>
        <div class="mt-2 flex items-center gap-2">
          <button
            type="button"
            class="grid h-9 w-9 place-items-center rounded-full bg-white/[0.07] text-white/70 transition-colors hover:bg-white/[0.12] disabled:opacity-30"
            disabled={props.notifications.length === 0}
            aria-label="Clear all notifications (history)"
            onClick={() => props.onClearAll()}
          >
            <BellOff size={15} />
          </button>
          <button
            type="button"
            class="flex-1 rounded-full bg-white/[0.09] py-2 text-[13px] text-white/85 transition-colors hover:bg-white/[0.14] disabled:opacity-30"
            disabled={props.notifications.length === 0}
            onClick={() => props.onClearAll()}
          >
            Clear All
          </button>
        </div>
      </div>
    </div>
  );
}
