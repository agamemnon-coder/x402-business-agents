-------------------------- MODULE PurserKeyRotation --------------------------
\* Enrolment, rotation and revocation of the hybrid approval keys (P19-006; docs/evidence/formal-model.md).
\* Each approval key signs with two legs, classical (ECDSA / Ed25519) and post-quantum (ML-DSA). The adversary is a
\* quantum one: it forges the classical leg of any key's signature, never the post-quantum leg of a key it does not
\* hold. The rules modelled (their counterparts in code: the enrolment window and its code, the endorsement of a new key
\* by an existing one and the second owner's co-signature in passkeyFinish, cloud/src/engine/routes.ts and
\* src/engine/host.ts; the owners told of every key, cloud/src/ownerNotice.ts):
\*   - the first key is enrolled only through the owner's out-of-band window;
\*   - a new key becomes active only by a signature of an active key whose BOTH legs verify, and a signer signs only the
\*     key its own device shows;
\*   - a revocation is signed the same way, and never leaves the company without an active key;
\*   - a revoked key approves nothing, and never comes back.
\* This is a model of the protocol, not of the code: no conformance vectors tie it to the code yet.
\* Each Bug* constant removes one of these; its config must make TLC report the named violation (scripts/formal.sh).
EXTENDS Naturals, FiniteSets

CONSTANTS Keys,                \* the key slots
          BugClassicalOnly,    \* a rotation or revocation accepted on the classical leg alone
          BugNoRevokeCheck,    \* an approval accepted from a revoked key
          BugNoOwnerConfirm,   \* the first key enrolled without the owner's out-of-band confirmation
          BugRevokeLast        \* the last active key may be revoked

VARIABLES status,   \* key -> "none" | "pending" | "active" | "revoked"
          origin,   \* key -> "none" | "owner" | "attacker": who made it
          badApproval  \* an approval was accepted from a key that was not active

vars == <<status, origin, badApproval>>
Active == {k \in Keys : status[k] = "active"}
Bootstrapped == \E k \in Keys : status[k] \in {"active", "revoked"}

Init == /\ status = [k \in Keys |-> "none"]
        /\ origin = [k \in Keys |-> "none"]
        /\ badApproval = FALSE

\* The first key, through the enrolment window. The attacker can open the window too; only the owner can confirm it.
Enrol(k, who) ==
  /\ ~Bootstrapped
  /\ status[k] = "none"
  /\ who = "owner" \/ BugNoOwnerConfirm
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ UNCHANGED badApproval

\* Anyone may file a key to be added.
Propose(k, who) ==
  /\ Bootstrapped
  /\ status[k] = "none"
  /\ status' = [status EXCEPT ![k] = "pending"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ UNCHANGED badApproval

\* A signature by an active key: the owner's has both legs; the attacker's has only a forged classical leg.
Accepted(who) == who = "owner" \/ BugClassicalOnly

\* The signer signs the new key's fingerprint as its own device shows it: the owner signs only a key it filed.
Activate(k, who) ==
  /\ status[k] = "pending"
  /\ origin[k] = who
  /\ Active # {}
  /\ Accepted(who)
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ UNCHANGED <<origin, badApproval>>

Revoke(k, who) ==
  /\ status[k] = "active"
  /\ Accepted(who)
  /\ (Cardinality(Active) > 1 \/ BugRevokeLast)
  /\ status' = [status EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<origin, badApproval>>

\* An approval signed by key k (by whoever holds it) reaches the guard.
Approve(k) ==
  /\ status[k] \in {"active", "revoked"}
  /\ (status[k] = "active" \/ BugNoRevokeCheck)
  /\ badApproval' = (badApproval \/ status[k] # "active")
  /\ UNCHANGED <<status, origin>>

Next == \E k \in Keys, who \in {"owner", "attacker"} :
          Enrol(k, who) \/ Propose(k, who) \/ Activate(k, who) \/ Revoke(k, who) \/ Approve(k)

Spec == Init /\ [][Next]_vars

TypeOK == /\ status \in [Keys -> {"none", "pending", "active", "revoked"}]
          /\ origin \in [Keys -> {"none", "owner", "attacker"}]
          /\ badApproval \in BOOLEAN

\* Every active key is the owner's: none the attacker enrolled or activated.
NoAttackerKey == \A k \in Keys : status[k] = "active" => origin[k] = "owner"
\* No approval was accepted from a revoked key.
NoRevokedApproval == ~badApproval
\* Once enrolled, the company always has an active key of the owner's.
OwnerKeepsControl == Bootstrapped => \E k \in Active : origin[k] = "owner"
\* A revoked key stays revoked.
RevokedStaysRevoked == [][\A k \in Keys : status[k] = "revoked" => status'[k] = "revoked"]_vars
=============================================================================
