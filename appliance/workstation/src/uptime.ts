// purser-uptime: the owner's own vantage point on Purser, from the ThinkPad (Purser OS Workstation). Independent of
// any cloud-side monitor on purpose: what it says comes from this machine's own probes, so it still tells the truth
// when the cloud's view is wrong or gone.
//
// What it probes, every minute (PROBES below, fixed: nothing from a file, a page or a model adds a target):
//   - Purser's public hosts: kit11 and purser-try, each at /, /security and /health, over HTTPS through
//     purser-uptime-egress (the Purser OS fetch proxy, reused: CONNECT to exactly those two hosts on 443, public
//     addresses only; TLS stays end to end, the certificate checked here);
//   - notary N1 <-> N2: the link's state as N2 reports it (the vault's status on the workstation, N2's link.json on the
//     appliance), with its round-trip time when reported;
//   - the local N2 (its own status: running and reporting), the witness (127.0.0.1:8441/healthz, where this machine
//     runs one) and the vault (the broker's status-only socket: ready, sealed, degraded or no answer).
//
// It keeps a history (one JSON line per round, 7 days), and publishes a status (uptime over 24 h and 7 days, latency,
// the current state of each probe, the last incidents) for purser-desk's Status app and the top-bar indicator, which
// raises a desktop notification when a probe goes down and when it recovers. A probe is "down" only after two failed
// rounds in a row (one lost packet is not an incident). No secret is read, sent or kept: the probes are anonymous GETs
// of public pages and local status answers.
import { z } from "zod";
import { UPTIME_EGRESS_PORT, UPTIME_HOSTS } from "./config.js";

export const INTERVAL_MS = 60_000;
export const HISTORY_DAYS = 7;
export const DOWN_AFTER = 2;
export const HTTP_TIMEOUT_MS = 10_000;
export const PUBLIC_HOSTS = UPTIME_HOSTS;
export const PUBLIC_PATHS = ["/", "/security", "/health"] as const;
/** purser-uptime-egress: the only way out for the monitor (127.0.0.1 only; nftables lets only its user reach 443). */
export const EGRESS = { host: "127.0.0.1", port: UPTIME_EGRESS_PORT } as const;
export const WITNESS_URL = "http://127.0.0.1:8441/healthz";
export const VAULT_STATUS_SOCKET = "/run/purser-vault/status.sock";
export const N2_LINK_FILE = "/run/purser-notary/link.json";
export const WITNESS_ENV = "/etc/purser/witness.env";
export const STATUS_FILE = "/run/purser-uptime/status.json";
export const HISTORY_FILE = "/var/lib/purser-uptime/history.jsonl";

export type ProbeKind = "https" | "link" | "n2" | "witness" | "vault";
export interface Probe { id: string; label: string; kind: ProbeKind; host?: string; path?: string }

/** The fixed list. Ids are stable: the history, the status and the notifications name probes by them. */
export const PROBES: readonly Probe[] = [
  ...PUBLIC_HOSTS.flatMap((host) => PUBLIC_PATHS.map((path): Probe => ({ id: `${host.split(".")[0]}${path === "/" ? ":root" : `:${path.slice(1)}`}`, label: `${host.split(".")[0]} ${path}`, kind: "https", host, path }))),
  { id: "link:n1-n2", label: "N1 ↔ N2 link", kind: "link" },
  { id: "local:n2", label: "Local N2", kind: "n2" },
  { id: "local:witness", label: "Witness", kind: "witness" },
  { id: "local:vault", label: "Vault", kind: "vault" },
];

/** One probe's answer in one round. "off": not on this machine (no witness configured, N2 not set up): never an incident. */
export const State = z.enum(["up", "degraded", "down", "off"]);
export type State = z.infer<typeof State>;
export const Result = z.strictObject({ id: z.string().regex(/^[a-z0-9:-]{3,40}$/), state: State, ms: z.number().int().min(0).max(600_000).nullable(), detail: z.string().max(120) });
export type Result = z.infer<typeof Result>;
export const Round = z.strictObject({ at: z.string().datetime(), results: z.array(Result).max(32) });
export type Round = z.infer<typeof Round>;

