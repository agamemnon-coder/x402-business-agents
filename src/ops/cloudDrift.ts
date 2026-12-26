// Configuration drift of the live Workers against the repository (P10-005). config-integrity (scripts/config-
// integrity.ts) holds the files to their hashes; this holds what Cloudflare actually runs to those files: a binding or
// what it points to, a plain variable, a compatibility date or flag, the logs, a cron trigger, an address, a queue or a
// setting of the zone changed in the dashboard (or by a stolen token) and not in the repository is drift, named, and the
// check exits 1.
//
// Read only, with CLOUDFLARE_READ_TOKEN (never the deploy's CLOUDFLARE_API_TOKEN, which can write) and
// CLOUDFLARE_ACCOUNT_ID, sent to api.cloudflare.com only and never printed. The token's permissions,
// all Read: Workers Scripts, Queues, Access: Apps and Policies, and Workers R2 Storage for the account; Zone Settings, DNS,
// Workers Routes, Zone WAF and Dynamic Redirect for the zone purseragent.com:
//   GET /accounts/{account}/workers/scripts/{name}/settings    bindings, compatibility, logs, tail consumers, placement
//   GET /accounts/{account}/workers/scripts/{name}/schedules   the cron triggers
//   GET /accounts/{account}/workers/scripts/{name}/subdomain   whether its workers.dev and preview addresses are on
//   GET /accounts/{account}/workers/domains?service={name}     its custom domains
//   GET /accounts/{account}/queues                             who reads the queues
//   GET /zones/{zone}/settings/{id}, /dnssec, /workers/routes  the zone (src/ops/cloudSettings.ts)
//   GET /zones/{zone}/rulesets/phases/{phase}/entrypoint       the firewall's, the limits' and the redirects' own rules
//   GET /accounts/{account}/access/apps                        what asks who you are, and whom it lets through
//   GET /accounts/{account}/r2/buckets/{name}/domains/..., /lock   a bucket's public addresses and its lock rules
// No value is ever printed: a variable, a database id or an address of a person is "another than the config's". Secrets
// are compared by name only (a secret's value is never returned): with an expected list (--secrets), every one; without
// it, those that the key list (docs/security/key-management.md) does not name. The deploy's own stamp (GIT_SHA, BUILT_AT)
// is expected.
import { EXTRA_DOMAINS, type EdgeExpectation, type ZoneExpectation } from "./cloudSettings.js";

/** One difference: the Worker (or zone) it is about, what kind of setting, and the sentence. Never a value. */
export interface Finding { where: string; kind: string; text: string }

export interface WorkerExpectation {
  name: string;
  compatibility_date: string;
  compatibility_flags: string[];
  /** "<type>:<name>", sorted: the bindings the config declares (secrets added from the expected list). */
  bindings: string[];
  /** What each binding points to, field by field, by the same "<type>:<name>": a name that stays and points elsewhere is drift. */
  targets: Record<string, Record<string, string>>;
  /** Plain variables and their values (non-secret by construction: the config holds them). */
  vars: Record<string, string>;
  crons: string[];
  observability: boolean;
  /** Whether Cloudflare's own record of each request (its full address) is kept; null: the config does not say. */
  invocationLogs: boolean | null;
  /** Workers that may read this one's logs. */
  tails: string[];
  logpush: boolean;
  /** "<mode>:<region>", or "" when the config places nothing. */
  placement: string;
  workersDev: boolean;
  previewUrls: boolean;
  domains: { must: string[]; may: string[] };
  /** Each queue this Worker reads, with where its failed messages go. */
  queues: { queue: string; dead: string }[];
  /** The secret names expected live; null: only held to the key list. */
  secrets: string[] | null;
}

