// A stand-in for AMD's key hierarchy and an SEV-SNP guest (src/attest/sevSnp.ts; docs/security/confidential-notary.md):
// an ARK, an ASK and an ASVK (RSA-4096, RSASSA-PSS with SHA-384, as AMD's), a VCEK and a VLEK (ECDSA P-384) with
// AMD's extensions (product name, TCB levels, hwID or csp_id), and reports laid out as the SNP ABI's
// ATTESTATION_REPORT and signed by them. Every key is made here at run time; none is ever written down. The real
// AMD vectors are in test/fixtures/sev-snp/.
import { constants, createHash, generateKeyPair, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { promisify } from "node:util";
import type { AmdCertChain, AmdProduct, TcbVersion } from "../../src/attest/sevSnp.js";

const genKeyPair = promisify(generateKeyPair);

// --- A minimal DER writer ----------------------------------------------------------------------------------------------

function len(n: number): Uint8Array {
  if (n < 0x80) return Uint8Array.of(n);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}
const tlv = (tag: number, ...parts: Uint8Array[]): Uint8Array => {
  const body = Buffer.concat(parts);
  return new Uint8Array(Buffer.concat([Uint8Array.of(tag), len(body.length), body]));
};
const seq = (...p: Uint8Array[]) => tlv(0x30, ...p);
const set = (...p: Uint8Array[]) => tlv(0x31, ...p);
const ctx = (n: number, ...p: Uint8Array[]) => tlv(0xa0 + n, ...p);
const nul = () => Uint8Array.of(0x05, 0x00);
function int(n: number | bigint): Uint8Array {
  let h = BigInt(n).toString(16);
  if (h.length % 2) h = `0${h}`;
  let b = Buffer.from(h, "hex");
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.of(0), b]);
  return tlv(0x02, b);
}
function oid(dotted: string): Uint8Array {
  const [a, b, ...rest] = dotted.split(".").map(Number);
  const out = [a! * 40 + b!];
  for (const v of rest) {
    const arc = [v & 0x7f];
    for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) arc.unshift(0x80 | (x & 0x7f));
    out.push(...arc);
  }
  return tlv(0x06, Uint8Array.from(out));
}
const ia5 = (s: string) => tlv(0x16, Buffer.from(s, "latin1"));
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
const octets = (b: Uint8Array) => tlv(0x04, b);
const bits = (b: Uint8Array) => tlv(0x03, Uint8Array.of(0), b);
function time(d: Date): Uint8Array {
  const s = d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(`${s.slice(2)}Z`)) : tlv(0x18, Buffer.from(`${s}Z`));
}

/** The DER writer, for the other generated worlds (test/fakes/tdx.ts). */
export const der = { len, tlv, seq, set, ctx, nul, int, oid, ia5, utf8, octets, bits, time };

const SHA384 = seq(oid("2.16.840.1.101.3.4.2.2"), nul());
const PSS = seq(oid("1.2.840.113549.1.1.10"), seq(ctx(0, SHA384), ctx(1, seq(oid("1.2.840.113549.1.1.8"), SHA384)), ctx(2, int(48))));
const name = (cn: string) => seq(set(seq(oid("2.5.4.11"), utf8("Engineering"))), set(seq(oid("2.5.4.10"), utf8("Test Micro Devices"))), set(seq(oid("2.5.4.3"), utf8(cn))));

interface CertSpec {
  serial: number;
  issuer: string;
  subject: string;
  publicKey: KeyObject;
  signer: KeyObject;
  notBefore?: Date;
  notAfter?: Date;
  extensions?: [string, Uint8Array][];
  /** Sign with RSA PKCS#1 v1.5 instead of PSS (to test the refusal). */
  pkcs1?: boolean;
}

/** A DER certificate, signed with RSASSA-PSS SHA-384 (salt 48) by `signer`, as AMD signs its own. */
export function makeCert(c: CertSpec): Uint8Array {
  const alg = c.pkcs1 ? seq(oid("1.2.840.113549.1.1.12"), nul()) : PSS;
  const exts = c.extensions?.length ? [ctx(3, seq(...c.extensions.map(([o, v]) => seq(oid(o), octets(v)))))] : [];
  const tbs = seq(ctx(0, int(2)), int(c.serial), alg, name(c.issuer), seq(time(c.notBefore ?? new Date("2024-01-01T00:00:00Z")), time(c.notAfter ?? new Date("2049-01-01T00:00:00Z"))),
    name(c.subject), new Uint8Array(c.publicKey.export({ type: "spki", format: "der" })), ...exts);
  const sig = c.pkcs1
    ? sign("sha384", tbs, c.signer)
    : sign("sha384", tbs, { key: c.signer, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 });
  return seq(tbs, alg, bits(new Uint8Array(sig)));
}

