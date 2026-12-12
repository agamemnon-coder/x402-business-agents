-------------------------- MODULE PurserKeyLifecycle --------------------------
\* The approval key's whole life, with compromise and emergency recovery, as its own state machine (P19-015;
\* docs/evidence/formal-model.md). PurserKeyRotation.tla models who may enrol, endorse and revoke against a quantum
\* forger; this model adds what happens around a theft: the key's states none -> cooling -> active -> revoked, an
\* attacker who STEALS a key (both legs: the device itself), the owner told of every new key (cloud/src/ownerNotice.ts),
\* the cooling-off before a new key approves (src/engine/host.ts APPROVAL_KEY_COOLING_OFF_MS, 72 hours), revocation, and
\* the emergency recovery by platform admins when the owner has lost every key (test/engine-key-life.test.ts: "the
\* account was recovered by two platform admins"). The rules modelled:
\*   - the first key is enrolled through the owner's out-of-band window (the attacker cannot confirm it);
\*   - a new key is added only under an active key (whoever holds it: a thief too), and waits a cooling-off before it
\*     approves;
\*   - the owner is told of every new key and, while it holds an active key, revokes a key it did not make before that
\*     key's cooling-off ends (the OwnerWatching assumption; ApprovalExp-style config KeyLifeExp_owner_not_watching
\*     drops it and TLC shows why it is needed);
\*   - a revoked key approves nothing and never comes back;
\*   - emergency recovery needs Quorum distinct platform admins; the attacker controls the admins in AttackerAdmins
\*     (fewer than Quorum). It revokes every key and adds one fresh key, which cools off like any other.
\* This is a model of the protocol, not of the code: no conformance vectors tie it to the code yet.
\* Each Bug* constant removes one rule; its config (formal/KeyLifeBug_*.cfg) must make TLC report the named violation
\* (scripts/formal.sh).
EXTENDS Naturals, FiniteSets

CONSTANTS Keys,             \* the key slots
          Admins,           \* the platform admins who may recover an account
          AttackerAdmins,   \* the admins the attacker controls (a subset of Admins)
          Quorum,           \* how many distinct admins a recovery needs
          OwnerWatching,    \* the owner acts on the notice of a key it did not make, within the cooling-off
          BugNoCooling,     \* a new key approves before its cooling-off ends
          BugNoRevokeCheck, \* an approval accepted from a revoked key
          BugUnrevoke,      \* a revoked key may be made active again
          BugOneAdmin       \* a recovery by one admin

ASSUME AttackerAdmins \subseteq Admins /\ Quorum \in 1..Cardinality(Admins)

