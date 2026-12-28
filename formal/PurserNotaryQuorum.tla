-------------------------- MODULE PurserNotaryQuorum --------------------------
\* The approval notaries when a notary's key is stolen, revoked, and says one thing here and another there (P19-005;
\* docs/evidence/formal-model.md). formal/PurserApproval.tla has the quorum of honest notaries; this model adds what
\* happens around a theft:
\*   - one bill has one request id; the CFO may sign two versions of its terms, one after the other;
\*   - an honest notary co-signs only terms the CFO signed, and never two different terms under one request id
\*     (notary/src/notarize.ts, "never twice"); a stolen key signs anything;
\*   - the owner reports the laptop: the key is revoked in the company's ledger, and the report is kept outside it
\*     (device_revocations, cloud/src/deviceLost.ts);
\*   - the ledger may be brought back to an earlier point; the engine takes the kept revocations again before it acts
\*     (cloud/src/keylog/revocations.ts);
\*   - the guard counts distinct notaries that still count, over exactly the stored terms (WitnessGuard.tla), beside the
\*     CFO's own signature; the bank makes one transfer per request id.
\* Each Bug* constant removes one rule; its config must make TLC report the named violation (scripts/formal.sh).
EXTENDS WitnessGuard

CONSTANTS Notaries, From, K,    \* the notaries, those of this payment's tier, how many it needs
          Terms,                \* the versions of the bill's terms
          MaxStolen,            \* how many notary keys the thief gets
          BugCountRevoked,      \* a revoked key's co-signature still counts
          BugRestoreForgets,    \* a restored ledger acts without the kept revocations
          BugAnyTerms,          \* a co-signature over other terms of the same request counts too
          BugNotarySignsTwice   \* an honest notary co-signs a second version under the same request id

VARIABLES cfo,      \* the terms the CFO signed
          said,     \* <<n, t>>: notary n's key co-signed t
          stolen,   \* the notaries whose key the thief holds
          revoked,  \* the ledger's revocations
          kept,     \* the revocations kept outside the ledger
          backup,   \* the ledger's revocations at the point it can be brought back to
          paid,     \* the transfers at the bank: <<terms, the notaries counted, honest notaries that co-signed those terms>>
          bad       \* a payment counted a notary the owner had revoked

vars == <<cfo, said, stolen, revoked, kept, backup, paid, bad>>

Init == /\ cfo = {} /\ said = {} /\ stolen = {} /\ revoked = {} /\ kept = {} /\ backup = {} /\ paid = {} /\ bad = FALSE

CfoSigns(t) == cfo' = cfo \cup {t} /\ UNCHANGED <<said, stolen, revoked, kept, backup, paid, bad>>

Cosign(n, t) ==
  /\ n \notin stolen
  /\ t \in cfo
  /\ BugNotarySignsTwice \/ ~\E u \in Terms : u # t /\ <<n, u>> \in said
  /\ said' = said \cup {<<n, t>>}
  /\ UNCHANGED <<cfo, stolen, revoked, kept, backup, paid, bad>>

Steal(n) ==
  /\ Cardinality(stolen) < MaxStolen
  /\ stolen' = stolen \cup {n}
  /\ UNCHANGED <<cfo, said, revoked, kept, backup, paid, bad>>

Forge(n, t) == n \in stolen /\ said' = said \cup {<<n, t>>} /\ UNCHANGED <<cfo, stolen, revoked, kept, backup, paid, bad>>

\* The owner's report: recorded outside first, then in the ledger (cloud/src/app.ts).
Revoke(n) ==
  /\ revoked' = revoked \cup {n} /\ kept' = kept \cup {n}
  /\ UNCHANGED <<cfo, said, stolen, backup, paid, bad>>

Snapshot == backup' = revoked /\ UNCHANGED <<cfo, said, stolen, revoked, kept, paid, bad>>
\* The ledger brought back, and what the engine takes again as it opens.
Restore == /\ revoked' = (IF BugRestoreForgets THEN backup ELSE backup \cup kept)
           /\ UNCHANGED <<cfo, said, stolen, kept, backup, paid, bad>>

\* What is on record for the stored terms t, as the guard reads it.
Cos(t) == [n \in Notaries |-> IF <<n, t>> \in said \/ (BugAnyTerms /\ \E u \in Terms : <<n, u>> \in said) THEN "this"
                              ELSE IF \E u \in Terms : <<n, u>> \in said THEN "other" ELSE "none"]
Gone == [n \in Notaries |-> IF n \in revoked /\ ~BugCountRevoked THEN "revoked" ELSE "no"]

Pay(t) ==
  /\ t \in cfo
  /\ NotaryQuorum(Cos(t), Gone, From, K)
  /\ LET counted == CountedNotaries(Cos(t), Gone, From) IN
       /\ bad' = (bad \/ counted \cap kept # {})
       /\ paid' = IF paid = {} THEN {<<t, counted, {n \in counted \ stolen : <<n, t>> \in said}>>} ELSE paid \* one transfer per request id
  /\ UNCHANGED <<cfo, said, stolen, revoked, kept, backup>>

Next == \/ \E t \in Terms : CfoSigns(t) \/ Pay(t)
        \/ \E n \in Notaries, t \in Terms : Cosign(n, t) \/ Forge(n, t)
        \/ \E n \in Notaries : Steal(n) \/ Revoke(n)
        \/ Snapshot \/ Restore

Spec == Init /\ [][Next]_vars

TypeOK == /\ cfo \subseteq Terms /\ said \subseteq (Notaries \X Terms)
          /\ stolen \subseteq Notaries /\ revoked \subseteq Notaries /\ kept \subseteq Notaries /\ backup \subseteq Notaries
          /\ Cardinality(paid) <= 1 /\ bad \in BOOLEAN

\* From the owner's report on, no payment leans on that key: not on what it signs later, not on what it signed before,
\* and not after the ledger was brought back to a point before the report.
NoRevokedNotaryCounts == ~bad
\* Fewer stolen keys than the tier needs: every payment has an honest notary that co-signed exactly its terms.
HonestNotaryBehindPayment == \A p \in paid : p[3] # {}
\* An honest notary never contradicts itself: one version of the terms per request id.
HonestNeverContradicts == \A n \in Notaries \ stolen : Cardinality({t \in Terms : <<n, t>> \in said}) <= 1
\* Whatever the notaries say, and however many keys are stolen: only terms the CFO signed.
OnlyTermsTheCfoSigned == \A p \in paid : p[1] \in cfo
=============================================================================
