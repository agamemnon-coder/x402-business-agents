// npm run domain-check -- <domain>: whether a domain Purser runs on is set up as docs/security/domain.md says, read from
// public DNS over HTTPS (RFC 8484's JSON form, as Cloudflare's and Google's resolvers serve it) and from the domain's
// own HTTPS answers. Nothing here writes or changes anything. Every answer from the network is data: it is parsed with
// zod or a fixed pattern, and a check that cannot read an answer fails, never passes.
//
// The checks, each with the standard it rests on (opened 4 Dec 2026, rfc-editor.org and hstspreload.org):
//   dnssec      RFC 4033-4035: a DS record at the parent and a validating resolver's AD bit on the domain's answer.
//   caa         RFC 8659 (obsoletes RFC 6844): issue (4.2) only for the chosen CA, issuewild (4.3) no wider, and an
//               iodef (4.4) to the security address.
//   mta-sts     RFC 8461 3.1 (_mta-sts TXT: v=STSv1; id=...) and 3.2 (https://mta-sts.<domain>/.well-known/mta-sts.txt:
//               version STSv1, mode enforce, mx, max_age at most 31557600).
//   tls-rpt     RFC 8460 3: exactly one _smtp._tls TXT record, v=TLSRPTv1; rua= a mailto: or https: URI.
//   dmarc       RFC 7489 6.3: _dmarc TXT v=DMARC1 with p=reject (and sp=reject if sp is given).
//   spf         RFC 7208 4.5 and 5.1: exactly one v=spf1 record, ending in -all.
//   dkim        RFC 6376 3.6.1 (and RFC 8463 for ed25519): each named selector publishes a key (p= not empty).
//   null-mx     RFC 7505 3: a domain that takes no mail says so with one MX "0 .".
//   hsts        RFC 6797 and hstspreload.org's submission requirements: max-age at least 31536000, includeSubDomains,
//               preload, and plain http redirecting to https on the same host.
//   security-txt RFC 9116 (./securityTxt.ts).

import { z } from "zod";
import { checkSecurityTxt } from "./securityTxt.js";

export type RRType = "A" | "AAAA" | "TXT" | "MX" | "CAA" | "DS" | "SOA" | "NS" | "CNAME";
export const TYPE_CODE: Record<RRType, number> = { A: 1, NS: 2, CNAME: 5, AAAA: 28, TXT: 16, MX: 15, CAA: 257, DS: 43, SOA: 6 };

const DohAnswer = z.object({ name: z.string().max(300), type: z.number().int(), data: z.string().max(8192) }).loose();
export const DohResponse = z.object({ Status: z.number().int(), AD: z.boolean().optional(), Answer: z.array(DohAnswer).max(200).optional() }).loose();
export type DohResponse = z.infer<typeof DohResponse>;

export interface HttpAnswer { status: number; headers: Record<string, string>; body: string; location?: string | null }

/** How the checks reach the network: public DNS over HTTPS and plain HTTPS GETs, redirects not followed. */
export interface Net {
  doh(name: string, type: RRType): Promise<unknown>;
  get(url: string): Promise<HttpAnswer>;
}

export type Status = "pass" | "warn" | "fail" | "skip";
export interface CheckResult { id: string; status: Status; rfc: string; detail: string[] }

export interface DomainOptions {
  /** The CA domains CAA may name in issue/issuewild (RFC 8659 4.2), e.g. letsencrypt.org. */
  cas: string[];
  /** Where CAA's iodef should report (mailto:...), by default security@<domain>. */
  iodef?: string;
  /** DKIM selectors to look up (RFC 6376 3.6.2.1). */
  dkimSelectors?: string[];
  /** The domain sends and takes no mail: null MX and SPF "-all" expected; MTA-STS, TLS-RPT and DKIM skipped. */
  noMail?: boolean;
  now?: Date;
}

export interface DomainReport {
  schema: "purser.domain-check/v1";
  domain: string;
  checked_at: string;
  resolver: string;
  results: CheckResult[];
  verdict: "pass" | "warn" | "fail";
}

