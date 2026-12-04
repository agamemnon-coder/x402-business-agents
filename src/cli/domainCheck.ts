// npm run domain-check: the domain security kit's checker (docs/security/domain.md). Reads only; changes nothing.
//
//   npm run domain-check -- <domain> [--ca letsencrypt.org[,pki.goog]] [--iodef mailto:security@<domain>]
//                                    [--dkim-selector s1[,s2]] [--no-mail] [--json] [--fixture <file>]
//   npm run domain-check -- ct <domain> --allow "Let's Encrypt"[,...] [--previous <record>] [--out <dir>] [--fixture <file>]
//   npm run domain-check -- security-txt     prints the security.txt the Workers serve, to sign with gpg --clearsign
//
// The first form checks DNSSEC, CAA, MTA-STS, TLS-RPT, DMARC, SPF, DKIM (or null MX), HSTS preload readiness and
// security.txt over public DNS over HTTPS and the domain's own HTTPS answers (src/domainCheck/checks.ts). The second is
// the Certificate Transparency watch (src/domainCheck/ct.ts): it alerts on a certificate from an issuer outside the
// allowed list and, with --out, writes its record as ct-<domain>-<date>.json for the next run's --previous.
// --fixture reads recorded answers instead of the network (the tests run only this way).
//
// Exit codes: 0 pass (warnings allowed), 1 a check failed or the CT watch alerted, 2 usage.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkDomain, fixtureNet, liveNet, normaliseDomain, type DomainReport, type Net } from "../domainCheck/checks.js";
import { crtShUrl, ctRecord, type CtRecord } from "../domainCheck/ct.js";
import { SECURITY_TXT } from "../lib/securityTxt.js";

const USAGE = `npm run domain-check -- <domain> [--ca letsencrypt.org] [--iodef mailto:security@<domain>] [--dkim-selector s1] [--no-mail] [--json] [--fixture <file>]
npm run domain-check -- ct <domain> --allow "Let's Encrypt" [--previous <record>] [--out <dir>] [--fixture <file>]
npm run domain-check -- security-txt`;

type Print = (line: string) => void;
class UsageError extends Error {}

function parse(argv: string[], known: string[], booleans: string[]): { flags: Map<string, string>; positional: string[] } {
  const flags = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) { positional.push(a); continue; }
    if (booleans.includes(a)) { flags.set(a, "true"); continue; }
    if (!known.includes(a)) throw new UsageError(`unknown option ${a}`);
    const v = argv[++i];
    if (v === undefined || v.startsWith("--")) throw new UsageError(`${a} needs a value`);
    flags.set(a, v);
  }
  return { flags, positional };
}

const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const ICON = { pass: "PASS", warn: "WARN", fail: "FAIL", skip: "SKIP" } as const;

export function printReport(r: DomainReport, print: Print): void {
  print(`domain-check ${r.domain} (${r.resolver}), ${r.checked_at}`);
  for (const c of r.results) {
    print(`  ${ICON[c.status]}  ${c.id.padEnd(13)} ${c.rfc}`);
    for (const d of c.detail) print(`        ${d}`);
  }
  print(`verdict: ${r.verdict}`);
}

/** The fixture's network, or the live one. */
function netOf(fixture: string | undefined, fetchImpl?: typeof fetch): { net: Net; resolver: string } {
  if (fixture) return { net: fixtureNet(JSON.parse(readFileSync(fixture, "utf8")) as unknown), resolver: `fixture ${fixture}` };
  return { net: liveNet(fetchImpl), resolver: "cloudflare-dns.com (DNS over HTTPS)" };
}

async function ct(argv: string[], print: Print, now: Date, fetchImpl?: typeof fetch): Promise<number> {
  const { flags, positional } = parse(argv, ["--allow", "--previous", "--out", "--fixture"], []);
  if (positional.length !== 1) throw new UsageError("ct takes one domain");
  const domain = normaliseDomain(positional[0]!);
  const allowed = list(flags.get("--allow"));
  if (!allowed.length) throw new UsageError("--allow names the issuer organisations CAA allows (e.g. \"Let's Encrypt\")");
  const previous = flags.get("--previous") ? JSON.parse(readFileSync(flags.get("--previous")!, "utf8")) as CtRecord : null;
  let answer: unknown;
  const fixture = flags.get("--fixture");
  if (fixture) answer = (JSON.parse(readFileSync(fixture, "utf8")) as { crtsh?: unknown }).crtsh;
  else {
    const r = await (fetchImpl ?? fetch)(crtShUrl(domain), { signal: AbortSignal.timeout(60_000), headers: { accept: "application/json" } });
    if (!r.ok) { print(`ALERT crt.sh answered ${r.status}: the watch cannot tell, so it alerts`); return 1; }
    answer = await r.json();
  }
  let rec: CtRecord;
  try { rec = ctRecord(domain, answer, allowed, { now, previous, ...(fixture ? { source: `fixture ${fixture}` } : {}) }); } catch (e) { print(`ALERT ${(e as Error).message}`); return 1; }
  print(`ct ${domain}: ${rec.certificates} certificates; issuers ${rec.issuers.map((i) => `${i.issuer} (${i.count}${i.allowed ? "" : ", NOT ALLOWED"})`).join(", ") || "none"}`);
  if (rec.new_since_last) print(`  new since the previous record: ${rec.new_since_last.length ? rec.new_since_last.join(", ") : "none"}`);
  for (const u of rec.unknown_issuer) print(`ALERT certificate ${u.id} for ${u.names.join(", ")} from ${u.issuer} (not before ${u.not_before ?? "?"}): https://crt.sh/?id=${u.id}`);
  const out = flags.get("--out");
  if (out) {
    if (!existsSync(out)) mkdirSync(out, { recursive: true });
    const file = join(out, `ct-${domain}-${now.toISOString().slice(0, 10)}.json`);
    writeFileSync(file, `${JSON.stringify(rec, null, 2)}\n`);
    print(`record: ${file}`);
  }
  print(`verdict: ${rec.verdict}`);
  return rec.verdict === "ok" ? 0 : 1;
}

export async function run(argv: string[], print: Print = console.log, o: { now?: Date; fetch?: typeof fetch } = {}): Promise<number> {
  const now = o.now ?? new Date();
  try {
    if (argv[0] === "ct") return await ct(argv.slice(1), print, now, o.fetch);
    if (argv[0] === "security-txt" && argv.length === 1) { print(SECURITY_TXT.replace(/\n$/, "")); return 0; }
    const { flags, positional } = parse(argv, ["--ca", "--iodef", "--dkim-selector", "--fixture"], ["--no-mail", "--json"]);
    if (positional.length !== 1) throw new UsageError("give one domain");
    const domain = normaliseDomain(positional[0]!);
    const cas = list(flags.get("--ca") ?? "letsencrypt.org");
    const { net, resolver } = netOf(flags.get("--fixture"), o.fetch);
    const r = await checkDomain(domain, net, {
      cas, now, noMail: flags.has("--no-mail"),
      ...(flags.get("--iodef") ? { iodef: flags.get("--iodef")! } : {}),
      ...(flags.get("--dkim-selector") ? { dkimSelectors: list(flags.get("--dkim-selector")) } : {}),
    }, resolver);
    if (flags.has("--json")) print(JSON.stringify(r, null, 2)); else printReport(r, print);
    return r.verdict === "fail" ? 1 : 0;
  } catch (e) {
    if (e instanceof UsageError || (e instanceof Error && e.message.startsWith("not a domain name"))) { print(`${e.message}\n${USAGE}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).then((c) => process.exit(c), (e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
}
