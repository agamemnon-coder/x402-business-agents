------------------------------ MODULE HybridGuard ------------------------------
\* The rules of Purser's two hybrids as pure operators (P03-034). formal/PurserHybridSeal.tla and
\* formal/PurserLegBinding.tla run them; formal/HybridVectors.tla has TLC print what they decide, and
\* test/formal-hybrid-conformance.test.ts replays that against the code.
EXTENDS Naturals, FiniteSets

\* ---- Sealing (src/crypto/pqenc). A suite's legs, first to last: "m" ML-KEM-768 and "x" X25519 (together X-Wing), and in
\* a two-family suite "s", the second KEM.
LegsOf(suite) == IF suite = "two" THEN {"m", "x", "s"} ELSE {"m", "x"}

\* The combiner: which shared secrets and which ciphertexts the key is derived from. X-Wing hashes ss_M, ss_X, ct_X and
\* pk_X (not ct_M: ML-KEM's own secret already depends on it); the two-family combiner takes both secrets, both
\* ciphertexts and both keys (src/crypto/pqenc/kems.ts combineSecrets).
SecretsIn(suite) == LegsOf(suite)
CiphertextsIn(suite) == IF suite = "two" THEN {"m", "x", "s"} ELSE {"x"}

\* Who knows the shared secrets of the legs in `known` (from a broken leg, or its private key) derives the key only when
\* that is all of them: every other input is public.
Derives(suite, known) == SecretsIn(suite) \subseteq known

\* A changed envelope. "none": as sealed; "ct_m", "ct_x", "ct_s": that ciphertext replaced by another; "ct_x_twin": other
\* bytes for the same X25519 secret (the bit RFC 7748 ignores); "tenant": another tenant in the header; "to_one": the
\* second ciphertext dropped and the header rewritten to the one-family suite.
Changes(suite) == {"none", "ct_m", "ct_x", "ct_x_twin", "tenant"} \cup (IF suite = "two" THEN {"ct_s", "to_one"} ELSE {})
Opens(change) == change = "none"

\* ---- Enrolment: binding an ML-DSA leg to an approval passkey (src/passkey/pqLeg.ts completeLegBinding).
\* v.passkey, v.leg: whether each signed exactly this binding; v.own: this passkey has an active leg; v.others: another
\* passkey of the company has one; v.required: the company requires the leg; v.vouch: "none", "own" (this passkey's leg
\* signed it), "other" (another passkey's leg did), "forged" (names an active leg that did not sign it); v.recovery: a
\* recovery two people confirmed has cooled off.
MayBind(v) ==
  /\ v.passkey /\ v.leg
  /\ \/ ~v.own /\ ~v.others /\ ~v.required
     \/ v.vouch = "own" /\ v.own
     \/ v.vouch = "other" /\ v.others /\ ~v.own
     \/ v.vouch = "none" /\ v.recovery
=============================================================================
