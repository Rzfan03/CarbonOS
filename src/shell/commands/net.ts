import { kernel } from "../../lib/bridge";
import { basename } from "../../lib/vfs";
import { CommandError, type CommandSpec } from "../types";
import { humanBytes, parseArgs, parseCount, resolve, table } from "./util";

function destFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const name = basename(parsed.pathname);
    return name && name !== "/" ? name : "download.bin";
  } catch {
    return "download.bin";
  }
}

export const netCommands: CommandSpec[] = [
  {
    name: "net interfaces",
    domain: "net",
    aliases: ["ip", "ifconfig", "net"],
    summary: "Network interfaces, addresses, and counters.",
    usage: "net interfaces",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      if (snapshot.network.length === 0) {
        ctx.dim("no interfaces exposed");
        return;
      }
      const rows = snapshot.network.map((iface) => [
        iface.name,
        iface.state,
        iface.ipv4.join(", ") || iface.ipv6[0] || "—",
        iface.mac ?? "—",
        humanBytes(iface.rxBytes),
        humanBytes(iface.txBytes),
      ]);
      ctx.write(table(["IFACE", "STATE", "ADDRESS", "MAC", "RX", "TX"], rows, ["left", "left", "left", "left", "right", "right"]));
    },
  },
  {
    name: "net public",
    domain: "net",
    aliases: ["myip"],
    summary: "Look up the public IP address.",
    usage: "net public",
    async run(ctx) {
      ctx.dim("querying api.ipify.org…");
      const address = await kernel.publicIp();
      ctx.write(address);
    },
  },
  {
    name: "net ping",
    domain: "net",
    aliases: ["ping"],
    summary: "Ping a host with the system ping binary.",
    usage: "net ping [-c N] <host>",
    detail: "Runs the host `ping` under a timeout; unavailable binaries are reported honestly.",
    async run(ctx) {
      const { values, args } = parseArgs(ctx.argv, ["c"]);
      if (args.length !== 1) throw new CommandError("usage: net ping [-c N] <host>", 2);
      const count = Math.min(20, Math.max(1, parseCount(values.get("c"), 4)));
      ctx.dim(`ping ${args[0]} · ${count} packets`);
      const report = await kernel.ping(args[0]!, count);
      ctx.write(report.stdout.trim() || report.stderr.trim());
      ctx.dim(`${report.program} exited ${report.code ?? "?"} in ${report.durationMs}ms`);
    },
  },
  {
    name: "net trace",
    domain: "net",
    aliases: ["traceroute", "tracepath"],
    summary: "Trace the route to a host.",
    usage: "net trace <host>",
    async run(ctx) {
      if (ctx.argv.length !== 1) throw new CommandError("usage: net trace <host>", 2);
      const report = await kernel.trace(ctx.argv[0]!);
      ctx.write(report.stdout.trim() || report.stderr.trim());
      ctx.dim(`${report.program} · ${report.durationMs}ms`);
    },
  },
  {
    name: "net ports",
    domain: "net",
    aliases: ["ports", "ss"],
    summary: "List listening TCP/UDP ports.",
    usage: "net ports",
    async run(ctx) {
      const report = await kernel.ports();
      ctx.write(report.stdout.trim() || "(no listening sockets)");
    },
  },
  {
    name: "net wifi",
    domain: "net",
    aliases: ["wifi"],
    summary: "Scan or join Wi-Fi networks with nmcli.",
    usage: "net wifi <scan|join <ssid> [-p password]>",
    detail:
      "Joining changes the host network connection through NetworkManager. Passwords passed on the command line are stored in shell history.",
    async run(ctx) {
      const action = ctx.argv[0];
      if (action === "scan" || action === undefined) {
        ctx.dim("scanning via nmcli…");
        const report = await kernel.wifiScan();
        ctx.write(report.stdout.trim() || "(no networks)");
        return;
      }
      if (action === "join") {
        const { values, args } = parseArgs(ctx.argv.slice(1), ["p", "password"]);
        if (args.length !== 1) throw new CommandError("usage: net wifi join <ssid> [-p password]", 2);
        const password = values.get("p") ?? values.get("password");
        if (password) ctx.warn("password was passed on the command line and is stored in history");
        const report = await kernel.wifiJoin(args[0]!, password);
        ctx.write(report.stdout.trim() || report.stderr.trim() || "connected");
        return;
      }
      throw new CommandError(`unknown wifi action ${action}; use scan or join`, 2);
    },
  },
  {
    name: "net http",
    domain: "net",
    aliases: ["curl", "http"],
    summary: "Make an HTTP request through the kernel net driver.",
    usage: "net http [-X METHOD] [-H 'name: value'] [-d body] [-i] <url>",
    detail: "Response bodies are capped at 1 MiB. TLS is handled by rustls inside the kernel.",
    async run(ctx) {
      const { flags, values, args } = parseArgs(ctx.argv, ["X", "H", "d"]);
      if (args.length !== 1) throw new CommandError("usage: net http [-X METHOD] [-H 'name: value'] [-d body] <url>", 2);
      const method = (values.get("X") ?? (values.get("d") ? "POST" : "GET")).toUpperCase();
      const headers: Record<string, string> = {};
      const header = values.get("H");
      if (header) {
        const colon = header.indexOf(":");
        if (colon <= 0) throw new CommandError("header must look like 'name: value'", 2);
        headers[header.slice(0, colon).trim()] = header.slice(colon + 1).trim();
      }
      ctx.dim(`${method} ${args[0]}…`);
      const response = await kernel.http(method, args[0]!, headers, values.get("d"));
      ctx.write(`HTTP ${response.status} ${response.reason}`);
      if (flags.has("i")) {
        const rows = Object.entries(response.headers).map(([name, value]) => [name, value]);
        ctx.dim(table(["HEADER", "VALUE"], rows));
      }
      ctx.write(response.body.replace(/\n$/, ""));
      if (response.truncated) ctx.warn("body truncated at 1 MiB");
    },
  },
  {
    name: "net download",
    domain: "net",
    aliases: ["wget", "download"],
    summary: "Download a URL into the VFS.",
    usage: "net download <url> [dest]",
    detail: "Streams to a temporary file, emits progress events, then renames atomically. Limit: 512 MiB.",
    async run(ctx) {
      if (ctx.argv.length < 1) throw new CommandError("usage: net download <url> [dest]", 2);
      const url = ctx.argv[0]!;
      const dest = resolve(ctx, ctx.argv[1] ?? destFromUrl(url));
      ctx.dim(`GET ${url}`);
      const report = await kernel.download(url, dest);
      ctx.ok(`${report.path}: ${humanBytes(report.bytes)} · sha256 ${report.sha256}`);
    },
  },
  {
    name: "net status",
    domain: "net",
    aliases: ["netstat"],
    summary: "Short network state summary.",
    usage: "net status",
    async run(ctx) {
      const snapshot = await kernel.snapshot();
      const up = snapshot.network.filter((iface) => iface.state === "up" && iface.name !== "lo");
      if (up.length === 0) {
        ctx.warn("no non-loopback interface is up");
        return;
      }
      for (const iface of up) {
        ctx.write(`${iface.name}  ${iface.state}  ${iface.ipv4.join(", ") || iface.ipv6[0] || "no address"}`);
      }
      ctx.dim(`${up.length} interface(s) up · ${snapshot.network.length} total`);
    },
  },
];
