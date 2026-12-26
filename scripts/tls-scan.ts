// npm run tls-scan: a recorded TLS scan of Purser's public hosts (ASVS 4.0.3 V9.1.2, V9.1.3, V9.2.4). It asks Qualys
// SSL Labs' public API (v3, https://api.ssllabs.com/api/v3/analyze, publish=off) to scan each host from outside, waits
// for the result and writes the part ASVS reads (each address's protocols, cipher suites per protocol, OCSP stapling,
// the certificate chain's revocation information) to docs/evidence/tls-scan-<date>.json. Only the host names are sent.
//
// Why from outside: a scan from a developer's or an agent's machine can go through a proxy that ends TLS itself (the
// agent's sandbox does: its certificate is the proxy's), and would grade the proxy, not Cloudflare.
//
// tlsVerdicts() reads a record and says, per requirement, pass or fail with the reason; test/tls-scan.test.ts holds
// docs/security/asvs-l2.md's V9 rows to it. On *.workers.dev the TLS settings are Cloudflare's, not the zone owner's:
// a custom domain with "Minimum TLS version 1.2" and the TLS 1.0/1.1 ciphers off is the fix (docs/security/domain.md).
//
//   npm run tls-scan                       scans the four hosts below, writes the record
//   npm run tls-scan -- --host <h> ...     only these
//   npm run tls-scan -- --domain --check   purseragent.com and app.purseragent.com, and exits 1 when a requirement fails;
//                                          every month by .github/workflows/tls-scan.yml
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The addresses a customer uses first; the workers.dev ones are the demo's, with TLS settings that are Cloudflare's. */
export const DOMAIN_HOSTS = ["purseragent.com", "app.purseragent.com"] as const;
export const HOSTS = [...DOMAIN_HOSTS, "kit11.max-31b.workers.dev", "purser-try.max-31b.workers.dev"] as const;

/** A suite ASVS V9.1.2 counts as strong: AEAD (GCM or ChaCha20-Poly1305) with forward secrecy (ECDHE/DHE, or TLS 1.3). */
export function strongSuite(name: string): boolean {
  if (/^TLS_(AES_(128|256)_GCM_SHA(256|384)|CHACHA20_POLY1305_SHA256)$/.test(name)) return true;
  return /^TLS_(ECDHE|DHE)_(ECDSA|RSA)_WITH_(AES_(128|256)_GCM_SHA(256|384)|CHACHA20_POLY1305_SHA256)$/.test(name);
}

export interface EndpointScan {
  ip: string;
  grade: string | null;
  protocols: string[];
  suites: Record<string, string[]>;
  ocsp_stapling: boolean;
  chain: { subject: string; issuer: string; ocsp: string[]; crl: string[]; revocation_status: number; not_after: string }[];
}
export interface TlsScanRecord { scanned_at: string; by: string; hosts: { host: string; endpoints: EndpointScan[] }[] }

const PROTO: Record<number, string> = { 768: "SSL 3.0", 769: "TLS 1.0", 770: "TLS 1.1", 771: "TLS 1.2", 772: "TLS 1.3" };

/** The record's part of one SSL Labs host answer (status READY, all=done). */
export function fromSslLabs(d: { host: string; endpoints: { ipAddress: string; grade?: string; details: { protocols: { name: string; version: string }[]; suites: { protocol: number; list: { name: string }[] }[]; ocspStapling?: boolean } }[]; certs?: { id: string; subject: string; issuerSubject: string; ocspURIs?: string[]; crlURIs?: string[]; revocationStatus: number; notAfter: number }[] }): { host: string; endpoints: EndpointScan[] } {
  const chain = (d.certs ?? []).map((c) => ({ subject: c.subject, issuer: c.issuerSubject, ocsp: c.ocspURIs ?? [], crl: c.crlURIs ?? [], revocation_status: c.revocationStatus, not_after: new Date(c.notAfter).toISOString() }));
  return {
    host: d.host,
    // An address SSL Labs could not reach has no details: it is not in the record, and not measured is never a pass.
    endpoints: d.endpoints.filter((e) => e.details?.protocols?.length && e.details.suites?.length).map((e) => ({
      ip: e.ipAddress, grade: e.grade ?? null,
      protocols: e.details.protocols.map((p) => `${p.name} ${p.version}`),
      suites: Object.fromEntries(e.details.suites.map((s) => [PROTO[s.protocol] ?? String(s.protocol), s.list.map((x) => x.name)])),
      ocsp_stapling: e.details.ocspStapling === true,
      chain,
    })),
  };
}

export interface Verdict { id: "V9.1.2" | "V9.1.3" | "V9.2.4"; pass: boolean; why: string }

