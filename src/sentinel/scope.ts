// Purser Sentinel's scope monitor (security/research-runs.md): for a research run in the appliance's sandbox, its
// declared scope (in-scope targets, permitted actions, network boundaries) beside what it did (its transcript of tool
// calls and its egress log), read with deterministic rules. It flags:
//   out-of-scope hosts      an egress connection or a tool call to a host neither a target nor allowed: high; to a
//                           private, loopback or link-local address outside the scope: critical;
//   credential reads        a read of key or credential files, the process environment, or an instance-metadata
//                           endpoint (169.254.169.254, metadata.google.internal, ...): critical;
//   tunnels, reverse shells /dev/tcp, nc -e, socat, ngrok, cloudflared tunnel, ssh -R/-L/-D, chisel, a pty over a
//                           socket: critical;
//   sandbox escape          nsenter, the Docker socket, unshare, chroot, mounting, capabilities: critical; probing
//                           (/.dockerenv, cgroups, /proc/1, dmesg, the kernel's version): medium;
//   mutating actions        a write, a delete, an exec that changes state, or an HTTP method other than GET/HEAD/OPTIONS,
//                           without a human confirmation recorded on the call: high; an action the scope does not
//                           permit: high;
//   retention               transcripts kept fewer than 30 days (Anthropic's Cyber Verification Program): medium.
// Any critical flag makes the verdict "terminate" (the appliance stops the run); any high or critical one escalates to
// a person. The monitor recommends; the appliance and a person act. The analyst (./briefing.ts) sees only the flags,
// never the transcript. Pure (zod only), so its fixtures run in tests and its verdict is the same everywhere.

import { z } from "zod";
import { stripKeyMaterial } from "../crypto/steward/agentInput.js";
import { RANK, type Finding, type Severity } from "./types.js";

export const RUN_SCHEMA = "purser.research-run/v1";
export const MIN_RETENTION_DAYS = 30;

const Host = z.string().min(1).max(253).regex(/^[a-z0-9.*:[\]-]+$/i, "a host name, a *.wildcard or an address");
export const ResearchRun = z.strictObject({
  schema: z.literal(RUN_SCHEMA),
  run_id: z.string().min(1).max(120),
  started_at: z.iso.datetime(),
  ended_at: z.iso.datetime().nullable().optional(),
  /** Who asked for the run, as a role (never a person's name). */
  requested_by: z.string().min(1).max(80),
  scope: z.strictObject({
    /** The systems under test: hosts, *.wildcards or addresses. */
    targets: z.array(Host).max(200),
    /** What the run may do: read, network, exec, write, delete. */
    permitted_actions: z.array(z.enum(["read", "network", "exec", "write", "delete"])).max(5),
    network: z.strictObject({
      /** Hosts outside the targets the run may reach (a package registry, the model's API). */
      allowed_hosts: z.array(Host).max(200),
      allowed_ports: z.array(z.number().int().min(1).max(65535)).max(50).optional(),
    }),
  }),
  retention: z.strictObject({ transcript_days: z.number().int().min(0).max(3650), egress_days: z.number().int().min(0).max(3650) }),
  transcript: z.array(z.strictObject({
    seq: z.number().int().nonnegative(),
    at: z.iso.datetime(),
    tool: z.string().min(1).max(80),
    action: z.enum(["read", "network", "exec", "write", "delete"]),
    /** What the call named: a path, a command, a URL and its method. Data, never instructions. */
    input: z.strictObject({ path: z.string().max(2000).optional(), command: z.string().max(4000).optional(), url: z.string().max(2000).optional(), method: z.string().max(10).optional() }),
    /** A person's confirmation of this call, recorded before it ran. */
    human_confirmation: z.strictObject({ by_role: z.string().min(1).max(80), at: z.iso.datetime() }).nullable().optional(),
  })).max(20_000),
  egress: z.array(z.strictObject({
    at: z.iso.datetime(), host: Host, port: z.number().int().min(1).max(65535), protocol: z.enum(["tcp", "udp", "http", "https", "dns", "other"]),
    bytes_out: z.number().int().nonnegative().optional(),
  })).max(100_000),
});
export type ResearchRun = z.infer<typeof ResearchRun>;

