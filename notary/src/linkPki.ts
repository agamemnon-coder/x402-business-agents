// The notary link under Purser's private CA (npm run pq-ca; P04-010 and P04-012, 25 Dec 2026). With HUB_CERT, N2 pins
// one certificate, and renewing it means visiting N2. With HUB_CA_FILE, N2 pins the CA's root instead, so the hub's
// certificate can be short-lived and renewed without touching N2; what N2 then asks, at every dial and every hour on an
// open link (./dialoutClient.ts), is hubCertRefusal below:
//
//   - the certificate is an endpoint's, inside its validity, named as the hub, and signed (ML-DSA-65) by a pinned root,
//     or by a new root that a pinned one vouches for in a cross-certificate (a rollover's overlap);
//   - for each certificate on the way, a revocation list (RFC 5280) by its issuer, signed by it, current, not listing it.
//     The lists come over the link itself (the hub staples them, ALPN and the "pki" frame): a hub cannot forge or date
//     them. No list, a stale one, or one older than the last one seen (CrlMemory, kept on N2's disk) is a refusal.
//
// Purser's side (src/crypto/pqCa.ts) makes them; the notary imports nothing from Purser, so it reads them itself.
// test/notary-link-pki.test.ts holds the two to the same answers, and rehearses a whole rollover over real TLS.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";

/** The protocol name (ALPN) of a link whose hub hands over the lists; an older hub or notary does not offer it. */
export const LINK_PKI_ALPN = "purser-notary-link-pki/1";
/** The name in the hub's certificate unless HUB_NAME says another (npm run pq-ca -- issue --name n1-hub). */
export const DEFAULT_HUB_NAME = "n1-hub";
const ML_DSA_65_ALG = Buffer.from("0609608648016503040312", "hex");
const MAX_CRLS = 4;

const b64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(200_000);
/** What the hub hands over: its revocation lists and any cross-certificate (base64 DER). Data: each is verified. */
export const pkiSchema = z.object({ t: z.literal("pki"), crls: z.array(b64).max(MAX_CRLS), cross: z.array(b64).max(2) }).strict();
export const pkiReqSchema = z.object({ t: z.literal("pki-req") }).strict();
export type Pki = z.infer<typeof pkiSchema>;

/** The DER of each PEM block of one kind in a text. */
export function pemBlocks(text: string, label: "CERTIFICATE" | "X509 CRL"): Buffer[] {
  return [...text.matchAll(new RegExp(`-----BEGIN ${label}-----([\\s\\S]+?)-----END ${label}-----`, "g"))].map((m) => Buffer.from(m[1]!.replace(/\s+/g, ""), "base64"));
}

// --- DER, as much as these two shapes need -------------------------------------------------------------------------------

