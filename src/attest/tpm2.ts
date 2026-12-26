// TPM 2.0 remote attestation, the verifier's side (Keylime's model: https://keylime.dev/, "Keylime architecture" and
// "Remote attestation"; the structures are TPM 2.0 Library Part 2, the commands Part 3). Everything here is pure
// parsing and checking of bytes a device sent: no TPM, no network. Used by devicePolicy.ts to decide whether notary
// N1 and Purser Cloud trust a Purser OS laptop (docs/security/purser-os-hardening.md, 7).
//
//   - parsePublic        a TPMT_PUBLIC (the AK, the EK): key, attributes, and its Name (nameAlg || H(TPMT_PUBLIC))
//   - parseAttest        a TPMS_ATTEST of type TPM_ST_ATTEST_QUOTE: magic, signer, extraData (our nonce), clock,
//                        firmware version, PCR selection and digest
//   - verifyQuote        the AK's signature over those exact bytes, the nonce, and the PCR digest recomputed from the
//                        PCR values the device sent (so each value is then known to be what the TPM held)
//   - makeCredential     TPM2_MakeCredential done in software (Part 1, 24 "Credential Protection"): a secret only the
//                        TPM holding this EK can recover, and only for an object with this AK's Name. The device's
//                        TPM2_ActivateCredential answers it: that is what binds the AK to the EK (as Keylime's
//                        registrar does), and the EK to the hardware through its manufacturer certificate.
//   - policyPcrDigest    the TPM2_PolicyPCR digest of PCR values (for systemd-measure's signed PCR 11 policies)
//   - replayIma          the IMA measurement list replayed into PCR 10
import { createCipheriv, createHash, createHmac, createPublicKey, constants, publicEncrypt, randomBytes, verify as cryptoVerify, X509Certificate, type KeyObject } from "node:crypto";
import { ecdsaRawToDer } from "../eidas/der.js";

export class Tpm2Error extends Error {
  constructor(readonly code: "malformed" | "not_a_quote" | "nonce_mismatch" | "bad_signature" | "pcr_digest_mismatch" | "weak_key" | "unsupported" | "ek_untrusted", message: string) { super(message); }
}

export const TPM_ALG = { RSA: 0x0001, SHA1: 0x0004, HMAC: 0x0005, AES: 0x0006, KEYEDHASH: 0x0008, SHA256: 0x000b, SHA384: 0x000c, SHA512: 0x000d, NULL: 0x0010, RSASSA: 0x0014, RSAPSS: 0x0016, ECDSA: 0x0018, ECC: 0x0023, CFB: 0x0043 } as const;
const HASH: Record<number, { name: string; size: number }> = { [TPM_ALG.SHA1]: { name: "sha1", size: 20 }, [TPM_ALG.SHA256]: { name: "sha256", size: 32 }, [TPM_ALG.SHA384]: { name: "sha384", size: 48 }, [TPM_ALG.SHA512]: { name: "sha512", size: 64 } };
const CURVE: Record<number, { crv: string; size: number }> = { 0x0003: { crv: "P-256", size: 32 }, 0x0004: { crv: "P-384", size: 48 } };
export const TPM_GENERATED_VALUE = 0xff544347;
export const TPM_ST_ATTEST_QUOTE = 0x8018;
export const TPMA = { fixedTPM: 1 << 1, fixedParent: 1 << 4, sensitiveDataOrigin: 1 << 5, userWithAuth: 1 << 6, restricted: 1 << 16, decrypt: 1 << 17, sign: 1 << 18 } as const;

class Reader {
  at = 0;
  constructor(readonly b: Buffer) {}
  need(n: number) { if (this.at + n > this.b.length) throw new Tpm2Error("malformed", "the structure is cut short"); }
  u8() { this.need(1); return this.b.readUInt8(this.at++); }
  u16() { this.need(2); const v = this.b.readUInt16BE(this.at); this.at += 2; return v; }
  u32() { this.need(4); const v = this.b.readUInt32BE(this.at); this.at += 4; return v; }
  u64() { this.need(8); const v = this.b.readBigUInt64BE(this.at); this.at += 8; return v; }
  bytes(n: number) { this.need(n); const v = this.b.subarray(this.at, this.at + n); this.at += n; return Buffer.from(v); }
  tpm2b(max = 4096) { const n = this.u16(); if (n > max) throw new Tpm2Error("malformed", "a sized buffer is too large"); return this.bytes(n); }
  end() { if (this.at !== this.b.length) throw new Tpm2Error("malformed", "trailing bytes after the structure"); }
}

