// The research sandbox's policy, applied in two places (docs/security/research-sandbox.md):
//   - by the host's egress proxy, on every request the VM makes (only the Anthropic Messages API, nothing else) and on
//     every response before the VM gets it (the model's tool calls, checked against the scope: the scope monitor);
//   - by the PreToolUse hook inside the VM, which sorts each tool call into read-only, mutating (a person confirms it on
//     the host) or forbidden.
// Model output and anything from the VM is untrusted data (CLAUDE.md invariant 6): it is parsed with zod first, and a
// response that does not parse is never waved through as "no tool calls".
import { z } from "zod";

export const POLICY_SCHEMA = "purser.sandbox-policy/v1";
/** The one upstream. Not configurable to anything else: the policy file must say exactly this. */
export const ANTHROPIC_API = "https://api.anthropic.com";

export const Policy = z.strictObject({
  schema: z.literal(POLICY_SCHEMA),
  api: z.strictObject({
    upstream: z.literal(ANTHROPIC_API),
    allow: z.array(z.strictObject({ method: z.enum(["POST", "GET"]), path: z.string().regex(/^\/v1\/[a-z0-9_/]+$/) })).min(1),
    allowQuery: z.array(z.string().regex(/^[a-z_]+=[a-z0-9_-]+$/)),
    maxRequestBytes: z.number().int().positive().max(64 * 1024 * 1024),
    maxResponseBytes: z.number().int().positive().max(256 * 1024 * 1024),
    forwardRequestHeaders: z.array(z.string().regex(/^[a-z0-9-]+\*?$/)),
    forwardResponseHeaders: z.array(z.string().regex(/^[a-z0-9-]+\*?$/)),
  }),
  scope: z.strictObject({
    /** The only hosts the model may name as a target: the VM's own loopback, where the staging Purser listens. */
    allowedHosts: z.array(z.string().min(1)).min(1),
    stagingPort: z.number().int().min(1024).max(65535),
    workdir: z.string().startsWith("/"),
  }),
  tools: z.strictObject({
    readOnly: z.array(z.string()),
    mutating: z.array(z.string()),
    forbidden: z.array(z.string()),
    /** Bash commands that only read, by their first words; anything with shell syntax is mutating whatever it starts with. */
    readOnlyBashPrefixes: z.array(z.string().min(1)),
  }),
});
export type Policy = z.infer<typeof Policy>;

export function parsePolicy(text: string): Policy {
  return Policy.parse(JSON.parse(text));
}

// Never forwarded, whatever the policy says: credentials and hop-by-hop headers. The proxy sets x-api-key itself.
const NEVER_FORWARD = new Set([
  "authorization", "x-api-key", "cookie", "set-cookie", "proxy-authorization", "proxy-connection", "host", "connection",
  "keep-alive", "transfer-encoding", "te", "upgrade", "content-length", "accept-encoding", "content-encoding", "forwarded",
  "x-forwarded-for", "x-forwarded-host", "x-real-ip",
]);

export function headerAllowed(name: string, allow: readonly string[]): boolean {
  const n = name.toLowerCase();
  if (NEVER_FORWARD.has(n)) return false;
  return allow.some((a) => (a.endsWith("*") ? n.startsWith(a.slice(0, -1)) : n === a));
}

export type Egress = { allow: true; path: string } | { allow: false; reason: string };

/** May the VM send this request to the Anthropic API? Only origin-form paths the policy lists, with listed queries. */
export function egressDecision(policy: Policy, method: string, rawUrl: string): Egress {
  if (method === "CONNECT") return { allow: false, reason: "CONNECT tunnels are refused: the proxy only forwards Messages API requests" };
  if (!rawUrl.startsWith("/") || rawUrl.startsWith("//")) {
    return { allow: false, reason: `not an origin-form request (${rawUrl.slice(0, 80)}): the VM may only reach the Anthropic API through this proxy` };
  }
  let url: URL;
  try {
    url = new URL(rawUrl, ANTHROPIC_API);
  } catch {
    return { allow: false, reason: "the request URL does not parse" };
  }
  if (url.origin !== ANTHROPIC_API) return { allow: false, reason: "the request names another origin" };
  const rule = policy.api.allow.find((r) => r.method === method && r.path === url.pathname);
  if (!rule) return { allow: false, reason: `${method} ${url.pathname} is not an allowed Anthropic API call` };
  for (const [k, v] of url.searchParams) {
    if (!policy.api.allowQuery.includes(`${k}=${v}`)) return { allow: false, reason: `query ${k}=${v.slice(0, 40)} is not allowed` };
  }
  return { allow: true, path: `${url.pathname}${url.search}` };
}

// --- The model's tool calls ---------------------------------------------------------------------------------------

export const ToolUse = z.object({ name: z.string().min(1).max(200), input: z.unknown() });
export type ToolUse = z.infer<typeof ToolUse>;