/** The ARK's CRL as AMD's KDS serves it: v2, RSASSA-PSS SHA-384 (salt 48) by `signer`, listing `revoked` serials. */
export function makeCrl(c: { issuer: string; signer: KeyObject; revoked?: number[]; thisUpdate?: Date; nextUpdate?: Date | null; pkcs1?: boolean }): Uint8Array {
  const alg = c.pkcs1 ? seq(oid("1.2.840.113549.1.1.12"), nul()) : PSS;
  const at = c.thisUpdate ?? new Date("2024-01-01T00:00:00Z");
  const next = c.nextUpdate === undefined ? new Date("2049-01-01T00:00:00Z") : c.nextUpdate;
  const entries = c.revoked?.length ? [seq(...c.revoked.map((n) => seq(int(n), time(at))))] : [];
  const tbs = seq(int(1), alg, name(c.issuer), time(at), ...(next ? [time(next)] : []), ...entries);
  const sig = c.pkcs1 ? sign("sha384", tbs, c.signer) : sign("sha384", tbs, { key: c.signer, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 48 });
  return seq(tbs, alg, bits(new Uint8Array(sig)));
}

const AMD = "1.3.6.1.4.1.3704.1";
/** AMD's VCEK/VLEK extensions for a product, a TCB and a chip id (VCEK) or a cloud provider id (VLEK). */
export function amdExtensions(product: string, tcb: TcbVersion, who: { hwId: Uint8Array } | { cspId: string }): [string, Uint8Array][] {
  const spls: [string, Uint8Array][] = [[`${AMD}.3.1`, int(tcb.bootloader)], [`${AMD}.3.2`, int(tcb.tee)], [`${AMD}.3.4`, int(0)], [`${AMD}.3.5`, int(0)], [`${AMD}.3.6`, int(0)], [`${AMD}.3.7`, int(0)], [`${AMD}.3.3`, int(tcb.snp)], [`${AMD}.3.8`, int(tcb.microcode)]];
  return [[`${AMD}.1`, int(0)], [`${AMD}.2`, ia5(product)], ...spls, "hwId" in who ? [`${AMD}.4`, who.hwId] : [`${AMD}.5`, ia5(who.cspId)]];
}

// --- Reports ---------------------------------------------------------------------------------------------------------

export interface ReportFields {
  version: number;
  guestSvn: number;
  policy: bigint;
  vmpl: number;
  signatureAlgo: number;
  platformInfo: bigint;
  /** 0 VCEK, 1 VLEK, 7 none (bits 4:2 at 0x48); bit 1 MASK_CHIP_KEY. */
  keyInfo: number;
  reportData: Uint8Array;
  measurement: Uint8Array;
  hostData: Uint8Array;
  reportedTcb: TcbVersion;
  chipId: Uint8Array;
}

const tcbBytes = (t: TcbVersion) => Uint8Array.of(t.bootloader, t.tee, 0, 0, 0, 0, t.snp, t.microcode);

/** The unsigned report: AMD's layout, every field the verifier reads. */
export function reportBody(f: ReportFields): Buffer {
  const b = Buffer.alloc(0x4a0);
  b.writeUInt32LE(f.version, 0x00);
  b.writeUInt32LE(f.guestSvn, 0x04);
  b.writeBigUInt64LE(f.policy, 0x08);
  b.writeUInt32LE(f.vmpl, 0x30);
  b.writeUInt32LE(f.signatureAlgo, 0x34);
  b.set(tcbBytes(f.reportedTcb), 0x38);
  b.writeBigUInt64LE(f.platformInfo, 0x40);
  b.writeUInt32LE(f.keyInfo, 0x48);
  b.set(f.reportData, 0x50);
  b.set(f.measurement, 0x90);
  b.set(f.hostData, 0xc0);
  b.set(tcbBytes(f.reportedTcb), 0x180);
  b.set(f.chipId, 0x1a0);
  b.set(tcbBytes(f.reportedTcb), 0x1e0);
  b.set(tcbBytes(f.reportedTcb), 0x1f0);
  return b;
}

