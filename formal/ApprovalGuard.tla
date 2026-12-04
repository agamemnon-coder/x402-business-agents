------------------------------ MODULE ApprovalGuard ------------------------------
(***************************************************************************)
(* The execution guard of the approval model, as a pure operator.          *)
(*                                                                         *)
(* Guard(w) is what the guard decides from what it reads: w is a record of *)
(* its inputs (the stored terms and hash column, the approval row, the     *)
(* signatures that verify, the approver-key log it was served, the notary  *)
(* co-signature rows, the payee's cooling-off). It has no variables, so    *)
(* the same operator is used by the state machine (PurserApproval.tla) and *)
(* by the conformance vectors (ApprovalVectors.tla), which TLC evaluates   *)
(* and test/formal-approval-conformance.test.ts replays against the real   *)
(* guard functions. See docs/evidence/formal-model.md. Test money only.    *)
(*                                                                         *)
(* Signatures are facts, not bits: a leg <<l, k, t>> "verifies" exactly    *)
(* when it is in the set of signatures that exist. Who can add which facts *)
(* is the threat model (PurserApproval.tla): the CFO's device makes its    *)
(* own legs; the attacker makes any leg of its own key, and the ES256 leg  *)
(* of a CFO key only when Quantum is on; nobody but the CFO's device makes *)
(* an ML-DSA leg of a CFO key (ML-DSA unbroken). Hashes are identities.    *)
(***************************************************************************)
EXTENDS Naturals, FiniteSets, Sequences

CONSTANT Mut   \* "none", or one mutation of the guard or the executor (one control removed); see MutSet

\* The mutations: each removes exactly one control (docs/evidence/formal-model.md, "Each property fails without its control").
MutSet == {"none",
           "no_recheck",          \* the execution guard trusts status APPROVED and re-checks nothing
           "trust_hash_column",   \* the signature is checked over the stored hash column, not the hash of the stored terms
           "resend_new_id",       \* after an ambiguous answer, send again under a new request id instead of look-up and adopt
           "row_after_call",      \* the payout row is written after the bank call, not SUBMITTING before it
           "no_notary",           \* no notary quorum check
           "count_rows",          \* co-signature rows counted, not distinct notary keys
           "no_cosig_verify",     \* a co-signature row counts without verifying the notary's signature
           "no_kt",               \* keys read from the database's passkeys table, not the transparency log
           "no_consistency",      \* the log Purser is served is used without checking it is consistent with the witnessed head
           "no_downgrade_check",  \* the legs required are the legs the approval row carries, not the legs its logged key type needs
           "no_payee_cooling",    \* a new payee is paid before its cooling-off ends
           "no_tpm",              \* assumption, not a control in code: the attacker's code can call the bank itself
           "tierB_needs_two"}     \* liveness: tier B asks 2 notaries instead of 1 of {N1, N2}
ASSUME Mut \in MutSet

T == {"t0", "t1", "t2"}     \* t0 the terms as proposed; t1 another amount to the same payee; t2 a new payee
K == {"kC", "kH", "kA"}     \* the CFO's classical key (ES256), the CFO's hybrid key (ES256 + ML-DSA), the attacker's key
CfoKeys == {"kC", "kH"}
Legs == {"es", "ml"}        \* ES256 (classical) and ML-DSA (FIPS 204) legs of a passkey approval
N == {"N1", "N2", "N3"}     \* N1 the Windows VPS, N2 the Linux node, N3 the offline recovery notary
Tiers == {"A", "B", "C"}    \* A: at or below the CFO's solo limit; B: above it; C: above the high threshold

PayeeOf(t) == IF t = "t2" THEN "new" ELSE "old"

\* The notaries that count in a tier, and how many distinct ones it needs (src/notary/guard.ts, tierOf / countedNotaries).
From(tr) == CASE tr = "A" -> {} [] tr = "B" -> {"N1", "N2"} [] tr = "C" -> {"N1", "N2", "N3"}
NeedK(tr) == CASE tr = "A" -> 0
               [] tr = "B" -> IF Mut = "tierB_needs_two" THEN 2 ELSE 1
               [] tr = "C" -> 2
\* What the policy really asks (the properties use this, never the mutated one).
TrueNeedK(tr) == CASE tr = "A" -> 0 [] tr = "B" -> 1 [] tr = "C" -> 2

NoAppr == [t |-> "none", k |-> "none", legs |-> {}]

-----------------------------------------------------------------------------
(* The approver-key log (key transparency): a sequence of entries. *)

Entry(ev, k, ty, how) == [ev |-> ev, k |-> k, ty |-> ty, how |-> how]
EnrolIdx(L, k) == {i \in 1..Len(L) : L[i].ev = "enrol" /\ L[i].k = k}
InLog(L, k) == EnrolIdx(L, k) # {}
Ty(L, k) == L[CHOOSE i \in EnrolIdx(L, k) : TRUE].ty
How(L, k) == L[CHOOSE i \in EnrolIdx(L, k) : TRUE].how
Revoked(L, k) == \E i \in 1..Len(L) : L[i].ev = "revoke" /\ L[i].k = k
\* The tenant went hybrid: a hybrid key the CFO endorsed is in the log. From then on, only hybrid keys approve.
TenantHybrid(L) == \E i \in 1..Len(L) : L[i].ev = "enrol" /\ L[i].ty = "hybrid" /\ L[i].how = "endorsed"
\* Active: enrolled, not revoked, and either endorsed by the CFO's key or past its cooling-off (an operator's enrolment).
Active(L, k, cooled) == InLog(L, k) /\ ~Revoked(L, k) /\ (How(L, k) = "endorsed" \/ k \in cooled)
\* The legs a key must show: both once the tenant is hybrid or the key is hybrid; ES256 alone only for a classical
\* key of a classical tenant. A classical key of a hybrid tenant approves nothing (no downgrade).
Req(L, k) == IF TenantHybrid(L) \/ Ty(L, k) = "hybrid" THEN Legs ELSE {"es"}
KeyTypeOk(L, k) == TenantHybrid(L) => Ty(L, k) = "hybrid"

-----------------------------------------------------------------------------
(* The guard. w: [t, sha, appr, sigs, log, logOk, cooled, rows, cos, payee, tier, dbKeys, dbType] *)

\* The terms the signature is checked over: the hash of the stored terms (recomputed), or with the mutation the
\* stored hash column.
SignedT(w) == IF Mut = "trust_hash_column" THEN w.sha ELSE w.t

\* hashFirst / signedHashRefusal (src/policy/hashFirst.ts): an approval on record, the stored terms hashing to the
\* stored hash and to the approved hash.
HashOk(w) ==
    /\ w.appr # NoAppr
    /\ w.appr.t = SignedT(w)
    /\ (Mut = "trust_hash_column" \/ w.t = w.sha)

\* The approval key: in the approver-key log Purser was served, the log consistent with the head the witness and
\* the CFO's devices hold, active, of a type the tenant allows. With "no_kt", the database's passkeys table instead.
KeyOk(w) ==
    LET k == w.appr.k IN
    IF Mut = "no_kt" THEN k \in w.dbKeys
    ELSE /\ (w.logOk \/ Mut = "no_consistency")
         /\ Active(w.log, k, w.cooled)
         /\ (Mut = "no_downgrade_check" \/ KeyTypeOk(w.log, k))

\* Every leg the key's type requires verifies over exactly the terms (approvalSignatureRefusal, and the hybrid
\* passkey's two legs). With "no_downgrade_check", the legs the approval row carries are taken as the requirement.
ReqLegs(w) ==
    LET k == w.appr.k IN
    CASE Mut = "no_downgrade_check" -> w.appr.legs
      [] Mut = "no_kt" -> IF w.dbType[k] = "hybrid" THEN Legs ELSE {"es"}
      [] OTHER -> Req(w.log, k)
LegsOk(w) == ReqLegs(w) # {} /\ \A l \in ReqLegs(w) : <<l, w.appr.k, SignedT(w)>> \in w.sigs

\* notaryRefusal (src/notary/guard.ts): enough distinct pinned notaries of the tier co-signed exactly these terms.
Counted(w) == {n \in From(w.tier[w.t]) :
                 \E c \in {1, 2} : <<n, w.t, c>> \in w.rows /\ (Mut = "no_cosig_verify" \/ <<n, w.t>> \in w.cos)}
QuorumOk(w) ==
    CASE Mut = "no_notary" -> TRUE
      [] Mut = "count_rows" ->
           Cardinality({r \in w.rows : r[1] \in From(w.tier[w.t]) /\ r[2] = w.t /\ <<r[1], w.t>> \in w.cos})
             >= NeedK(w.tier[w.t])
      [] OTHER -> Cardinality(Counted(w)) >= NeedK(w.tier[w.t])

\* New-payee cooling-off: a payee added less than the cooling-off ago (or vetoed) is not paid.
PayeeOk(w) == PayeeOf(w.t) = "old" \/ w.payee = "passed" \/ Mut = "no_payee_cooling"

Guard(w) == HashOk(w) /\ KeyOk(w) /\ LegsOk(w) /\ QuorumOk(w) /\ PayeeOk(w)

\* Which check refuses first, for the conformance vectors (the real code names its reason in words).
FirstRefusal(w) ==
    CASE ~HashOk(w) -> "hash"
      [] ~KeyOk(w) -> "key"
      [] ~LegsOk(w) -> "legs"
      [] ~QuorumOk(w) -> "quorum"
      [] ~PayeeOk(w) -> "payee"
      [] OTHER -> "none"
=============================================================================