// --- Probing -----------------------------------------------------------------------------------------------------------
export interface HttpAnswer { status: number; ms: number }
/** GET https://host/path through the egress proxy (production: io.ts proxiedGet); throws on no answer. */
export type HttpGet = (host: string, path: string, timeoutMs: number) => Promise<HttpAnswer>;
export interface Sources {
  https: HttpGet;
  /** The vault's status (the broker's status-only socket), or null when it does not answer. */
  vault: () => Promise<{ vault: string; n2: string } | null>;
  /** N2's link.json on the appliance (null when absent: then the vault's view of N2 is used). */
  n2Link: () => { state?: string; rtt_ms?: number; at?: string } | null;
  /** The local witness's /healthz, or null when nothing answers; `configured` says whether this machine runs one. */
  witness: () => Promise<{ configured: boolean; answer: { status: number; ms: number; ok: boolean } | null }>;
  now: () => number;
}

const LinkState = z.enum(["authenticated", "connecting", "down", "not_configured"]);

export async function probeOnce(src: Sources): Promise<Round> {
  const at = new Date(src.now()).toISOString();
  const [vault, witness] = await Promise.all([src.vault().catch(() => null), src.witness().catch(() => ({ configured: true, answer: null }))]);
  const file = src.n2Link();
  const link = LinkState.safeParse(file?.state ?? vault?.n2);
  const results: Result[] = [];
  for (const p of PROBES) {
    if (p.kind === "https") {
      try {
        const a = await src.https(p.host!, p.path!, HTTP_TIMEOUT_MS);
        const ok = a.status >= 200 && a.status < 400;
        results.push({ id: p.id, state: ok ? "up" : "down", ms: Math.round(a.ms), detail: `HTTP ${a.status}` });
      } catch (e) {
        results.push({ id: p.id, state: "down", ms: null, detail: `no answer: ${String((e as Error).message ?? e).slice(0, 80)}` });
      }
    } else if (p.kind === "link") {
      const s = link.success ? link.data : null;
      const rtt = typeof file?.rtt_ms === "number" && Number.isFinite(file.rtt_ms) ? Math.round(file.rtt_ms) : null;
      results.push({ id: p.id, state: s === "authenticated" ? "up" : s === "connecting" ? "degraded" : s === "not_configured" ? "off" : "down", ms: s === "authenticated" ? rtt : null, detail: s ?? "no report" });
    } else if (p.kind === "n2") {
      const s = link.success ? link.data : null;
      results.push({ id: p.id, state: s === null ? "down" : s === "not_configured" ? "off" : s === "down" ? "degraded" : "up", ms: null, detail: s === null ? "N2 reports nothing" : s === "down" ? "running, link down" : s === "not_configured" ? "not set up" : "running" });
    } else if (p.kind === "witness") {
      const w = witness;
      results.push(!w.configured ? { id: p.id, state: "off", ms: null, detail: "no witness on this machine" } : w.answer ? { id: p.id, state: w.answer.ok ? "up" : "down", ms: Math.round(w.answer.ms), detail: `HTTP ${w.answer.status}` } : { id: p.id, state: "down", ms: null, detail: "no answer on 127.0.0.1:8441" });
    } else {
      const v = vault?.vault;
      results.push({ id: p.id, state: v === "ready" ? "up" : v === "sealed" || v === "degraded" ? "degraded" : "down", ms: null, detail: v ?? "no answer" });
    }
  }
  return Round.parse({ at, results });
}

// --- History -----------------------------------------------------------------------------------------------------------
/** The history file's lines, newest last, each parsed: a line that does not parse is skipped (and counted). */
export function readHistory(text: string): { rounds: Round[]; skipped: number } {
  const rounds: Round[] = [];
  let skipped = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    const r = (() => { try { return Round.safeParse(JSON.parse(line)); } catch { return null; } })();
    if (r?.success) rounds.push(r.data); else skipped++;
  }
  return { rounds, skipped };
}

/** Keep HISTORY_DAYS of rounds (by their time), in order. */
export function prune(rounds: readonly Round[], nowMs: number): Round[] {
  const from = nowMs - HISTORY_DAYS * 86_400_000;
  return rounds.filter((r) => Date.parse(r.at) >= from).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

// --- Status and incidents ----------------------------------------------------------------------------------------------
export interface Incident { id: string; label: string; from: string; to: string | null; minutes: number | null; detail: string }
export interface ProbeStatus { id: string; label: string; kind: ProbeKind; state: State | "unknown"; since: string | null; uptime_24h: number | null; uptime_7d: number | null; last_ms: number | null; p50_ms_24h: number | null; detail: string }
export interface Status { schema: "purser.uptime-status/v1"; at: string; interval_s: number; probes: ProbeStatus[]; down: string[]; incidents: Incident[] }

/** A probe's effective state per round: down only after DOWN_AFTER failed rounds in a row (a flap is not an incident). */
function effective(states: readonly State[]): State[] {
  const out: State[] = [];
  let run = 0;
  for (const s of states) {
    run = s === "down" ? run + 1 : 0;
    out.push(s === "down" && run < DOWN_AFTER ? (out.length ? out[out.length - 1]! : "up") : s);
  }
  return out;
}

const pct = (ups: number, n: number) => (n ? Math.round((ups / n) * 10_000) / 100 : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)]!; };