/** Signs a report body in place with an ECDSA P-384 key: SHA-384 over 0x000-0x29F, r and s little-endian at 0x2A0 and 0x2E8. */
export function signReport(b: Buffer, key: KeyObject): Uint8Array {
  const sig = sign("sha384", b.subarray(0, 0x2a0), { key, dsaEncoding: "ieee-p1363" });
  b.fill(0, 0x2a0);
  b.set(Buffer.from(sig.subarray(0, 48)).reverse(), 0x2a0);
  b.set(Buffer.from(sig.subarray(48)).reverse(), 0x2e8);
  return new Uint8Array(b);
}

export const TEST_TCB: TcbVersion = { bootloader: 4, tee: 0, snp: 22, microcode: 213 };
/** A measurement as a reproducible build would print it: 48 bytes, made from a label. */
export const measurementOf = (label: string) => new Uint8Array(createHash("sha384").update(label).digest());

export interface SnpWorld {
  product: AmdProduct;
  arkSpkiSha256: string;
  ark: Uint8Array;
  ask: Uint8Array;
  asvk: Uint8Array;
  chipId: Uint8Array;
  vcekKey: KeyObject;
  vlekKey: KeyObject;
  vcek: Uint8Array;
  vlek: Uint8Array;
  askKey: KeyObject;
  arkKey: KeyObject;
  /** The ARK's current CRL (nothing revoked), as every chain below carries it. */
  crl: Uint8Array;
  vcekChain(): AmdCertChain;
  vlekChain(): AmdCertChain;
  /** A report with these fields (the rest: a good guest's) signed by the VCEK (or by `key`). */
  report(f?: Partial<ReportFields>, key?: KeyObject): Uint8Array;
}

/** A test AMD world for one product: two RSA-4096 keys (ARK; ASK and ASVK share one), a VCEK and a VLEK. */
export async function snpWorld(product: AmdProduct = "Milan"): Promise<SnpWorld> {
  const [ark, ask] = await Promise.all([genKeyPair("rsa", { modulusLength: 4096 }), genKeyPair("rsa", { modulusLength: 4096 })]);
  const vcekKey = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  const vlekKey = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  const chipId = new Uint8Array(createHash("sha512").update(`chip-${product}-${Date.now()}`).digest());
  const arkCert = makeCert({ serial: 1, issuer: `ARK-${product}`, subject: `ARK-${product}`, publicKey: ark.publicKey, signer: ark.privateKey });
  const askCert = makeCert({ serial: 2, issuer: `ARK-${product}`, subject: `SEV-${product}`, publicKey: ask.publicKey, signer: ark.privateKey });
  const asvkCert = makeCert({ serial: 3, issuer: `ARK-${product}`, subject: `SEV-VLEK-${product}`, publicKey: ask.publicKey, signer: ark.privateKey });
  const vcek = makeCert({ serial: 4, issuer: `SEV-${product}`, subject: "SEV-VCEK", publicKey: vcekKey.publicKey, signer: ask.privateKey, extensions: amdExtensions(`${product}-B0`, TEST_TCB, { hwId: chipId }) });
  const vlek = makeCert({ serial: 5, issuer: `SEV-VLEK-${product}`, subject: "SEV-VLEK", publicKey: vlekKey.publicKey, signer: ask.privateKey, extensions: amdExtensions(`${product}-B0`, TEST_TCB, { cspId: "TestCloud" }) });
  const arkSpkiSha256 = createHash("sha256").update(ark.publicKey.export({ type: "spki", format: "der" })).digest("hex");
  const crl = makeCrl({ issuer: `ARK-${product}`, signer: ark.privateKey });
  const w: SnpWorld = {
    product, arkSpkiSha256, ark: arkCert, ask: askCert, asvk: asvkCert, chipId, vcekKey: vcekKey.privateKey, vlekKey: vlekKey.privateKey, vcek, vlek, askKey: ask.privateKey, arkKey: ark.privateKey, crl,
    vcekChain: () => ({ ark: arkCert, ask: askCert, leaf: vcek, crl }),
    vlekChain: () => ({ ark: arkCert, ask: asvkCert, leaf: vlek, crl }),
    report(f = {}, key) {
      const fields: ReportFields = {
        version: 3, guestSvn: 1, policy: 0x30000n, vmpl: 0, signatureAlgo: 1, platformInfo: 0n, keyInfo: 0,
        reportData: new Uint8Array(64), measurement: measurementOf("notary-image"), hostData: new Uint8Array(32), reportedTcb: TEST_TCB, chipId, ...f,
      };
      return signReport(reportBody(fields), key ?? (fields.keyInfo >>> 2 === 1 ? w.vlekKey : w.vcekKey));
    },
  };
  return w;
}
