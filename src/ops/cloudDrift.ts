// Configuration drift of the live Workers against the repository (P10-005). config-integrity (scripts/config-
// integrity.ts) holds the files to their hashes; this holds what Cloudflare actually runs to those files: a binding,
// a plain variable, a compatibility date or flag, observability or a cron trigger changed in the dashboard (or by a
// stolen token) and not in the repository is drift, named, and the check exits 1.
//
// Read only, with CLOUDFLARE_API_TOKEN (Workers Scripts: Read) and CLOUDFLARE_ACCOUNT_ID, sent to api.cloudflare.com
// only and never printed:
//   GET /accounts/{account}/workers/scripts/{name}/settings    bindings, compatibility date and flags, observability
//   GET /accounts/{account}/workers/scripts/{name}/schedules   the cron triggers
// Secrets are compared by name only (a secret's value is never returned), and only when an expected list is given
// (--secrets): then a secret the live Worker holds that the list does not name is drift too. The deploy's own stamp
// (GIT_SHA, BUILT_AT) is expected.

export interface WorkerExpectation {
  name: string;
  compatibility_date: string;
  compatibility_flags: string[];
  /** "<type>:<name>", sorted: the bindings the config declares (secrets added from the expected list). */
  bindings: string[];
  /** Plain variables and their values (non-secret by construction: the config holds them). */
  vars: Record<string, string>;
  crons: string[];
  observability: boolean;
  /** The secret names expected live; null: secrets are not compared (they are listed by no file in the repository). */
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

/** What a wrangler config says the live Worker must be. `secrets`: the secret names the Worker is expected to hold. */
export function expectationOf(config: Record<string, unknown>, secrets: readonly string[] | null = null): WorkerExpectation {
  const c = config as {
    name?: string; compatibility_date?: string; compatibility_flags?: string[]; vars?: Record<string, unknown>;
    d1_databases?: { binding: string }[]; durable_objects?: { bindings?: { name: string }[] }; services?: { binding: string }[];
    r2_buckets?: { binding: string }[]; kv_namespaces?: { binding: string }[]; ratelimits?: { name: string }[];
    assets?: { binding?: string }; ai?: { binding: string }; triggers?: { crons?: string[] }; observability?: { enabled?: boolean };
  };
  if (!c.name || !c.compatibility_date) throw new Error("the config names no Worker or compatibility date");
  const vars = Object.fromEntries(Object.entries(c.vars ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  const bindings = [
    ...(c.d1_databases ?? []).map((b) => `d1:${b.binding}`),
    ...(c.durable_objects?.bindings ?? []).map((b) => `durable_object_namespace:${b.name}`),
    ...(c.services ?? []).map((b) => `service:${b.binding}`),
    ...(c.r2_buckets ?? []).map((b) => `r2_bucket:${b.binding}`),
    ...(c.kv_namespaces ?? []).map((b) => `kv_namespace:${b.binding}`),
    ...(c.ratelimits ?? []).map((b) => `ratelimit:${b.name}`),
    ...(c.assets?.binding ? [`assets:${c.assets.binding}`] : []),
    ...(c.ai ? [`ai:${c.ai.binding}`] : []),
    ...Object.entries(c.vars ?? {}).map(([k, v]) => `${typeof v === "string" ? "plain_text" : "json"}:${k}`),
    ...STAMP_VARS.map((k) => `plain_text:${k}`),
    ...(secrets ?? []).map((s) => `secret_text:${s}`),
  ].sort();
  return { name: c.name, compatibility_date: c.compatibility_date, compatibility_flags: [...(c.compatibility_flags ?? [])].sort(), bindings, vars, crons: [...(c.triggers?.crons ?? [])].sort(), observability: c.observability?.enabled === true, secrets: secrets ? [...secrets].sort() : null };
}

interface LiveSettings { bindings?: { type: string; name: string; text?: unknown; json?: unknown }[]; compatibility_date?: string; compatibility_flags?: string[]; observability?: { enabled?: boolean } | null }

/** The differences between what the repository expects and what Cloudflare runs; empty when there are none. */
export function driftOf(e: WorkerExpectation, live: LiveSettings, schedules: { cron: string }[]): string[] {
  const out: string[] = [];
  const at = (s: string) => out.push(`${e.name}: ${s}`);
  if (live.compatibility_date !== e.compatibility_date) at(`compatibility date is ${live.compatibility_date ?? "none"}, the config says ${e.compatibility_date}`);
  const flags = [...(live.compatibility_flags ?? [])].sort();
  if (flags.join(",") !== e.compatibility_flags.join(",")) at(`compatibility flags are [${flags.join(", ")}], the config says [${e.compatibility_flags.join(", ")}]`);
  const have = (live.bindings ?? []).filter((b) => e.secrets !== null || b.type !== "secret_text").map((b) => `${b.type}:${b.name}`).sort();
  for (const b of have) if (!e.bindings.includes(b)) at(`binding ${b} is live but not in the repository`);
  for (const b of e.bindings) if (!have.includes(b) && !b.startsWith("plain_text:GIT_SHA") && !b.startsWith("plain_text:BUILT_AT")) at(`binding ${b} is in the repository but not live`);
  for (const b of live.bindings ?? []) {
    if (b.type !== "plain_text" || (STAMP_VARS as readonly string[]).includes(b.name) || !(b.name in e.vars)) continue;
    if (b.text !== e.vars[b.name]) at(`variable ${b.name} differs from the config`);
  }
  const crons = schedules.map((s) => s.cron).sort();
  if (crons.join("|") !== e.crons.join("|")) at(`cron triggers are [${crons.join(", ")}], the config says [${e.crons.join(", ")}]`);
  if ((live.observability?.enabled === true) !== e.observability) at(`observability is ${live.observability?.enabled ? "on" : "off"}, the config says ${e.observability ? "on" : "off"}`);
  return out;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;
const API = "https://api.cloudflare.com/client/v4";

/** Reads each Worker's live settings and schedules and returns the drift. Throws on a refused or unreadable answer. */
export async function checkCloudDrift(o: { token: string; account: string; workers: readonly WorkerExpectation[]; fetch?: FetchLike }): Promise<string[]> {
  if (!/^[0-9a-f]{32}$/.test(o.account)) throw new Error("CLOUDFLARE_ACCOUNT_ID is not an account id");
  const f = o.fetch ?? ((u, i) => fetch(u, i));
  const get = async (path: string): Promise<unknown> => {
    const res = await f(`${API}${path}`, { headers: { authorization: `Bearer ${o.token}`, accept: "application/json" } });
    const j = (await res.json().catch(() => null)) as { success?: boolean; result?: unknown; errors?: { code?: number }[] } | null;
    if (!res.ok || !j?.success) throw new Error(`${path.replace(o.account, "<account>")} answered ${res.status}${j?.errors?.[0]?.code ? ` (code ${j.errors[0].code})` : ""}`);
    return j.result;
  };
  const out: string[] = [];
  for (const w of o.workers) {
    const base = `/accounts/${o.account}/workers/scripts/${encodeURIComponent(w.name)}`;
    const settings = (await get(`${base}/settings`)) as LiveSettings;
    const sched = ((await get(`${base}/schedules`)) as { schedules?: { cron: string }[] } | null)?.schedules ?? [];
    out.push(...driftOf(w, settings, sched));
  }
  return out;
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
  const res = await f(`${API}/accounts/${o.account}/workers/scripts/${encodeURIComponent(o.name)}/content/v2`, { headers: { authorization: `Bearer ${o.token}` } });
  if (!res.ok) throw new Error(`the live script of ${o.name} could not be read (${res.status})`);
  const { createHash } = await import("node:crypto");
  const sha384 = (b: Uint8Array) => createHash("sha384").update(b).digest("base64");
  const live = new Map<string, string>();
  if ((res.headers.get("content-type") ?? "").startsWith("multipart/form-data")) {
    const form = await res.formData();
    for (const [name, v] of form.entries()) live.set(name, sha384(typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(await v.arrayBuffer())));
  } else live.set(o.entry, sha384(new Uint8Array(await res.arrayBuffer())));
  const built = new Map(o.bundle.filter((b) => b.path.startsWith("worker/")).map((b) => [b.path.slice("worker/".length), b.sha384]));
  const out: string[] = [];
  for (const [name, h] of live) {
    const want = built.get(name);
    if (want === undefined) out.push(`${o.name}: module ${name} is live but not in the built bundle`);
    else if (want !== h) out.push(`${o.name}: module ${name} live is not the built and attested one`);
  }
  for (const name of built.keys()) if (!live.has(name) && /\.(m?js|wasm)$/.test(name)) out.push(`${o.name}: module ${name} of the built bundle is not live`);
  return out;
}