/** A TXT record's text: its quoted character-strings joined (RFC 1035 3.3.14; long SPF and DKIM keys are split). */
export function txtText(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  return parts.length ? parts.join("") : data;
}

/** Tag-value pairs (k=v; k=v) as DMARC, MTA-STS, TLS-RPT and DKIM records write them. */
export function tags(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of text.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim().toLowerCase();
    if (k && !m.has(k)) m.set(k, part.slice(i + 1).trim());
  }
  return m;
}

/** A CAA record as DoH JSON gives it: `0 issue "letsencrypt.org"`. */
export function parseCaa(data: string): { flags: number; tag: string; value: string } | null {
  const m = /^(\d{1,3})\s+([A-Za-z0-9]+)\s+"?(.*?)"?$/.exec(data.trim());
  return m ? { flags: Number(m[1]), tag: m[2]!.toLowerCase(), value: m[3]! } : null;
}

const domainOk = (d: string) => /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);
export function normaliseDomain(input: string): string {
  const d = input.trim().toLowerCase().replace(/\.$/, "");
  if (!domainOk(d)) throw new Error(`not a domain name: ${JSON.stringify(input.slice(0, 80))}`);
  return d;
}

class Lookup {
  constructor(private readonly net: Net) {}
  async rr(name: string, type: RRType): Promise<{ ad: boolean; data: string[]; status: number }> {
    const parsed = DohResponse.safeParse(await this.net.doh(name, type));
    if (!parsed.success) throw new Error(`the resolver's answer for ${name} ${type} is not DNS JSON`);
    const want = TYPE_CODE[type];
    return { ad: parsed.data.AD === true, status: parsed.data.Status, data: (parsed.data.Answer ?? []).filter((a) => a.type === want).map((a) => a.data) };
  }
  async txt(name: string): Promise<string[]> {
    return (await this.rr(name, "TXT")).data.map(txtText);
  }
}

const result = (id: string, rfc: string, status: Status, detail: string[]): CheckResult => ({ id, rfc, status, detail });
const worst = (fails: string[], warns: string[]): Status => (fails.length ? "fail" : warns.length ? "warn" : "pass");

async function dnssec(l: Lookup, d: string): Promise<CheckResult> {
  const rfc = "RFC 4033, RFC 4034, RFC 4035";
  const ds = await l.rr(d, "DS");
  const soa = await l.rr(d, "SOA");
  const fails: string[] = [];
  if (!ds.data.length) fails.push("no DS record at the parent zone: DNSSEC is not enabled (or not delegated)");
  if (!soa.ad) fails.push("the validating resolver did not set AD on the domain's answer: the answer is not DNSSEC-validated");
  return result("dnssec", rfc, worst(fails, []), fails.length ? fails : [`DS present (${ds.data.length}), answers validated (AD)`]);
}

async function caa(l: Lookup, d: string, o: DomainOptions): Promise<CheckResult> {
  const rfc = "RFC 8659 4.2-4.4";
  const recs = (await l.rr(d, "CAA")).data.map(parseCaa);
  const fails: string[] = [], warns: string[] = [], ok: string[] = [];
  if (!recs.length) return result("caa", rfc, "fail", ["no CAA record at the domain: any CA may issue for it (RFC 8659 tree climbing stops at the first name with CAA; this checks the domain itself)"]);
  if (recs.some((r) => r === null)) fails.push("a CAA record that cannot be read");
  const good = recs.filter((r): r is NonNullable<typeof r> => r !== null);
  const caOf = (v: string) => v.split(";")[0]!.trim().toLowerCase();
  const allowed = new Set(o.cas.map((c) => c.toLowerCase()));
  const issue = good.filter((r) => r.tag === "issue"), wild = good.filter((r) => r.tag === "issuewild");
  if (!issue.length) fails.push("no issue property: name the chosen CA (or \";\" for none)");
  for (const r of [...issue, ...wild]) {
    const ca = caOf(r.value);
    if (ca === "") ok.push(`${r.tag} ";": no CA may issue`);
    else if (!allowed.has(ca)) fails.push(`${r.tag} names ${ca}, which is not the chosen CA (${[...allowed].join(", ") || "none given"})`);
    else ok.push(`${r.tag} ${ca}`);
  }
  if (!wild.length) warns.push("no issuewild: wildcard certificates follow issue; add issuewild \";\" unless a wildcard is needed");
  const iodef = good.filter((r) => r.tag === "iodef").map((r) => r.value);
  const want = o.iodef ?? `mailto:security@${d}`;
  if (!iodef.length) warns.push(`no iodef: a CA that refuses a request has nowhere to report it (expected ${want})`);
  else if (!iodef.includes(want)) warns.push(`iodef is ${iodef.join(", ")}, not ${want}`);
  for (const r of good) if (r.flags & 128 && !["issue", "issuewild", "iodef"].includes(r.tag)) warns.push(`critical flag on unknown tag ${r.tag}: a CA that does not know it must refuse to issue`);
  return result("caa", rfc, worst(fails, warns), [...fails, ...warns, ...(fails.length ? [] : ok)]);
}

