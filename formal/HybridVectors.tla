----------------------------- MODULE HybridVectors -----------------------------
\* Conformance vectors for P03-034: what HybridGuard.tla (the operators PurserHybridSeal.tla and PurserLegBinding.tla run)
\* decides. TLC prints one line per vector; scripts/formal-vectors.ts --model hybrid turns them into
\* formal/vectors/hybrid.json, and test/formal-hybrid-conformance.test.ts replays each against the real code:
\*   derive   who knows the shared secrets of which legs derives a sealed file's key: src/crypto/pqenc/kems.ts
\*   open     an envelope changed in one way opens or not: openWithRecipient (src/crypto/pqenc/envelope.ts)
\*   bind     a post-quantum leg bound to a passkey or not: finishPqLeg (src/passkey/pqLeg.ts)
EXTENDS HybridGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

Verdict(b) == IF b THEN "none" ELSE "refused"
ASSUME \A suite \in {"one", "two"} : \A known \in SUBSET LegsOf(suite) :
  PrintT(<<"VECTOR", "derive", [suite |-> suite, known |-> known], Derives(suite, known), Verdict(Derives(suite, known))>>)
ASSUME \A suite \in {"one", "two"} : \A change \in Changes(suite) :
  PrintT(<<"VECTOR", "open", [suite |-> suite, change |-> change], Opens(change), Verdict(Opens(change))>>)

\* The states a company can be in: a leg active somewhere makes the leg required.
Bindings == {v \in [passkey : BOOLEAN, leg : BOOLEAN, own : BOOLEAN, others : BOOLEAN, required : BOOLEAN,
                    vouch : {"none", "own", "other", "forged"}, recovery : BOOLEAN] :
               /\ (v.own \/ v.others) => v.required
               /\ v.vouch = "own" => v.own
               /\ v.vouch = "other" => v.others
               /\ v.vouch = "forged" => v.own \/ v.others
               /\ v.recovery => v.required
               /\ (~v.passkey \/ ~v.leg) => ~v.recovery}
ASSUME \A v \in Bindings : PrintT(<<"VECTOR", "bind", v, MayBind(v), Verdict(MayBind(v))>>)
=============================================================================