const hashOf = (alg: number, ...parts: Buffer[]) => { const h = HASH[alg]; if (!h) throw new Tpm2Error("unsupported", `hash algorithm 0x${alg.toString(16)}`); const c = createHash(h.name); for (const p of parts) c.update(p); return c.digest(); };
const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const b64u = (b: Buffer) => b.toString("base64url");

/** The key these numbers name, or a refusal: no modulus, or a point that is not on its curve, is no key. */
function keyOf(jwk: Record<string, string>): KeyObject {
  try { return createPublicKey({ key: jwk, format: "jwk" }); } catch (e) { throw new Tpm2Error("malformed", `the public area holds no ${jwk.kty} key (${(e as Error).message.slice(0, 80)})`); }
}

export interface TpmPublic { type: "rsa" | "ecc"; nameAlg: number; attributes: number; authPolicy: Buffer; key: KeyObject; name: Buffer; rsaBits?: number; curve?: string; symmetric: { alg: number; bits: number; mode: number } | null }

/** A TPMT_PUBLIC (accepts a TPM2B_PUBLIC too, as tpm2_readpublic -f tss writes it). */
export function parsePublic(bytes: Uint8Array): TpmPublic {
  let buf = Buffer.from(bytes);
  if (buf.length > 2 && buf.readUInt16BE(0) === buf.length - 2) buf = buf.subarray(2);
  const r = new Reader(buf);
  const type = r.u16(), nameAlg = r.u16(), attributes = r.u32(), authPolicy = r.tpm2b(64);
  const symAlg = r.u16();
  const symmetric = symAlg === TPM_ALG.NULL ? null : { alg: symAlg, bits: r.u16(), mode: r.u16() };
  const scheme = r.u16(); if (scheme !== TPM_ALG.NULL) r.u16();
  let key: KeyObject, rsaBits: number | undefined, curve: string | undefined;
  if (type === TPM_ALG.RSA) {
    rsaBits = r.u16(); const exp = r.u32(); const n = r.tpm2b(512);
    const e = Buffer.from((exp === 0 ? 65537 : exp).toString(16).padStart(6, "0"), "hex");
    key = keyOf({ kty: "RSA", n: b64u(n), e: b64u(e.subarray(e.findIndex((x) => x !== 0))) });
  } else if (type === TPM_ALG.ECC) {
    const curveId = r.u16(); const kdf = r.u16(); if (kdf !== TPM_ALG.NULL) r.u16();
    const c = CURVE[curveId]; if (!c) throw new Tpm2Error("unsupported", `ECC curve 0x${curveId.toString(16)}`);
    const x = r.tpm2b(66), y = r.tpm2b(66);
    curve = c.crv;
    key = keyOf({ kty: "EC", crv: c.crv, x: b64u(x.length < c.size ? Buffer.concat([Buffer.alloc(c.size - x.length), x]) : x), y: b64u(y.length < c.size ? Buffer.concat([Buffer.alloc(c.size - y.length), y]) : y) });
  } else throw new Tpm2Error("unsupported", `key type 0x${type.toString(16)}`);
  r.end();
  return { type: type === TPM_ALG.RSA ? "rsa" : "ecc", nameAlg, attributes, authPolicy, key, name: Buffer.concat([u16(nameAlg), hashOf(nameAlg, buf)]), rsaBits, curve, symmetric };
}

export interface PcrSelection { hash: number; pcrs: number[] }
export interface Attest { magic: number; type: number; qualifiedSigner: Buffer; extraData: Buffer; clock: bigint; resetCount: number; restartCount: number; safe: boolean; firmwareVersion: bigint; selection: PcrSelection[]; pcrDigest: Buffer }