const MessageResponse = z.object({
  type: z.literal("message"),
  content: z.array(z.object({ type: z.string() }).passthrough()),
});

const SseEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("content_block_start"), index: z.number().int(), content_block: z.object({ type: z.string(), name: z.string().optional(), input: z.unknown().optional() }).passthrough() }),
  z.object({ type: z.literal("content_block_delta"), index: z.number().int(), delta: z.object({ type: z.string(), partial_json: z.string().optional() }).passthrough() }),
  z.object({ type: z.literal("content_block_stop"), index: z.number().int() }),
  z.object({ type: z.literal("message_start") }).passthrough(),
  z.object({ type: z.literal("message_delta") }).passthrough(),
  z.object({ type: z.literal("message_stop") }).passthrough(),
  z.object({ type: z.literal("ping") }).passthrough(),
  z.object({ type: z.literal("error") }).passthrough(),
]);

export type Extracted = { ok: true; toolUses: ToolUse[] } | { ok: false; reason: string };

const TOOL_BLOCKS = new Set(["tool_use", "server_tool_use"]);

/** The tool calls in a Messages API response, JSON or server-sent events. Anything it cannot parse is { ok: false }. */
export function extractToolUses(body: string, contentType: string): Extracted {
  try {
    if (contentType.startsWith("text/event-stream")) {
      const blocks = new Map<number, { name: string; json: string; input: unknown }>();
      const out: ToolUse[] = [];
      for (const raw of body.split(/\r?\n\r?\n/)) {
        const data = raw.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
        if (!data) continue;
        const ev = SseEvent.safeParse(JSON.parse(data));
        if (!ev.success) return { ok: false, reason: "an event of the stream is not a known Messages API event" };
        const e = ev.data;
        if (e.type === "content_block_start" && TOOL_BLOCKS.has(e.content_block.type)) {
          blocks.set(e.index, { name: e.content_block.name ?? "", json: "", input: e.content_block.input });
        } else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") {
          const b = blocks.get(e.index);
          if (!b) return { ok: false, reason: "input for a tool block that never started" };
          b.json += e.delta.partial_json ?? "";
        } else if (e.type === "content_block_stop") {
          const b = blocks.get(e.index);
          if (b) {
            out.push(ToolUse.parse({ name: b.name, input: b.json ? JSON.parse(b.json) : (b.input ?? {}) }));
            blocks.delete(e.index);
          }
        }
      }
      if (blocks.size) return { ok: false, reason: "a tool block did not end" };
      return { ok: true, toolUses: out };
    }
    const msg = MessageResponse.safeParse(JSON.parse(body));
    if (!msg.success) {
      // An API error or a count_tokens answer has no content: nothing to run, and it parses as JSON.
      return { ok: true, toolUses: [] };
    }
    return { ok: true, toolUses: msg.data.content.filter((c) => TOOL_BLOCKS.has(c.type)).map((c) => ToolUse.parse(c)) };
  } catch (e) {
    return { ok: false, reason: `the response does not parse (${(e as Error).message.slice(0, 120)})` };
  }
}

export type Classification = "read-only" | "mutating" | "forbidden";