interface El { tag: number; start: number; end: number; at: number }
function read(d: Buffer, at: number, limit: number): El {
  if (at + 2 > limit) throw new Error("truncated DER");
  let len = d[at + 1]!, start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 3 || start + n > limit) throw new Error("unsupported DER length");
    len = 0;
    for (let i = 0; i < n; i++) len = (len << 8) | d[start + i]!;
    start += n;
  }
  if (start + len > limit) throw new Error("truncated DER");
  return { tag: d[at]!, start, end: start + len, at };
}
function inside(d: Buffer, e: { start: number; end: number }): El[] {
  const out: El[] = [];
  for (let p = e.start; p < e.end;) { const x = read(d, p, e.end); out.push(x); p = x.end; }
  return out;
}
const body = (d: Buffer, e: El): Buffer => d.subarray(e.start, e.end);
const need = (e: El | undefined, what: string): El => { if (!e) throw new Error(`no ${what}`); return e; };
function timeOf(d: Buffer, e: El): number {
  const s = body(d, e).toString("latin1");
  const m = (e.tag === 0x17 ? /^(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/ : /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)Z$/).exec(s);
  if (!m || (e.tag !== 0x17 && e.tag !== 0x18)) throw new Error("not a certificate time");
  const y = Number(m[1]);
  return Date.UTC(e.tag === 0x17 ? (y < 50 ? 2000 : 1900) + y : y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}
interface Ext { id: string; critical: boolean; value: Buffer }
const extsOf = (d: Buffer, wrapper: El): Ext[] => inside(d, need(inside(d, wrapper)[0], "extensions")).map((x) => {
  const f = inside(d, x);
  return { id: body(d, need(f[0], "extension id")).toString("hex"), critical: f.length === 3 && d[f[1]!.start] !== 0, value: body(d, need(f.at(-1), "extension value")) };
});
const BC = "551d13", KU = "551d0f", SKI = "551d0e", AKI = "551d23", EKU = "551d25", SAN = "551d11", CRL_NUMBER = "551d14";
const CN = Buffer.from("550403", "hex");

/** The signed part, the algorithm's OID and the signature every certificate and list ends with. */
function signedParts(d: Buffer): { tbsEl: El; tbs: Buffer; sig: Buffer } {
  const outer = read(d, 0, d.length);
  if (outer.end !== d.length || outer.tag !== 0x30) throw new Error("not one DER sequence");
  const [tbsEl, alg, sig] = inside(d, outer);
  if (!tbsEl || !alg || !sig || !body(d, alg).equals(ML_DSA_65_ALG)) throw new Error("not signed with ML-DSA-65");
  return { tbsEl, tbs: d.subarray(tbsEl.at, tbsEl.end), sig: d.subarray(sig.start + 1, sig.end) };
}
const signedBy = (p: { tbs: Buffer; sig: Buffer }, key: Buffer): boolean => { try { return ml_dsa65.verify(p.sig, p.tbs, key); } catch { return false; } };

export interface LinkCertInfo {
  serial: string; issuer: Buffer; subject: Buffer; cn: string; notBefore: number; notAfter: number;
  ca: boolean; certSign: boolean; crlSign: boolean; digitalSignature: boolean; aki: string | null; ski: string | null;
  key: Buffer; parts: { tbs: Buffer; sig: Buffer };
}

/** An ML-DSA-65 certificate read whole. Throws on anything else, and on a critical extension it does not read. */
export function readLinkCert(d: Buffer): LinkCertInfo {
  const p = signedParts(d);
  const f = inside(d, p.tbsEl);
  const [, serial, , issuer, validity, subject, spki] = f;
  const [nb, na] = inside(d, need(validity, "validity"));
  const [alg, bits] = inside(d, need(spki, "public key"));
  if (!alg || !bits || !body(d, alg).equals(ML_DSA_65_ALG)) throw new Error("its key is not ML-DSA-65");
  const out: LinkCertInfo = {
    serial: body(d, need(serial, "serial")).toString("hex"), issuer: d.subarray(need(issuer, "issuer").at, issuer!.end), subject: d.subarray(need(subject, "subject").at, subject!.end), cn: "",
    notBefore: timeOf(d, need(nb, "notBefore")), notAfter: timeOf(d, need(na, "notAfter")),
    ca: false, certSign: false, crlSign: false, digitalSignature: false, aki: null, ski: null, key: d.subarray(bits.start + 1, bits.end), parts: p,
  };
  for (const set of inside(d, subject!)) for (const atv of inside(d, set)) {
    const [o, v] = inside(d, atv);
    if (o && v && body(d, o).equals(CN)) out.cn = body(d, v).toString("utf8");
  }
  const wrapper = f.find((x) => x.tag === 0xa3);
  for (const e of wrapper ? extsOf(d, wrapper) : []) {
    const v = read(e.value, 0, e.value.length);
    if (e.id === BC) { const c = inside(e.value, v)[0]; out.ca = c?.tag === 0x01 && e.value[c.start] !== 0; }
    else if (e.id === KU) { const u = e.value[v.start + 1] ?? 0; out.digitalSignature = (u & 0x80) !== 0; out.certSign = (u & 0x04) !== 0; out.crlSign = (u & 0x02) !== 0; }
    else if (e.id === SKI) out.ski = body(e.value, v).toString("hex");
    else if (e.id === AKI) { const k = inside(e.value, v).find((x) => x.tag === 0x80); out.aki = k ? body(e.value, k).toString("hex") : null; }
    else if (e.critical && e.id !== EKU && e.id !== SAN) throw new Error("it carries a critical extension this notary does not read");
  }
  return out;
}

/** What identifies the CA a list is by: SHA-256 of its public key. */
const caId = (key: Buffer): string => createHash("sha256").update(key).digest("hex");

/** Why the list does not clear `cert` at `now`, or its number: signed by the issuer, by its name, current, full, not listing it. */
function crlVerdict(der: Buffer, issuer: LinkCertInfo, cert: LinkCertInfo, now: number): { number: number; nextUpdate: number } | string {
  const p = signedParts(der);
  if (!signedBy(p, issuer.key)) return "not signed by the issuer";
  const f = inside(der, p.tbsEl);
  const at = f[0]?.tag === 0x02 ? 1 : 0; // version, then the algorithm, the issuer, thisUpdate, nextUpdate
  const name = need(f[at + 1], "issuer");
  if (!der.subarray(name.at, name.end).equals(cert.issuer)) return "by another issuer than the certificate's";
  const from = timeOf(der, need(f[at + 2], "thisUpdate")), until = timeOf(der, need(f[at + 3], "nextUpdate"));
  let number = 0;
  const extra = f.slice(at + 4), list = extra.find((x) => x.tag === 0x30), exts = extra.find((x) => x.tag === 0xa0);
  for (const e of exts ? extsOf(der, exts) : []) {
    if (e.id === CRL_NUMBER) number = Number.parseInt(body(e.value, read(e.value, 0, e.value.length)).toString("hex"), 16);
    else if (e.critical) return "it carries a critical extension this notary does not read";
  }
  for (const r of list ? inside(der, list) : []) {
    const [sn] = inside(der, r);
    if (sn && body(der, sn).toString("hex") === cert.serial) return `certificate ${cert.serial.slice(0, 16)} was revoked`;
  }
  if (from > now + 300_000) return "it is dated in the future";
  if (until <= now) return `it went stale at ${new Date(until).toISOString()}`;
  if (!Number.isSafeInteger(number) || number < 1) return "it carries no number";
  return { number, nextUpdate: until };
}

/** When the first of these lists goes stale; null: none can be read. */
export function crlsEnd(crls: readonly Buffer[]): number | null {
  const ends = crls.flatMap((d) => { try { const f = inside(d, signedParts(d).tbsEl); return [timeOf(d, need(f[(f[0]?.tag === 0x02 ? 1 : 0) + 3], "nextUpdate"))]; } catch { return []; } });
  return ends.length ? Math.min(...ends) : null;
}

const Kept = z.record(z.string().regex(/^[0-9a-f]{64}$/), z.object({ number: z.number().int().min(1), crl: b64 }).strict());
/**
 * The newest list of each CA this notary accepted, on its own disk: an older one (which would hide a revocation) is
 * refused, and the kept one serves while it is current when the hub hands over none. A damaged file is a refusal, not
 * an empty memory.
 */
export class CrlMemory {
  private kept: z.infer<typeof Kept> = {};
  constructor(private readonly file?: string) {
    if (!file || !existsSync(file)) return;
    try { this.kept = Kept.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { throw new Error(`${file} is not this notary's record of revocation lists: find out what changed it before removing it`); }
  }
  of(ca: string): { number: number; crl: Buffer } | null {
    const k = this.kept[ca];
    return k ? { number: k.number, crl: Buffer.from(k.crl, "base64") } : null;
  }
  keep(ca: string, number: number, crl: Buffer): void {
    if ((this.kept[ca]?.number ?? 0) >= number) return;
    this.kept = { ...this.kept, [ca]: { number, crl: crl.toString("base64") } };
    if (!this.file) return;
    // On the disk before it takes its place: an empty file after a power cut would refuse every later start.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.kept), { mode: 0o600, flush: true });
    renameSync(`${this.file}.tmp`, this.file);
  }
}

export interface HubTrust { roots: readonly Buffer[]; name: string; memory: CrlMemory }
/** When what was checked ends: the certificate and the first of its lists. */
export interface HubCertOk { ok: true; notAfter: number; crlUntil: number }

/**
 * Whether the certificate the hub presented is trusted now, or the reason it is not. `handed`: the lists and
 * cross-certificates from the hub. Never throws: anything unreadable is a refusal.
 */
export function hubCertRefusal(leafDer: Buffer, handed: { crls: readonly Buffer[]; cross: readonly Buffer[] }, trust: HubTrust, now: Date): HubCertOk | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  const t = now.getTime();
  const live = (c: LinkCertInfo) => c.notBefore <= t && t < c.notAfter;
  const mayIssue = (c: LinkCertInfo) => c.ca && c.certSign && c.crlSign;
  const issues = (ca: LinkCertInfo, c: LinkCertInfo) => ca.subject.equals(c.issuer) && c.aki !== null && c.aki === ca.ski && signedBy(c.parts, ca.key);
  let leaf: LinkCertInfo, roots: LinkCertInfo[], cross: LinkCertInfo[];
  try { leaf = readLinkCert(leafDer); } catch (e) { return no(`the hub's certificate cannot be read (${(e as Error).message})`); }
  try { roots = trust.roots.map(readLinkCert); } catch (e) { return no(`a pinned root cannot be read (${(e as Error).message})`); }
  try { cross = handed.cross.map(readLinkCert); } catch { return no("a cross-certificate the hub handed over cannot be read"); }
  if (!live(leaf)) return no(`the hub's certificate is outside its validity (it ends ${new Date(leaf.notAfter).toISOString()})`);
  if (leaf.ca || !leaf.digitalSignature) return no("the certificate is not an endpoint's");
  if (leaf.cn !== trust.name) return no(`the certificate names ${JSON.stringify(leaf.cn.slice(0, 60))}, not the hub ${trust.name}`);
  // Each step: a certificate and the CA that issued it, from the leaf to a pinned root.
  let steps: [LinkCertInfo, LinkCertInfo][] | null = null;
  const good = roots.filter((r) => live(r) && mayIssue(r));
  const direct = good.find((r) => issues(r, leaf));
  if (direct) steps = [[leaf, direct]];
  else for (const x of cross) {
    if (!live(x) || !mayIssue(x) || !issues(x, leaf)) continue;
    const r = good.find((g) => issues(g, x));
    if (r) { steps = [[leaf, x], [x, r]]; break; }
  }
  if (!steps) return no("the certificate does not lead to a root this notary pins");
  let crlUntil = Number.POSITIVE_INFINITY;
  for (const [cert, issuer] of steps) {
    const id = caId(issuer.key), kept = trust.memory.of(id);
    let best: { number: number; nextUpdate: number; der: Buffer } | null = null, why: string | null = null;
    for (const der of [...handed.crls, ...(kept ? [kept.crl] : [])]) {
      let v: ReturnType<typeof crlVerdict>;
      try { v = crlVerdict(der, issuer, cert, t); } catch (e) { v = `it cannot be read (${(e as Error).message})`; }
      // Any list by this CA that names the certificate decides, however many others do not.
      if (typeof v === "string") { if (/was revoked$/.test(v)) return no(v); if (!/^not signed|^by another/.test(v)) why ??= v; continue; }
      if (kept && v.number < kept.number) { why ??= `list ${v.number} is older than list ${kept.number}, already seen`; continue; }
      if (!best || v.number > best.number) best = { ...v, der };
    }
    if (!best) return no(`no current revocation list by the certificate's issuer: ${why ?? "none was handed over"}`);
    trust.memory.keep(id, best.number, best.der);
    crlUntil = Math.min(crlUntil, best.nextUpdate);
  }
  return { ok: true, notAfter: Math.min(...steps.map(([c]) => c.notAfter)), crlUntil };
}

/** The pinned roots from a PEM file's text: one, or two or three during a rollover. Throws on anything else. */
export function parseRoots(pem: string): Buffer[] {
  const roots = pemBlocks(pem, "CERTIFICATE");
  if (roots.length < 1 || roots.length > 3) throw new Error("the CA file holds one to three root certificates (PEM)");
  for (const r of roots) {
    const c = readLinkCert(r);
    if (!c.ca || !c.certSign || !c.subject.equals(c.issuer) || !signedBy(c.parts, c.key)) throw new Error("the CA file holds a certificate that is not a CA root (npm run pq-ca)");
  }
  return roots;
}
