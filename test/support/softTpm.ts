// A quote by a software key, in the TPM's own bytes (TPMT_PUBLIC, TPMS_ATTEST, TPMT_SIGNATURE; TPM 2.0 Part 2), for
// tests that need a quote over a nonce of their own: the recorded fixture (test/fixtures/tpm2) has only one. It proves
// what the verifier does with a well-formed quote, not what a TPM does; the real one is the laptop's to confirm.
import { constants, createDecipheriv, createHash, createHmac, generateKeyPairSync, privateDecrypt, sign } from "node:crypto";
import { kdfa, parsePublic, pcrSelection } from "../../src/attest/tpm2.js";

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const tpm2b = (b: Uint8Array) => Buffer.concat([u16(b.length), b]);
const RSA = 0x0001, SHA256 = 0x000b, NULL = 0x0010, RSASSA = 0x0014;
/** fixedTPM, fixedParent, sensitiveDataOrigin, userWithAuth, restricted, sign. */
const AK_ATTRIBUTES = 0x2 | 0x10 | 0x20 | 0x40 | 0x10000 | 0x40000;

export function softTpm() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const n = Buffer.from((publicKey.export({ format: "jwk" }) as { n: string }).n, "base64url");
  const pub = Buffer.concat([u16(RSA), u16(SHA256), u32(AK_ATTRIBUTES), tpm2b(Buffer.alloc(0)), u16(NULL), u16(RSASSA), u16(SHA256), u16(2048), u32(0), tpm2b(n)]);
  return {
    akPublic: pub, akName: parsePublic(pub).name.toString("hex"),
    /** purser-attest's evidence for these PCR values, signed over exactly these 32 bytes. */
    quote(qualifying: Uint8Array, pcrs: Record<number, Buffer>) {
      const sel = Object.keys(pcrs).map(Number).sort((a, b) => a - b);
      const digest = createHash("sha256").update(Buffer.concat(sel.map((p) => pcrs[p]!))).digest();
      const attest = Buffer.concat([u32(0xff544347), u16(0x8018), tpm2b(Buffer.alloc(34)), tpm2b(qualifying), Buffer.alloc(8), u32(3), u32(0), Buffer.from([1]), Buffer.alloc(8), pcrSelection(sel), tpm2b(digest)]);
      return {
        ak_public: pub.toString("base64"), attest: attest.toString("base64"),
        signature: Buffer.concat([u16(RSASSA), u16(SHA256), tpm2b(sign("sha256", attest, privateKey))]).toString("base64"),
        pcrs: Object.fromEntries(sel.map((p) => [String(p), pcrs[p]!.toString("hex")])),
      };
    },
  };
}

/** fixedTPM, fixedParent, sensitiveDataOrigin, adminWithPolicy, restricted, decrypt: the TCG default EK template's. */
const EK_ATTRIBUTES = 0x300b2;
/**
 * An endorsement key by a software key, and TPM2_ActivateCredential as that TPM does it (Part 1, 24): the secret comes
 * out only for this EK, and only when the credential was made for the object named `akName`.
 */
export function softEk() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const n = Buffer.from((publicKey.export({ format: "jwk" }) as { n: string }).n, "base64url");
  const pub = Buffer.concat([u16(RSA), u16(SHA256), u32(EK_ATTRIBUTES), tpm2b(Buffer.alloc(32, 9)), u16(0x0006), u16(128), u16(0x0043), u16(NULL), u16(2048), u32(0), tpm2b(n)]);
  return {
    ekPublic: pub, ekName: parsePublic(pub).name.toString("hex"),
    /** The answer (64 hex, as purser-attest activate prints it), or null when this TPM does not open it. */
    activate(credentialFile: Uint8Array, akName: string): string | null {
      const f = Buffer.from(credentialFile);
      const take = (at: number) => { const len = f.readUInt16BE(at); return { v: f.subarray(at + 2, at + 2 + len), next: at + 2 + len }; };
      const id = take(8), seed64 = take(id.next);
      let seed: Buffer;
      try { seed = privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256", oaepLabel: Buffer.from("IDENTITY\0", "latin1") }, seed64.v); } catch { return null; }
      const macLen = id.v.readUInt16BE(0), mac = id.v.subarray(2, 2 + macLen), enc = id.v.subarray(2 + macLen), name = Buffer.from(akName, "hex");
      const key = kdfa(SHA256, seed, "INTEGRITY", Buffer.alloc(0), Buffer.alloc(0), 256);
      if (!createHmac("sha256", key).update(enc).update(name).digest().equals(mac)) return null;
      const d = createDecipheriv("aes-128-cfb", kdfa(SHA256, seed, "STORAGE", name, Buffer.alloc(0), 128), Buffer.alloc(16));
      const plain = Buffer.concat([d.update(enc), d.final()]);
      return plain.subarray(2, 2 + plain.readUInt16BE(0)).toString("hex");
    },
  };
}
