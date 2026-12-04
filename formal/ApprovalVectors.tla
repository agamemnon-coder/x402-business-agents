------------------------------ MODULE ApprovalVectors ------------------------------
(***************************************************************************)
(* Conformance vectors: what the model's guard (ApprovalGuard.tla, the     *)
(* same operator PurserApproval.tla runs) decides on a set of inputs.      *)
(* TLC evaluates the ASSUME below and prints one line per vector;          *)
(* scripts/formal-vectors.ts turns them into formal/vectors/               *)
(* approval-guard.json, which test/formal-approval-conformance.test.ts     *)
(* replays against the real guard functions (beginExecution, hashFirst).   *)
(* npm run formal fails while the committed file differs from what TLC     *)
(* prints, so the vectors are always the model's.                          *)
(*                                                                         *)
(* Groups: "base" exercises what the guard on this branch implements (the  *)
(* hash re-check, the passkey signature over the exact terms, a revoked or *)
(* unknown key); "hybrid", "keylog", "notary" and "payee" exercise the     *)
(* rules of 4 December that are bound when their code lands (the test      *)
(* fails if that code is in the tree and its group is not bound).          *)
(***************************************************************************)
EXTENDS ApprovalGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

BaseLog == <<Entry("enrol", "kC", "classical", "endorsed")>>
HybLog == <<Entry("enrol", "kC", "classical", "endorsed"), Entry("enrol", "kH", "hybrid", "endorsed"),
            Entry("revoke", "kC", "none", "none")>>
TierOf(a) == [t0 |-> a, t1 |-> a, t2 |-> a]
DbT == [kC |-> "classical", kH |-> "hybrid", kA |-> "classical"]

\* A view with the defaults: classical tenant, consistent log, no rows, payee not added, tier A.
V(t, sha, appr, sigs, log, logOk, cooled, rows, cos, payee, tr) ==
    [t |-> t, sha |-> sha, appr |-> appr, sigs |-> sigs, log |-> log, logOk |-> logOk, cooled |-> cooled,
     rows |-> rows, cos |-> cos, payee |-> payee, tier |-> tr, dbKeys |-> {"kC"}, dbType |-> DbT]
Appr(t, k) == [t |-> t, k |-> k, legs |-> Legs]
Good(t) == {<<"es", "kC", t>>}

Base ==
    {[g |-> "base", w |-> V(t, sha, a, IF sig /\ a # NoAppr THEN {<<"es", a.k, a.t>>} ELSE {},
                            IF rev THEN Append(BaseLog, Entry("revoke", "kC", "none", "none")) ELSE BaseLog,
                            TRUE, {}, {}, {}, "absent", TierOf("A"))] :
        t \in {"t0", "t1"}, sha \in {"t0", "t1"},
        a \in {NoAppr} \cup {Appr(u, k) : u \in {"t0", "t1"}, k \in {"kC", "kA"}},
        sig \in BOOLEAN, rev \in BOOLEAN}

Hybrid ==
    {[g |-> "hybrid", w |-> V("t0", "t0", Appr("t0", k), s, HybLog, TRUE, {}, {}, {}, "absent", TierOf("A"))] :
        k \in {"kC", "kH"}, s \in SUBSET {<<"es", "kH", "t0">>, <<"ml", "kH", "t0">>, <<"es", "kC", "t0">>}}

KLogs == {Append(BaseLog, Entry("enrol", "kA", ty, "operator")) : ty \in {"classical", "hybrid"}}
         \cup {BaseLog \o <<Entry("enrol", "kA", "classical", "operator"), Entry("revoke", "kA", "none", "none")>>}
KeyLog ==
    {[g |-> "keylog", w |-> V("t0", "t0", Appr("t0", k), {<<"es", k, "t0">>, <<"ml", k, "t0">>}, L, ok, c, {}, {},
                              "absent", TierOf("A"))] :
        k \in {"kC", "kA"}, L \in KLogs, ok \in BOOLEAN, c \in {{}, {"kA"}}}

Notary ==
    {[g |-> "notary", w |-> V("t0", "t0", Appr("t0", "kC"), Good("t0"), BaseLog, TRUE, {}, r, c, "absent", TierOf(a))] :
        a \in {"B", "C"},
        r \in SUBSET {<<"N1", "t0", 1>>, <<"N1", "t0", 2>>, <<"N2", "t0", 1>>, <<"N3", "t0", 1>>},
        c \in SUBSET {<<"N1", "t0">>, <<"N2", "t0">>, <<"N3", "t0">>}}

Payee ==
    {[g |-> "payee", w |-> V(t, t, Appr(t, "kC"), Good(t), BaseLog, TRUE, {}, {}, {}, p, TierOf("A"))] :
        t \in {"t0", "t2"}, p \in {"absent", "cooling", "passed", "vetoed"}}

Vectors == Base \cup Hybrid \cup KeyLog \cup Notary \cup Payee

ASSUME Mut = "none"
ASSUME \A v \in Vectors : PrintT(<<"VECTOR", v.g, v.w, Guard(v.w), FirstRefusal(v.w)>>)
=============================================================================
