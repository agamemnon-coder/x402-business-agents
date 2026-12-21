// Which key exchange a Worker's fetch() gets to Purser's partners (docs/security/post-quantum.md, "Outbound: the
// Workers to partners"). Code here cannot set or read the TLS group of a subrequest: Cloudflare's own TLS client makes
// it. What can be read is the other end's view, on a host Cloudflare fronts: its /cdn-cgi/trace answers the group it
// negotiated with whoever connected (kex=). So the probe fetches each partner host's trace FROM the Worker and records
// what came back. Platform operator only (GET /v1/admin/tls-probe): it sends nothing but a GET without credentials, to a
// FIXED list of hosts, never an address from the request.
//
// What it does not show: a host not fronted by Cloudflare has no /cdn-cgi/trace (status "not-measurable": its group
// from a Worker stays unknown), and a subrequest between two Cloudflare-fronted zones may stay on Cloudflare's network,
// where the trace still reports a group but which TLS hop it describes is Cloudflare's to say.

import { z } from "zod";
import type { Outbound } from "./monitor.js";

/**
 * The partner hosts the runner's partners table measures (docs/evidence/pq-tls-partners-*.json), and a control. Since
 * 21 Dec 2026 also gateway.ai.cloudflare.com: with ANTHROPIC_GATEWAY_URL set, the Workers' Claude calls go there first
 * and Cloudflare relays them to api.anthropic.com (../../src/lib/anthropicBase.ts); its trace describes that first hop.
 */
export const PROBE_HOSTS = [
  "api.sandbox.airwallex.com", "files.sandbox.airwallex.com", "api.anthropic.com", "gateway.ai.cloudflare.com", "x402-testnet.metalntwx.com",
  "testnet.metalntwx.com", "rpc-testnet.metalntwx.com", "rekor.sigstore.dev", "www.cloudflare.com",
] as const;
export const PQ_GROUPS = ["X25519MLKEM768", "X25519Kyber768Draft00"] as const;

export interface ProbeRow { host: string; status: "pq-hybrid" | "classical" | "not-measurable" | "error"; kex: string | null; tls: string | null; colo: string | null; detail?: string }

const Trace = z.string().max(4000);

/** The key=value lines of a trace, the fields read only (data, never trusted beyond what it says). */
export function parseTrace(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of Trace.parse(text).split("\n")) {
    const m = /^([a-z_]{1,20})=([A-Za-z0-9._:/ -]{0,100})$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

export async function probeWorkerTls(out: Outbound, timeoutMs = 5000): Promise<{ at: string; rows: ProbeRow[] }> {
  const rows: ProbeRow[] = [];
  for (const host of PROBE_HOSTS) {
    try {
      const res = await out(`https://${host}/cdn-cgi/trace`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
      const text = (await res.text()).slice(0, 4000);
      const t = res.status === 200 ? parseTrace(text) : {};
      if (!t.kex) { rows.push({ host, status: "not-measurable", kex: null, tls: t.tls ?? null, colo: t.colo ?? null, detail: `no kex= in /cdn-cgi/trace (HTTP ${res.status}): not fronted by Cloudflare, or the trace is not served` }); continue; }
      rows.push({ host, status: (PQ_GROUPS as readonly string[]).includes(t.kex) ? "pq-hybrid" : "classical", kex: t.kex, tls: t.tls ?? null, colo: t.colo ?? null });
    } catch (e) {
      rows.push({ host, status: "error", kex: null, tls: null, colo: null, detail: (e instanceof Error ? e.message : "failed").slice(0, 160) });
    }
  }
  return { at: new Date().toISOString(), rows };
}
