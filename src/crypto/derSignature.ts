// The one encoding of an ES256 (P-256 ECDSA) signature a passkey makes: DER, SEQUENCE { INTEGER r, INTEGER s }, each
// INTEGER positive and minimal (no needless leading zero, no negative), short-form lengths, nothing after it. #488 (the
// weekly AI-defense fuzz run, 6 Dec 2026): @simplewebauthn/server read the envelope leniently, so the same (r, s) under
// another tag class, another SEQUENCE length or a non-minimal INTEGER verified at approval while the execution guard's
// re-check (Node's verify, strict DER) refused it. Nothing was forged; one signature had several encodings. Approval now
// refuses every encoding but this one, as the re-check already does. Pure, no dependencies: the Worker uses it too.

/** Whether `sig` is a canonical DER ECDSA signature whose r and s fit P-256 (at most 32 bytes of value each). */
export function isCanonicalEcdsaDer(sig: Uint8Array): boolean {
  // 0x30 len 0x02 lenR r 0x02 lenS s: at least 8 bytes; a P-256 signature is at most 72, so every length is short form.
  if (sig.length < 8 || sig.length > 72 || sig[0] !== 0x30 || sig[1] !== sig.length - 2) return false;
  let i = 2;
  for (let k = 0; k < 2; k++) {
    if (i + 1 >= sig.length || sig[i] !== 0x02) return false;
    const len = sig[i + 1]!;
    if (len < 1 || len > 33 || i + 2 + len > sig.length) return false;
    const v = sig.subarray(i + 2, i + 2 + len);
    if (v[0]! & 0x80) return false; // negative
    if (len > 1 && v[0] === 0x00 && !(v[1]! & 0x80)) return false; // a needless leading zero
    if (len === 33 && v[0] !== 0x00) return false; // more than 32 bytes of value
    if (v.every((b) => b === 0)) return false; // r and s are never zero
    i += 2 + len;
  }
  return i === sig.length;
}
