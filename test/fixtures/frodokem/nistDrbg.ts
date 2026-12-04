// The NIST PQC known-answer DRBG (rng.c of the NIST submission packages, as FrodoKEM/tests/rng.c carries it): AES-256
// in counter mode, seeded with the 48-byte seed a .rsp file lists for each count. Test-only: it reproduces the bytes
// the reference's randombytes() handed to key generation and encapsulation, so the KAT can be replayed here.
import { createCipheriv } from "node:crypto";

export class NistDrbg {
  private key = new Uint8Array(32);
  private v = new Uint8Array(16);

  constructor(seed: Uint8Array) {
    if (seed.length !== 48) throw new RangeError("a NIST KAT seed is 48 bytes");
    this.update(seed);
  }

  private block(): Uint8Array {
    for (let j = 15; j >= 0; j--) { if (this.v[j] === 0xff) this.v[j] = 0; else { this.v[j]!++; break; } }
    const c = createCipheriv("aes-256-ecb", this.key, null);
    c.setAutoPadding(false);
    return new Uint8Array(c.update(this.v));
  }

  private update(provided: Uint8Array | null): void {
    const temp = new Uint8Array(48);
    for (let i = 0; i < 3; i++) temp.set(this.block(), 16 * i);
    if (provided) for (let i = 0; i < 48; i++) temp[i]! ^= provided[i]!;
    this.key = temp.slice(0, 32);
    this.v = temp.slice(32, 48);
  }

  /** randombytes(x, xlen): one call, as the reference makes one per operation. */
  bytes(n: number): Uint8Array {
    const out = new Uint8Array(n);
    for (let off = 0; off < n; off += 16) out.set(this.block().subarray(0, Math.min(16, n - off)), off);
    this.update(null);
    return out;
  }
}