VARIABLES status,      \* key -> "none" | "cooling" | "active" | "revoked"
          origin,      \* key -> "none" | "owner" | "attacker": who made it
          holder,      \* key -> the parties that hold its private key (the owner's device, or a thief too)
          revokedUsed, \* an approval was accepted from a revoked key
          attackerMade \* an approval was accepted from a key the attacker made

vars == <<status, origin, holder, revokedUsed, attackerMade>>
Parties == {"owner", "attacker"}
Live == {k \in Keys : status[k] \in {"cooling", "active"}}
Active == {k \in Keys : status[k] = "active"}
Bootstrapped == \E k \in Keys : status[k] # "none"
OwnerHoldsActive == \E j \in Active : "owner" \in holder[j]

Init == /\ status = [k \in Keys |-> "none"]
        /\ origin = [k \in Keys |-> "none"]
        /\ holder = [k \in Keys |-> {}]
        /\ revokedUsed = FALSE
        /\ attackerMade = FALSE

\* The first key, through the owner's out-of-band window.
Enrol(k) ==
  /\ ~Bootstrapped
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ origin' = [origin EXCEPT ![k] = "owner"]
  /\ holder' = [holder EXCEPT ![k] = {"owner"}]
  /\ UNCHANGED <<revokedUsed, attackerMade>>

\* A theft: the attacker now holds a live key too (the owner still has its device).
Steal(k) ==
  /\ k \in Live
  /\ "attacker" \notin holder[k]
  /\ holder' = [holder EXCEPT ![k] = @ \cup {"attacker"}]
  /\ UNCHANGED <<status, origin, revokedUsed, attackerMade>>

\* A new key, under an active key its signer holds; it cools off first.
Add(k, j, who) ==
  /\ status[k] = "none"
  /\ status[j] = "active"
  /\ who \in holder[j]
  /\ status' = [status EXCEPT ![k] = "cooling"]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ holder' = [holder EXCEPT ![k] = {who}]
  /\ UNCHANGED <<revokedUsed, attackerMade>>

\* The cooling-off ends. A watching owner who still holds an active key has revoked a key it did not make by then.
Mature(k) ==
  /\ status[k] = "cooling"
  /\ ~(OwnerWatching /\ origin[k] = "attacker" /\ OwnerHoldsActive)
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ UNCHANGED <<origin, holder, revokedUsed, attackerMade>>

\* A revocation, signed by an active key its signer holds; never the last active key (recovery is the way back).
Revoke(k, j, who) ==
  /\ k \in Live
  /\ status[j] = "active"
  /\ who \in holder[j]
  /\ Cardinality(Active \ {k}) >= 1
  /\ status' = [status EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<origin, holder, revokedUsed, attackerMade>>

\* Emergency recovery: Quorum distinct admins (the attacker's own only if it controls that many) revoke every key and
\* add one fresh key for whoever asked, which cools off.
Recover(k, who, S) ==
  /\ Bootstrapped
  /\ status[k] = "none"
  /\ S \subseteq Admins
  /\ (Cardinality(S) >= Quorum \/ (BugOneAdmin /\ Cardinality(S) >= 1))
  /\ (who = "owner" => S \cap AttackerAdmins = {})
  /\ (who = "attacker" => S \subseteq AttackerAdmins)
  /\ status' = [x \in Keys |-> IF x = k THEN "cooling" ELSE IF status[x] \in {"cooling", "active"} THEN "revoked" ELSE status[x]]
  /\ origin' = [origin EXCEPT ![k] = who]
  /\ holder' = [holder EXCEPT ![k] = {who}]
  /\ UNCHANGED <<revokedUsed, attackerMade>>

\* Only with BugUnrevoke: a revoked key back to active.
Unrevoke(k) ==
  /\ BugUnrevoke
  /\ status[k] = "revoked"
  /\ status' = [status EXCEPT ![k] = "active"]
  /\ UNCHANGED <<origin, holder, revokedUsed, attackerMade>>

\* An approval signed by key k, by a party that holds it, reaches the guard.
Approve(k, who) ==
  /\ who \in holder[k]
  /\ \/ status[k] = "active"
     \/ BugNoCooling /\ status[k] = "cooling"
     \/ BugNoRevokeCheck /\ status[k] = "revoked"
  /\ revokedUsed' = (revokedUsed \/ status[k] = "revoked")
  /\ attackerMade' = (attackerMade \/ origin[k] = "attacker")
  /\ UNCHANGED <<status, origin, holder>>

Next == \/ \E k \in Keys : Enrol(k) \/ Steal(k) \/ Mature(k) \/ Unrevoke(k)
        \/ \E k, j \in Keys, who \in Parties : Add(k, j, who) \/ Revoke(k, j, who)
        \/ \E k \in Keys, who \in Parties, S \in SUBSET Admins : Recover(k, who, S)
        \/ \E k \in Keys, who \in Parties : Approve(k, who)

Spec == Init /\ [][Next]_vars

TypeOK == /\ status \in [Keys -> {"none", "cooling", "active", "revoked"}]
          /\ origin \in [Keys -> {"none", "owner", "attacker"}]
          /\ holder \in [Keys -> SUBSET Parties]
          /\ revokedUsed \in BOOLEAN /\ attackerMade \in BOOLEAN

\* A stolen key stops at its revocation: no approval is ever taken from a revoked key.
NoRevokedApproval == ~revokedUsed
\* A thief can use the key it stole until it is revoked, but never mints a key of its own that approves: not by
\* endorsing one with the stolen key, and not by an emergency recovery.
NoAttackerKeyApproves == ~attackerMade
\* A revoked key stays revoked.
RevokedStaysRevoked == [][\A k \in Keys : status[k] = "revoked" => status'[k] = "revoked"]_vars
=============================================================================
