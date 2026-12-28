// Approval page integrity (outside audit, finding 1.5: "the relay serves the approval page; a compromised relay could
// serve a different script and mislead the human. Make approval UI integrity independently verifiable").
//
// The phone's pages (approve, enrol, policy) are one document each: their script and stylesheet inline, under a CSP
// that runs only that exact script and applies only that exact stylesheet (script-src and style-src are their SHA-256
// hashes; no 'self', no 'unsafe-inline'). So the bytes of the served HTML are the whole of what runs, and their SHA-256
// is fixed at build time. `npm run approval-page-record` publishes that hash (and the CSP) in
// docs/evidence/approval-page.json; test/approval-page-integrity.test.ts fails when the code and the record differ; and
// `npm run verify-approval-page -- <url>` fetches the live page and compares it with the record, from any machine,
// without trusting the relay. Purser Cloud's console, where an owner or CFO approves in the browser, is recorded the
// same way, as is its approval screen (/approve/<proposal>, cloud/src/approveView.ts): their per-response nonces and what
// the deployment sets in the config tag (SET_BY_DEPLOYMENT below) set to placeholders before hashing, as test/cloud-console.test.ts reads them.
//
// Each page also shows a short build id (the first 48 bits of the hash of its template, script and stylesheet), so a
// person can see which build is in front of them. A lying relay can print any id: the id says which build is claimed;
// the check from outside says which build is served.

import { createHash } from "node:crypto";

/** Where the build id goes in a phone page's template. */
export const BUILD_PLACEHOLDER = "__PURSER_PAGE_BUILD__";
/** The committed record. */
export const RECORD_PATH = "docs/evidence/approval-page.json";
/** What a nonce becomes before hashing. */
export const NONCE_PLACEHOLDER = "NONCE";

const STYLESHEET_TAG = '<link rel="stylesheet" href="/assets/approve.css">';
const SCRIPT_TAG = '<script type="module" src="/assets/approve.js"></script>';

export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const sha256B64 = (s: string) => createHash("sha256").update(s, "utf8").digest("base64");

/** The CSP of a phone page whose one script and one stylesheet are inline: each allowed by its hash only. */
export function phoneCsp(script: string, style: string): string {
  return [
    "default-src 'none'", `script-src 'sha256-${sha256B64(script)}'`, `style-src 'sha256-${sha256B64(style)}'`,
    "connect-src 'self'", "font-src 'self'", "img-src 'self'",
    // The installed app (src/pwa/): its manifest and its service worker, both from this origin only.
    "manifest-src 'self'", "worker-src 'self'",
    "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    // Trusted Types (P11-007): the script's first statement is the default policy (src/ui/trustedTypes.ts), which lets
    // only "/sw.js" through as a script URL (the installed app's service worker) and no HTML or script string at all.
    "require-trusted-types-for 'script'", "trusted-types default",
  ].join("; ");
}

/** The build id a page shows: 12 hex of the hash of its template, script and stylesheet, in groups of four. */
export function buildId(template: string, script: string, style: string): string {
  return sha256Hex(`${template}\u0000${script}\u0000${style}`).slice(0, 12).toUpperCase().match(/.{4}/g)!.join("-");
}

/**
 * A phone page as the relay serves it: the template with its stylesheet and script inline, its build id filled in, and
 * the CSP that runs exactly that script. Refuses a template without the two tags or the placeholder, and a script or
 * stylesheet that would end its element early.
 */
export function inlinePhonePage(template: string, script: string, style: string): { page: string; csp: string; build: string } {
  if (!template.includes(STYLESHEET_TAG) || !template.includes(SCRIPT_TAG)) throw new Error("a phone page links /assets/approve.css and /assets/approve.js once each");
  if (!template.includes(BUILD_PLACEHOLDER)) throw new Error(`a phone page shows its build id (${BUILD_PLACEHOLDER})`);
  if (/<\/script/i.test(script) || /<!--/.test(script)) throw new Error("the phone script would end its inline element early");
  if (/<\/style/i.test(style)) throw new Error("the stylesheet would end its inline element early");
  const build = buildId(template, script, style);
  const page = template.replace(STYLESHEET_TAG, () => `<style>${style}</style>`).replace(SCRIPT_TAG, () => `<script type="module">${script}</script>`).split(BUILD_PLACEHOLDER).join(build);
  return { page, csp: phoneCsp(script, style), build };
}

/** One recorded page: where it is served, what kind of page it is, the hash of its HTML as normalised, and its CSP. */
export interface RecordedPage { name: string; path: string; served_by: "relay" | "cloud"; sha256: string; csp: string; build?: string }
export interface PageRecord { what: string; pages: RecordedPage[] }

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unescAttr = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");