async function mtaSts(l: Lookup, net: Net, d: string): Promise<CheckResult> {
  const rfc = "RFC 8461 3.1-3.3";
  const recs = (await l.txt(`_mta-sts.${d}`)).filter((t) => t.startsWith("v=STSv1"));
  const fails: string[] = [], warns: string[] = [];
  if (recs.length !== 1) fails.push(`${recs.length} _mta-sts TXT records starting v=STSv1 (exactly one expected)`);
  const id = recs[0] ? tags(recs[0]).get("id") ?? "" : "";
  if (recs[0] && !/^[A-Za-z0-9]{1,32}$/.test(id)) fails.push("the _mta-sts record's id is not 1 to 32 letters or digits");
  const url = `https://mta-sts.${d}/.well-known/mta-sts.txt`;
  let policy: HttpAnswer | null = null;
  try { policy = await net.get(url); } catch (e) { fails.push(`${url} could not be fetched: ${(e as Error).message.slice(0, 120)}`); }
  if (policy) {
    if (policy.status !== 200) fails.push(`${url} answered ${policy.status} (200 expected; redirects are not followed, 3.3)`);
    else {
      const kv = new Map<string, string[]>();
      for (const line of policy.body.split(/\r?\n/)) {
        const m = /^([a-z_]+):\s*(.*)$/.exec(line.trim());
        if (m) kv.set(m[1]!, [...(kv.get(m[1]!) ?? []), m[2]!.trim()]);
      }
      if (kv.get("version")?.[0] !== "STSv1") fails.push("the policy's version is not STSv1");
      const mode = kv.get("mode")?.[0];
      if (mode === "testing") warns.push("mode testing: senders still deliver on failure; enforce once the TLS-RPT reports are clean");
      else if (mode !== "enforce") fails.push(`mode ${mode ?? "missing"}: enforce expected`);
      if (mode !== "none" && !(kv.get("mx")?.length)) fails.push("no mx line");
      const age = Number(kv.get("max_age")?.[0]);
      if (!Number.isInteger(age) || age < 0 || age > 31557600) fails.push("max_age missing or outside 0..31557600");
      else if (age < 604800) warns.push(`max_age ${age}: weeks or more is the usual value`);
      if (!/^text\/plain/i.test(policy.headers["content-type"] ?? "")) warns.push("the policy is not served as text/plain");
    }
  }
  return result("mta-sts", rfc, worst(fails, warns), [...fails, ...warns].length ? [...fails, ...warns] : [`policy ${url} in enforce mode, id ${id}`]);
}

async function tlsRpt(l: Lookup, d: string): Promise<CheckResult> {
  const rfc = "RFC 8460 3";
  const recs = (await l.txt(`_smtp._tls.${d}`)).filter((t) => t.startsWith("v=TLSRPTv1;") || t === "v=TLSRPTv1");
  if (recs.length !== 1) return result("tls-rpt", rfc, "fail", [`${recs.length} _smtp._tls records starting v=TLSRPTv1 (exactly one expected, else senders treat the domain as without TLS-RPT)`]);
  const rua = (tags(recs[0]!).get("rua") ?? "").split(",").map((u) => u.trim()).filter(Boolean);
  if (!rua.length) return result("tls-rpt", rfc, "fail", ["no rua= in the TLS-RPT record"]);
  const bad = rua.filter((u) => !/^(mailto:|https:\/\/)/i.test(u));
  return result("tls-rpt", rfc, bad.length ? "fail" : "pass", bad.length ? [`rua ${bad.join(", ")} is not mailto: or https:`] : [`reports to ${rua.join(", ")}`]);
}

