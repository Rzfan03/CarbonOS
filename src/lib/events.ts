import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { KernelEvent } from "./types";
import { bridgeAvailable } from "./bridge";

export async function onKernelEvent(
  handler: (event: KernelEvent) => void,
): Promise<UnlistenFn> {
  if (!bridgeAvailable()) return () => {};
  return listen<KernelEvent>("cosmos:kernel", (event) => handler(event.payload));
}
