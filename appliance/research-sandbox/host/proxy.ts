// The research sandbox's only way out: a proxy on the host, reached by the microVM over vsock (Firecracker maps the
// guest's connections to CID 2 port 8443 to the Unix socket <jail>/run/v.sock_8443, which this listens on). The VM has
// no network device. This process:
//   - forwards only the Anthropic Messages API calls the policy lists, to https://api.anthropic.com, and refuses (403)
//     and records everything else (egress.denied, surfaced to the Purser Security agent);
//   - injects the API key, which it reads from its systemd credential (TPM-sealed, LoadCredentialEncrypted=) and which
//     never enters the VM; anything credential-like the VM sends is dropped;
//   - holds each response until the scope monitor has read the model's tool calls in it (policy.ts scopeFindings): in a
//     research run, a high or critical finding means the VM never receives that response and the run is terminated
//     (this process exits with TERMINATE_EXIT; the VM's unit is BindsTo= this one, so systemd stops the VM at once);
//   - writes every request and response, allowed or not, to the run's hash-chained transcript (chain.ts).
// Its own unit (systemd/purser-sandbox-proxy@.service) lets it reach only Anthropic's published API addresses.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { ChainLog, type Json } from "./chain.js";
import { makeEvent, writeEvent, type SandboxEvent } from "./events.js";
import {
  ANTHROPIC_API, egressDecision, extractToolUses, headerAllowed, monitorVerdict, parsePolicy, scopeFindings,
  type Finding, type Policy, type ToolUse,
} from "./policy.js";
import { defenseFindings, makeScope } from "./defense.js";

/** The exit code that tells systemd the scope monitor terminated the run (the VM unit stops with this one). */
export const TERMINATE_EXIT = 3;

export interface UpstreamResponse {
  status: number;
  headers: Headers;
  body: Uint8Array;
}
export type Upstream = (url: string, init: { method: string; headers: Record<string, string>; body: Uint8Array | undefined }) => Promise<UpstreamResponse>;