async function dmarc(l: Lookup, d: string): Promise<CheckResult> {
  const rfc = "RFC 7489 6.3";
  const recs = (await l.txt(`_dmarc.${d}`)).filter((t) => /^v=DMARC1\s*(;|$)/.test(t));
  if (recs.length !== 1) return result("dmarc", rfc, "fail", [`${recs.length} _dmarc records starting v=DMARC1 (exactly one expected)`]);
  const t = tags(recs[0]!);
  const fails: string[] = [], warns: string[] = [];
  if (t.get("p") !== "reject") fails.push(`p=${t.get("p") ?? "missing"}: p=reject expected`);
  if (t.has("sp") && t.get("sp") !== "reject") fails.push(`sp=${t.get("sp")}: subdomains weaker than reject`);
  if (t.has("pct") && t.get("pct") !== "100") fails.push(`pct=${t.get("pct")}: the policy applies to part of the mail only`);
  if (!t.has("rua")) warns.push("no rua=: no aggregate reports reach you");
  return result("dmarc", rfc, worst(fails, warns), [...fails, ...warns].length ? [...fails, ...warns] : ["p=reject"]);
}

async function spf(l: Lookup, d: string, o: DomainOptions): Promise<CheckResult> {
  const rfc = "RFC 7208 4.5, 5.1";
  const recs = (await l.txt(d)).filter((t) => /^v=spf1(\s|$)/i.test(t));
  if (recs.length !== 1) return result("spf", rfc, "fail", [`${recs.length} SPF records (exactly one expected; two is a permerror, 4.5)`]);
  const r = recs[0]!.trim();
  if (o.noMail && r.toLowerCase() !== "v=spf1 -all") return result("spf", rfc, "fail", [`"${r}": a domain that sends no mail publishes exactly "v=spf1 -all"`]);
  if (/[+?]all\b|\sall\b/i.test(r)) return result("spf", rfc, "fail", [`"${r}": ends without -all, so anyone may send as the domain`]);
  if (/~all\b/i.test(r)) return result("spf", rfc, "warn", [`"${r}": ~all (softfail); -all once DMARC reports are clean`]);
  return result("spf", rfc, /-all\b/i.test(r) ? "pass" : "fail", [`"${r}"`]);
}

async function dkim(l: Lookup, d: string, o: DomainOptions): Promise<CheckResult> {
  const rfc = "RFC 6376 3.6.1, RFC 8463";
  const sels = o.dkimSelectors ?? [];
  if (!sels.length) return result("dkim", rfc, "warn", ["no --dkim-selector given: DKIM keys cannot be listed from DNS; name the mail provider's selectors"]);
  const fails: string[] = [], ok: string[] = [];
  for (const s of sels) {
    const recs = await l.txt(`${s}._domainkey.${d}`);
    const k = recs.map(tags).find((t) => t.has("p"));
    if (!k) fails.push(`selector ${s}: no DKIM key record`);
    else if (!k.get("p")) fails.push(`selector ${s}: p= is empty (the key is revoked)`);
    else if (k.has("k") && !["rsa", "ed25519"].includes(k.get("k")!)) fails.push(`selector ${s}: key type ${k.get("k")}`);
    else ok.push(`selector ${s}: ${k.get("k") ?? "rsa"} key published`);
  }
  return result("dkim", rfc, worst(fails, []), [...fails, ...ok]);
}

