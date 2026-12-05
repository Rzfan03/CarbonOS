import { kernel } from "./bridge";

export const KERNEL_PREF_PATH = "/home/cosmos/.cosmos-kernel";

export interface KernelVariantInfo {
  name: string;
  label: string;
  blurb: string;
}

/** Linux kernel variants replicated as Atlas packages (com.cosmos.kernel.*). */
export const KERNEL_VARIANTS: KernelVariantInfo[] = [
  { name: "vanilla", label: "Linux (Vanilla)", blurb: "Mainline/stable from kernel.org; balanced daily driver." },
  { name: "lts", label: "Linux-LTS", blurb: "Long-term support branches (e.g. 6.12, 6.6); stable for years." },
  { name: "hardened", label: "Linux-Hardened", blurb: "KSPP supplement: memory-exploit hardening and stricter sandboxing." },
  { name: "rt", label: "Linux-RT", blurb: "PREEMPT_RT: deterministic low latency for industry and pro audio." },
  { name: "zen", label: "Linux-Zen", blurb: "Desktop responsiveness and low latency for daily use and gaming." },
  { name: "liquorix", label: "Liquorix", blurb: "Zen-based, compiled aggressive for desktop/multimedia/gaming (Debian family)." },
  { name: "xanmod", label: "XanMod", blurb: "x86-64-v3/v4, BBRv3 TCP congestion control, advanced I/O tuning." },
  { name: "tkg", label: "Linux-TKG", blurb: "Build script: choose scheduler, tick rate, and CPU optimisations yourself." },
  { name: "cachyos", label: "CachyOS (linux-cachyos)", blurb: "Zen/upstream perf patches, x86-64-v3/v4/znver4, sched-ext, BORE/EEVDF choice." },
  { name: "tachyon", label: "Linux-Tachyon", blurb: "Clear Linux successor patches and aggressive compile flags for throughput." },
  { name: "pf", label: "Linux-pf", blurb: "Experimental patchset ahead of mainline (memory and network management)." },
  { name: "vfio", label: "Linux-VFIO", blurb: "ACS override patch for PCI passthrough GPU assignment in VMs." },
  { name: "libre", label: "Linux-Libre", blurb: "Fully deblobbed kernel: no proprietary firmware or drivers, FSF-endorsed." },
];

export function isKernelVariant(name: string): boolean {
  return KERNEL_VARIANTS.some((variant) => variant.name === name);
}

export function kernelVariantLabel(name: string): string | null {
  return KERNEL_VARIANTS.find((variant) => variant.name === name)?.label ?? null;
}

/** Parse a stored preference (file contents) into a known variant name, if any. */
export function normalizeKernelVariant(raw: string): string | null {
  const name = raw.trim().toLowerCase();
  return isKernelVariant(name) ? name : null;
}

/** Read the persisted kernel variant preference; null when unset/invalid. */
export async function readKernelVariant(): Promise<string | null> {
  try {
    return normalizeKernelVariant(await kernel.read(KERNEL_PREF_PATH));
  } catch {
    return null;
  }
}
