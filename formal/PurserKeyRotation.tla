-------------------------- MODULE PurserKeyRotation --------------------------
\* Enrolment, rotation, revocation, recovery and cooling-off of the hybrid approval keys (P19-006;
\* docs/evidence/formal-model.md). Each approval key signs with two legs, classical (ECDSA / Ed25519) and post-quantum
\* (ML-DSA). The adversary is a quantum one: it forges the classical leg of any key's signature, never the post-quantum
\* leg of a key it does not hold. The rules modelled (their counterparts in code: the enrolment window and its code, the
\* endorsement of a new key by an existing one and the second owner's co-signature in passkeyFinish,
\* cloud/src/engine/routes.ts and src/engine/host.ts; the owners told of every key, cloud/src/ownerNotice.ts; the
\* recovery of a lost post-quantum key, src/passkey/pqLegRecovery.ts; the cooling-off of a key enrolled on an
\* operator's word, src/keylog/log.ts):
\*   - the first key is enrolled only through the owner's out-of-band window;
\*   - a new key becomes active only by a signature of an active key whose BOTH legs verify, and a signer signs only the
\*     key its own device shows;
\*   - a revocation is signed the same way, and never leaves the company without an active key;
\*   - a revoked key approves nothing, and never comes back;
\*   - a lost key (its device gone) signs nothing for the owner; it is replaced through a recovery: requested by anyone,
\*     confirmed by two different people (KeyRecoveryGuard.tla: the rules the conformance vectors tie to the code), then a
\*     cooling-off the owners are told of and may cancel; once it has cooled off, a new key replaces the lost one, once;
\*   - a key enrolled on an operator's word cools off before it is active; the owners may veto it meanwhile.
\* The recovery's confirmations are signed by the people's approval passkeys alone (classical; QuantumConfirms says the
\* adversary forges them): against the quantum adversary the cooling-off the owners watch is what stops a recovery the
\* owners did not ask for; against a classical insider holding one person's passkey (Compromised), the two people are.
\* Each Bug* constant removes one control; its config must make TLC report the named violation (scripts/formal.sh).
\* Each Exp config drops an assumption instead (the owners watching; no race in the recovery's use window).
EXTENDS Naturals, FiniteSets, KeyRecoveryGuard

CONSTANTS Keys,                \* the key slots
          People,              \* the people who can confirm a recovery
          Compromised,         \* the people whose passkey the adversary holds (a classical insider)
          QuantumConfirms,     \* the adversary forges any person's (classical) recovery confirmation
          OwnerWatching,       \* the owners read the notices: a recovery or operator key they did not ask for is stopped while it cools off
          OperatorCompromised, \* an operator enrols a key of the adversary's
          QuantumRace,         \* the adversary binds the new key of the owners' own recovery in its use window
          BugClassicalOnly,    \* a rotation or revocation accepted on the classical leg alone
          BugNoRevokeCheck,    \* an approval accepted from a revoked key
          BugNoOwnerConfirm,   \* the first key enrolled without the owner's out-of-band confirmation
          BugRevokeLast,       \* the last active key may be revoked
          BugRecoveryOnePerson, \* one person's confirmation is enough for a recovery
          BugRecoveryNoCooling, \* a recovery is usable at its second confirmation
          BugOperatorNoCooling  \* a key enrolled on an operator's word is active at once

VARIABLES status,   \* key -> "none" | "pending" | "cooling" | "active" | "revoked"
          origin,   \* key -> "none" | "owner" | "attacker": who made it
          lost,     \* key -> its device is gone: it signs nothing for the owner
          rec,      \* key -> its recovery: [st |-> "none" | "requested" | "cooling" | "usable" | "used" | "cancelled", by, confs]
          badApproval  \* an approval was accepted from a key that was not active

vars == <<status, origin, lost, rec, badApproval>>
Active == {k \in Keys : status[k] = "active"}
Bootstrapped == \E k \in Keys : status[k] # "none" /\ status[k] # "pending"
\* The owner can sign with both legs: an active key of the owner's whose device is not lost.
OwnerSigns == \E k \in Active : origin[k] = "owner" /\ ~lost[k]
Need == IF BugRecoveryOnePerson THEN 1 ELSE 2
NoRec == [st |-> "none", by |-> "none", confs |-> <<>>]
Person(p) == [key |-> p, acct |-> "none", name |-> p]

Init == /\ status = [k \in Keys |-> "none"]
        /\ origin = [k \in Keys |-> "none"]
        /\ lost = [k \in Keys |-> FALSE]
        /\ rec = [k \in Keys |-> NoRec]
        /\ badApproval = FALSE

\* The first key, through the enrolment window. The attacker can open the window too; only the owner can confirm it.
Enrol(k, who) ==
  /\ ~Bootstrapped
  /\ status[k] = "none"
  /\ who = "owner" \/ BugNoOwnerConfirm
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ UNCHANGED <<lost, rec, badApproval>>

\* Anyone may file a key to be added.
Propose(k, who) ==
  /\ Bootstrapped
  /\ status[k] = "none"
  /\ status' = [status EXCEPT ![k] = "pending"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ UNCHANGED <<lost, rec, badApproval>>

\* A signature by an active key: the owner's has both legs (from a device it still has); the attacker's has only a
\* forged classical leg.
Accepted(who) == (who = "owner" /\ OwnerSigns) \/ BugClassicalOnly

\* The signer signs the new key's fingerprint as its own device shows it: the owner signs only a key it filed.
Activate(k, who) ==
  /\ status[k] = "pending"
  /\ origin[k] = who
  /\ Active # {}
  /\ Accepted(who)
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ UNCHANGED <<origin, lost, rec, badApproval>>

Revoke(k, who) ==
  /\ status[k] = "active"
  /\ Accepted(who)
  /\ (Cardinality(Active) > 1 \/ BugRevokeLast)
  /\ status' = [status EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<origin, lost, rec, badApproval>>

\* A key enrolled on an operator's word: it cools off first (or is active at once, with the bug).
OperatorEnrol(k, who) ==
  /\ Bootstrapped
  /\ status[k] = "none"
  /\ (who = "owner" \/ OperatorCompromised)
  /\ status' = [status EXCEPT ![k] = IF BugOperatorNoCooling THEN "active" ELSE "cooling"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ UNCHANGED <<lost, rec, badApproval>>

\* The cooling-off ends. Watching owners veto a key they did not ask for before it does.
CoolOff(k) ==
  /\ status[k] = "cooling"
  /\ (origin[k] = "owner" \/ ~OwnerWatching)
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ UNCHANGED <<origin, lost, rec, badApproval>>

Veto(k) ==
  /\ status[k] = "cooling"
  /\ status' = [status EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<origin, lost, rec, badApproval>>

\* The owner loses the device of one of its keys.
Lose(k) ==
  /\ status[k] = "active" /\ origin[k] = "owner" /\ ~lost[k]
  /\ lost' = [lost EXCEPT ![k] = TRUE]
  /\ UNCHANGED <<status, origin, rec, badApproval>>

\* Anyone asks for the recovery of an active key.
Request(k, who) ==
  /\ status[k] = "active"
  /\ rec[k].st \in {"none", "cancelled"}
  /\ rec' = [rec EXCEPT ![k] = [st |-> "requested", by |-> who, confs |-> <<>>]]
  /\ UNCHANGED <<status, origin, lost, badApproval>>

\* Person p's confirmation: the person themself confirms only a recovery the owner asked for; the adversary confirms in
\* p's name when it holds p's passkey or forges its classical signature. The rules of KeyRecoveryGuard.tla decide.
Confirm(k, p) ==
  /\ rec[k].st = "requested"
  /\ (rec[k].by = "owner" \/ p \in Compromised \/ QuantumConfirms)
  /\ ConfirmOk(rec[k].confs, Person(p), Need)
  /\ LET confs == Append(rec[k].confs, Person(p))
         st == StateAfter(confs, Need)
     IN rec' = [rec EXCEPT ![k] = [st |-> IF st = "cooling" /\ BugRecoveryNoCooling THEN "usable" ELSE st,
                                   by |-> rec[k].by, confs |-> confs]]
  /\ UNCHANGED <<status, origin, lost, badApproval>>