async function nullMx(l: Lookup, d: string): Promise<CheckResult> {
  const rfc = "RFC 7505 3";
  const mx = (await l.rr(d, "MX")).data.map((m) => m.trim());
  if (mx.length === 1 && /^0\s+\.$/.test(mx[0]!)) return result("null-mx", rfc, "pass", ["MX 0 . : the domain takes no mail"]);
  return result("null-mx", rfc, "fail", [mx.length ? `MX ${mx.join(", ")}: a domain that takes no mail publishes exactly one MX "0 ."` : "no MX: publish \"0 .\" so senders fail at once instead of trying the A record"]);
}

/** Strict-Transport-Security directives (RFC 6797 6.1). */
export function hstsDirectives(header: string): { maxAge: number | null; includeSubDomains: boolean; preload: boolean } {
  const parts = header.split(";").map((p) => p.trim().toLowerCase());
  const age = parts.map((p) => /^max-age\s*=\s*"?(\d+)"?$/.exec(p)?.[1]).find(Boolean);
  return { maxAge: age === undefined ? null : Number(age), includeSubDomains: parts.includes("includesubdomains"), preload: parts.includes("preload") };
}

async function hsts(net: Net, d: string): Promise<CheckResult> {
  const rfc = "RFC 6797 6.1; hstspreload.org submission requirements";
  const fails: string[] = [];
  let https: HttpAnswer | null = null, http: HttpAnswer | null = null;
  try { https = await net.get(`https://${d}/`); } catch (e) { fails.push(`https://${d}/ could not be fetched: ${(e as Error).message.slice(0, 120)}`); }
  try { http = await net.get(`http://${d}/`); } catch { /* nothing on port 80 is allowed */ }
  if (https) {
    const h = https.headers["strict-transport-security"];
    if (!h) fails.push("no Strict-Transport-Security header on https");
    else {
      const s = hstsDirectives(h);
      if (s.maxAge === null || s.maxAge < 31536000) fails.push(`max-age ${s.maxAge ?? "missing"}: at least 31536000 for preload`);
      if (!s.includeSubDomains) fails.push("no includeSubDomains");
      if (!s.preload) fails.push("no preload directive");
    }
  }
  if (http && !(http.status >= 300 && http.status < 400 && (http.location ?? "").startsWith(`https://${d}`))) fails.push(`http://${d}/ answered ${http.status} without redirecting to https on the same host`);
  return result("hsts", rfc, worst(fails, []), fails.length ? fails : ["preload-ready: max-age at least a year, includeSubDomains, preload, http redirects to https (also check every subdomain serves https before submitting)"]);
}

async function securityTxt(net: Net, d: string, now: Date): Promise<CheckResult> {
  const rfc = "RFC 9116";
  const url = `https://${d}/.well-known/security.txt`;
  let a: HttpAnswer;
  try { a = await net.get(url); } catch (e) { return result("security-txt", rfc, "fail", [`${url} could not be fetched: ${(e as Error).message.slice(0, 120)}`]); }
  if (a.status !== 200) return result("security-txt", rfc, "fail", [`${url} answered ${a.status}`]);
  const r = checkSecurityTxt(a.body, { url, contentType: a.headers["content-type"] ?? "", now });
  const fails = r.findings.filter((f) => f.level === "fail").map((f) => `${f.detail} (${f.rfc})`);
  const warns = r.findings.filter((f) => f.level === "warn").map((f) => `${f.detail} (${f.rfc})`);
  return result("security-txt", rfc, worst(fails, warns), [...fails, ...warns].length ? [...fails, ...warns] : [`Contact ${r.fields.contact!.join(", ")}; expires ${r.expires}; signed (the signature itself is not verified here)`]);
}

