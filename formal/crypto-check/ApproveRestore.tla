--------------------------- MODULE ApproveRestore ---------------------------
\* One payment's life under a two-legged approval, in one small model: approve, change, revoke, restore, execute.
\* It is a model of the RULES, not of the code: no conformance vectors tie it to TypeScript
\* (formal/crypto-check/README.md). It adds to the models beside it the one thing none of them has: the ledger
\* brought back to an earlier copy at any moment, while the bank, the outside list of revocations and the signatures an
\* attacker has already seen do not go back.
\*
\* The person approves with a key k; one approval is two signatures over the same terms, leg "es" (ES256 passkey) and
\* leg "pq" (ML-DSA-87). The two are separate elements here so that losing one, forging one or mixing two approvals is
\* expressible.
\*
\* The attacker: may rewrite the stored terms at any time; may copy any signature it has seen back into the ledger; and
\* may forge every leg in ForgedLegs ({"es"} is the quantum attacker). It cannot forge a leg outside ForgedLegs, cannot
\* write at the bank and cannot remove a line from the outside list of revocations.
\*
\* Each Bug* constant removes one rule; its config must make TLC report the named violation (run.sh).
EXTENDS Naturals, FiniteSets, Sequences

CONSTANTS Payments,          \* payments, each with its own invoice and request id
          Terms,             \* the possible terms of a payment
          Keys,              \* the person's approval keys, both legs each
          ForgedLegs,        \* the legs the attacker can forge
          MaxRestores,       \* how often the ledger goes back
          BugOneLeg,         \* the guard counts an approval by its first leg only
          BugNoTermsCheck,   \* the guard does not compare the stored terms with the signed ones
          BugNoPaymentInSig, \* what is signed does not name the payment
          BugNoRevokeCheck,  \* the guard does not ask whether the key still stands
          BugForgetOnRestore,\* a restore does not read the outside list of revocations again
          BugLegTermsApart,  \* the terms the second leg signed are not compared with the stored ones
          BugFreshRequestId  \* a send after a restore uses a new request id

VARIABLES terms,     \* payment -> the terms the ledger holds now
          sigs,      \* the signatures the ledger holds
          revoked,   \* the keys the ledger holds as revoked
          state,     \* payment -> "open" | "running" | "paid", as the ledger holds it
          backup,    \* the copy a restore brings back
          outRevoked,\* the revocations kept outside the ledger; never goes back
          seen,      \* every signature ever made or forged; never goes back
          approved,  \* ghost: what the person really approved, <<payment, terms, key>>
          bank,      \* the transfers at the bank: [pay, terms, rid]
          restores,  \* how many restores there were
          badKey     \* ghost: a create left on a key that was revoked before it

ledger == <<terms, sigs, revoked, state>>
vars == <<terms, sigs, revoked, state, backup, outRevoked, seen, approved, bank, restores, badKey>>

Legs == {"es", "pq"}
Sig == [pay : Payments, terms : Terms, key : Keys, leg : Legs]
Copy(t, s, r, st) == [terms |-> t, sigs |-> s, revoked |-> r, state |-> st]

T0 == CHOOSE t \in Terms : TRUE

Init == /\ terms = [p \in Payments |-> T0]
        /\ sigs = {}
        /\ revoked = {}
        /\ state = [p \in Payments |-> "open"]
        /\ backup = Copy([p \in Payments |-> T0], {}, {}, [p \in Payments |-> "open"])
        /\ outRevoked = {}
        /\ seen = {}
        /\ approved = {}
        /\ bank = {}
        /\ restores = 0
        /\ badKey = FALSE

\* The person signs the terms shown, with a key that stands: both legs, over the same terms.
Approve(p, k) ==
  /\ state[p] = "open"
  /\ k \notin revoked
  /\ k \notin outRevoked
  /\ LET new == {[pay |-> p, terms |-> terms[p], key |-> k, leg |-> l] : l \in Legs}
     IN sigs' = sigs \cup new /\ seen' = seen \cup new
  /\ approved' = approved \cup {<<p, terms[p], k>>}
  /\ UNCHANGED <<terms, revoked, state, backup, outRevoked, bank, restores, badKey>>

\* The stored terms change under the signature.
Change(p, t) ==
  /\ state[p] # "paid"
  /\ t # terms[p]
  /\ terms' = [terms EXCEPT ![p] = t]
  /\ UNCHANGED <<sigs, revoked, state, backup, outRevoked, seen, approved, bank, restores, badKey>>

\* The attacker forges a leg it can forge, or puts back a signature it has seen.
Plant(s) ==
  /\ s.leg \in ForgedLegs \/ s \in seen
  /\ s \notin sigs
  /\ sigs' = sigs \cup {s}
  /\ seen' = seen \cup {s}
  /\ UNCHANGED <<terms, revoked, state, backup, outRevoked, approved, bank, restores, badKey>>

