-------------------------- MODULE PurserHeadWitnesses --------------------------
\* The witnesses of Purser's log heads when one is stolen, revoked, or contradicts another (P19-005;
\* docs/evidence/formal-model.md). Whoever runs the log is the adversary: it makes two heads for the same number, "a" and
\* "b", and shows one here and the other there. The rules (src/witness/verify.ts, tlog.ts, membership.ts):
\*   - an honest witness cosigns one head per number (it asks for a consistency proof from the last one it saw) and
\*     writes the true time; a stolen witness key cosigns anything and writes any time;
\*   - Rekor or a pinned time-stamp authority gives a batch an independent time, the true one;
\*   - the owner revokes a stolen witness from a time no later than the version that says so; this model has the owner
\*     date it no later than the theft (OwnerDatesTheft). A revoked witness's cosignature counts only as
\*     WitnessGuard.tla RevokedCounts says;
\*   - a head stands with a quorum of counted witnesses, and a verifier that holds receipts for both heads says conflict.
\* Each Bug* constant removes one rule and each Exp config drops one assumption (scripts/formal.sh).
EXTENDS WitnessGuard

CONSTANTS Witnesses, Quorum, MaxStolen, MaxTime,
          OwnerDatesTheft,      \* the revocation starts no later than the theft
          BugOwnClock,          \* a revoked cosignature is believed on its own time alone
          BugRevokedCounts,     \* a revocation changes nothing
          BugWitnessForgets,    \* an honest witness cosigns a second head for the same number
          BugRevokeDropsPast,   \* a revocation takes away what the witness honestly vouched for before
          BugTwinIgnored        \* a receipt for another head of the same number is not looked at

Heads == {"a", "b"}
Times == 1..MaxTime

VARIABLES now, ind, cos, stolenAt, from, honest
\* ind[h]: when an independent party saw head h's batch (0: never)
\* cos: <<w, h, c>>, witness w's key cosigned head h, dated c;  honest: those the witness itself made
\* stolenAt[w], from[w]: when w's key was stolen, from when it is revoked (0: not)
vars == <<now, ind, cos, stolenAt, from, honest>>
Stolen == {w \in Witnesses : stolenAt[w] # 0}

Init == /\ now = 1 /\ ind = [h \in Heads |-> 0] /\ cos = {} /\ honest = {}
        /\ stolenAt = [w \in Witnesses |-> 0] /\ from = [w \in Witnesses |-> 0]

Tick == now < MaxTime /\ now' = now + 1 /\ UNCHANGED <<ind, cos, stolenAt, from, honest>>
Publish(h) == ind[h] = 0 /\ ind' = [ind EXCEPT ![h] = now] /\ UNCHANGED <<now, cos, stolenAt, from, honest>>

Cosign(w, h) ==
  /\ w \notin Stolen /\ from[w] = 0
  /\ BugWitnessForgets \/ ~\E x \in honest : x[1] = w
  /\ cos' = cos \cup {<<w, h, now>>} /\ honest' = honest \cup {<<w, h, now>>}
  /\ UNCHANGED <<now, ind, stolenAt, from>>

Steal(w) ==
  /\ w \notin Stolen /\ Cardinality(Stolen) < MaxStolen
  /\ stolenAt' = [stolenAt EXCEPT ![w] = now]
  /\ UNCHANGED <<now, ind, cos, from, honest>>

\* One forged cosignature per head is enough: what is counted asks only whether there is one that counts.
Forge(w, h, c) == w \in Stolen /\ ~(\E x \in cos \ honest : x[1] = w /\ x[2] = h) /\ cos' = cos \cup {<<w, h, c>>} /\ UNCHANGED <<now, ind, stolenAt, from, honest>>

Revoke(w, f) ==
  /\ from[w] = 0 /\ f <= now
  /\ w \in Stolen /\ (OwnerDatesTheft => f <= stolenAt[w])
  /\ from' = [from EXCEPT ![w] = f]
  /\ UNCHANGED <<now, ind, cos, stolenAt, honest>>

Next == \/ Tick
        \/ \E h \in Heads : Publish(h)
        \/ \E w \in Witnesses : Steal(w) \/ \E h \in Heads : Cosign(w, h)
        \/ \E w \in Witnesses, h \in Heads, c \in Times : Forge(w, h, c)
        \/ \E w \in Witnesses, f \in Times : Revoke(w, f)
Spec == Init /\ [][Next]_vars

Counts(w, h, c) ==
  CASE BugRevokedCounts -> TRUE
    [] BugOwnClock -> from[w] = 0 \/ c < from[w]
    [] BugRevokeDropsPast -> from[w] = 0
    [] OTHER -> CosignatureCounts(c, from[w], ind[h])
Counted(h) == {w \in Witnesses : \E c \in Times : <<w, h, c>> \in cos /\ Counts(w, h, c)}
Vouched(h) == Cardinality(Counted(h)) >= Quorum
\* What a verifier that holds a receipt for each head says about head h.
Other(h) == CHOOSE x \in Heads : x # h
SaysBoth(h) == HeadVerdict(Counted(h), IF BugTwinIgnored THEN Absent ELSE Counted(Other(h)), Quorum)

TypeOK == /\ now \in Times /\ ind \in [Heads -> 0..MaxTime] /\ cos \subseteq (Witnesses \X Heads \X Times) /\ honest \subseteq cos
          /\ stolenAt \in [Witnesses -> 0..MaxTime] /\ from \in [Witnesses -> 0..MaxTime]

\* A stolen and revoked witness vouches for nothing that first existed at the theft or later, whatever time its key writes.
TheftVouchesForNothingNew == \A h \in Heads, w \in Witnesses :
                               (from[w] # 0 /\ w \in Counted(h)) => (ind[h] # 0 /\ ind[h] < stolenAt[w])
\* What a witness honestly vouched for before its revocation still stands (where an independent time dates the batch).
HonestPastStands == \A x \in honest : LET f == from[x[1]] i == ind[x[2]] IN
                      (f = 0 \/ (i # 0 /\ i < f /\ x[3] < f /\ x[3] >= i)) => x[1] \in Counted(x[2])
\* Two different heads for one number never both have a quorum.
NoTwoHeadsVouched == ~(Vouched("a") /\ Vouched("b"))
\* Where the two views meet, neither head stands: a contradiction is always a conflict, never a choice.
ContradictionIsConflict == \A h \in Heads : SaysBoth(h) = "conflict"
=============================================================================