/** Runs every check on one domain. A check that throws is a failure that says why; the others still run. */
export async function checkDomain(input: string, net: Net, o: DomainOptions, resolver = "fixture"): Promise<DomainReport> {
  const d = normaliseDomain(input);
  const now = o.now ?? new Date();
  const l = new Lookup(net);
  const skip = (id: string, rfc: string, why: string): Promise<CheckResult> => Promise.resolve(result(id, rfc, "skip", [why]));
  const runs: [string, string, () => Promise<CheckResult>][] = [
    ["dnssec", "RFC 4033-4035", () => dnssec(l, d)],
    ["caa", "RFC 8659", () => caa(l, d, o)],
    ["mta-sts", "RFC 8461", () => (o.noMail ? skip("mta-sts", "RFC 8461", "the domain takes no mail (null MX)") : mtaSts(l, net, d))],
    ["tls-rpt", "RFC 8460", () => (o.noMail ? skip("tls-rpt", "RFC 8460", "the domain takes no mail (null MX)") : tlsRpt(l, d))],
    ["dmarc", "RFC 7489", () => dmarc(l, d)],
    ["spf", "RFC 7208", () => spf(l, d, o)],
    ["dkim", "RFC 6376", () => (o.noMail ? skip("dkim", "RFC 6376", "the domain sends no mail") : dkim(l, d, o))],
    ["null-mx", "RFC 7505", () => (o.noMail ? nullMx(l, d) : skip("null-mx", "RFC 7505", "the domain takes mail"))],
    ["hsts", "RFC 6797", () => hsts(net, d)],
    ["security-txt", "RFC 9116", () => securityTxt(net, d, now)],
  ];
  const results: CheckResult[] = [];
  for (const [id, rfc, run] of runs) {
    try { results.push(await run()); } catch (e) { results.push(result(id, rfc, "fail", [`could not be checked: ${(e as Error).message.slice(0, 200)}`])); }
  }
  const verdict = results.some((r) => r.status === "fail") ? "fail" : results.some((r) => r.status === "warn") ? "warn" : "pass";
  return { schema: "purser.domain-check/v1", domain: d, checked_at: now.toISOString(), resolver, results, verdict };
}

/** The public resolver the live check asks: Cloudflare's DNS over HTTPS, JSON form; it validates DNSSEC and sets AD. */
export const DOH_URL = "https://cloudflare-dns.com/dns-query";
/**
 * The same resolver under its other name, for a run inside GitHub Actions: Harden-Runner answers the first name with an
 * address its own firewall then drops (step-security/agent, dnsproxy.go processTypeA), so every look failed there.
 */
export const DOH_URL_IN_CI = "https://one.one.one.one/dns-query";

/** The network as the live check reaches it (fetch; no redirect followed; 10 s per request). */
export function liveNet(f: typeof fetch = fetch, resolver: string = DOH_URL): Net {
  const timeout = () => AbortSignal.timeout(10_000);
  return {
    async doh(name, type) {
      const r = await f(`${resolver}?name=${encodeURIComponent(name)}&type=${type}&do=1`, { headers: { accept: "application/dns-json" }, signal: timeout() });
      if (!r.ok) throw new Error(`DNS over HTTPS answered ${r.status}`);
      return r.json();
    },
    async get(url) {
      const r = await f(url, { redirect: "manual", signal: timeout() });
      const headers: Record<string, string> = {};
      r.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      const body = (await r.text()).slice(0, 64 * 1024);
      return { status: r.status, headers, body, location: r.headers.get("location") };
    },
  };
}

const Fixture = z.object({
  doh: z.record(z.string(), z.unknown()),
  http: z.record(z.string(), z.object({ status: z.number().int(), headers: z.record(z.string(), z.string()).default({}), body: z.string().default(""), location: z.string().nullable().optional() })),
});

/**
 * The network from a recorded fixture: `doh["<name> <TYPE>"]` is the resolver's JSON, `http[url]` an answer. A name
 * the fixture does not hold answers NXDOMAIN (Status 3, no records); a URL it does not hold fails to connect.
 */
export function fixtureNet(json: unknown): Net {
  const fx = Fixture.parse(json);
  return {
    doh: (name, type) => Promise.resolve(fx.doh[`${name} ${type}`] ?? { Status: 3, AD: false }),
    get: (url) => {
      const a = fx.http[url];
      return a ? Promise.resolve({ status: a.status, headers: Object.fromEntries(Object.entries(a.headers).map(([k, v]) => [k.toLowerCase(), v])), body: a.body, location: a.location ?? null }) : Promise.reject(new Error("connection refused"));
    },
  };
}
