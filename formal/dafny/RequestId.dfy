// The payout request id (src/payouts/requestId.ts): the rail's idempotency key, derived so a ledger restored from a
// backup sends the same id again and Airwallex refuses a second transfer (P19-012).
//
//   uuidOf(seed)                 a v5-shaped UUID of SHA-256(seed)'s 64 lowercase hex digits
//   attempt 0                    uuidOf("purser:payout:1:" ++ companyKey ++ "\n" ++ billKey)
//   attempt k                    uuidOf("purser:replacement:1:" ++ id of attempt k-1)
//
// Proven here, for every input: (1) the UUID's shape (36 characters, dashes in place, version 5, variant 8/9/a/b), so
// Airwallex takes it; (2) the payout seed is injective in (company key, bill) for a 64-hex company key, so two
// companies or two bills never share a seed; (3) a payout seed is never a replacement seed (domain separation), so an
// attempt's id never collides by construction with another attempt's seed; (4) attempt k's id is exactly k
// replacements of attempt 0's, so a restored ledger that counts the same closed attempts derives the same id. SHA-256
// itself is not modelled: that equal seeds give equal ids, and distinct seeds distinct ids, rests on the hash.

module RequestId {
  type Str = seq<char>

  predicate IsLowerHex(c: char) { ('0' <= c <= '9') || ('a' <= c <= 'f') }
  predicate HexDigest(h: Str) { |h| == 64 && forall i :: 0 <= i < |h| ==> IsLowerHex(h[i]) }

  function HexValue(c: char): nat
    requires IsLowerHex(c)
  {
    if '0' <= c <= '9' then (c as int - '0' as int) as nat else (c as int - 'a' as int + 10) as nat
  }

  function HexChar(v: nat): char
    requires v < 16
  {
    if v < 10 then (('0' as int) + v) as char else (('a' as int) + v - 10) as char
  }

  /** ((parseInt(h[16], 16) & 3) | 8).toString(16): the low two bits of the digit, with bit 3 set. */
  function Variant(c: char): char
    requires IsLowerHex(c)
  {
    HexChar(HexValue(c) % 4 + 8)
  }

  /** The UUID uuidOf builds from the digest's hex: h[0..8]-h[8..12]-5h[13..16]-Vh[17..20]-h[20..32]. */
  function Uuid(h: Str): Str
    requires HexDigest(h)
  {
    h[0..8] + "-" + h[8..12] + "-" + "5" + h[13..16] + "-" + [Variant(h[16])] + h[17..20] + "-" + h[20..32]
  }

  lemma UuidShape(h: Str)
    requires HexDigest(h)
    ensures |Uuid(h)| == 36
    ensures Uuid(h)[8] == '-' && Uuid(h)[13] == '-' && Uuid(h)[18] == '-' && Uuid(h)[23] == '-'
    ensures Uuid(h)[14] == '5'
    ensures Uuid(h)[19] in {'8', '9', 'a', 'b'}
    ensures forall i :: 0 <= i < 36 && i !in {8, 13, 18, 23} ==> IsLowerHex(Uuid(h)[i])
  {
    var v := HexValue(h[16]) % 4 + 8;
    assert Variant(h[16]) == HexChar(v);
  }

  const PayoutPrefix: Str := "purser:payout:1:"
  const ReplacementPrefix: Str := "purser:replacement:1:"

  function PayoutSeed(companyKey: Str, bill: Str): Str { PayoutPrefix + companyKey + "\n" + bill }
  function ReplacementSeed(previous: Str): Str { ReplacementPrefix + previous }

  /** Two companies or two bills never share a payout seed: the 64-hex key has a fixed length and holds no newline. */
  lemma PayoutSeedInjective(k1: Str, b1: Str, k2: Str, b2: Str)
    requires HexDigest(k1) && HexDigest(k2)
    requires PayoutSeed(k1, b1) == PayoutSeed(k2, b2)
    ensures k1 == k2 && b1 == b2
  {
    var s := PayoutSeed(k1, b1);
    var n := |PayoutPrefix|;
    assert s[n..n + 64] == k1;
    assert PayoutSeed(k2, b2)[n..n + 64] == k2;
    assert s[n + 65..] == b1;
    assert PayoutSeed(k2, b2)[n + 65..] == b2;
  }

  /** A payout seed is never a replacement seed: they differ at the eighth character ("purser:p" and "purser:r"). */
  lemma DomainSeparated(k: Str, b: Str, previous: Str)
    ensures PayoutSeed(k, b) != ReplacementSeed(previous)
  {
    assert PayoutSeed(k, b)[7] == 'p';
    assert ReplacementSeed(previous)[7] == 'r';
  }

  /** The id of attempt `attempt`, with the hash left abstract as any function from seeds to digests. */
  function AttemptId(hash: Str -> Str, companyKey: Str, bill: Str, attempt: nat): Str
    requires forall s :: HexDigest(hash(s))
  {
    if attempt == 0 then Uuid(hash(PayoutSeed(companyKey, bill)))
    else Uuid(hash(ReplacementSeed(AttemptId(hash, companyKey, bill, attempt - 1))))
  }

  /** A ledger restored with the same company key and the same count of closed attempts derives the same id. */
  lemma RestoreDerivesSameId(hash: Str -> Str, k: Str, b: Str, closedHere: nat, closedRestored: nat)
    requires forall s :: HexDigest(hash(s))
    requires closedHere == closedRestored
    ensures AttemptId(hash, k, b, closedHere) == AttemptId(hash, k, b, closedRestored)
  {
  }

  /** Attempt k+1 is the one replacement of attempt k: what src/executors/replaceFailed.ts sends after a failure. */
  lemma NextAttemptIsReplacement(hash: Str -> Str, k: Str, b: Str, attempt: nat)
    requires forall s :: HexDigest(hash(s))
    ensures AttemptId(hash, k, b, attempt + 1) == Uuid(hash(ReplacementSeed(AttemptId(hash, k, b, attempt))))
  {
  }
}
