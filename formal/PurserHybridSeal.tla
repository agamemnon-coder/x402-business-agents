--------------------------- MODULE PurserHybridSeal ---------------------------
\* Purser's hybrid sealing against an adversary that records everything and breaks one leg after another (P03-034;
\* docs/evidence/formal-model.md; src/crypto/pqenc). Symbolic: a KEM ciphertext is a name, its shared secret is known to
\* whoever broke the leg, and the key is a hash over the inputs of HybridGuard.tla's combiner: two keys are the same only
\* when every input is. One file is sealed to the owner's key. The adversary
\*   - breaks a leg (a lattice attack on ML-KEM, a quantum computer on X25519, an attack on the second family) and then
\*     knows the shared secret of every ciphertext of that leg;
\*   - has the owner's program open any other envelope and tell what key came out (harder on Purser than it is: the
\*     program gives a plaintext to its owner only);
\*   - can always write an X25519 ciphertext in other bytes for the same secret (RFC 7748 ignores a bit; and curve points
\*     of small order), and is given the same for the second family, of which nothing is assumed. For ML-KEM it cannot
\*     (MlKemBindsItsCiphertext): decapsulation encrypts again and compares, so other bytes give another secret, whoever
\*     knows the key. X-Wing leaves ct_M out of its hash because of that, and the Exp config shows it leans on it.
\* Each Bug* constant weakens the combiner; its config must make TLC report the named violation (scripts/formal.sh).
EXTENDS HybridGuard

CONSTANTS Suite,             \* "one" (X-Wing) or "two" (X-Wing and a second family)
          MaxBroken,         \* how many legs fall
          MlKemBindsItsCiphertext, \* ML-KEM never gives one secret for two ciphertexts
          BugFirstLegOnly,   \* the key is derived from ML-KEM's secret alone
          BugOrCombiner,     \* the key is wrapped once under each leg (either opens it)
          BugXNotBound,      \* X25519's ciphertext is left out of the hash
          BugSecondNotBound  \* the second family's ciphertext is left out of the hash

Legs == LegsOf(Suite)
Hashed == CiphertextsIn(Suite) \ ((IF BugXNotBound THEN {"x"} ELSE {}) \cup (IF BugSecondNotBound THEN {"s"} ELSE {}))
InKey == IF BugFirstLegOnly THEN {"m"} ELSE SecretsIn(Suite)

VARIABLES broken,   \* the legs that fell
          asked     \* the envelope the owner's program opened for the adversary: leg -> "sealed" | "twin" | "own"

vars == <<broken, asked>>
\* An envelope's ciphertexts, by leg: the sealed file's own, a twin of it (other bytes, the same secret), or one the
\* adversary made (another secret, which it knows).
Envelope == [Legs -> {"sealed", "twin", "own"}]
Sealed == [l \in Legs |-> "sealed"]
CanTwin(l) == l # "m" \/ ~MlKemBindsItsCiphertext

Init == broken = {} /\ asked = {}
Break(l) == Cardinality(broken) < MaxBroken /\ broken' = broken \cup {l} /\ UNCHANGED asked
Ask(e) == /\ e # Sealed /\ \A l \in Legs : e[l] = "twin" => CanTwin(l)
          /\ asked = {} /\ asked' = {e} /\ UNCHANGED broken \* one is enough: what it gives away asks only whether there is one
Next == (\E l \in Legs : Break(l)) \/ \E e \in Envelope : Ask(e)
Spec == Init /\ [][Next]_vars

\* The key an envelope gives: a hash of the shared secrets and the ciphertexts that go into it.
KeyOf(e) == [secrets |-> [l \in InKey |-> IF e[l] = "own" THEN "own" ELSE "sealed"], bytes |-> [l \in Hashed |-> e[l]]]
Knows == \/ IF BugOrCombiner THEN broken # {} ELSE InKey \subseteq broken
         \/ \E e \in asked : KeyOf(e) = KeyOf(Sealed)

TypeOK == broken \subseteq Legs /\ asked \subseteq Envelope
\* The file stays secret while one leg stands.
SecretWhileOneLegStands == Knows => broken = Legs
\* Two different envelopes never give the same key: what was opened is exactly what was sealed.
KeyBindsTheEnvelope == \A e \in asked : KeyOf(e) # KeyOf(Sealed)
\* When the last leg falls the file is open (so the property above is not empty).
OpenWhenAllFall == broken = Legs => Knows
=============================================================================