\* The cooling-off ends (UsableAt's phase "use"). Watching owners cancel a recovery they did not ask for before it does.
Elapse(k) ==
  /\ rec[k].st = "cooling"
  /\ (rec[k].by = "owner" \/ ~OwnerWatching)
  /\ rec' = [rec EXCEPT ![k].st = "usable"]
  /\ UNCHANGED <<status, origin, lost, badApproval>>

Cancel(k) ==
  /\ rec[k].st \in {"requested", "cooling"}
  /\ rec' = [rec EXCEPT ![k].st = "cancelled"]
  /\ UNCHANGED <<status, origin, lost, badApproval>>

\* A usable recovery binds new key j in place of k, once: k is revoked as j binds. The one who asked binds it; the
\* adversary binds the owners' own recovery only by racing them in its use window (QuantumRace).
Recover(k, j, who) ==
  /\ rec[k].st = "usable"
  /\ status[k] = "active"
  /\ status[j] = "none"
  /\ (who = rec[k].by \/ (who = "attacker" /\ QuantumRace))
  /\ status' = [status EXCEPT ![k] = "revoked", ![j] = "active"]
  /\ origin' = [origin EXCEPT ![j] = who]
  /\ rec' = [rec EXCEPT ![k].st = "used"]
  /\ UNCHANGED <<lost, badApproval>>

\* An approval signed by key k (by whoever holds it) reaches the guard.
Approve(k) ==
  /\ status[k] \in {"active", "revoked", "cooling"}
  /\ (status[k] = "active" \/ BugNoRevokeCheck)
  /\ badApproval' = (badApproval \/ status[k] # "active")
  /\ UNCHANGED <<status, origin, lost, rec>>

Next == \/ \E k \in Keys, who \in {"owner", "attacker"} :
             Enrol(k, who) \/ Propose(k, who) \/ Activate(k, who) \/ Revoke(k, who) \/ OperatorEnrol(k, who) \/ Request(k, who)
        \/ \E k \in Keys : Approve(k) \/ CoolOff(k) \/ Veto(k) \/ Lose(k) \/ Elapse(k) \/ Cancel(k)
        \/ \E k \in Keys, p \in People : Confirm(k, p)
        \/ \E k, j \in Keys, who \in {"owner", "attacker"} : Recover(k, j, who)

Spec == Init /\ [][Next]_vars

TypeOK == /\ status \in [Keys -> {"none", "pending", "cooling", "active", "revoked"}]
          /\ origin \in [Keys -> {"none", "owner", "attacker"}]
          /\ lost \in [Keys -> BOOLEAN]
          /\ \A k \in Keys : rec[k].st \in {"none", "requested", "cooling", "usable", "used", "cancelled"}
          /\ badApproval \in BOOLEAN

\* Every active key is the owner's: none the attacker enrolled, activated or recovered.
NoAttackerKey == \A k \in Keys : status[k] = "active" => origin[k] = "owner"
\* No approval was accepted from a revoked key, or from one still cooling off.
NoRevokedApproval == ~badApproval
\* Once enrolled, the company always has an active key of the owner's.
OwnerKeepsControl == Bootstrapped => \E k \in Active : origin[k] = "owner"
\* A revoked key stays revoked.
RevokedStaysRevoked == [][\A k \in Keys : status[k] = "revoked" => status'[k] = "revoked"]_vars
=============================================================================
