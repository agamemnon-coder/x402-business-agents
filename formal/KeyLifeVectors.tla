---------------------------- MODULE KeyLifeVectors ----------------------------
\* Conformance vectors for P19-015: what KeyLifeGuard.tla (the operators PurserKeyLifecycle.tla runs) decides on every
\* case. TLC prints one line per vector; scripts/formal-vectors.ts --model keylife turns them into
\* formal/vectors/key-life.json, and test/formal-key-life-conformance.test.ts replays each against the engine:
\*   enrol    the company's other key and what vouches for the new one: passkeyFinish (src/engine/host.ts)
\*   stop     a veto or a removal, by the key's own person or another, with or without another key of theirs: revokeKey
\*   approve  a payment signed by a key in each state: approve
EXTENDS KeyLifeGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

Grants(there) == {"none", "cosigned", "recovered"} \cup (IF there = "none" THEN {} ELSE {"endorsed"})
                 \cup (IF there = "active" THEN {"endorsed_revoked"} ELSE {})
ASSUME \A there \in {"none", "revoked", "cooling", "active"} : \A grant \in Grants(there) :
  LET how == EnrolHow(there, grant) IN
    PrintT(<<"VECTOR", "enrol", [there |-> there, grant |-> grant, waits |-> how # "refused" /\ CoolsOff(how)], how # "refused", how>>)

ASSUME \A v \in [mode : {"veto", "own"}, state : {"cooling", "active", "revoked"}, own : BOOLEAN, trusted : BOOLEAN] :
  PrintT(<<"VECTOR", "stop", v, MayStop(v.mode, v.state, v.own, v.trusted), IF MayStop(v.mode, v.state, v.own, v.trusted) THEN "none" ELSE "refused">>)

ASSUME \A s \in {"cooling", "active", "revoked"} :
  PrintT(<<"VECTOR", "approve", [state |-> s], MayApprove(s), IF MayApprove(s) THEN "none" ELSE "refused">>)
=============================================================================