/** The config tag of each of Purser Cloud's pages a person approves on, by the page's name in the record. */
const CLOUD_TAGS: Readonly<Record<string, string>> = { "cloud-console": "purser-cloud", "cloud-approve": "purser-approve" };

/** The sign-in providers the console can offer (cloud/src/oidc.ts IDPS; the test holds the two equal). */
export const KNOWN_IDPS: readonly string[] = ["google", "microsoft", "github", "apple"];

const isFlag = (v: unknown): boolean => typeof v === "boolean";
const isHost = (v: unknown): v is string => typeof v === "string" && /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(v);
const hostOf = (origin: unknown): string | null => { try { const u = new URL(String(origin)); return u.origin === origin ? u.hostname : null; } catch { return null; } };
/**
 * What a deployment sets in the config tag: not part of the published build, so not compared. Each has one shape, said
 * here in words; a value of another shape fails the page, and a right one is printed for a person to read.
 */
const SET_BY_DEPLOYMENT: Readonly<Record<string, { shape: string; fits: (v: unknown, cfg: Record<string, unknown>) => boolean }>> = {
  origin: { shape: "an address such as https://app.example.com", fits: (v) => hostOf(v) !== null },
  rpId: { shape: "the page's own host or a parent domain of it", fits: (v, cfg) => { const host = hostOf(cfg.origin); return isHost(v) && host !== null && (host === v || (v.includes(".") && host.endsWith(`.${v}`))); } },
  mailDomain: { shape: "a domain, or empty", fits: (v) => v === "" || isHost(v) },
  trial: { shape: "true or false", fits: isFlag },
  idps: { shape: `a list of ${KNOWN_IDPS.join(", ")}`, fits: (v) => Array.isArray(v) && new Set(v).size === v.length && v.every((x) => KNOWN_IDPS.includes(x as string)) },
  guest: { shape: "true or false", fits: isFlag },
  tells: { shape: '{"email": true or false, "push": true or false}', fits: (v) => typeof v === "object" && v !== null && Object.keys(v).sort().join() === "email,push" && Object.values(v).every(isFlag) },
  version: { shape: "the commit it was built from, or dev", fits: (v) => typeof v === "string" && /^(?:dev|[0-9a-f]{7,40})$/.test(v) },
};
/** What the code puts in the tag: compared, as every other byte of the page is. */
const SET_BY_CODE: readonly string[] = ["engine", "t0Close", "pilot", "privacyNotice", "privacyUrl", "privacyUrlNl", "terms", "site", "worker"];

/**
 * The console page, or the approval screen, and its CSP with the parts that differ per response or per deployment set to
 * placeholders: the nonces (base64 characters only), and what SET_BY_DEPLOYMENT names in the config tag (the origin must
 * agree with the address it was fetched from: `origin` when given), which come back as `deployment`. Throws, naming every
 * problem, when the tag is missing, is not written exactly as the Worker writes it (a browser and this check would read
 * it differently), names another origin, or holds a key it does not know or a value of the wrong shape.
 */
export function normaliseConsole(html: string, csp: string, origin?: string): { html: string; csp: string; deployment: [string, unknown][] } {
  const nonces = new Set([...html.matchAll(/ nonce="([^"]+)"/g), ...csp.matchAll(/'nonce-([^']+)'/g)].map((m) => m[1]!));
  const problems: string[] = [];
  let out = html;
  let outCsp = csp;
  for (const n of nonces) {
    if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(n)) { problems.push("a nonce holds more than base64 characters"); continue; }
    out = out.split(` nonce="${n}"`).join(` nonce="${NONCE_PLACEHOLDER}"`);
    outCsp = outCsp.split(`'nonce-${n}'`).join(`'nonce-${NONCE_PLACEHOLDER}'`);
  }
  const tag = /<meta name="(purser-cloud|purser-approve)" content="([^"]*)">/.exec(out);
  if (!tag) throw new Error("not Purser Cloud's console or its approval screen: no config tag");
  let read: unknown = null;
  try { read = JSON.parse(unescAttr(tag[2]!)); } catch { /* said below */ }
  if (typeof read !== "object" || read === null || Array.isArray(read) || escAttr(JSON.stringify(read)) !== tag[2]) throw new Error([...problems, "its config tag is not written as Purser Cloud writes it, so a browser could read it differently"].join("; "));
  const cfg = read as Record<string, unknown>;
  const deployment: [string, unknown][] = [];
  const fixed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(cfg)) {
    const known = Object.hasOwn(SET_BY_DEPLOYMENT, k) ? SET_BY_DEPLOYMENT[k]! : null;
    if (!known) { if (!SET_BY_CODE.includes(k)) problems.push(`its config tag holds a key this check does not know: ${JSON.stringify(k.replace(/[^\w.-]/g, "?").slice(0, 40))}`); fixed[k] = v; continue; }
    if (known.fits(v, cfg)) deployment.push([k, v]); else problems.push(`${k} is not ${known.shape}`);
    fixed[k] = `(${k})`;
  }
  if (origin !== undefined && cfg.origin !== origin && hostOf(cfg.origin) !== null) problems.push(`the page's config names ${String(cfg.origin)}, not ${origin}, the address it was fetched from`);
  if (problems.length > 0) throw new Error(problems.join("; "));
  out = out.replace(tag[0], () => `<meta name="${tag[1]!}" content="${escAttr(JSON.stringify(fixed))}">`);
  return { html: out, csp: outCsp, deployment };
}

