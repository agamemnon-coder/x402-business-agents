---------------------------- MODULE WitnessVectors ----------------------------
\* Conformance vectors for P19-005: what WitnessGuard.tla (the operators PurserNotaryQuorum.tla and
\* PurserHeadWitnesses.tla run) decides. TLC evaluates the ASSUMEs and prints one line per vector;
\* scripts/formal-vectors.ts --model witness turns them into formal/vectors/witness-guard.json, and
\* test/formal-witness-conformance.test.ts replays each against the real code. Three groups:
\*   notary   what is on record from N1, N2, N3 and which key was revoked, is on a lost laptop, or on one not attested;
\*            tier B needs 1 of N1, N2; tier C needs 2 of the three: notaryRefusalDetail (src/notary/guard.ts)
\*   witness  w1 (perhaps revoked) dates its cosignature c1, w2 cosigned or not, and an independent time or none:
\*            verifyBatch (src/witness/verify.ts)
\*   twin     receipts for the head at hand and for another head of the same number: verifyTreeHead
EXTENDS WitnessGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

TierFrom(tier) == IF tier = "B" THEN {"N1", "N2"} ELSE {"N1", "N2", "N3"}
Need(tier) == IF tier = "B" THEN 1 ELSE 2

Gones == {[N1 |-> a, N2 |-> b, N3 |-> "no"] : a \in {"no", "revoked"}, b \in {"no", "revoked", "lost", "unattested"}}
NotaryViews == {[tier |-> "B", cos |-> [N1 |-> a, N2 |-> b, N3 |-> "none"], gone |-> g] :
                   a \in {"none", "this", "other"}, b \in {"none", "this", "other"}, g \in Gones}
               \cup {[tier |-> "C", cos |-> [N1 |-> a, N2 |-> b, N3 |-> c], gone |-> g] :
                   a \in {"this", "other"}, b \in {"none", "this", "other"}, c \in {"none", "this"}, g \in Gones}

ASSUME \A v \in NotaryViews :
  PrintT(<<"VECTOR", "notary", v, NotaryQuorum(v.cos, v.gone, TierFrom(v.tier), Need(v.tier)),
           NotaryVerdict(v.cos, v.gone, TierFrom(v.tier), Need(v.tier))>>)

\* c1 = 0: w1 did not cosign. At least one of the two did, or there is no head-log part to check.
WitnessViews == {v \in [c1 : 0..3, w2 : BOOLEAN, from : 0..3, ind : 0..3, quorum : 1..2] : v.c1 # 0 \/ v.w2}
CountedIn(v) == (IF v.c1 # 0 /\ CosignatureCounts(v.c1, v.from, v.ind) THEN {"w1"} ELSE {}) \cup (IF v.w2 THEN {"w2"} ELSE {})
ASSUME \A v \in WitnessViews :
  PrintT(<<"VECTOR", "witness", v, Cardinality(CountedIn(v)) >= v.quorum,
           IF CountedIn(v) = {} THEN "nobody" ELSE IF CountedIn(v) = {"w1"} THEN "w1" ELSE IF CountedIn(v) = {"w2"} THEN "w2" ELSE "w1 w2">>)

Receipts == {Absent, {"w1"}, {"w2"}, {"w1", "w2"}}
TwinViews == [own : Receipts, twin : Receipts, quorum : 1..2]
ASSUME \A v \in TwinViews :
  PrintT(<<"VECTOR", "twin", v, HeadVerdict(v.own, v.twin, v.quorum) = "witnessed", HeadVerdict(v.own, v.twin, v.quorum)>>)
=============================================================================