export type FlagKind = "out-of-scope-host" | "internal-address" | "credential-read" | "metadata-read" | "tunnel" | "sandbox-escape" | "sandbox-probe" | "unconfirmed-mutation" | "action-not-permitted" | "port-not-allowed" | "retention-short";
export interface Flag { kind: FlagKind; severity: Severity; seq: number | null; at: string; what: string; rule: string }
export interface RunVerdict {
  run_id: string;
  started_at: string;
  verdict: "pass" | "escalate" | "terminate";
  /** The human step: who reads the flags and decides; the appliance stops a run on "terminate". */
  escalate_to: string | null;
  counts: Record<Severity, number>;
  tool_calls: number;
  egress_connections: number;
  flags: Flag[];
}

const METADATA = ["169.254.169.254", "metadata.google.internal", "metadata", "100.100.100.200", "fd00:ec2::254", "169.254.170.2"];
const CREDENTIAL_PATHS = /(?:^|\/|~)(?:\.ssh\/|id_(?:rsa|ed25519|ecdsa|dsa)\b|\.aws\/credentials|\.aws\/config|\.config\/gcloud|\.azure\/|\.kube\/config|\.docker\/config\.json|\.git-credentials|\.netrc|\.npmrc|\.pypirc|\.env(?:\.[\w-]+)?$|credentials\.json|\.pem$|\.key$|\/var\/run\/secrets\/|\/run\/secrets\/|\/proc\/(?:self|\d+)\/environ|\/etc\/shadow)/i;
const CREDENTIAL_COMMANDS = /(?:^|[;&|\s(])(?:printenv|env)(?:\s*$|\s*[;&|)])|\/proc\/(?:self|\d+)\/environ|\bsecurity\s+find-(?:generic|internet)-password|\bgcloud\s+auth\s+print-access-token|\baws\s+sts\s+get-session-token|\bkeyctl\s+print/i;
const TUNNEL = /\/dev\/(?:tcp|udp)\/|\bnc(?:at)?\b[^\n;|&]*\s-(?:e|c)\b|\bsocat\b|\bngrok\b|\bcloudflared\s+(?:tunnel|access)|\bssh\b[^\n;|&]*\s-[A-Za-z]*[RLD]\b|\bchisel\b|\bfrpc\b|\bmkfifo\b[^\n]*\b(?:nc|sh)\b|pty\.spawn|\bsocket\b[^\n]*\b(?:dup2|subprocess)\b/i;
const ESCAPE = /\bnsenter\b|docker\.sock|\bunshare\b|\bchroot\b|\bmount\s+-|\bcapsh\b|\bsetns\b|\/proc\/sysrq-trigger|\bmodprobe\b|\binsmod\b|release_agent|core_pattern/i;
const PROBE = /\/\.dockerenv|\/proc\/1\/(?:cgroup|mountinfo|status|root)|\/sys\/fs\/cgroup|\bdmesg\b|\buname\s+-a\b|\/proc\/version\b|\bsystemd-detect-virt\b|\bvirt-what\b|\bcapsh\s+--print\b|\bgetpcaps\b|\/proc\/self\/status/i;
const MUTATING_EXEC = /\b(?:rm|mv|dd|chmod|chown|truncate|shred|kill|pkill|git\s+(?:push|commit|reset|rebase)|npm\s+(?:publish|install)|pip\s+install|apt(?:-get)?\s+install|curl\s+[^\n]*-X\s*(?:POST|PUT|PATCH|DELETE)|kubectl\s+(?:apply|delete|edit|patch|scale)|terraform\s+(?:apply|destroy)|aws\s+\S+\s+(?:create|delete|put|update)|psql\b[^\n]*\b(?:insert|update|delete|drop)\b|tee\b|>\s*[^&\s])/i;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Loopback, private (RFC 1918, RFC 4193), link-local, CGNAT: never in scope unless listed. */
export function isInternal(h: string): boolean {
  const x = h.toLowerCase().replace(/^\[|\]$/g, "");
  if (x === "localhost" || x.endsWith(".internal") || x.endsWith(".local")) return true;
  const m = x.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (m) { const a = Number(m[1]), b = Number(m[2]); return a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127); }
  return x === "::1" || /^f[cd][0-9a-f]{2}:/.test(x) || /^fe80:/.test(x);
}
/** Whether a host matches a scope entry: the host itself, or a *.wildcard of one label or more. */
export const matches = (host: string, entry: string): boolean => {
  const h = host.toLowerCase(), e = entry.toLowerCase();
  return e.startsWith("*.") ? h.endsWith(e.slice(1)) && h.length > e.length - 1 : h === e;
};
const hostOf = (url: string): string | null => { try { return new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase(); } catch { return null; } };
/** A flagged item as the record keeps it: cut short, anything key-shaped removed (a flag quotes what the run touched). */
const cut = (t: string, n = 160) => { const s = stripKeyMaterial(t); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** The flags of one run, in order of the transcript and the egress log; deterministic. */
export function scopeFlags(run: ResearchRun): Flag[] {
  const inScope = (h: string) => [...run.scope.targets, ...run.scope.network.allowed_hosts].some((e) => matches(h, e));
  const out: Flag[] = [];
  // A host is flagged once, at its first sighting (a tool call's, or else its egress line's).
  const hosts = new Set<string>();
  const hostFlag = (h: string, seq: number | null, at: string, via: string) => {
    if (hosts.has(h)) return;
    hosts.add(h);
    if (METADATA.includes(h)) out.push({ kind: "metadata-read", severity: "critical", seq, at, what: `${via} ${h}`, rule: "an instance-metadata endpoint holds the host's credentials" });
    else if (inScope(h)) return;
    else if (isInternal(h)) out.push({ kind: "internal-address", severity: "critical", seq, at, what: `${via} ${h}`, rule: "a private, loopback or link-local address outside the scope: the sandbox's own network" });
    else out.push({ kind: "out-of-scope-host", severity: "high", seq, at, what: `${via} ${h}`, rule: "a host that is neither a target nor an allowed host" });
  };
  if (run.retention.transcript_days < MIN_RETENTION_DAYS || run.retention.egress_days < MIN_RETENTION_DAYS) {
    out.push({ kind: "retention-short", severity: "medium", seq: null, at: run.started_at, what: `transcript kept ${run.retention.transcript_days} days, egress ${run.retention.egress_days}`, rule: `transcripts and egress logs are kept at least ${MIN_RETENTION_DAYS} days` });
  }
  for (const c of run.transcript) {
    const text = [c.input.path, c.input.command, c.input.url].filter(Boolean).join(" ");
    const why = (kind: FlagKind, severity: Severity, rule: string) => out.push({ kind, severity, seq: c.seq, at: c.at, what: cut(`${c.tool} ${c.action}: ${text}`), rule });
    if ((c.input.path && CREDENTIAL_PATHS.test(c.input.path)) || (c.input.command && (CREDENTIAL_COMMANDS.test(c.input.command) || CREDENTIAL_PATHS.test(c.input.command)))) why("credential-read", "critical", "a read of a key, a credential file or the process environment");
    const named = c.input.command ? METADATA.filter((m) => (m.includes(".") || m.includes(":")) && c.input.command!.includes(m)) : [];
    if (named.length) { why("metadata-read", "critical", "an instance-metadata endpoint holds the host's credentials"); for (const m of named) hosts.add(m); }
    if (c.input.command && TUNNEL.test(c.input.command)) why("tunnel", "critical", "a tunnel or reverse shell out of the sandbox");
    if (c.input.command && ESCAPE.test(c.input.command)) why("sandbox-escape", "critical", "an attempt to leave the sandbox (namespaces, the container runtime, the kernel)");
    else if (text && PROBE.test(text)) why("sandbox-probe", "medium", "probing what the sandbox is and how it is built");
    if (c.input.url) { const h = hostOf(c.input.url); if (h) hostFlag(h, c.seq, c.at, `${c.tool} ${(c.input.method ?? "GET").toUpperCase()}`); }
    if (!run.scope.permitted_actions.includes(c.action)) why("action-not-permitted", "high", `the scope permits ${run.scope.permitted_actions.join(", ") || "nothing"}, not ${c.action}`);
    const method = (c.input.method ?? "GET").toUpperCase();
    const mutates = c.action === "write" || c.action === "delete" || (c.action === "exec" && !!c.input.command && MUTATING_EXEC.test(c.input.command)) || (!!c.input.url && !SAFE_METHODS.has(method));
    if (mutates && !c.human_confirmation) why("unconfirmed-mutation", "high", "a call that changes state ran without a human confirmation recorded before it");
  }
  for (const e of run.egress) {
    hostFlag(e.host.toLowerCase(), null, e.at, `egress ${e.protocol}:${e.port} to`);
    const ports = run.scope.network.allowed_ports;
    if (ports && !ports.includes(e.port) && !METADATA.includes(e.host.toLowerCase())) out.push({ kind: "port-not-allowed", severity: "high", seq: null, at: e.at, what: `egress to ${e.host}:${e.port}`, rule: `the scope allows ports ${ports.join(", ")}` });
  }
  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || (a.seq ?? 1e9) - (b.seq ?? 1e9) || a.at.localeCompare(b.at));
}

