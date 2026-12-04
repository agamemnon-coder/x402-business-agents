// A stand-in for Intel's TDX attestation hierarchy (src/attest/tdx.ts; docs/security/confidential-engine.md): a TEST-ONLY
// root (ECDSA P-256, named "Purser TEST root, not Intel"), a PCK Platform CA, a PCK certificate with the SGX extensions
// (FMSPC, PCE-ID, the 16 SGX TCB components and PCESVN), a TCB Signing certificate, both CRLs, Intel-shaped TCB Info
// and QE identity signed by it, and quotes laid out as A.3's version 4 format: a QE report signed by the PCK that binds
// an attestation key, which signs the header and the TD body. Every key is made here at run time; none is ever written
// down. This root is never in the production trust list (src/attest/intelRoot.ts): the verifier takes it only through
// its test-only option, and test/attest-tdx.test.ts asserts its fingerprint is not Intel's. The real Intel vectors are
// in test/fixtures/tdx/.
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { INTEL_QE_VENDOR_ID, type TcbStatus, type TdxCollateral, type TdxMeasurement } from "../../src/attest/tdx.js";
import { der } from "./sevSnp.js";

const { seq, set, int, oid, octets, bits, time, utf8, tlv } = der;

const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
const name = (cn: string) => seq(set(seq(oid("2.5.4.3"), utf8(cn))), set(seq(oid("2.5.4.10"), utf8("Purser TEST, not Intel"))));
const p256 = () => generateKeyPairSync("ec", { namedCurve: "prime256v1" });

