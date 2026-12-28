// Which layers of Purser Security are on (ops/go-live/README.md): read-only, from committed configuration and public
// endpoints only. It never needs, reads or prints a secret: the only environment variable it reads is
// PURSER_NOTARY_GENESIS, which is not a secret (docs/security/key-management.md: the SHA-256 of the first notary policy).
//
//   npm run go-live:status                  configuration, then the public endpoints (GitHub's release API, each site's
//                                           /.well-known/purser-code-manifest.json, each notary's /healthz)
//   npm run go-live:status -- --offline     configuration only; nothing leaves the machine
//   npm run go-live:status -- --json        the same as JSON
//   npm run go-live:status -- --domain <domain> [--host <name>]... [--no-mail | --dkim-selector <s>]
//                                           also the domain's public DNS and HTTPS (src/domainCheck/checks.ts: DNSSEC,
//                                           CAA for Let's Encrypt only, MTA-STS, TLS-RPT, DMARC p=reject, SPF -all,
//                                           DKIM, null MX, HSTS preload, security.txt) and, on the domain and every
//                                           --host (the Workers' routes), HSTS, Content-Security-Policy and
//                                           Permissions-Policy as the Workers send them on workers.dev
//   --domain-fixture <file>                 the domain's answers from a recorded file (test/fixtures/domain/), no network
//
// Each layer is on, off or staged (built and partly set up: what is left is named), or wrong (an endpoint answers with
// a key other than the one pinned; exit 1). The owners' mail not known to be on is exit 1 too, unless --offline. Every value read from a file or an endpoint is parsed with zod first and
// treated as data.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { z } from "zod";
import { APPLIANCE_PUB_FILE } from "./owner-keys.js";
import { sshPqFindings } from "./sshPq.js";
import * as appliance from "../../scripts/appliance-pq-sign.js";
import { TARGETS } from "../../scripts/deploy.js";
import * as release from "../../scripts/pq-release-sign.js";
import { codeTransparencyMode } from "../../src/codeTransparency/gate.js";
import { checkDomain, fixtureNet, hstsDirectives, liveNet, normaliseDomain, type Net } from "../../src/domainCheck/checks.js";
import { CODE_MANIFEST_PATH } from "../../src/codeTransparency/manifest.js";
import { CODE_PUB_FILE } from "../../src/codeTransparency/sign.js";
import { CLOUD_COMPANY_DEFAULTS, TRY_DEMO_DEFAULTS } from "../../src/policy/companyDefaults.js";
import { COOLING_HOURS_KEY, SECOND_CHANNEL_KEY, SECURE_TIME_REQUIRED } from "../../src/policy/paymentControlsRule.js";

export const PUBLIC_VALUES_FILE = "ops/go-live/public-values.json";

export type State = "on" | "off" | "staged" | "wrong" | "n/a";
/** Purser Cloud's own health answer, which needs no key. */
const CLOUD_HEALTH = "https://app.purseragent.com/v1/health";
const CloudMail = z.object({ mail: z.object({ ok: z.boolean() }) });

export interface Layer { id: string; name: string; state: State; detail: string }

/** The only configuration read from the environment: not a secret. */
export interface StatusEnv { PURSER_NOTARY_GENESIS?: string | undefined }
export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
/** The domain to check: its name, the Workers' hostnames on it, whether it sends mail, and how the network is reached. */
export interface DomainTarget { name: string; hosts: string[]; noMail: boolean; dkimSelectors: string[]; net: Net | null; now?: Date }
export interface StatusOptions { root: string; offline: boolean; env: StatusEnv; fetch?: Fetch; timeoutMs?: number; domain?: DomainTarget }