/** JSON with comments (// and /* *\/ outside strings) and trailing commas, as wrangler.jsonc is written. */
export function parseJsonc(text: string): unknown {
  let out = "", inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (inStr) { out += c; if (c === "\\") { out += text[++i] ?? ""; } else if (c === "\"") inStr = false; continue; }
    if (c === "\"") { inStr = true; out += c; continue; }
    if (c === "/" && text[i + 1] === "/") { while (i < text.length && text[i] !== "\n") i++; out += "\n"; continue; }
    if (c === "/" && text[i + 1] === "*") { i += 2; while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i++; i++; continue; }
    out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** STAMP: the variables the deploy itself writes (scripts/deploy.ts stampArgs), expected on every live Worker. */
export const STAMP_VARS = ["GIT_SHA", "BUILT_AT"] as const;

const str = (v: unknown): string => (v === undefined || v === null ? "" : String(v));
/** The fields given a value, as text: what a binding points to. */
const fields = (o: Record<string, unknown>): Record<string, string> => Object.fromEntries(Object.entries(o).filter(([, v]) => str(v) !== "").map(([k, v]) => [k, str(v)]));

/** What a wrangler config says the live Worker must be. `secrets`: the secret names the Worker is expected to hold. */
export function expectationOf(config: Record<string, unknown>, secrets: readonly string[] | null = null): WorkerExpectation {
  const c = config as {
    name?: string; compatibility_date?: string; compatibility_flags?: string[]; vars?: Record<string, unknown>;
    d1_databases?: { binding: string; database_id?: string }[]; durable_objects?: { bindings?: { name: string; class_name?: string; script_name?: string }[] };
    services?: { binding: string; service?: string; entrypoint?: string }[]; r2_buckets?: { binding: string; bucket_name?: string }[];
    kv_namespaces?: { binding: string; id?: string }[]; ratelimits?: { name: string; namespace_id?: string; simple?: { limit?: number; period?: number } }[];
    send_email?: { name: string; destination_address?: string; allowed_sender_addresses?: string[] }[]; assets?: { binding?: string }; ai?: { binding: string }; triggers?: { crons?: string[] };
    observability?: { enabled?: boolean; logs?: { invocation_logs?: boolean } }; tail_consumers?: { service: string }[]; logpush?: boolean;
    placement?: { mode?: string; region?: string }; workers_dev?: boolean; preview_urls?: boolean; routes?: (string | { pattern: string; custom_domain?: boolean })[];
    queues?: { producers?: { binding: string; queue: string }[]; consumers?: { queue: string; dead_letter_queue?: string }[] };
  };
  if (!c.name || !c.compatibility_date) throw new Error("the config names no Worker or compatibility date");
  const vars = Object.fromEntries(Object.entries(c.vars ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  const targets: Record<string, Record<string, string>> = {
    ...Object.fromEntries((c.d1_databases ?? []).map((b) => [`d1:${b.binding}`, fields({ id: b.database_id })])),
    ...Object.fromEntries((c.durable_objects?.bindings ?? []).map((b) => [`durable_object_namespace:${b.name}`, fields({ class_name: b.class_name, script_name: b.script_name === c.name ? "" : b.script_name })])),
    ...Object.fromEntries((c.services ?? []).map((b) => [`service:${b.binding}`, fields({ service: b.service, entrypoint: b.entrypoint })])),
    ...Object.fromEntries((c.r2_buckets ?? []).map((b) => [`r2_bucket:${b.binding}`, fields({ bucket_name: b.bucket_name })])),
    ...Object.fromEntries((c.kv_namespaces ?? []).map((b) => [`kv_namespace:${b.binding}`, fields({ namespace_id: b.id })])),
    ...Object.fromEntries((c.ratelimits ?? []).map((b) => [`ratelimit:${b.name}`, fields({ namespace_id: b.namespace_id, limit: b.simple?.limit, period: b.simple?.period })])),
    ...Object.fromEntries((c.queues?.producers ?? []).map((b) => [`queue:${b.binding}`, fields({ queue_name: b.queue })])),
    ...Object.fromEntries((c.send_email ?? []).map((b) => [`send_email:${b.name}`, fields({ destination_address: b.destination_address, allowed_sender_addresses: [...(b.allowed_sender_addresses ?? [])].sort().join(" ") })])),
  };
  const bindings = [
    ...Object.keys(targets),
    ...(c.assets?.binding ? [`assets:${c.assets.binding}`] : []),
    ...(c.ai ? [`ai:${c.ai.binding}`] : []),
    ...Object.entries(c.vars ?? {}).map(([k, v]) => `${typeof v === "string" ? "plain_text" : "json"}:${k}`),
    ...STAMP_VARS.map((k) => `plain_text:${k}`),
    ...(secrets ?? []).map((s) => `secret_text:${s}`),
  ].sort();
  const extra = EXTRA_DOMAINS[c.name] ?? { must: [], may: [] };
  return {
    name: c.name, compatibility_date: c.compatibility_date, compatibility_flags: [...(c.compatibility_flags ?? [])].sort(), bindings, targets, vars,
    crons: [...(c.triggers?.crons ?? [])].sort(), observability: c.observability?.enabled === true, invocationLogs: c.observability?.logs?.invocation_logs ?? null,
    tails: (c.tail_consumers ?? []).map((t) => t.service).sort(), logpush: c.logpush === true, placement: c.placement ? placementOf(c.placement) : "",
    // As wrangler reads them: workers.dev is on unless said otherwise or a route is named.
    workersDev: c.workers_dev ?? !(c.routes ?? []).length, previewUrls: c.preview_urls ?? false,
    domains: { must: [...(c.routes ?? []).flatMap((r) => (typeof r === "object" && r.custom_domain ? [r.pattern] : [])), ...extra.must], may: [...extra.may] },
    queues: (c.queues?.consumers ?? []).map((q) => ({ queue: q.queue, dead: q.dead_letter_queue ?? "" })), secrets: secrets ? [...secrets].sort() : null,
  };
}

const placementOf = (p: { mode?: string; region?: string }): string => (p.mode || p.region ? `${p.mode ?? ""}:${p.region ?? ""}` : "");

type LiveBinding = { type: string; name: string; text?: unknown; json?: unknown } & Record<string, unknown>;
export interface LiveSettings {
  bindings?: LiveBinding[]; compatibility_date?: string; compatibility_flags?: string[];
  observability?: { enabled?: boolean; logs?: { invocation_logs?: boolean; destinations?: unknown[] } | null; traces?: { destinations?: unknown[] } | null } | null;
  tail_consumers?: { service?: string }[] | null; logpush?: boolean | null; placement?: { mode?: string; region?: string } | null;
}

/** A name read from the live account, for a sentence in a log: what a name is made of, and no longer than one. */
export const plain = (s: unknown): string => str(s).replace(/[^A-Za-z0-9_.:*/ -]/g, "?").slice(0, 80) || "(no name)";

/** What a live binding points to, in the fields of WorkerExpectation.targets. */
function liveTarget(b: LiveBinding, worker: string): Record<string, string> {
  const simple = (b.simple ?? {}) as { limit?: unknown; period?: unknown };
  const pick: Record<string, unknown> = {
    d1: { id: b.id ?? b.database_id }, durable_object_namespace: { class_name: b.class_name, script_name: b.script_name === worker ? "" : b.script_name },
    service: { service: b.service, entrypoint: b.entrypoint }, r2_bucket: { bucket_name: b.bucket_name }, kv_namespace: { namespace_id: b.namespace_id },
    ratelimit: { namespace_id: b.namespace_id, limit: simple.limit, period: simple.period }, queue: { queue_name: b.queue_name }, send_email: { destination_address: b.destination_address, allowed_sender_addresses: Array.isArray(b.allowed_sender_addresses) ? [...b.allowed_sender_addresses].sort().join(" ") : "" },
  };
  return fields((pick[b.type] ?? {}) as Record<string, unknown>);
}

/** The differences between what the repository expects and what Cloudflare runs; empty when there are none. */
export function workerFindings(e: WorkerExpectation, live: LiveSettings, schedules: { cron: string }[], documented: ReadonlySet<string> | null = null): Finding[] {
  const out: Finding[] = [];
  const at = (kind: string, s: string) => out.push({ where: e.name, kind, text: `${e.name}: ${s}` });
  if (live.compatibility_date !== e.compatibility_date) at("compatibility", `compatibility date is ${plain(live.compatibility_date ?? "none")}, the config says ${e.compatibility_date}`);
  const flags = [...(live.compatibility_flags ?? [])].sort();
  if (flags.join(",") !== e.compatibility_flags.join(",")) at("compatibility", `compatibility flags are [${flags.map(plain).join(", ")}], the config says [${e.compatibility_flags.join(", ")}]`);
  const have = (live.bindings ?? []).filter((b) => e.secrets !== null || b.type !== "secret_text").map((b) => `${b.type}:${b.name}`).sort();
  for (const b of have) if (!e.bindings.includes(b)) at("binding", `binding ${plain(b)} is live but not in the repository`);
  for (const b of e.bindings) if (!have.includes(b) && !b.startsWith("plain_text:GIT_SHA") && !b.startsWith("plain_text:BUILT_AT")) at("binding", `binding ${b} is in the repository but not live`);
  // The key list's names, when no exact list is given: a secret nobody wrote down is a finding, said without its name.
  const unknown = e.secrets === null && documented ? (live.bindings ?? []).filter((b) => b.type === "secret_text" && !documented.has(b.name)).length : 0;
  if (unknown) at("secret", `${unknown} secret(s) live that the key list (docs/security/key-management.md) does not name`);
  for (const b of live.bindings ?? []) {
    const id = `${b.type}:${b.name}`, want = e.targets[id];
    if (want) {
      const got = liveTarget(b, e.name);
      const other = [...new Set([...Object.keys(want), ...Object.keys(got)])].filter((k) => want[k] !== got[k]).sort();
      if (other.length) at("binding target", `binding ${id} points elsewhere than the config says (${other.join(", ")})`);
    }
    if (b.type !== "plain_text" || (STAMP_VARS as readonly string[]).includes(b.name) || !Object.hasOwn(e.vars, b.name)) continue;
    if (b.text !== e.vars[b.name]) at("variable", `variable ${b.name} differs from the config`);
  }
  const crons = schedules.map((s) => s.cron).sort();
  if (crons.join("|") !== e.crons.join("|")) at("cron", `cron triggers are [${crons.map(plain).join(", ")}], the config says [${e.crons.join(", ")}]`);
  const obs = live.observability;
  if ((obs?.enabled === true) !== e.observability) at("logs", `observability is ${obs?.enabled ? "on" : "off"}, the config says ${e.observability ? "on" : "off"}`);
  if (e.invocationLogs !== null && obs?.enabled && obs.logs?.invocation_logs !== e.invocationLogs) at("logs", `Cloudflare's record of each request is ${obs.logs?.invocation_logs === false ? "off" : "on"}, the config says ${e.invocationLogs ? "on" : "off"}`);
  const sinks = (obs?.logs?.destinations?.length ?? 0) + (obs?.traces?.destinations?.length ?? 0);
  if (sinks) at("logs", `the logs are sent to ${sinks} place(s) outside the account, the config names none`);
  const tails = (live.tail_consumers ?? []).map((t) => str(t?.service)).sort();
  if (tails.join("|") !== e.tails.join("|")) at("logs", `the Workers that read its logs are [${tails.map(plain).join(", ")}], the config says [${e.tails.join(", ")}]`);
  if ((live.logpush === true) !== e.logpush) at("logs", `logpush is ${live.logpush ? "on" : "off"}, the config says ${e.logpush ? "on" : "off"}`);
  const place = placementOf(live.placement ?? {});
  if (place !== e.placement) at("placement", `placement is ${plain(place || "none")}, the config says ${e.placement || "none"}`);
  return out;
}

export const driftOf = (e: WorkerExpectation, live: LiveSettings, schedules: { cron: string }[]): string[] => workerFindings(e, live, schedules).map((f) => f.text);

/** The addresses a Worker answers on, held to the config: workers.dev, preview addresses and custom domains. */
export function addressFindings(e: WorkerExpectation, sub: { enabled?: boolean; previews_enabled?: boolean }, domains: { hostname?: string; service?: string }[]): Finding[] {
  const out: Finding[] = [];
  const at = (s: string) => out.push({ where: e.name, kind: "address", text: `${e.name}: ${s}` });
  if ((sub.enabled === true) !== e.workersDev) at(`its workers.dev address is ${sub.enabled ? "on" : "off"}, the config says ${e.workersDev ? "on" : "off"}`);
  if ((sub.previews_enabled === true) !== e.previewUrls) at(`preview addresses are ${sub.previews_enabled ? "on" : "off"}, the config says ${e.previewUrls ? "on" : "off"}`);
  // Only this Worker's, whatever the query's filter let through.
  const have = domains.filter((d) => d.service === e.name).map((d) => str(d.hostname));
  for (const h of have) if (!e.domains.must.includes(h) && !e.domains.may.includes(h)) at(`the address ${plain(h)} is live but not in the repository`);
  for (const h of e.domains.must) if (!have.includes(h)) at(`the address ${h} is in the repository but not live`);
  return out;
}

interface LiveQueue { queue_name?: string; consumers?: { type?: string; script?: string; script_name?: string; service?: string; dead_letter_queue?: string }[] }

/** Who reads each queue a Worker of ours writes or reads: an extra reader takes the messages (a company's mail) away. */
export function queueFindings(workers: readonly WorkerExpectation[], live: readonly LiveQueue[]): Finding[] {
  const out: Finding[] = [];
  const ours = new Set(workers.flatMap((w) => [...w.queues.map((q) => q.queue), ...w.queues.flatMap((q) => (q.dead ? [q.dead] : [])), ...Object.entries(w.targets).flatMap(([k, t]) => (k.startsWith("queue:") ? [t.queue_name ?? ""] : []))]));
  for (const name of ours) {
    const at = (s: string) => out.push({ where: name, kind: "queue", text: `${name}: ${s}` });
    const q = live.find((x) => x.queue_name === name);
    if (!q) { at("the queue is in the repository but not live"); continue; }
    const want = workers.flatMap((w) => w.queues.filter((c) => c.queue === name).map((c) => ({ script: w.name, dead: c.dead })));
    const have = (q.consumers ?? []).map((c) => ({ script: c.type === "http_pull" ? "(anyone with a pull token)" : str(c.script ?? c.script_name ?? c.service), dead: str(c.dead_letter_queue) }));
    for (const h of have) {
      const w = want.find((x) => x.script === h.script);
      if (!w) at(`it is read by ${h.script.startsWith("(") ? h.script.slice(1, -1) : plain(h.script)}, which the repository does not say`);
      else if (w.dead !== h.dead) at("its failed messages go elsewhere than the config says");
    }
    for (const w of want) if (!have.some((h) => h.script === w.script)) at(`${w.script} does not read it, the config says it does`);
  }
  return out;
}

/** The zone's settings, DNSSEC and Worker routes held to src/ops/cloudSettings.ts. */
export function zoneFindings(z: ZoneExpectation, live: { settings: Record<string, unknown>; dnssec: unknown; routes: { pattern?: string }[] }): Finding[] {
  const out: Finding[] = [];
  const at = (kind: string, s: string) => out.push({ where: z.name, kind, text: `${z.name}: ${s}` });
  for (const [id, ok] of Object.entries(z.settings)) if (!ok.includes(str(live.settings[id]))) at("zone setting", `${id} is ${plain(live.settings[id] ?? "not set")}, the repository says ${ok.join(" or ")}`);
  if (live.dnssec !== z.dnssec) at("zone setting", `DNSSEC is ${plain(live.dnssec ?? "off")}, the repository says ${z.dnssec}`);
  for (const r of live.routes) if (!z.routes.includes(str(r.pattern))) at("route", `the Worker route ${plain(r.pattern)} is live but not in the repository; it goes before the address it covers`);
  return out;
}

interface EdgeRule {
  action?: string; expression?: string; enabled?: boolean;
  ratelimit?: { requests_per_period?: number; period?: number; characteristics?: string[] };
  action_parameters?: { from_value?: { status_code?: number; target_url?: { value?: string; expression?: string } } };
}
interface AccessApp { domain?: string; self_hosted_domains?: string[]; destinations?: { uri?: string }[]; policies?: { decision?: string; include?: Record<string, unknown>[] }[] }
export interface LiveEdge { firewall: EdgeRule[]; limits: EdgeRule[]; redirects: EdgeRule[]; access: AccessApp[] }

/**
 * The firewall, the limits, the redirects and Access in front of the Workers, held to src/ops/cloudSettings.ts (P10-024). No
 * sentence holds a rule's own text: what a firewall looks for is for the owner's screen, not for a log.
 */
export function edgeFindings(zone: string, e: EdgeExpectation, live: LiveEdge): Finding[] {
  const out: Finding[] = [];
  const at = (kind: string, s: string) => out.push({ where: zone, kind, text: `${zone}: ${s}` });
  const on = (l: EdgeRule[]) => l.filter((r) => r.enabled !== false);
  const naming = (l: EdgeRule[], names: readonly string[]) => l.filter((r) => names.every((n) => str(r.expression).toLowerCase().includes(n.toLowerCase())));
  const strange = (kind: string, l: EdgeRule[], known: ReadonlySet<EdgeRule>, what: string) => { const n = l.filter((r) => !known.has(r)).length; if (n) at(kind, `${n} ${what} live that the repository does not say`); };

  const walls = on(live.firewall), knownWalls = new Set<EdgeRule>();
  for (const b of e.blocks) {
    const r = naming(walls, b.names).find((x) => x.action === "block");
    if (!r) { at("firewall", `no rule that is on blocks ${b.what}`); continue; }
    knownWalls.add(r);
    // A list of addresses joined by "or": an "and" or a "not" outside the quoted parts takes requests out of it again.
    if (/\b(and|not|xor)\b|&&|!|\^\^/i.test(str(r.expression).replace(/"(?:\\.|[^"\\])*"/g, '""'))) at("firewall", `the rule that blocks ${b.what} holds only under a condition the repository does not say`);
  }
  strange("firewall", walls, knownWalls, "firewall rule(s)");

  const limits = on(live.limits), knownLimits = new Set<EdgeRule>();
  for (const l of e.limits) {
    const r = naming(limits, l.names)[0];
    if (!r) { at("rate limit", `no limit that is on guards ${l.what}`); continue; }
    knownLimits.add(r);
    const n = Number(r.ratelimit?.requests_per_period), s = Number(r.ratelimit?.period);
    // Looser: more requests, or the same in less time, or not counted by address, or let through at the end.
    if (!(n > 0 && s > 0 && n <= l.requests && n / s <= l.requests / l.seconds) || r.action !== "block" || !(r.ratelimit?.characteristics ?? []).includes("ip.src")) at("rate limit", `the limit on ${l.what} is looser than the repository says`);
  }
  strange("rate limit", limits, knownLimits, "rate limit(s)");

  const redirects = on(live.redirects), knownRedirects = new Set<EdgeRule>();
  for (const d of e.redirects) {
    const r = naming(redirects, d.names)[0], to = r?.action_parameters?.from_value, target = str(to?.target_url?.value ?? to?.target_url?.expression);
    if (!r) { at("redirect", `the redirect ${d.what} is not live`); continue; }
    knownRedirects.add(r);
    // The address itself, then its end, a path or the end of the quoted part: never a longer name that starts the same.
    const there = new RegExp(`${d.to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[/"$])`).test(target);
    if (!there || to?.status_code !== d.status) at("redirect", `the redirect ${d.what} goes elsewhere than the repository says`);
  }
  strange("redirect", redirects, knownRedirects, "redirect(s)");

  const bare = (d: string) => d.replace(/^https?:\/\//, "").replace(/\/?\*?$/, "");
  for (const a of e.access) {
    const apps = live.access.filter((x) => [x.domain, ...(x.self_hosted_domains ?? []), ...(x.destinations ?? []).map((y) => y.uri)].some((d) => bare(str(d)) === a));
    if (!apps.length) { at("access", `nothing asks who you are in front of ${a}`); continue; }
    const policies = apps.flatMap((x) => x.policies ?? []);
    if (policies.some((p) => p.decision === "bypass" || p.decision === "non_identity" || (p.decision === "allow" && (p.include ?? []).some((i) => "everyone" in i)))) at("access", `Access lets people through to ${a} without a name`);
  }
  return out;
}

/** A bucket that holds companies' files: no public address of any kind, and a rule that nothing in it can be deleted early. */
export function bucketFindings(name: string, live: { managed: { enabled?: boolean }; custom: { domains?: { enabled?: boolean }[] }; lock: { rules?: { enabled?: boolean }[] } }): Finding[] {
  const out: Finding[] = [];
  const at = (s: string) => out.push({ where: name, kind: "storage", text: `${name}: ${s}` });
  if (live.managed.enabled !== false) at("its public r2.dev address is on");
  if ((live.custom.domains ?? []).some((d) => d.enabled !== false)) at("it is served to the public on an address of its own");
  if (!(live.lock.rules ?? []).some((r) => r.enabled !== false)) at("no lock rule keeps its files from being deleted");
  return out;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
const API = "https://api.cloudflare.com/client/v4";
const ACCOUNT = /^[0-9a-f]{32}$/;

/** GET of Cloudflare's API with the read token: the result, or an error that names the call and never the token or account. */
export function reader(o: { token: string; account: string; fetch?: FetchLike }): (path: string) => Promise<unknown> {
  if (!ACCOUNT.test(o.account)) throw new Error("CLOUDFLARE_ACCOUNT_ID is not an account id");
  const f = o.fetch ?? ((u, i) => fetch(u, i));
  return async (path) => {
    // A redirect would carry the token to another host: refused, never followed.
    const res = await f(`${API}${path}`, { headers: { authorization: `Bearer ${o.token}`, accept: "application/json" }, redirect: "error" });
    const j = (await res.json().catch(() => null)) as { success?: boolean; result?: unknown; errors?: { code?: number }[]; result_info?: { total_pages?: number } } | null;
    if (!res.ok || !j?.success) throw new Error(`${path.replace(o.account, "<account>")} answered ${res.status}${j?.errors?.[0]?.code ? ` (code ${Number(j.errors[0].code)})` : ""}`);
    // Half a list is not a comparison: what is on a page not read would pass unseen.
    if ((j.result_info?.total_pages ?? 1) > 1) throw new Error(`${path.replace(o.account, "<account>")} answered more than one page`);
    return j.result;
  };
}

export interface WatchedWorker { name: string; /** What the repository says of it, given the commit the live one is stamped with (null: none). */ expect(stamp: string | null): WorkerExpectation | string }

/**
 * Reads each Worker, the queues and the zone and returns every difference. What cannot be read is in `unread`, never a
 * pass. `expect` gets the commit stamped into the live Worker, so a change that is merged and not yet deployed is no drift;
 * it answers a sentence when that commit is not one it may run.
 */
export async function cloudFindings(o: { token: string; account: string; workers: readonly WatchedWorker[]; zone?: ZoneExpectation; documented?: ReadonlySet<string> | null; fetch?: FetchLike }): Promise<{ findings: Finding[]; unread: string[] }> {
  const get = reader(o);
  const findings: Finding[] = [], unread: string[] = [], expected: WorkerExpectation[] = [];
  const read = async <T>(path: string): Promise<T | null> => { try { return (await get(path)) as T; } catch (e) { unread.push((e as Error).message); return null; } };
  for (const w of o.workers) {
    const base = `/accounts/${o.account}/workers/scripts/${encodeURIComponent(w.name)}`;
    const settings = await read<LiveSettings>(`${base}/settings`);
    if (!settings) continue;
    const stamp = (settings.bindings ?? []).find((b) => b.type === "plain_text" && b.name === "GIT_SHA")?.text;
    const e = w.expect(typeof stamp === "string" && /^[0-9a-f]{7,40}$/.test(stamp) ? stamp : null);
    if (typeof e === "string") { findings.push({ where: w.name, kind: "version", text: `${w.name}: ${e}` }); continue; }
    expected.push(e);
    const sched = await read<{ schedules?: { cron: string }[] }>(`${base}/schedules`);
    if (sched) findings.push(...workerFindings(e, settings, sched.schedules ?? [], o.documented ?? null));
    const sub = await read<{ enabled?: boolean; previews_enabled?: boolean }>(`${base}/subdomain`);
    const domains = await read<{ hostname?: string; service?: string }[]>(`/accounts/${o.account}/workers/domains?service=${encodeURIComponent(w.name)}`);
    if (sub && domains) findings.push(...addressFindings(e, sub, domains));
  }
  if (expected.some((e) => e.queues.length || Object.keys(e.targets).some((k) => k.startsWith("queue:")))) {
    const queues = await read<LiveQueue[]>(`/accounts/${o.account}/queues?per_page=100`);
    if (queues) findings.push(...queueFindings(expected, queues));
  }
  if (o.zone) {
    const z = o.zone, settings: Record<string, unknown> = {};
    let whole = true;
    for (const id of Object.keys(z.settings)) { const s = await read<{ value?: unknown }>(`/zones/${z.id}/settings/${id}`); if (s) settings[id] = s.value; else whole = false; }
    const dnssec = await read<{ status?: unknown }>(`/zones/${z.id}/dnssec`);
    const routes = await read<{ pattern?: string }[]>(`/zones/${z.id}/workers/routes`);
    if (whole && dnssec && routes) findings.push(...zoneFindings(z, { settings, dnssec: dnssec.status, routes }));
    const phase = (p: string) => read<{ rules?: EdgeRule[] }>(`/zones/${z.id}/rulesets/phases/${p}/entrypoint`);
    const firewall = await phase("http_request_firewall_custom"), limits = await phase("http_ratelimit"), redirects = await phase("http_request_dynamic_redirect");
    const access = await read<AccessApp[]>(`/accounts/${o.account}/access/apps?per_page=100`);
    if (firewall && limits && redirects && access) findings.push(...edgeFindings(z.name, z.edge, { firewall: firewall.rules ?? [], limits: limits.rules ?? [], redirects: redirects.rules ?? [], access }));
  }
  for (const bucket of new Set(expected.flatMap((e) => Object.entries(e.targets).flatMap(([k, t]) => (k.startsWith("r2_bucket:") && t.bucket_name ? [t.bucket_name] : []))))) {
    const base = `/accounts/${o.account}/r2/buckets/${encodeURIComponent(bucket)}`;
    const managed = await read<{ enabled?: boolean }>(`${base}/domains/managed`), custom = await read<{ domains?: { enabled?: boolean }[] }>(`${base}/domains/custom`), lock = await read<{ rules?: { enabled?: boolean }[] }>(`${base}/lock`);
    if (managed && custom && lock) findings.push(...bucketFindings(bucket, { managed, custom, lock }));
  }
  return { findings, unread };
}

/** For a log that anyone can read: how many differences each Worker has and of what kind, never which. */
export function briefly(findings: readonly Finding[]): string[] {
  return [...new Set(findings.map((f) => f.where))].map((w) => {
    const own = findings.filter((f) => f.where === w);
    return `${w}: ${own.length} difference(s) (${[...new Set(own.map((f) => f.kind))].sort().join(", ")})`;
  });
}

/**
 * P10-020: the script Cloudflare serves for a Worker, held to the bundle the deploy built and attested. Reads
 * GET /accounts/{account}/workers/scripts/{name}/content/v2 (the uploaded modules: one body, or multipart with one part
 * per module) and compares each module's SHA-384 with the bundle's worker/ file of the same name (bundleFiles,
 * src/codeTransparency/build.ts). A module live that the bundle does not have, one with other bytes, and one of the
 * bundle's that is not live are each named. Read only; the token as in checkCloudDrift.
 */
export async function deployedScriptDrift(o: { token: string; account: string; name: string; entry: string; bundle: readonly { path: string; sha384: string }[]; fetch?: FetchLike }): Promise<string[]> {
  if (!/^[0-9a-f]{32}$/.test(o.account)) throw new Error("CLOUDFLARE_ACCOUNT_ID is not an account id");
  const f = o.fetch ?? ((u, i) => fetch(u, i));
  const res = await f(`${API}/accounts/${o.account}/workers/scripts/${encodeURIComponent(o.name)}/content/v2`, { headers: { authorization: `Bearer ${o.token}` }, redirect: "error" });
  if (!res.ok) throw new Error(`the live script of ${o.name} could not be read (${res.status})`);
  const { createHash } = await import("node:crypto");
  const sha384 = (b: Uint8Array) => createHash("sha384").update(b).digest("base64");
  const live = new Map<string, string>(), module = (name: string) => name.replace(/^\.\//, "");
  if ((res.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await res.formData();
    for (const [name, v] of form.entries()) live.set(module(name), sha384(typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(await v.arrayBuffer())));
  } else live.set(o.entry, sha384(new Uint8Array(await res.arrayBuffer())));
  const built = new Map(o.bundle.filter((b) => b.path.startsWith("worker/")).map((b) => [b.path.slice("worker/".length), b.sha384]));
  const out: string[] = [];
  for (const [name, h] of live) {
    const want = built.get(name);
    if (want === undefined) out.push(`${o.name}: module ${plain(name)} is live but not in the built bundle`);
    else if (want !== h) out.push(`${o.name}: module ${name} live is not the built and attested one`);
  }
  for (const name of built.keys()) if (!live.has(name) && /\.(m?js|wasm)$/.test(name)) out.push(`${o.name}: module ${name} of the built bundle is not live`);
  return out;
}