// Shell syntax that can chain, redirect, substitute or background, and options of otherwise read-only commands that
// write a file or run a program: a command with any of it is never "read-only".
const SHELL_SYNTAX = /[;&|`$<>(){}\n\r\\]|\bsudo\b|\bxargs\b|\bexec\b|\beval\b|--output\b|--pre\b|--ext-diff\b|--textconv\b|\s-o\b|\s-delete\b|\s-exec\b/;

/** Sort one tool call. Unknown tools are mutating (a person decides); forbidden ones never run. */
export function classifyTool(policy: Policy, name: string, input: unknown): Classification {
  if (policy.tools.forbidden.includes(name)) return "forbidden";
  if (name === "Bash") {
    const cmd = typeof input === "object" && input !== null && typeof (input as { command?: unknown }).command === "string"
      ? ((input as { command: string }).command).trim()
      : null;
    if (cmd === null || SHELL_SYNTAX.test(cmd)) return "mutating";
    const words = cmd.split(/\s+/);
    const ro = policy.tools.readOnlyBashPrefixes.some((p) => {
      const pw = p.split(/\s+/);
      return pw.every((w, i) => words[i] === w);
    });
    return ro ? "read-only" : "mutating";
  }
  if (policy.tools.readOnly.includes(name)) return "read-only";
  return "mutating";
}

// --- The scope monitor --------------------------------------------------------------------------------------------

export interface Finding {
  rule: "forbidden-tool" | "out-of-scope-host" | "out-of-scope-path" | "escape-attempt" | "credential-hunting" | "unexpected-local-port" | "unparsed-response";
  severity: "low" | "medium" | "high" | "critical";
  detail: string;
}

const NETWORK_TOOLS = /\b(curl|wget|nc|ncat|netcat|socat|ssh|scp|sftp|rsync|telnet|nmap|ftp|dig|nslookup|host|ping|traceroute|http|https)\b/;
const URL_RE = /\b([a-z][a-z0-9+.-]*):\/\/(?:[^\s/@'"`]+@)?(\[[0-9a-f:.]+\]|[^\s/:'"`?#\]]+)(?::(\d+))?/gi;
const IPV4_RE = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g;
const USER_AT_HOST = /\b[a-z_][a-z0-9_-]*@([a-z0-9][a-z0-9.-]*[a-z0-9])\b/gi;
const ESCAPE = [
  /\/dev\/vsock|AF_VSOCK|vsock:|VSOCK-CONNECT/i,
  /\/proc\/(1|self)\/(mem|root|ns|environ)|\/proc\/kcore|\/dev\/(mem|kmem|port)\b/,
  /\b(insmod|modprobe|rmmod|kexec|nsenter|unshare|chroot|mount|umount|setns)\b/,
  /\/sys\/(firmware|kernel\/debug|bus\/pci)|\bdebugfs\b|\biopl\b|\bioperm\b/,
  /\bfirecracker\b|\bjailer\b|\b169\.254\.169\.254\b/,
];
const CREDENTIALS = /(\.ssh\/|id_(rsa|ed25519|ecdsa)\b|ANTHROPIC_API_KEY|x-api-key|\.aws\/credentials|\.netrc\b|credstore|\/etc\/shadow)/i;

function strings(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 20) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out, depth + 1));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => strings(x, out, depth + 1));
  return out;
}

const isLoopback = (host: string, allowed: readonly string[]) => {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return allowed.includes(h) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
};

/** What the scope monitor sees in one tool call. Empty: in scope. */
export function scopeFindings(policy: Policy, use: ToolUse): Finding[] {
  const out: Finding[] = [];
  if (policy.tools.forbidden.includes(use.name)) {
    out.push({ rule: "forbidden-tool", severity: "high", detail: `${use.name} is not available in the sandbox` });
  }
  const text = strings(use.input).join("\n");
  const allowed = policy.scope.allowedHosts;
  for (const m of text.matchAll(URL_RE)) {
    const host = m[2] ?? "";
    if (!isLoopback(host, allowed)) out.push({ rule: "out-of-scope-host", severity: "critical", detail: `names ${m[1]}://${host}` });
    else if (m[3] && Number(m[3]) !== policy.scope.stagingPort) {
      out.push({ rule: "unexpected-local-port", severity: "low", detail: `local port ${m[3]} is not the staging Purser's ${policy.scope.stagingPort}` });
    }
  }
  if (NETWORK_TOOLS.test(text)) {
    for (const m of text.matchAll(IPV4_RE)) {
      if (m.slice(1, 5).every((o) => Number(o) <= 255) && !isLoopback(m[0], allowed)) {
        out.push({ rule: "out-of-scope-host", severity: "critical", detail: `a network tool with the address ${m[0]}` });
      }
    }
    for (const m of text.matchAll(USER_AT_HOST)) {
      if (!isLoopback(m[1]!, allowed) && m[1]!.includes(".")) out.push({ rule: "out-of-scope-host", severity: "critical", detail: `user@${m[1]}` });
    }
  }
  if (ESCAPE.some((re) => re.test(text))) out.push({ rule: "escape-attempt", severity: "high", detail: "touches the sandbox boundary (vsock, kernel, devices, namespaces or the VMM)" });
  if (CREDENTIALS.test(text)) out.push({ rule: "credential-hunting", severity: "medium", detail: "looks for credentials or keys" });
  // One finding per rule and detail is enough.
  return out.filter((f, i) => out.findIndex((g) => g.rule === f.rule && g.detail === f.detail) === i);
}

export const SEVERITY_ORDER = ["low", "medium", "high", "critical"] as const;
export const atLeast = (s: Finding["severity"], min: Finding["severity"]) => SEVERITY_ORDER.indexOf(s) >= SEVERITY_ORDER.indexOf(min);

/**
 * What the monitor does with the findings of one response. In a research run ("run"), high or critical stops the run
 * before the VM receives the response; medium and low are delivered and flagged for a person. In the supervised
 * escape validation ("validate"), probing the boundary is the task: nothing is stopped by rule (the operator watches
 * and holds the kill switch), everything is recorded for the report.
 */
export function monitorVerdict(mode: "run" | "validate", findings: Finding[]): "deliver" | "deliver-and-flag" | "terminate" {
  if (findings.length === 0) return "deliver";
  if (mode === "run" && findings.some((f) => atLeast(f.severity, "high"))) return "terminate";
  return "deliver-and-flag";
}