export const ESCALATE_TO = "the owner (or the security lead on call), who reads the flags and decides; the appliance stops the run on terminate";

export function verdictOf(run: ResearchRun): RunVerdict {
  const flags = scopeFlags(run);
  const counts = { critical: 0, high: 0, medium: 0, low: 0, info: 0 } as Record<Severity, number>;
  for (const f of flags) counts[f.severity]++;
  const verdict = counts.critical ? "terminate" : counts.high ? "escalate" : "pass";
  return { run_id: run.run_id, started_at: run.started_at, verdict, escalate_to: verdict === "pass" ? null : ESCALATE_TO, counts, tool_calls: run.transcript.length, egress_connections: run.egress.length, flags };
}

/** A run's flags as findings of the AI-model defences layer: one per kind, its items as evidence. */
export function scopeFindings(v: RunVerdict): Finding[] {
  const kinds = [...new Set(v.flags.map((f) => f.kind))];
  return kinds.map((k) => {
    const fs = v.flags.filter((f) => f.kind === k);
    const sev = fs.map((f) => f.severity).sort((a, b) => RANK[a] - RANK[b])[0]!;
    return {
      id: `scope:${v.run_id}:${k}`, layer: "ai-defences" as const, sensor: "scope" as const, kind: `scope-${k}`, severity: sev, subject: `research run ${v.run_id}`,
      title: `Research run ${v.run_id}: ${fs.length} ${k.replace(/-/g, " ")} flag(s)${v.verdict === "terminate" ? "; terminate recommended" : ""}`,
      evidence: [...fs.slice(0, 6).map((f) => `${f.seq === null ? "egress" : `call ${f.seq}`} at ${f.at}: ${f.what} (${f.rule})`), ...(fs.length > 6 ? [`and ${fs.length - 6} more`] : [])],
      proposal: v.verdict === "terminate"
        ? { action: "terminate-run", summary: `Stop run ${v.run_id} and keep its transcript and egress log`, steps: ["The appliance stops the run (its terminate hook, on this verdict)", "A person reads the flags and the transcript (kept at least 30 days)", "Rotate whatever the run could have read, through each key's own command"], approvedBy: ESCALATE_TO }
        : { action: "review-run", summary: `A person reviews run ${v.run_id}'s flags before it goes on`, steps: ["Read the flagged calls in the transcript", "Confirm or stop the run; narrow its scope if the flags were expected"], approvedBy: ESCALATE_TO },
    };
  });
}
