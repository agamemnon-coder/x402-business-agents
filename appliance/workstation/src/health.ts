// GET /healthz on 127.0.0.1:8470 (ROADMAP P0 15): purser-desk's versions, its bundle and which back ends answer, for
// the indicator, the apps' "starting" screen and `purser doctor`. No secret, no path under $HOME, no credential state
// beyond "sealed or not" (and not even that here): only names, versions and up/down. The back ends are looked at
// without talking to them (a listening socket file, a listening port in /proc/net/tcp), so a probe never starts a
// socket-activated service and never shows up in another service's log.
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { BundleCheck } from "./bundleCheck.js";

export type BackendState = "up" | "down";
export interface Backend { id: string; label: string; state: BackendState }

/** What purser-desk depends on, and how to see it listening. */
export const BACKENDS: readonly { id: string; label: string; unix?: string; tcp?: number }[] = [
  { id: "vault", label: "Vault broker", unix: "/run/purser-vault/api.sock" },
  { id: "gate", label: "purser-gated (PIN and key)", unix: "/run/purser-gate/gate.sock" },
  { id: "fetch", label: "Fetch proxy (integrations)", tcp: 8452 },
  { id: "uptime", label: "Uptime egress proxy", tcp: 8453 },
];

/** Whether 127.0.0.1:<port> (or any address) has a socket in LISTEN state, from /proc/net/tcp's own table. */
export function listeningIn(procNetTcp: string, port: number): boolean {
  const hex = port.toString(16).toUpperCase().padStart(4, "0");
  return procNetTcp.split("\n").slice(1).some((l) => { const f = l.trim().split(/\s+/); return f.length > 3 && f[3] === "0A" && (f[1] ?? "").endsWith(`:${hex}`); });
}

export function probeBackends(o: { exists?: (p: string) => boolean; procNetTcp?: () => string } = {}): Backend[] {
  const exists = o.exists ?? existsSync;
  let tcp: string | null = null;
  const table = () => (tcp ??= (() => { try { return (o.procNetTcp ?? (() => readFileSync("/proc/net/tcp", "utf8")))(); } catch { return ""; } })());
  return BACKENDS.map((b) => ({ id: b.id, label: b.label, state: (b.unix ? exists(b.unix) : listeningIn(table(), b.tcp!)) ? "up" : "down" }));
}

/** The image's version, from os-release (IMAGE_VERSION, else VERSION_ID). */
export function imageVersion(osRelease: string | null): string {
  if (!osRelease) return "unknown";
  const v = /^IMAGE_VERSION="?([^"\n]{1,64})"?$/m.exec(osRelease)?.[1] ?? /^VERSION_ID="?([^"\n]{1,64})"?$/m.exec(osRelease)?.[1];
  return v && /^[\w.+:-]+$/.test(v) ? v : "unknown";
}

export const Healthz = z.strictObject({
  ok: z.boolean(),
  service: z.literal("purser-desk"),
  versions: z.strictObject({ image: z.string().max(64), node: z.string().max(32), api: z.literal(1) }),
  uptime_s: z.number().int().nonnegative(),
  bundle: z.strictObject({ ok: z.boolean(), missing: z.array(z.string().max(300)).max(400), notes: z.array(z.string().max(300)).max(20) }),
  backends: z.array(z.strictObject({ id: z.string().max(32), label: z.string().max(80), state: z.enum(["up", "down"]) })).max(20),
  at: z.string().max(40),
});
export type Healthz = z.infer<typeof Healthz>;

export function healthz(o: { ui: BundleCheck; programs: BundleCheck; backends: Backend[]; image: string; startedAt: number; now: number }): Healthz {
  const missing = [...o.ui.missing, ...o.programs.missing];
  return {
    // The desk is healthy when its own files are all there; a back end that is down is reported, not the desk's fault.
    ok: missing.length === 0,
    service: "purser-desk",
    versions: { image: o.image, node: process.version, api: 1 },
    uptime_s: Math.max(0, Math.floor((o.now - o.startedAt) / 1000)),
    bundle: { ok: missing.length === 0 && o.programs.notes.length === 0, missing, notes: [...o.ui.notes, ...o.programs.notes] },
    backends: o.backends,
    at: new Date(o.now).toISOString(),
  };
}