/** ASVS V9.1.2 (strong suites only), V9.1.3 (TLS 1.2 and 1.3 only) and V9.2.4 (revocation) for every address scanned. */
export function tlsVerdicts(r: TlsScanRecord): Verdict[] {
  const eps = r.hosts.flatMap((h) => h.endpoints.map((e) => ({ host: h.host, ...e })));
  const unmeasured = r.hosts.filter((h) => !h.endpoints.length).map((h) => h.host);
  if (eps.length && unmeasured.length) return (["V9.1.2", "V9.1.3", "V9.2.4"] as const).map((id) => ({ id, pass: false, why: `not measured: ${unmeasured.join(", ")}` }));
  if (!eps.length) return (["V9.1.2", "V9.1.3", "V9.2.4"] as const).map((id) => ({ id, pass: false, why: "nothing was scanned" }));
  const oldProto = eps.filter((e) => e.protocols.some((p) => !/^TLS 1\.[23]$/.test(p)));
  const weak = eps.flatMap((e) => Object.values(e.suites).flat().filter((s) => !strongSuite(s)).map((s) => `${e.host} ${s}`));
  // Revocation: OCSP stapled, or (a certificate without an OCSP address, as Let's Encrypt's since 2025) a CRL
  // distribution point in every certificate of the chain and SSL Labs' check that none is revoked (status 2).
  // A self-signed root is a trust anchor, which has no revocation information of its own: it is left out.
  const revocationOk = (e: EndpointScan) => {
    const issued = e.chain.filter((c) => c.subject !== c.issuer);
    return issued.length > 0 && issued.every((c) => c.revocation_status === 2) && (e.ocsp_stapling || issued.every((c) => c.ocsp.length === 0 && c.crl.length > 0));
  };
  const noRevocation = eps.filter((e) => !revocationOk(e));
  return [
    { id: "V9.1.2", pass: weak.length === 0, why: weak.length ? `suites without AEAD or forward secrecy offered: ${[...new Set(weak.map((w) => w.split(" ")[1]))].join(", ")}` : "every suite offered is AEAD with forward secrecy" },
    { id: "V9.1.3", pass: oldProto.length === 0, why: oldProto.length ? `older protocols accepted on ${[...new Set(oldProto.map((e) => e.host))].join(", ")}: ${[...new Set(oldProto.flatMap((e) => e.protocols.filter((p) => !/^TLS 1\.[23]$/.test(p))))].join(", ")}` : "TLS 1.2 and 1.3 only" },
    { id: "V9.2.4", pass: noRevocation.length === 0, why: noRevocation.length ? `no usable revocation information on ${noRevocation.map((e) => `${e.host} ${e.ip}`).join(", ")}` : "every certificate not revoked, with its revocation information (OCSP stapled, or a CRL where the CA runs no OCSP)" },
  ];
}

async function scan(host: string): Promise<Parameters<typeof fromSslLabs>[0]> {
  // A result up to 24 hours old is reused (SSL Labs asks clients not to start a new scan for each poll).
  const url = `https://api.ssllabs.com/api/v3/analyze?host=${encodeURIComponent(host)}&publish=off&all=done&fromCache=on&maxAge=24`;
  for (let i = 0; i < 90; i++) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`SSL Labs answered ${res.status} for ${host}`);
    const d = await res.json() as { status: string; statusMessage?: string } & Parameters<typeof fromSslLabs>[0];
    if (d.status === "READY") return d;
    if (d.status === "ERROR") throw new Error(`SSL Labs could not scan ${host}: ${d.statusMessage ?? "error"}`);
    await new Promise((r) => setTimeout(r, 10_000));
  }
  throw new Error(`SSL Labs did not finish ${host} in 15 minutes`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2), standard = args.includes("--domain") ? DOMAIN_HOSTS : HOSTS;
  const hosts = args.flatMap((a, i) => (args[i - 1] === "--host" ? [a] : []));
  const record: TlsScanRecord = { scanned_at: new Date().toISOString(), by: "Qualys SSL Labs API v3 (publish=off), npm run tls-scan", hosts: [] };
  for (const h of hosts.length ? hosts : standard) record.hosts.push(fromSslLabs(await scan(h)));
  const out = `docs/evidence/tls-scan-${record.scanned_at.slice(0, 10)}.json`;
  writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);
  const verdicts = tlsVerdicts(record);
  for (const v of verdicts) console.log(`${v.id} ${v.pass ? "pass" : "FAIL"}: ${v.why}`);
  console.log(`written: ${out}`);
  if (args.includes("--check") && verdicts.some((v) => !v.pass)) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
