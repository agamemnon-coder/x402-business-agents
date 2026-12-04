// A fake RFC 3161 TSA for the evidence-record tests (src/ers/ers.ts): not a trust service. Its certificate is made up
// on the spot (test/support/eidasMocks.ts mockCert), its key is generated per run and thrown away, and its clock is the
// test's. Unlike the eIDAS mock it stamps any digest the evidence records use (SHA-256, SHA-384, SHA-512, SHA3-256,
// SHA3-512), signs with ECDSA P-256 or RSA-2048, and its certificate's validity is the test's to choose, so renewals
// before and after a certificate's end can be made. No network: stamp() is called directly.
import { createHash, sign } from "node:crypto";
import { ctx, der, gtime, int, oid, OID, octets, seq, set, TAG, utf8 } from "../../src/eidas/der.js";
import { IMPRINT_HASHES, type ImprintHash } from "../../src/eidas/tsa.js";
import { ecKey, mockCert, rsaKey, type KeyPair } from "../support/eidasMocks.js";

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest();
const nameDer = (cn: string) => seq(set(seq(oid("2.5.4.3"), utf8(cn))), set(seq(oid("2.5.4.10"), utf8("MOCK — not a trust service provider"))));

export interface FakeTsaOptions {
  cn?: string;
  key?: "ec" | "rsa";
  notBefore?: string;
  notAfter?: string;
  serial?: number;
  now?: () => Date;
  /** The digest its signature is over (SHA-256 by default): a TSA that moved to SHA-512 when SHA-256 aged. */
  signDigest?: "sha256" | "sha512";
}

const SIGN_OIDS = {
  sha256: { digest: OID.sha256, ec: OID.ecdsaWithSha256, rsa: OID.sha256WithRsa },
  sha512: { digest: "2.16.840.1.101.3.4.2.3", ec: "1.2.840.10045.4.3.4", rsa: "1.2.840.113549.1.1.13" },
} as const;

export class FakeTsa {
  readonly key: KeyPair;
  readonly cert: Buffer;
  readonly cn: string;
  private serialNo: number;
  private n = 0;
  now: () => Date;
  readonly signDigest: "sha256" | "sha512";
  /** Every digest it was asked to stamp, with its hash. */
  readonly asked: { digest: string; hash: ImprintHash }[] = [];

  constructor(o: FakeTsaOptions = {}) {
    this.cn = o.cn ?? "MOCK ARCHIVE TSA (not a trust service)";
    this.key = o.key === "rsa" ? rsaKey() : ecKey();
    this.serialNo = o.serial ?? 501;
    this.cert = mockCert({ cn: this.cn, key: this.key, serial: this.serialNo, tsa: true, notBefore: o.notBefore ?? "2026-01-01T00:00:00Z", notAfter: o.notAfter ?? "2028-01-01T00:00:00Z" });
    this.now = o.now ?? (() => new Date("2026-12-04T10:00:00Z"));
    this.signDigest = o.signDigest ?? "sha256";
  }

  /** The SHA-256 of its certificate (hex): what a verifier pins. */
  get certSha256(): string { return sha256(this.cert).toString("hex"); }

  token(digest: Uint8Array, hash: ImprintHash = "sha256"): Buffer {
    this.asked.push({ digest: Buffer.from(digest).toString("hex"), hash });
    const tst = seq(int(1), oid("1.3.6.1.4.1.99999.2"), seq(seq(oid(IMPRINT_HASHES[hash].oid)), octets(digest)), int(++this.n), gtime(this.now().toISOString()));
    const d = this.signDigest, o = SIGN_OIDS[d];
    const attrs = set(
      seq(oid(OID.contentType), set(oid(OID.tstInfo))), seq(oid(OID.messageDigest), set(octets(createHash(d).update(tst).digest()))),
      seq(oid("1.2.840.113549.1.9.16.2.47"), set(seq(seq(seq(octets(sha256(this.cert))))))),
    );
    const signature = sign(d, attrs, this.key.privateKey);
    const sigAlg = this.key.kind === "ec" ? seq(oid(o.ec)) : seq(oid(o.rsa), der(TAG.NULL));
    const signerInfo = seq(int(1), seq(nameDer(this.cn), int(this.serialNo)), seq(oid(o.digest)), Buffer.concat([Buffer.from([0xa0]), attrs.subarray(1)]), sigAlg, octets(signature));
    const signedData = seq(int(3), set(seq(oid(o.digest))), seq(oid(OID.tstInfo), ctx(0, octets(tst))), ctx(0, this.cert), set(signerInfo));
    return seq(oid(OID.signedData), ctx(0, signedData));
  }

  /** The port src/ers/ers.ts takes. */
  stamp = async (digest: Buffer, hash: ImprintHash): Promise<Buffer> => this.token(digest, hash);
}