/** A TPMS_ATTEST (tpm2_quote -m): only a quote is accepted. */
export function parseAttest(bytes: Uint8Array): Attest {
  const r = new Reader(Buffer.from(bytes));
  const magic = r.u32(), type = r.u16();
  if (magic !== TPM_GENERATED_VALUE) throw new Tpm2Error("not_a_quote", "not made by a TPM (TPM_GENERATED_VALUE missing)");
  if (type !== TPM_ST_ATTEST_QUOTE) throw new Tpm2Error("not_a_quote", `attestation type 0x${type.toString(16)}, not a quote`);
  const qualifiedSigner = r.tpm2b(68), extraData = r.tpm2b(64);
  const clock = r.u64(), resetCount = r.u32(), restartCount = r.u32(), safe = r.u8() === 1;
  const firmwareVersion = r.u64();
  const count = r.u32(); if (count > 8) throw new Tpm2Error("malformed", "too many PCR banks");
  const selection: PcrSelection[] = [];
  for (let i = 0; i < count; i++) {
    const hash = r.u16(), size = r.u8(); if (size > 4) throw new Tpm2Error("malformed", "PCR bitmap too large");
    const map = r.bytes(size); const pcrs: number[] = [];
    for (let p = 0; p < size * 8; p++) if (map[p >> 3]! & (1 << (p & 7))) pcrs.push(p);
    selection.push({ hash, pcrs });
  }
  const pcrDigest = r.tpm2b(64);
  r.end();
  return { magic, type, qualifiedSigner, extraData, clock, resetCount, restartCount, safe, firmwareVersion, selection, pcrDigest };
}

export interface TpmSignature { alg: number; hash: number; sig: Buffer; r?: Buffer; s?: Buffer }
export function parseSignature(bytes: Uint8Array): TpmSignature {
  const r = new Reader(Buffer.from(bytes));
  const alg = r.u16(), hash = r.u16();
  let out: TpmSignature;
  if (alg === TPM_ALG.RSASSA || alg === TPM_ALG.RSAPSS) out = { alg, hash, sig: r.tpm2b(512) };
  else if (alg === TPM_ALG.ECDSA) { const rr = r.tpm2b(66), ss = r.tpm2b(66); out = { alg, hash, sig: Buffer.alloc(0), r: rr, s: ss }; }
  else throw new Tpm2Error("unsupported", `signature algorithm 0x${alg.toString(16)}`);
  r.end();
  return out;
}

/** An attestation key fit to sign quotes: restricted, signing, made in and kept in this TPM. */
export function checkAkAttributes(ak: TpmPublic): void {
  const need = TPMA.fixedTPM | TPMA.fixedParent | TPMA.sensitiveDataOrigin | TPMA.restricted | TPMA.sign;
  if ((ak.attributes & need) !== need || (ak.attributes & TPMA.decrypt)) throw new Tpm2Error("weak_key", "the AK is not a restricted signing key generated in and fixed to the TPM");
  if (ak.type === "rsa" && (ak.rsaBits ?? 0) < 2048) throw new Tpm2Error("weak_key", "the AK's RSA key is under 2048 bits");
}

export function verifyTpmSignature(key: TpmPublic, sig: TpmSignature, message: Uint8Array): boolean {
  const h = HASH[sig.hash]; if (!h || sig.hash === TPM_ALG.SHA1) return false;
  // The key itself for PKCS #1, and an elliptic-curve signature as DER: Node's own defaults, and Cloudflare's runtime, where
  // a company's engine judges a laptop, takes no key object beside an option (test/cloud-laptop-attest-workerd.test.ts).
  if (sig.alg === TPM_ALG.RSASSA) return cryptoVerify(h.name, message, key.key, sig.sig);
  if (sig.alg === TPM_ALG.RSAPSS) return cryptoVerify(h.name, message, { key: key.key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_AUTO }, sig.sig);
  const size = key.curve === "P-384" ? 48 : 32;
  const pad = (b: Buffer) => b.length < size ? Buffer.concat([Buffer.alloc(size - b.length), b]) : b;
  if (sig.r!.length > size || sig.s!.length > size) return false;
  return cryptoVerify(h.name, message, key.key, ecdsaRawToDer(Buffer.concat([pad(sig.r!), pad(sig.s!)])));
}

export interface Quote { attest: Attest; pcrs: Map<number, Map<number, Buffer>> }

/**
 * A quote, checked: the AK fit for it, the signature over exactly these bytes, our nonce in extraData, and every PCR
 * value the device sent hashed in selection order to the digest the TPM signed. `pcrValues` is bank -> index -> value.
 */