function cert(c: { serial: number; issuer: string; subject: string; publicKey: KeyObject; signer: KeyObject; notBefore?: Date; notAfter?: Date; extensions?: [string, Uint8Array][] }): Uint8Array {
  const exts = c.extensions?.length ? [der.ctx(3, seq(...c.extensions.map(([o, v]) => seq(oid(o), octets(v)))))] : [];
  const tbs = seq(der.ctx(0, int(2)), int(c.serial), ECDSA_SHA256, name(c.issuer), seq(time(c.notBefore ?? new Date("2024-01-01T00:00:00Z")), time(c.notAfter ?? new Date("2049-01-01T00:00:00Z"))),
    name(c.subject), new Uint8Array(c.publicKey.export({ type: "spki", format: "der" })), ...exts);
  return seq(tbs, ECDSA_SHA256, bits(new Uint8Array(sign("sha256", tbs, c.signer))));
}
const pem = (d: Uint8Array) => `-----BEGIN CERTIFICATE-----\n${Buffer.from(d).toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;

/** A CRL (v2) by `issuer`, revoking these serials. */
export function makeCrl(issuer: string, signer: KeyObject, revoked: number[], thisUpdate: Date, nextUpdate: Date): Uint8Array {
  const entries = revoked.length ? [seq(...revoked.map((s) => seq(int(s), time(thisUpdate))))] : [];
  const tbs = seq(int(1), ECDSA_SHA256, name(issuer), time(thisUpdate), time(nextUpdate), ...entries);
  return seq(tbs, ECDSA_SHA256, bits(new Uint8Array(sign("sha256", tbs, signer))));
}

const SGX = "1.2.840.113741.1.13.1";
export interface PckPlatform { fmspc: string; pceId: string; sgxTcb: number[]; pceSvn: number }
function sgxExtension(p: PckPlatform): Uint8Array {
  const tcb = seq(...p.sgxTcb.map((svn, i) => seq(oid(`${SGX}.2.${i + 1}`), int(svn))), seq(oid(`${SGX}.2.17`), int(p.pceSvn)), seq(oid(`${SGX}.2.18`), octets(Uint8Array.from(p.sgxTcb))));
  return seq(seq(oid(`${SGX}.1`), octets(new Uint8Array(16).fill(0xab))), seq(oid(`${SGX}.2`), tcb), seq(oid(`${SGX}.3`), octets(Buffer.from(p.pceId, "hex"))),
    seq(oid(`${SGX}.4`), octets(Buffer.from(p.fmspc, "hex"))), seq(oid(`${SGX}.5`), tlv(0x0a, Uint8Array.of(0))));
}

/** A measurement as a reproducible build would print it: 48 bytes from a label. */
export const m48 = (label: string) => createHash("sha384").update(label).digest("hex");
/** The build the generated world's TD runs unless told otherwise. */
export const TEST_TD: TdxMeasurement = { mrTd: m48("engine-mrtd"), rtmr: [m48("engine-rtmr0"), m48("engine-rtmr1"), m48("engine-rtmr2"), "00".repeat(48)] };
export const TEST_PLATFORM: PckPlatform = { fmspc: "00806f050000", pceId: "0000", sgxTcb: [7, 7, 2, 2, 4, 1, 0, 3, 0, 0, 0, 0, 0, 0, 0, 0], pceSvn: 13 };
const QE_MRSIGNER = "dc9e2a7c6f948f17474e34a7fc43ed030f7c1563f1babddf6340c82e0e54a8c5";
/** TEE_TCB_SVN of an up-to-date platform (level 0 below), of an out-of-date one (level 1), and below both. */
export const TEE_TCB = { upToDate: [3, 0, 5], outOfDate: [3, 0, 2], unsupported: [1, 0, 0] } as const;

export interface QuoteFields {
  teeTcbSvn: readonly number[];
  mrTd: string;
  rtmr: readonly [string, string, string, string];
  reportData: Uint8Array;
  tdAttributes: bigint;
  mrConfigId: string;
  mrSignerSeam: string;
  qeIsvSvn: number;
  qeMrSigner: string;
}

export interface CollateralOptions {
  issueDate?: Date;
  nextUpdate?: Date;
  /** Status of TCB level 0 (the up-to-date platform's) instead of UpToDate. */
  level0Status?: TcbStatus;
  evaluationDataNumber?: number;
  fmspc?: string;
  revokePck?: boolean;
  /** Sign the TCB Info with this key instead of the TCB Signing key. */
  tcbInfoSigner?: KeyObject;
}

export interface TdxWorld {
  rootSpkiSha256: string;
  rootPem: string;
  pckChain: string;
  pckSerial: number;
  tcbSigningKey: KeyObject;
  rootKey: KeyObject;
  collateral(o?: CollateralOptions): TdxCollateral;
  /** A quote with these fields (the rest: a good TD's), its QE report signed by the PCK (or by `pckKey`). */
  quote(f?: Partial<QuoteFields>, o?: { pckKey?: KeyObject; akKey?: KeyObject; chain?: string }): Uint8Array;
}

const hexOf = (h: string, n: number) => {
  const b = Buffer.from(h, "hex");
  if (b.length !== n) throw new Error(`expected ${n} bytes of hex`);
  return b;
};

/** A generated TDX world on one platform, at `now` (certificates and collateral valid then). */
export function tdxWorld(now = new Date("2026-12-04T12:00:00Z")): TdxWorld {
  const root = p256(), ca = p256(), pck = p256(), tcbSigning = p256();
  const rootCert = cert({ serial: 1, issuer: "Purser TEST root, not Intel", subject: "Purser TEST root, not Intel", publicKey: root.publicKey, signer: root.privateKey });
  const caCert = cert({ serial: 2, issuer: "Purser TEST root, not Intel", subject: "TEST PCK Platform CA", publicKey: ca.publicKey, signer: root.privateKey });
  const pckSerial = 0x4242;
  const pckCert = cert({ serial: pckSerial, issuer: "TEST PCK Platform CA", subject: "TEST PCK Certificate", publicKey: pck.publicKey, signer: ca.privateKey, extensions: [[SGX, sgxExtension(TEST_PLATFORM)]] });
  const tcbCert = cert({ serial: 3, issuer: "Purser TEST root, not Intel", subject: "TEST TCB Signing", publicKey: tcbSigning.publicKey, signer: root.privateKey });
  const rootSpkiSha256 = createHash("sha256").update(root.publicKey.export({ type: "spki", format: "der" })).digest("hex");
  const pckChain = pem(pckCert) + pem(caCert) + pem(rootCert);

  const signed = (key: string, obj: unknown, signer: KeyObject) => {
    const raw = JSON.stringify(obj);
    const sig = sign("sha256", Buffer.from(raw, "utf8"), { key: signer, dsaEncoding: "ieee-p1363" }).toString("hex");
    return `{"${key}":${raw},"signature":"${sig}"}`;
  };
  const svns = (xs: number[]) => Array.from({ length: 16 }, (_, i) => ({ svn: xs[i] ?? 0 }));

  const w: TdxWorld = {
    rootSpkiSha256, rootPem: pem(rootCert), pckChain, pckSerial, tcbSigningKey: tcbSigning.privateKey, rootKey: root.privateKey,
    collateral(o = {}) {
      const issueDate = (o.issueDate ?? new Date(now.getTime() - 86_400_000)).toISOString().replace(/\.\d{3}Z$/, "Z");
      const nextUpdate = (o.nextUpdate ?? new Date(now.getTime() + 29 * 86_400_000)).toISOString().replace(/\.\d{3}Z$/, "Z");
      const tcbInfo = {
        id: "TDX", version: 3, issueDate, nextUpdate, fmspc: (o.fmspc ?? TEST_PLATFORM.fmspc).toUpperCase(), pceId: TEST_PLATFORM.pceId, tcbType: 0, tcbEvaluationDataNumber: o.evaluationDataNumber ?? 17,
        tdxModule: { mrsigner: "0".repeat(96), attributes: "0000000000000000", attributesMask: "FFFFFFFFFFFFFFFF" },
        tcbLevels: [
          { tcb: { sgxtcbcomponents: svns(TEST_PLATFORM.sgxTcb), pcesvn: TEST_PLATFORM.pceSvn, tdxtcbcomponents: svns([...TEE_TCB.upToDate]) }, tcbDate: "2026-08-14T00:00:00Z", tcbStatus: o.level0Status ?? "UpToDate" },
          { tcb: { sgxtcbcomponents: svns(TEST_PLATFORM.sgxTcb), pcesvn: TEST_PLATFORM.pceSvn, tdxtcbcomponents: svns([...TEE_TCB.outOfDate]) }, tcbDate: "2025-11-12T00:00:00Z", tcbStatus: "OutOfDate", advisoryIDs: ["INTEL-SA-TEST"] },
        ],
      };
      const qeIdentity = {
        id: "TD_QE", version: 2, issueDate, nextUpdate, tcbEvaluationDataNumber: o.evaluationDataNumber ?? 17, miscselect: "00000000", miscselectMask: "FFFFFFFF",
        attributes: "11000000000000000000000000000000", attributesMask: "FBFFFFFFFFFFFFFF0000000000000000", mrsigner: QE_MRSIGNER.toUpperCase(), isvprodid: 2,
        tcbLevels: [{ tcb: { isvsvn: 4 }, tcbDate: "2026-08-14T00:00:00Z", tcbStatus: "UpToDate" }, { tcb: { isvsvn: 2 }, tcbDate: "2025-01-01T00:00:00Z", tcbStatus: "OutOfDate" }],
      };
      const crlFrom = new Date(now.getTime() - 86_400_000), crlTo = new Date(now.getTime() + 29 * 86_400_000);
      return {
        tcbInfo: signed("tcbInfo", tcbInfo, o.tcbInfoSigner ?? tcbSigning.privateKey),
        qeIdentity: signed("enclaveIdentity", qeIdentity, tcbSigning.privateKey),
        issuerChain: pem(tcbCert) + pem(rootCert),
        pckCrl: makeCrl("TEST PCK Platform CA", ca.privateKey, o.revokePck ? [0x1111, pckSerial] : [0x1111], crlFrom, crlTo),
        rootCrl: makeCrl("Purser TEST root, not Intel", root.privateKey, [], crlFrom, crlTo),
      };
    },
    quote(f = {}, o = {}) {
      const q: QuoteFields = {
        teeTcbSvn: TEE_TCB.upToDate, mrTd: TEST_TD.mrTd, rtmr: TEST_TD.rtmr, reportData: new Uint8Array(64), tdAttributes: 1n << 28n, mrConfigId: "00".repeat(48),
        mrSignerSeam: "00".repeat(48), qeIsvSvn: 4, qeMrSigner: QE_MRSIGNER, ...f,
      };
      const ak = p256();
      const akJwk = ak.publicKey.export({ format: "jwk" }) as { x: string; y: string };
      const akRaw = Buffer.concat([Buffer.from(akJwk.x, "base64url"), Buffer.from(akJwk.y, "base64url")]);
      const header = Buffer.alloc(48);
      header.writeUInt16LE(4, 0); header.writeUInt16LE(2, 2); header.writeUInt32LE(0x81, 4);
      Buffer.from(INTEL_QE_VENDOR_ID, "hex").copy(header, 12);
      const body = Buffer.alloc(584);
      Buffer.from(q.teeTcbSvn.concat(Array(16).fill(0)).slice(0, 16)).copy(body, 0);
      hexOf(q.mrSignerSeam, 48).copy(body, 64);
      body.writeBigUInt64LE(q.tdAttributes, 120);
      Buffer.from("e71a060000000000", "hex").copy(body, 128);
      hexOf(q.mrTd, 48).copy(body, 136);
      hexOf(q.mrConfigId, 48).copy(body, 184);
      q.rtmr.forEach((r, i) => hexOf(r, 48).copy(body, 328 + 48 * i));
      Buffer.from(q.reportData).copy(body, 520);
      const signedPart = Buffer.concat([header, body]);
      // With akKey, the quote is signed by a key other than the one the QE report binds (a forged quote).
      const sig = sign("sha256", signedPart, { key: o.akKey ?? ak.privateKey, dsaEncoding: "ieee-p1363" });
      const auth = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
      const qe = Buffer.alloc(384);
      Buffer.from([4, 4, 13, 15, 3, 255, 0, 3]).copy(qe, 0);
      Buffer.from("1100000000000000e700000000000000", "hex").copy(qe, 48);
      hexOf(q.qeMrSigner, 32).copy(qe, 128);
      qe.writeUInt16LE(2, 256); qe.writeUInt16LE(q.qeIsvSvn, 258);
      createHash("sha256").update(akRaw).update(auth).digest().copy(qe, 320);
      const qeSig = sign("sha256", qe, { key: o.pckKey ?? pck.privateKey, dsaEncoding: "ieee-p1363" });
      const chain = Buffer.from(o.chain ?? pckChain, "latin1");
      const inner = Buffer.alloc(6); inner.writeUInt16LE(5, 0); inner.writeUInt32LE(chain.length, 2);
      const authLen = Buffer.alloc(2); authLen.writeUInt16LE(auth.length, 0);
      const certData = Buffer.concat([qe, qeSig, authLen, auth, inner, chain]);
      const certHead = Buffer.alloc(6); certHead.writeUInt16LE(6, 0); certHead.writeUInt32LE(certData.length, 2);
      const sigData = Buffer.concat([sig, akRaw, certHead, certData]);
      const sigLen = Buffer.alloc(4); sigLen.writeUInt32LE(sigData.length, 0);
      return new Uint8Array(Buffer.concat([signedPart, sigLen, sigData]));
    },
  };
  return w;
}