const keyId = z.string().regex(/^[0-9a-f]{16}$/);
const httpsUrl = z.string().url().refine((u) => u.startsWith("https://"), "an https:// URL");
const PublicValues = z.object({
  schema: z.literal("purser.go-live-public-values/v1"),
  note: z.string().optional(),
  repo: z.string().regex(/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/),
  notaries: z.object({
    N1: z.object({ url: httpsUrl.nullable(), key_id: keyId.nullable() }).strict(),
    N2: z.object({ url: httpsUrl.nullable(), key_id: keyId.nullable() }).strict(),
    N3: z.object({ key_id: keyId.nullable() }).strict(),
  }).strict(),
}).strict();
export type PublicValues = z.infer<typeof PublicValues>;

const Health = z.object({ ok: z.literal(true), key_id: keyId }).passthrough();
const LatestRelease = z.object({ tag_name: z.string().max(200), assets: z.array(z.object({ name: z.string().max(300) }).passthrough()) }).passthrough();

export function readPublicValues(root: string): PublicValues {
  return PublicValues.parse(JSON.parse(readFileSync(join(root, PUBLIC_VALUES_FILE), "utf8")));
}

/** The components the appliance's build stops without: the `want <path>` lines of appliance/scripts/check-components.sh. */
export function applianceComponents(root: string): string[] {
  const f = join(root, "appliance/scripts/check-components.sh");
  if (!existsSync(f)) return [];
  const text = readFileSync(f, "utf8");
  // The script names some paths through its own variables (E=appliance/mkosi.extra since purser-os-ui): expand them.
  const vars = new Map([...text.matchAll(/^([A-Za-z_][A-Za-z0-9_]*)=([^\s"$]+)$/gm)].map((m) => [m[1]!, m[2]!] as const));
  const expand = (p: string) => p.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (all, name: string) => vars.get(name) ?? all);
  return [...text.matchAll(/^want ([^\s"]+)/gm)].map((m) => expand(m[1]!));
}

async function get(o: StatusOptions, url: string): Promise<{ status: number; body: unknown } | null> {
  if (o.offline || !o.fetch) return null;
  try {
    const res = await o.fetch(url, { headers: { accept: "application/json", "user-agent": "purser-go-live-status" }, signal: AbortSignal.timeout(o.timeoutMs ?? 8000) });
    let body: unknown = null;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  } catch { return null; }
}

function releaseLayer(root: string): { layer: Layer; fpr: string | null } {
  const file = join(root, release.PUBLIC_KEY_PATH);
  if (!existsSync(file)) return { fpr: null, layer: { id: "release-signing", name: "Release signature (SLH-DSA-SHA2-192s)", state: "off", detail: `no ${release.PUBLIC_KEY_PATH} committed (step 1)` } };
  try {
    const fpr = release.fingerprint(release.parsePublicKey(readFileSync(file, "utf8")));
    return { fpr, layer: { id: "release-signing", name: "Release signature (SLH-DSA-SHA2-192s)", state: "on", detail: `public key committed, key-sha256 ${fpr.slice(0, 16)}…; the release job signs when PQ_RELEASE_SIGNING_KEY is set in the environment "release"` } };
  } catch (e) {
    return { fpr: null, layer: { id: "release-signing", name: "Release signature (SLH-DSA-SHA2-192s)", state: "wrong", detail: `${release.PUBLIC_KEY_PATH} does not parse: ${(e as Error).message}` } };
  }
}

/** Every layer, in the order of ops/go-live/README.md. Never throws for a missing file or an endpoint that is down. */
export async function goLiveStatus(o: StatusOptions): Promise<Layer[]> {
  const root = resolve(o.root);
  const layers: Layer[] = [];
  const values = (() => { try { return readPublicValues(root); } catch { return null; } })();

  // 1a. The release signature.
  const rel = releaseLayer(root);
  if (rel.layer.state === "on" && values) {
    const r = await get(o, `https://api.github.com/repos/${values.repo}/releases/latest`);
    const parsed = r && r.status === 200 ? LatestRelease.safeParse(r.body) : null;
    if (parsed?.success) {
      const signed = parsed.data.assets.some((a) => a.name === release.SIGNATURE_NAME);
      if (!signed) { rel.layer.state = "staged"; rel.layer.detail += `; the latest release (${parsed.data.tag_name}) carries no ${release.SIGNATURE_NAME} yet: tag the next release`; }
      else rel.layer.detail += `; the latest release (${parsed.data.tag_name}) carries ${release.SIGNATURE_NAME}`;
    } else if (!o.offline) rel.layer.detail += "; GitHub's release API did not answer: the latest release was not checked";
  }
  layers.push(rel.layer);

  // 1b. Code transparency: the mode is the committed public key (src/codeTransparency/gate.ts), nothing else.
  const mode = codeTransparencyMode(existsSync(join(root, CODE_PUB_FILE)));
  const ct: Layer = { id: "code-transparency", name: "Code transparency and the deploy gate", state: mode === "enforced" ? "on" : "staged", detail: mode === "enforced" ? `enforced: ${CODE_PUB_FILE} is committed; a deploy without a signed, logged manifest is refused` : `staged: no ${CODE_PUB_FILE} committed (step 1); every deploy warns CODE TRANSPARENCY IS STAGED` };
  if (mode === "enforced" && !o.offline) {
    const served: string[] = [], missing: string[] = [];
    for (const t of TARGETS) {
      const r = await get(o, `${t.url}${CODE_MANIFEST_PATH}`);
      (r?.status === 200 ? served : missing).push(t.name);
    }
    if (missing.length) { ct.state = "staged"; ct.detail += `; no manifest served yet by ${missing.join(", ")}: deploy once, then npm run code-transparency -- check-live`; }
    else ct.detail += `; served by ${served.join(", ")} (verify them: npm run code-transparency -- check-live)`;
  }
  layers.push(ct);

  // 2-5. The notaries, from the public values the owner committed.
  for (const name of ["N1", "N2"] as const) {
    const n = values?.notaries[name];
    const label = `Notary ${name} (${name === "N1" ? "Windows VPS" : "the appliance on the ThinkPad"})`;
    if (!n?.url || !n.key_id) { layers.push({ id: `notary-${name}`, name: label, state: "off", detail: `no url and key_id for ${name} in ${PUBLIC_VALUES_FILE}` }); continue; }
    if (o.offline) { layers.push({ id: `notary-${name}`, name: label, state: "staged", detail: `pinned key_id ${n.key_id} at ${n.url}; not checked (--offline)` }); continue; }
    const r = await get(o, `${n.url.replace(/\/$/, "")}/healthz`);
    const h = r && r.status === 200 ? Health.safeParse(r.body) : null;
    if (!h?.success) layers.push({ id: `notary-${name}`, name: label, state: "off", detail: `${n.url}/healthz did not answer ok${name === "N2" ? " (expected while the ThinkPad is off or in Windows)" : ""}` });
    else if (h.data.key_id !== n.key_id) layers.push({ id: `notary-${name}`, name: label, state: "wrong", detail: `${n.url} answers with key_id ${h.data.key_id}, not the pinned ${n.key_id}: a notary with a new key pair is not the pinned one` });
    else layers.push({ id: `notary-${name}`, name: label, state: "on", detail: `${n.url} answers with the pinned key_id ${n.key_id}` });
  }
  const n3 = values?.notaries.N3.key_id;
  layers.push({ id: "notary-N3", name: "Notary N3 (offline recovery)", state: n3 ? "on" : "off", detail: n3 ? `key made and pinned (key_id ${n3}); offline by design, brought online only in a recovery ceremony` : `no key_id for N3 in ${PUBLIC_VALUES_FILE}` });

  // 6. The genesis pin (the runner's environment; in Purser Cloud a Worker secret that is not wired yet).
  const g = (o.env.PURSER_NOTARY_GENESIS ?? "").trim();
  const pins = g ? g.split(",").map((s) => s.trim()) : [];
  if (!pins.length) layers.push({ id: "notary-genesis", name: "Notary policy genesis pin", state: "off", detail: "PURSER_NOTARY_GENESIS is not set in this environment (the runner's); without it no notary policy is adopted" });
  else if (pins.every((p) => /^[0-9a-f]{64}$/.test(p))) layers.push({ id: "notary-genesis", name: "Notary policy genesis pin", state: "on", detail: `PURSER_NOTARY_GENESIS pins ${pins.map((p) => `${p.slice(0, 12)}…`).join(", ")} (here, on the runner; Purser Cloud does not read it yet); npm run notary -- show says whether the policy stands` });
  else layers.push({ id: "notary-genesis", name: "Notary policy genesis pin", state: "wrong", detail: "PURSER_NOTARY_GENESIS is set but is not comma-separated SHA-256 hex: no policy chain can reach it" });

  // 7. The appliance: its release key, its components, its package lock; Secure Boot is checked on the device only.
  const appPub = join(root, APPLIANCE_PUB_FILE);
  let appKey: string | null = null;
  try { if (existsSync(appPub)) appKey = appliance.fingerprint(appliance.parsePublicKey(readFileSync(appPub, "utf8"))); } catch { appKey = null; }
  const missing = applianceComponents(root).filter((p) => !existsSync(join(root, p)));
  const lock = existsSync(join(root, "appliance/pins/packages.lock"));
  const left = [...(appKey ? [] : [`${APPLIANCE_PUB_FILE} (KEYS.md, part 2)`]), ...missing.map((m) => `${m} (appliance/CONTRACT.md)`), ...(lock ? [] : ["appliance/pins/packages.lock (the first build's --write-lock)"])];
  layers.push({ id: "appliance-image", name: "Appliance image (mkosi, signed /usr, signed UKI)", state: left.length === 0 ? "on" : appKey ? "staged" : "off", detail: left.length ? `missing: ${left.join("; ")}` : `release key committed (key-sha256 ${appKey!.slice(0, 16)}…), every component present, packages locked` });
  layers.push({ id: "secure-boot", name: "Appliance Secure Boot keys (owner's PK, KEK, db)", state: appKey ? "staged" : "off", detail: appKey ? "made in the key ceremony; whether they are enrolled is only visible on the device: bootctl status (Secure Boot: enabled (user)) and purser-boot-check" : "the key ceremony has not run (appliance/KEYS.md, parts 1 to 3)" });

  // 7b. Admin SSH, post-quantum key exchange only (ops/go-live/ssh/, node-linux/ssh/, the appliance's remote-admin profile).
  const ssh = sshPqFindings(root);
  const absent = ssh.configs.filter((c) => c.problems.includes("missing"));
  const bad = ssh.configs.filter((c) => !c.ok && !c.problems.includes("missing"));
  layers.push({
    id: "ssh-pq", name: "Admin SSH: post-quantum key exchange only",
    // A committed configuration that offers a classical exchange is a regression: wrong (exit 1).
    state: bad.length || (!absent.length && !ssh.applianceOffByDefault) ? "wrong" : absent.length ? "off" : "staged",
    detail: bad.length ? bad.map((c) => `${c.file}: ${c.problems.join("; ")}`).join(" | ")
      : absent.length ? `not committed: ${absent.map((c) => c.file).join(", ")}`
      : !ssh.applianceOffByDefault ? "the appliance image no longer disables sshd by default"
      : `${ssh.configs.length} committed configurations offer only mlkem768x25519-sha256 and sntrup761x25519-sha512, keys only; the appliance keeps sshd off by default. What each machine runs is checked there: on N1 sshd -V (Win32-OpenSSH 10.0.0.0p2-Preview or later) and sshd -T | findstr kexalgorithms; on the ThinkPad node-linux/check.sh`,
  });

  // 8. The payment controls: a CFO policy per company; here the defaults Purser Cloud and /try start a company with.
  const controls: [string, string, (v: string | undefined) => boolean][] = [
    ["payee-cooling", COOLING_HOURS_KEY, (v) => v !== undefined && v !== "" && v !== "0"],
    ["second-channel", SECOND_CHANNEL_KEY, (v) => v !== undefined && v !== ""],
    ["secure-time", SECURE_TIME_REQUIRED, (v) => v === "on"],
  ];
  for (const [id, key, isOn] of controls) {
    const where = [["Purser Cloud", CLOUD_COMPANY_DEFAULTS.values[key]], ["/try", TRY_DEMO_DEFAULTS.values[key]]] as const;
    const on = where.filter(([, v]) => isOn(v)).map(([w]) => w);
    layers.push({ id, name: `Payment control ${key}`, state: on.length ? "on" : "off", detail: on.length ? `on by default in ${on.join(" and ")}` : "off by default in Purser Cloud and /try; each company's CFO turns it on (a tightening, no Face ID needed); see ops/go-live/README.md, step 8" });
  }
  layers.push(await ownerMailLayer(o));
  if (o.domain) layers.push(...(await domainLayers(o.domain)));
  return layers;
}

/** Whether Purser Cloud can mail a company's owners. Before a firm gets a key this must be on: else no owner is mailed about a new passkey, a recovery or the pilot's end. */
async function ownerMailLayer(o: StatusOptions): Promise<Layer> {
  const at = { id: "owner-mail", name: "Mail to a company's owners" };
  const r = await get(o, CLOUD_HEALTH), said = r?.status === 200 ? CloudMail.safeParse(r.body) : null;
  if (!said?.success) return { ...at, state: "staged", detail: `not checked: ${o.offline ? "--offline" : `${CLOUD_HEALTH} did not say whether mail is set`}` };
  return said.data.mail.ok ? { ...at, state: "on", detail: "the live cloud has a mail provider" }
    : { ...at, state: "off", detail: "the live cloud has no mail provider: each notice to an owner says no e-mail was sent; deploy purser-cloud with its send_email binding ALERT_EMAIL (cloud/wrangler.jsonc), or set RESEND_API_KEY and ALERT_EMAIL_FROM" };
}

/** What makes the check fail (exit 1): a wrong key anywhere, or the owners' mail not known to be on. */
export const notReady = (layers: Layer[]): Layer[] => layers.filter((l) => l.state === "wrong" || (l.id === "owner-mail" && l.state !== "on"));

/** The security headers each Worker sends today on workers.dev, which a route on the domain must carry over. */
export async function headerProblems(net: Net, host: string): Promise<string[]> {
  let a;
  try { a = await net.get(`https://${host}/`); } catch (e) { return [`https://${host}/ could not be fetched: ${(e as Error).message.slice(0, 120)}`]; }
  const h = a.headers;
  const p: string[] = [];
  const csp = h["content-security-policy"] ?? "";
  if (!csp) p.push("no Content-Security-Policy");
  else if (!/frame-ancestors\s+'none'|frame-ancestors\s+'self'/.test(csp)) p.push("the Content-Security-Policy sets no frame-ancestors");
  const pp = h["permissions-policy"] ?? "";
  if (!pp) p.push("no Permissions-Policy");
  else for (const f of ["camera=()", "microphone=()", "geolocation=()"]) if (!pp.includes(f)) p.push(`Permissions-Policy without ${f}`);
  const hsts = hstsDirectives(h["strict-transport-security"] ?? "");
  if (hsts.maxAge === null || hsts.maxAge < 31536000 || !hsts.includeSubDomains) p.push("Strict-Transport-Security below max-age=31536000; includeSubDomains");
  return p;
}

async function domainLayers(d: DomainTarget): Promise<Layer[]> {
  const name = normaliseDomain(d.name);
  if (!d.net) return [{ id: "domain", name: `Domain ${name}`, state: "staged", detail: "not checked (--offline): run without --offline, or with --domain-fixture" }];
  const report = await checkDomain(name, d.net, { cas: ["letsencrypt.org"], noMail: d.noMail, dkimSelectors: d.dkimSelectors, ...(d.now ? { now: d.now } : {}) }, "status");
  const map = { pass: "on", warn: "on", fail: "off", skip: "n/a" } as const;
  const out: Layer[] = report.results.map((r) => ({ id: `domain-${r.id}`, name: `Domain ${r.id} (${r.rfc})`, state: map[r.status], detail: r.detail.join("; ") }));
  for (const host of [...new Set([name, ...d.hosts.map((h) => normaliseDomain(h))])]) {
    const p = await headerProblems(d.net, host);
    out.push({ id: `domain-headers-${host}`, name: `Headers on ${host} (CSP, Permissions-Policy, HSTS)`, state: p.length ? "off" : "on", detail: p.length ? p.join("; ") : "Content-Security-Policy with frame-ancestors, Permissions-Policy, HSTS a year with includeSubDomains" });
  }
  return out;
}

export function render(layers: Layer[]): string {
  const w = Math.max(...layers.map((l) => l.name.length));
  return layers.map((l) => `${l.state.toUpperCase().padEnd(7)} ${l.name.padEnd(w)}  ${l.detail}`).join("\n");
}

/** The command line's options; refuses anything it does not know. */
export function parseStatusArgs(argv: string[]): { offline: boolean; json: boolean; root: string | null; domain: string | null; hosts: string[]; noMail: boolean; dkim: string[]; fixture: string | null } {
  const o = { offline: false, json: false, root: null as string | null, domain: null as string | null, hosts: [] as string[], noMail: false, dkim: [] as string[], fixture: null as string | null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const value = () => { const v = argv[++i]; if (!v || v.startsWith("--")) throw new Error(`${a} needs a value`); return v; };
    if (a === "--offline") o.offline = true;
    else if (a === "--json") o.json = true;
    else if (a === "--no-mail") o.noMail = true;
    else if (a === "--root") o.root = value();
    else if (a === "--domain") o.domain = value();
    else if (a === "--host") o.hosts.push(value());
    else if (a === "--dkim-selector") o.dkim.push(value());
    else if (a === "--domain-fixture") o.fixture = value();
    else throw new Error(`unknown argument ${a}`);
  }
  if ((o.hosts.length || o.noMail || o.dkim.length || o.fixture) && !o.domain) throw new Error("--host, --no-mail, --dkim-selector and --domain-fixture go with --domain");
  return o;
}

if (process.argv[1]?.endsWith("status.ts")) {
  try {
    const a = parseStatusArgs(process.argv.slice(2));
    const root = a.root ? resolve(a.root) : resolve(import.meta.dirname, "../..");
    const net = a.fixture ? fixtureNet(JSON.parse(readFileSync(resolve(a.fixture), "utf8"))) : a.offline ? null : liveNet();
    const layers = await goLiveStatus({
      root, offline: a.offline, env: { PURSER_NOTARY_GENESIS: process.env.PURSER_NOTARY_GENESIS }, fetch: globalThis.fetch as Fetch,
      ...(a.domain ? { domain: { name: a.domain, hosts: a.hosts, noMail: a.noMail, dkimSelectors: a.dkim, net } } : {}),
    });
    process.stdout.write(`${a.json ? JSON.stringify(layers, null, 2) : render(layers)}\n`);
    if (notReady(layers).some((l) => !(a.offline && l.id === "owner-mail"))) process.exitCode = 1;
  } catch (e) {
    process.stderr.write(`go-live:status: ${(e as Error).message} (usage: npm run go-live:status -- [--offline] [--json] [--domain <domain> [--host <name>]... [--no-mail | --dkim-selector <s>] [--domain-fixture <file>]])\n`);
    process.exitCode = 2;
  }
}