export function verifyQuote(o: { attest: Uint8Array; signature: Uint8Array; ak: TpmPublic; nonce: Uint8Array; pcrValues: Map<number, Map<number, Buffer>> }): Quote {
  checkAkAttributes(o.ak);
  const attest = parseAttest(o.attest);
  const sig = parseSignature(o.signature);
  if (!verifyTpmSignature(o.ak, sig, o.attest)) throw new Tpm2Error("bad_signature", "the quote's signature does not verify with this AK");
  if (!Buffer.from(o.nonce).equals(attest.extraData)) throw new Tpm2Error("nonce_mismatch", "the quote is not for this nonce (replayed or for another verifier)");
  const parts: Buffer[] = [];
  const out = new Map<number, Map<number, Buffer>>();
  for (const sel of attest.selection) {
    const bank = o.pcrValues.get(sel.hash); const h = HASH[sel.hash];
    if (!h) throw new Tpm2Error("unsupported", "PCR bank");
    const m = new Map<number, Buffer>();
    for (const p of sel.pcrs) {
      const v = bank?.get(p);
      if (!v || v.length !== h.size) throw new Tpm2Error("pcr_digest_mismatch", `no value for PCR ${p}`);
      parts.push(v); m.set(p, v);
    }
    out.set(sel.hash, m);
  }
  if (!hashOf(sig.hash, ...parts).equals(attest.pcrDigest)) throw new Tpm2Error("pcr_digest_mismatch", "the PCR values do not hash to the digest the TPM signed");
  return { attest, pcrs: out };
}

/** tpm2_pcrread -o: the values only, in index order, for one bank's selection. */
export function pcrValuesFromRead(bytes: Uint8Array, bank: number, pcrs: readonly number[]): Map<number, Map<number, Buffer>> {
  const size = HASH[bank]!.size; const b = Buffer.from(bytes);
  if (b.length !== size * pcrs.length) throw new Tpm2Error("malformed", "PCR values of the wrong length");
  return new Map([[bank, new Map([...pcrs].sort((a, c) => a - c).map((p, i) => [p, b.subarray(i * size, (i + 1) * size)] as const))]]);
}

/** TPML_PCR_SELECTION for one bank (sizeofSelect 3: PCRs 0-23). */
export function pcrSelection(pcrs: readonly number[], bank: number = TPM_ALG.SHA256): Buffer {
  const b = Buffer.alloc(10); b.writeUInt32BE(1, 0); b.writeUInt16BE(bank, 4); b[6] = 3;
  for (const p of pcrs) b[7 + (p >> 3)]! |= 1 << (p & 7);
  return b;
}

/** SHA-256(0^32 || TPM_CC_PolicyPCR || TPML_PCR_SELECTION || SHA-256(values in index order)) (Part 3, 23.7). */
export function policyPcrDigest(pcrs: readonly number[], values: ReadonlyMap<number, Buffer>): Buffer {
  const d = createHash("sha256");
  for (const p of [...pcrs].sort((a, b) => a - b)) { const v = values.get(p); if (!v || v.length !== 32) throw new Tpm2Error("malformed", `no SHA-256 value for PCR ${p}`); d.update(v); }
  return createHash("sha256").update(Buffer.alloc(32)).update(u32(0x17f)).update(pcrSelection(pcrs)).update(d.digest()).digest();
}

/** SP 800-108 counter-mode KDF with HMAC, as TPM 2.0 Part 1, 11.4.10.2 defines KDFa. */
export function kdfa(hash: number, key: Buffer, label: string, contextU: Buffer, contextV: Buffer, bits: number): Buffer {
  const h = HASH[hash]!; const out: Buffer[] = []; let got = 0;
  for (let i = 1; got < bits / 8; i++) {
    const d = createHmac(h.name, key).update(u32(i)).update(Buffer.from(`${label}\0`, "latin1")).update(contextU).update(contextV).update(u32(bits)).digest();
    out.push(d); got += d.length;
  }
  return Buffer.concat(out).subarray(0, bits / 8);
}

/**
 * AES in CFB mode from a zero vector, as a TPM reads it. Block by block in counter mode, whose first block is the
 * vector's own: Cloudflare's runtime has no CFB cipher (test/cloud-laptop-attest-workerd.test.ts).
 */
function aesCfb(key: Buffer, plain: Buffer): Buffer {
  const out: Buffer[] = [];
  let vector: Buffer = Buffer.alloc(16);
  for (let i = 0; i < plain.length; i += 16) {
    const c = createCipheriv(`aes-${key.length * 8}-ctr`, key, vector);
    vector = Buffer.concat([c.update(plain.subarray(i, i + 16)), c.final()]);
    out.push(vector);
  }
  return Buffer.concat(out);
}

/**
 * TPM2_MakeCredential in software, for an RSA EK with the TCG default template (AES-128-CFB, SHA-256, OAEP): the
 * credential blob (TPM2B_ID_OBJECT) and the encrypted seed (TPM2B_ENCRYPTED_SECRET) that only this EK's TPM can open
 * with TPM2_ActivateCredential, and only for the object whose Name is `akName`. Returns also tpm2-tools' file format.
 */