/** The build id a phone page shows, or null. */
export function shownBuild(html: string): string | null {
  return /data-build="([0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4})"/.exec(html)?.[1] ?? null;
}

export interface PageCheck { ok: boolean; page: string | null; problems: string[]; sha256: string; build: string | null; /** What the deployment set in a cloud page's config tag: checked for shape, not compared. */ deployment?: [string, unknown][] }

/**
 * Checks a page as fetched from `url` against the record: which recorded page it is (by path), that its HTML (normalised
 * for the cloud's pages) hashes to the recorded hash, and that its CSP is the recorded one. Never trusts what the page says
 * about itself: the build id it shows is reported, and must agree, but the hash decides.
 */
export function checkServedPage(record: PageRecord, url: string, html: string, csp: string | null): PageCheck {
  const u = new URL(url);
  // The relay and the cloud each have an /approve/*: a page with the cloud's config tag is held against the cloud's
  // record, any other against the relay's. The tag only says which hash it must have.
  const here = record.pages.filter((p) => (p.path.endsWith("/*") ? u.pathname.startsWith(p.path.slice(0, -1)) : u.pathname === p.path));
  const want = here.find((p) => CLOUD_TAGS[p.name] && html.includes(`<meta name="${CLOUD_TAGS[p.name]!}" `)) ?? here[0];
  const problems: string[] = [];
  if (!want) return { ok: false, page: null, problems: [`no recorded approval page is served at ${u.pathname}`], sha256: sha256Hex(html), build: null };
  let body = html, policy = csp ?? "", deployment: [string, unknown][] | undefined;
  if (want.served_by === "cloud") {
    try { ({ html: body, csp: policy, deployment } = normaliseConsole(html, csp ?? "", u.origin)); } catch (e) { problems.push((e as Error).message); }
  }
  const sha256 = sha256Hex(body);
  if (sha256 !== want.sha256) problems.push(`the served ${want.name} page hashes to ${sha256}, not the recorded ${want.sha256}: its HTML or script differs from the published build`);
  if (!csp) problems.push("the page came with no Content-Security-Policy header");
  else if (policy !== want.csp) problems.push(`its Content-Security-Policy is not the recorded one: ${csp}`);
  const build = shownBuild(html);
  if (want.build && build !== want.build) problems.push(`it shows build ${build ?? "none"}, not ${want.build}`);
  return { ok: problems.length === 0, page: want.name, problems, sha256, build, ...(deployment ? { deployment } : {}) };
}

/**
 * Fetches each address and checks it against the record (npm run verify-approval-page). A site address with no path
 * checks the relay's three phone pages, or Purser Cloud's console and its approval screen when the console answers at /.
 */
export async function verifyApprovalPages(urls: string[], record: PageRecord, fetchImpl: typeof fetch = fetch): Promise<{ ok: boolean; lines: string[] }> {
  const lines: string[] = [];
  let ok = true;
  const get = async (url: string) => {
    const res = await fetchImpl(url, { redirect: "manual", headers: { "cache-control": "no-cache" } });
    return { status: res.status, html: await res.text(), csp: res.headers.get("content-security-policy") };
  };
  for (const raw of urls) {
    const base = new URL(raw);
    let targets = [base.href];
    if (base.pathname === "/") targets = (/<meta name="purser-cloud"/.test((await get(base.href)).html) ? ["/", "/approve/P-0001"] : ["/approve/P-0001", "/enrol", "/policy"]).map((p) => new URL(p, base).href);
    for (const url of targets) {
      const r = await get(url);
      if (r.status !== 200) { ok = false; lines.push(`FAIL  ${url}  answered ${r.status}`); continue; }
      const c = checkServedPage(record, url, r.html, r.csp);
      if (!c.ok) ok = false;
      lines.push(c.ok ? `ok    ${url}  ${c.page} page, sha256 ${c.sha256}${c.build ? `, build ${c.build}` : ""}: as published` : `FAIL  ${url}  ${c.problems.join("; ")}`);
      if (c.deployment) lines.push("      set by this deployment, not compared:", ...c.deployment.map(([k, v]) => `        ${k}: ${JSON.stringify(v)}`));
    }
  }
  return { ok, lines };
}