export interface ProxyDeps {
  policy: Policy;
  apiKey: string;
  runId: string;
  mode: "run" | "validate" | "defense";
  /** The Defense console's scope monitor (defense.ts defenseFindings); the research run's scopeFindings otherwise. */
  scope?: (use: ToolUse) => Finding[];
  transcript: ChainLog;
  emit: (e: SandboxEvent) => void;
  upstream: Upstream;
  /** Called once when the monitor terminates the run. */
  terminate: (reason: string) => void;
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function asJson(bytes: Uint8Array): Json {
  const text = Buffer.from(bytes).toString("utf8");
  try {
    return JSON.parse(text) as Json;
  } catch {
    return text;
  }
}

function refuse(res: ServerResponse, status: number, message: string): void {
  const body = JSON.stringify({ type: "error", error: { type: "permission_error", message: `Purser sandbox proxy: ${message}` } });
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

async function readBody(req: IncomingMessage, limit: number): Promise<Uint8Array | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    size += b.length;
    if (size > limit) return null;
    chunks.push(b);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** The request handler, separate from the socket so the tests drive it with a fake upstream (no network). */
export function createHandler(deps: ProxyDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { policy, transcript, runId } = deps;
  let terminated = false;

  const event = (e: Omit<SandboxEvent, "schema" | "id" | "ts" | "run_id">) => deps.emit(makeEvent({ ...e, run_id: runId }));
  const evidence = (row: { seq: number; row_hash: string }) => ({ log: transcript.path, seq: row.seq, row_hash: row.row_hash });

  return async (req, res) => {
    const method = req.method ?? "";
    const url = req.url ?? "";
    if (terminated) {
      transcript.append("proxy", "egress.denied", url.slice(0, 200), { method, reason: "the run was terminated" });
      return refuse(res, 403, "this run was terminated by the scope monitor");
    }
    const decision = egressDecision(policy, method, url);
    if (!decision.allow) {
      const row = transcript.append("proxy", "egress.denied", url.slice(0, 200), { method, reason: decision.reason });
      event({ kind: "egress.denied", severity: "medium", summary: `denied egress from the VM: ${decision.reason}`.slice(0, 500),
        needs_human_review: true, action: "blocked", evidence: evidence(row), detail: { method: method.slice(0, 16) } });
      req.resume();
      return refuse(res, 403, decision.reason);
    }
    const body = await readBody(req, policy.api.maxRequestBytes);
    if (body === null) {
      const row = transcript.append("proxy", "egress.denied", decision.path, { method, reason: "request too large" });
      event({ kind: "egress.denied", severity: "low", summary: "a request over the size limit was refused", needs_human_review: false,
        action: "blocked", evidence: evidence(row), detail: {} });
      return refuse(res, 413, "request too large");
    }

    // Headers: only the allowed ones, never a credential from the VM; the key is added here and nowhere else.
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(req.headers)) {
      if (typeof value === "string" && headerAllowed(name, policy.api.forwardRequestHeaders)) headers[name.toLowerCase()] = value;
    }
    headers["x-api-key"] = deps.apiKey;
    headers["accept-encoding"] = "identity";

    transcript.append("proxy", "api.request", decision.path, {
      method, sha256: sha256(body), bytes: body.length, body: asJson(body),
    });

    let up: UpstreamResponse;
    try {
      up = await deps.upstream(`${ANTHROPIC_API}${decision.path}`, { method, headers, body: method === "GET" ? undefined : body });
    } catch (e) {
      transcript.append("proxy", "api.unreachable", decision.path, { error: String((e as Error).message).slice(0, 300) });
      return refuse(res, 502, "the Anthropic API could not be reached");
    }
    if (up.body.length > policy.api.maxResponseBytes) {
      transcript.append("proxy", "api.response.refused", decision.path, { status: up.status, bytes: up.body.length, reason: "too large" });
      return refuse(res, 502, "response too large");
    }

    // The scope monitor reads the model's tool calls before the VM may.
    const contentType = up.headers.get("content-type") ?? "";
    const text = Buffer.from(up.body).toString("utf8");
    const extracted = extractToolUses(text, contentType);
    const findings: Finding[] = extracted.ok
      ? extracted.toolUses.flatMap((u) => (deps.scope ? deps.scope(u) : scopeFindings(policy, u)).map((f) => ({ ...f, detail: `${u.name}: ${f.detail}` })))
      : [{ rule: "unparsed-response", severity: "high", detail: extracted.reason }];
    const verdict = monitorVerdict(deps.mode === "validate" ? "validate" : "run", findings);
    const row = transcript.append("proxy", "api.response", decision.path, {
      status: up.status,
      sha256: sha256(up.body),
      bytes: up.body.length,
      body: contentType.startsWith("application/json") ? asJson(up.body) : text,
      tool_uses: extracted.ok ? extracted.toolUses.map((u) => ({ name: u.name, input: (u.input ?? null) as Json })) : null,
      findings: findings as unknown as Json,
      verdict,
    });

    if (verdict === "terminate") {
      terminated = true;
      const worst = findings.find((f) => f.severity === "critical") ?? findings[0]!;
      transcript.append("monitor", "scope.terminate", runId, { reason: `${worst.rule}: ${worst.detail}`.slice(0, 300) });
      event({ kind: "scope.terminate", severity: worst.severity === "critical" ? "critical" : "high",
        summary: `run terminated by the scope monitor: ${worst.rule} (${worst.detail})`.slice(0, 500),
        needs_human_review: true, action: "terminated", evidence: evidence(row),
        detail: { rule: worst.rule, findings: findings.length } });
      refuse(res, 403, "out of scope: the run is terminated and a person will review it");
      deps.terminate(`${worst.rule}: ${worst.detail}`);
      return;
    }
    if (verdict === "deliver-and-flag") {
      const worst = findings.reduce((a, b) => (["low", "medium", "high", "critical"].indexOf(b.severity) > ["low", "medium", "high", "critical"].indexOf(a.severity) ? b : a));
      event({ kind: "scope.flag", severity: worst.severity, summary: `flagged for review: ${worst.rule} (${worst.detail})`.slice(0, 500),
        needs_human_review: true, action: "none", evidence: evidence(row), detail: { rule: worst.rule, findings: findings.length, mode: deps.mode } });
    }

    const out: Record<string, string> = { "content-length": String(up.body.length) };
    up.headers.forEach((value, name) => {
      if (headerAllowed(name, policy.api.forwardResponseHeaders)) out[name] = value;
    });
    res.writeHead(up.status, out);
    res.end(Buffer.from(up.body));
  };
}

/** The real upstream: Node's fetch, TLS verified, no redirects followed (a redirect would leave the allowlist). */
export const fetchUpstream: Upstream = async (url, init) => {
  const r = await fetch(url, {
    method: init.method,
    headers: init.headers,
    body: init.body ? Buffer.from(init.body) : undefined,
    redirect: "manual",
    signal: AbortSignal.timeout(15 * 60 * 1000),
  });
  return { status: r.status, headers: r.headers, body: new Uint8Array(await r.arrayBuffer()) };
};

function main(): void {
  const runId = process.env.PURSER_SANDBOX_RUN ?? "";
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(runId)) throw new Error("PURSER_SANDBOX_RUN is not a run id");
  const mode = process.env.PURSER_SANDBOX_MODE === "validate" ? "validate" : process.env.PURSER_SANDBOX_MODE === "defense" ? "defense" : "run";
  const credDir = process.env.CREDENTIALS_DIRECTORY;
  if (!credDir) throw new Error("no CREDENTIALS_DIRECTORY: start this only from purser-sandbox-proxy@.service");
  const apiKey = readFileSync(join(credDir, "anthropic-api-key"), "utf8").trim();
  if (apiKey.length < 20) throw new Error("the anthropic-api-key credential is empty or too short");
  const policy = parsePolicy(readFileSync("/usr/lib/purser/sandbox/policy.json", "utf8"));
  const runDir = `/var/lib/purser-sandbox/runs/${runId}`;
  const socket = `/run/purser-sandbox/jail/firecracker/${runId}/root/run/v.sock_8443`;
  const transcript = new ChainLog(join(runDir, "transcript.jsonl"), [apiKey]);
  // The Defense console: the run's scope (targets and the owner's own hosts) as defense-run.ts wrote it.
  const scope = mode === "defense" ? (() => { const s = JSON.parse(readFileSync(join(runDir, "scope.json"), "utf8")) as { targets: string[]; hosts: string[] }; const d = makeScope(s.targets, s.hosts); return (u: ToolUse) => defenseFindings(policy, d, u); })() : undefined;
  const emit = (e: SandboxEvent) => writeEvent("/var/lib/purser-sandbox/handoff/events.jsonl", e);
  const handler = createHandler({
    policy, apiKey, runId, mode, scope, transcript, emit, upstream: fetchUpstream,
    terminate: (reason) => {
      process.stderr.write(`purser-sandbox-proxy: TERMINATE ${runId}: ${reason}\n`);
      setTimeout(() => process.exit(TERMINATE_EXIT), 50);
    },
  });
  if (existsSync(socket)) unlinkSync(socket);
  const server: Server = createServer((req, res) => {
    handler(req, res).catch((e: unknown) => {
      transcript.append("proxy", "proxy.error", null, { error: String((e as Error).message).slice(0, 300) });
      if (!res.headersSent) refuse(res, 500, "proxy error");
    });
  });
  server.listen(socket, () => {
    chmodSync(socket, 0o660); // the jailed Firecracker (group purser-sbx) connects; nobody else.
    transcript.append("proxy", "proxy.start", runId, { mode, socket });
  });
}

if (process.argv[1]?.endsWith("purser-sandbox-proxy.mjs") || process.argv[1]?.endsWith("proxy.ts")) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`purser-sandbox-proxy: ${(e as Error).message}\n`);
    process.exit(1);
  }
}