export function makeCredential(ek: TpmPublic, akName: Buffer, credential: Buffer): { idObject: Buffer; encSecret: Buffer; tpm2toolsFile: Buffer } {
  if (ek.type !== "rsa") throw new Tpm2Error("unsupported", "only an RSA EK (the TCG default template) is supported");
  if (credential.length > 32) throw new Tpm2Error("malformed", "a credential is at most a SHA-256 digest long");
  const nameAlg = ek.nameAlg; const hsize = HASH[nameAlg]!.size;
  const seed = randomBytes(hsize);
  const encSeed = publicEncrypt({ key: ek.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: HASH[nameAlg]!.name, oaepLabel: Buffer.from("IDENTITY\0", "latin1") }, seed);
  const bits = ek.symmetric?.bits ?? 128;
  const symKey = kdfa(nameAlg, seed, "STORAGE", akName, Buffer.alloc(0), bits);
  const plain = Buffer.concat([u16(credential.length), credential]);
  const encIdentity = aesCfb(symKey, plain);
  const hmacKey = kdfa(nameAlg, seed, "INTEGRITY", Buffer.alloc(0), Buffer.alloc(0), hsize * 8);
  const outerHmac = createHmac(HASH[nameAlg]!.name, hmacKey).update(encIdentity).update(akName).digest();
  const idBody = Buffer.concat([u16(outerHmac.length), outerHmac, encIdentity]);
  const idObject = Buffer.concat([u16(idBody.length), idBody]);
  const encSecret = Buffer.concat([u16(encSeed.length), encSeed]);
  return { idObject, encSecret, tpm2toolsFile: Buffer.concat([u32(0xbadcc0de), u32(1), idObject, encSecret]) };
}

/** The EK certificate chains to a pinned manufacturer root, and certifies exactly this EK's public key. */
export function checkEkCertificate(ek: TpmPublic, ekCertDer: Uint8Array, chainPem: readonly string[], rootSpkiSha256: readonly string[], now: Date): void {
  const leaf = new X509Certificate(Buffer.from(ekCertDer));
  if (!leaf.publicKey.equals(ek.key)) throw new Tpm2Error("ek_untrusted", "the EK certificate is for another key");
  const certs = chainPem.map((p) => new X509Certificate(p));
  let cur = leaf;
  for (let depth = 0; depth < 5; depth++) {
    const t = now.getTime();
    if (t < Date.parse(cur.validFrom) || (depth > 0 && t > Date.parse(cur.validTo))) throw new Tpm2Error("ek_untrusted", "a certificate in the EK chain is outside its validity"); // EK leaves often carry 9999 or no real expiry
    const spki = createHash("sha256").update(cur.publicKey.export({ type: "spki", format: "der" })).digest("hex");
    if (rootSpkiSha256.includes(spki) && cur.checkIssued(cur) && cur.verify(cur.publicKey)) return;
    const issuer = certs.find((c) => cur.checkIssued(c) && cur.verify(c.publicKey));
    if (!issuer) throw new Tpm2Error("ek_untrusted", "the EK certificate does not chain to a pinned TPM manufacturer root");
    cur = issuer;
  }
  throw new Tpm2Error("ek_untrusted", "the EK chain is too long");
}

/** IMA's measurement list (ascii_runtime_measurements_sha256: "<pcr> <template sha256> <template> <file hash> <path>") replayed. */
export function replayIma(list: string): { pcr10: Buffer; entries: { path: string; fileHash: string }[] } {
  let pcr = Buffer.alloc(32); const entries: { path: string; fileHash: string }[] = [];
  for (const line of list.split("\n")) {
    if (!line.trim()) continue;
    const m = /^10 ([0-9a-f]{64}) (ima-ng|ima-sig) (?:sha256:)?([0-9a-f]{64}) (\S.*?)(?: \S+)?$/.exec(line.trim());
    if (!m) throw new Tpm2Error("malformed", "an IMA line Purser does not read (use ima-ng or ima-sig, sha256)");
    const th = Buffer.from(m[1]!, "hex");
    // A violation is logged as zeros and extended as all-ones (IMA's own rule).
    pcr = createHash("sha256").update(pcr).update(th.equals(Buffer.alloc(32)) ? Buffer.alloc(32, 0xff) : th).digest();
    entries.push({ path: m[4]!, fileHash: m[3]! });
  }
  return { pcr10: pcr, entries };
}