\* A key stops: in the ledger, and on the list kept outside it.
Revoke(k) ==
  /\ k \notin outRevoked
  /\ revoked' = revoked \cup {k}
  /\ outRevoked' = outRevoked \cup {k}
  /\ UNCHANGED <<terms, sigs, state, backup, seen, approved, bank, restores, badKey>>

Backup ==
  /\ restores < MaxRestores
  /\ backup' = Copy(terms, sigs, revoked, state)
  /\ backup' # backup
  /\ UNCHANGED <<terms, sigs, revoked, state, outRevoked, seen, approved, bank, restores, badKey>>

\* The ledger goes back. The bank and the outside list do not; the revocations are read again before anything runs.
Restore ==
  /\ restores < MaxRestores
  /\ restores' = restores + 1
  /\ terms' = backup.terms
  /\ sigs' = backup.sigs
  /\ state' = backup.state
  /\ revoked' = IF BugForgetOnRestore THEN backup.revoked ELSE backup.revoked \cup outRevoked
  /\ UNCHANGED <<backup, outRevoked, seen, approved, bank, badKey>>

\* The keys whose two signatures stand behind payment p as it is stored now.
Matches(s, p) == /\ s.pay = p \/ BugNoPaymentInSig
                 /\ \/ s.terms = terms[p]
                    \/ BugNoTermsCheck
                    \/ BugLegTermsApart /\ s.leg = "pq"
                 /\ s.key \notin revoked \/ BugNoRevokeCheck
Has(p, k, l) == \E s \in sigs : s.key = k /\ s.leg = l /\ Matches(s, p)
Backing(p) == {k \in Keys : Has(p, k, "es") /\ (BugOneLeg \/ Has(p, k, "pq"))}

Begin(p) ==
  /\ state[p] = "open"
  /\ Backing(p) # {}
  /\ state' = [state EXCEPT ![p] = "running"]
  /\ UNCHANGED <<terms, sigs, revoked, backup, outRevoked, seen, approved, bank, restores, badKey>>

\* The create at the bank, with the guard asked again right before it. The request id is the payment's own, so a repeat
\* makes no second transfer: the ledger adopts the one that is there.
Rid(p) == IF BugFreshRequestId THEN <<p, restores>> ELSE <<p, 0>>
Send(p) ==
  /\ state[p] = "running"
  /\ Backing(p) # {}
  /\ IF \E b \in bank : b.rid = Rid(p)
     THEN UNCHANGED <<bank, badKey>>
     ELSE /\ bank' = bank \cup {[pay |-> p, terms |-> terms[p], rid |-> Rid(p)]}
          /\ badKey' = (badKey \/ Backing(p) \cap outRevoked # {})
  /\ state' = [state EXCEPT ![p] = "paid"]
  /\ UNCHANGED <<terms, sigs, revoked, backup, outRevoked, seen, approved, restores>>

\* The process may stop after the bank said yes and before the ledger was written: the same send, not recorded.
SendLost(p) ==
  /\ state[p] = "running"
  /\ Backing(p) # {}
  /\ ~\E b \in bank : b.rid = Rid(p)
  /\ bank' = bank \cup {[pay |-> p, terms |-> terms[p], rid |-> Rid(p)]}
  /\ badKey' = (badKey \/ Backing(p) \cap outRevoked # {})
  /\ UNCHANGED <<terms, sigs, revoked, state, backup, outRevoked, seen, approved, restores>>

Next == \/ \E p \in Payments, k \in Keys : Approve(p, k)
        \/ \E p \in Payments, t \in Terms : Change(p, t)
        \/ \E s \in Sig : Plant(s)
        \/ \E k \in Keys : Revoke(k)
        \/ Backup \/ Restore
        \/ \E p \in Payments : Begin(p) \/ Send(p) \/ SendLost(p)

Spec == Init /\ [][Next]_vars

TypeOK == /\ terms \in [Payments -> Terms]
          /\ sigs \subseteq Sig /\ seen \subseteq Sig /\ sigs \subseteq seen
          /\ revoked \subseteq Keys /\ outRevoked \subseteq Keys
          /\ state \in [Payments -> {"open", "running", "paid"}]
          /\ restores \in 0..MaxRestores
          /\ badKey \in BOOLEAN

\* Every transfer at the bank carries terms the person approved for that very payment.
OnlyApprovedTermsPaid == \A b \in bank : \E k \in Keys : <<b.pay, b.terms, k>> \in approved
\* At most one transfer per payment, whatever was restored.
NeverPaidTwice == \A a, b \in bank : a.pay = b.pay => a = b
\* No create leaves on a key that was stopped before it, also after a restore.
NoSendOnRevokedKey == ~badKey
\* The ledger never records a payment the bank does not hold.
PaidIsReal == \A p \in Payments : state[p] = "paid" => \E b \in bank : b.pay = p
\* Reachability, checked as an invariant that MUST fail (run.sh): the model really can pay after a restore.
NeverPaysAfterRestore == ~(restores > 0 /\ \E p \in Payments : state[p] = "paid" /\ backup.state[p] = "open")
=============================================================================