export function status(rounds: readonly Round[], nowMs: number): Status {
  const ordered = prune(rounds, nowMs);
  const probes: ProbeStatus[] = [];
  const incidents: Incident[] = [];
  for (const p of PROBES) {
    const series = ordered.map((r) => ({ at: r.at, r: r.results.find((x) => x.id === p.id) })).filter((x): x is { at: string; r: Result } => !!x.r);
    const eff = effective(series.map((x) => x.r.state));
    const counted = (fromMs: number) => { const idx = series.map((x, i) => [Date.parse(x.at), i] as const).filter(([t]) => t >= fromMs).map(([, i]) => i).filter((i) => eff[i] !== "off"); return pct(idx.filter((i) => eff[i] === "up" || eff[i] === "degraded").length, idx.length); };
    const lat24 = series.filter((x) => Date.parse(x.at) >= nowMs - 86_400_000 && x.r.ms !== null && x.r.state === "up").map((x) => x.r.ms!);
    let since: string | null = null;
    for (let i = eff.length - 1; i >= 0; i--) { if (eff[i] !== eff[eff.length - 1]) break; since = series[i]!.at; }
    // Incidents: each run of effective "down", with its end (the first round after it) or still open.
    for (let i = 0; i < eff.length; i++) {
      if (eff[i] === "down" && (i === 0 || eff[i - 1] !== "down")) {
        let j = i; while (j + 1 < eff.length && eff[j + 1] === "down") j++;
        const end = j + 1 < eff.length ? series[j + 1]!.at : null;
        incidents.push({ id: p.id, label: p.label, from: series[i]!.at, to: end, minutes: end ? Math.round((Date.parse(end) - Date.parse(series[i]!.at)) / 60_000) : null, detail: series[i]!.r.detail });
        i = j;
      }
    }
    const last = series[series.length - 1];
    const stale = !last || nowMs - Date.parse(last.at) > 5 * INTERVAL_MS;
    probes.push({ id: p.id, label: p.label, kind: p.kind, state: stale ? "unknown" : eff[eff.length - 1]!, since: stale ? null : since, uptime_24h: counted(nowMs - 86_400_000), uptime_7d: counted(nowMs - HISTORY_DAYS * 86_400_000), last_ms: last?.r.ms ?? null, p50_ms_24h: median(lat24), detail: last?.r.detail ?? "not probed yet" });
  }
  incidents.sort((a, b) => Date.parse(b.from) - Date.parse(a.from));
  return { schema: "purser.uptime-status/v1", at: new Date(nowMs).toISOString(), interval_s: INTERVAL_MS / 1000, probes, down: probes.filter((p) => p.state === "down").map((p) => p.id).sort(), incidents: incidents.slice(0, 20) };
}

/** The status as purser-desk reads it (from /run/purser-uptime/status.json): anything unexpected is refused. */
export const StatusFile = z.object({
  schema: z.literal("purser.uptime-status/v1"),
  at: z.string().datetime(),
  interval_s: z.number().int().min(10).max(3600),
  probes: z.array(z.object({ id: z.string().max(40), label: z.string().max(60), kind: z.enum(["https", "link", "n2", "witness", "vault"]), state: z.enum(["up", "degraded", "down", "off", "unknown"]), since: z.string().nullable(), uptime_24h: z.number().min(0).max(100).nullable(), uptime_7d: z.number().min(0).max(100).nullable(), last_ms: z.number().nullable(), p50_ms_24h: z.number().nullable(), detail: z.string().max(120) }).strict()).max(32),
  down: z.array(z.string().max(40)).max(32),
  incidents: z.array(z.object({ id: z.string().max(40), label: z.string().max(60), from: z.string(), to: z.string().nullable(), minutes: z.number().nullable(), detail: z.string().max(120) }).strict()).max(20),
}).strict();
