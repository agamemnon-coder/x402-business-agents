-------------------------- MODULE PurserKeyLifecycle --------------------------
\* The approval keys' whole life, with theft and emergency recovery, as its own state machine (P19-015;
\* docs/evidence/formal-model.md). PurserKeyRotation.tla models who may enrol, endorse and revoke against a quantum
\* forger; this model is about a thief who takes a DEVICE: both legs of the key, and the owner has it no more. The rules,
\* most of them the operators of KeyLifeGuard.tla, which are tied to the engine by vectors:
\*   - the company's first key comes through the owner's own window, and approves at once;
\*   - a later key comes in on the signature of a key past its cooling-off (whoever holds it: a thief too, for the person
\*     whose device it took), or, when every key was revoked, as a restart; it waits 72 hours before it approves;
\*   - every owner is told of a new key (cloud/src/ownerNotice.ts). While it cools off, another person of the company stops
\*     it, or its own person does with another key past its cooling-off (OwnersWatch: someone who can, does);
\*   - a key past its cooling-off is stopped only by its own person, who keeps another one;
\*   - emergency recovery: Quorum distinct platform admins (cloud/src/recovery.ts) revoke every key of one person and let
\*     one new key in, which cools off; the attacker controls the admins in AttackerAdmins, fewer than Quorum.
\* Each Bug* constant removes one rule; its config (formal/KeyLifeBug_*.cfg) must make TLC report the named violation,
\* and each KeyLifeExp_* config drops an assumption (scripts/formal.sh).
EXTENDS KeyLifeGuard, FiniteSets

CONSTANTS Keys,             \* the key slots
          People,           \* the people who hold approval keys
          Admins,           \* the platform admins who may recover an account
          AttackerAdmins,   \* the admins the attacker controls (a subset of Admins)
          Quorum,           \* how many distinct admins a recovery needs
          MaxStolen,        \* how many devices the thief takes
          OwnersWatch,      \* whoever may stop a thief's key does, within its cooling-off
          BugNoCooling,     \* a new key approves before its cooling-off ends
          BugNoRevokeCheck, \* an approval accepted from a revoked key
          BugUnrevoke,      \* a revoked key may be made active again
          BugOneAdmin,      \* a recovery by one admin
          BugRecoveryKeepsOld,  \* a recovery leaves the person's earlier keys as they were
          BugRemoveLast         \* a person removes the last key they can approve with

ASSUME AttackerAdmins \subseteq Admins /\ Quorum \in 1..Cardinality(Admins)

VARIABLES state,       \* key -> "none" | "cooling" | "active" | "revoked"
          whose,       \* key -> the person it is filed under ("nobody" while it does not exist)
          maker,       \* key -> "none" | "owner" | "thief": who made it
          stolen,      \* the keys whose device the thief took: their owners cannot use them
          revokedUsed, \* an approval was accepted from a revoked key
          thiefMade,   \* an approval was accepted from a key the thief made
          afterRecovery, \* an approval was accepted from a key stolen before its person's recovery
          recovered    \* the stolen keys of people recovered since

vars == <<state, whose, maker, stolen, revokedUsed, thiefMade, afterRecovery, recovered>>
KeysIn(s) == {k \in Keys : state[k] \in s}
Best == IF KeysIn({"active"}) # {} THEN "active" ELSE IF KeysIn({"cooling"}) # {} THEN "cooling"
        ELSE IF KeysIn({"revoked"}) # {} THEN "revoked" ELSE "none"
HeldBy(k) == IF maker[k] = "thief" \/ k \in stolen THEN "thief" ELSE "owner"
\* Another key of p's own hands, past its cooling-off, beside k.
Trusted(p, k) == \E j \in Keys \ {k} : whose[j] = p /\ state[j] = "active" /\ HeldBy(j) = "owner"

Init == /\ state = [k \in Keys |-> "none"] /\ whose = [k \in Keys |-> "nobody"] /\ maker = [k \in Keys |-> "none"]
        /\ stolen = {} /\ recovered = {}
        /\ revokedUsed = FALSE /\ thiefMade = FALSE /\ afterRecovery = FALSE
Ghosts == <<revokedUsed, thiefMade, afterRecovery>>

NewKey(k, p, who, how) ==
  /\ how # "refused"
  /\ state' = [state EXCEPT ![k] = IF CoolsOff(how) THEN "cooling" ELSE "active"]
  /\ whose' = [whose EXCEPT ![k] = p] /\ maker' = [maker EXCEPT ![k] = who]

\* The company's first key, and a restart when every key was revoked: a signed-in person, never the thief.
Enrol(k, p) ==
  /\ state[k] = "none" /\ Best \in {"none", "revoked"}
  /\ NewKey(k, p, "owner", EnrolHow(Best, "none"))
  /\ UNCHANGED <<stolen, recovered, Ghosts>>

\* A new key on key j's signature: any person's while its owner holds j; the thief's, for the person it robbed.
Endorse(k, j, p) ==
  /\ state[k] = "none" /\ state[j] \in {"active", "cooling"}
  /\ HeldBy(j) = "thief" => whose[j] = p
  /\ NewKey(k, p, HeldBy(j), EnrolHow(state[j], "endorsed"))
  /\ UNCHANGED <<stolen, recovered, Ghosts>>

Steal(k) ==
  /\ state[k] \in {"cooling", "active"} /\ HeldBy(k) = "owner" /\ Cardinality(stolen) < MaxStolen
  /\ stolen' = stolen \cup {k}
  /\ UNCHANGED <<state, whose, maker, recovered, Ghosts>>

\* Who, among the company's own people, may stop k now: another person's veto, or its own person with another key.
SomeoneCanStop(k) == \E p \in People : MayStop("veto", state[k], p = whose[k], FALSE) \/ MayStop("own", state[k], p = whose[k], Trusted(p, k))

\* The cooling-off ends. Someone who watches and may stop a key the thief made has done so by then.
Mature(k) ==
  /\ state[k] = "cooling"
  /\ ~(OwnersWatch /\ HeldBy(k) = "thief" /\ SomeoneCanStop(k))
  /\ state' = [state EXCEPT ![k] = "active"]
  /\ UNCHANGED <<whose, maker, stolen, recovered, Ghosts>>

Veto(k, p) ==
  /\ MayStop("veto", state[k], p = whose[k], FALSE)
  /\ state' = [state EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<whose, maker, stolen, recovered, Ghosts>>
\* A person removes a key of their own, keeping another (the thief may do it in the name of whoever it robbed).
Remove(k) ==
  /\ k \in KeysIn({"cooling", "active"})
  /\ BugRemoveLast \/ MayStop("own", state[k], TRUE, \E j \in Keys \ {k} : whose[j] = whose[k] /\ state[j] = "active")
  /\ state' = [state EXCEPT ![k] = "revoked"]
  /\ UNCHANGED <<whose, maker, stolen, recovered, Ghosts>>

\* Emergency recovery of person p: every key of theirs revoked, one new one in.
Recover(k, p, who, S) ==
  /\ state[k] = "none" /\ \E j \in Keys : whose[j] = p
  /\ Cardinality(S) >= Quorum \/ (BugOneAdmin /\ Cardinality(S) >= 1)
  /\ who = "owner" => S \cap AttackerAdmins = {}
  /\ who = "thief" => S \subseteq AttackerAdmins
  /\ state' = [x \in Keys |-> IF x = k THEN "cooling"
                              ELSE IF whose[x] = p /\ state[x] # "none" /\ ~BugRecoveryKeepsOld THEN "revoked" ELSE state[x]]
  /\ whose' = [whose EXCEPT ![k] = p] /\ maker' = [maker EXCEPT ![k] = who]
  /\ recovered' = recovered \cup {x \in stolen : whose[x] = p}
  /\ UNCHANGED <<stolen, Ghosts>>

\* Only with BugUnrevoke: a revoked key back to active.
Unrevoke(k) ==
  /\ BugUnrevoke /\ state[k] = "revoked"
  /\ state' = [state EXCEPT ![k] = "active"]
  /\ UNCHANGED <<whose, maker, stolen, recovered, Ghosts>>

\* An approval signed by key k, by whoever holds it, reaches the guard.
Approve(k) ==
  /\ \/ MayApprove(state[k])
     \/ BugNoCooling /\ state[k] = "cooling"
     \/ BugNoRevokeCheck /\ state[k] = "revoked"
  /\ revokedUsed' = (revokedUsed \/ state[k] = "revoked")
  /\ thiefMade' = (thiefMade \/ maker[k] = "thief")
  /\ afterRecovery' = (afterRecovery \/ k \in recovered)
  /\ UNCHANGED <<state, whose, maker, stolen, recovered>>

Next == \/ \E k \in Keys : Steal(k) \/ Mature(k) \/ Remove(k) \/ Unrevoke(k) \/ Approve(k)
        \/ \E k \in Keys, p \in People : Enrol(k, p) \/ Veto(k, p) \/ \E j \in Keys \ {k} : Endorse(k, j, p)
        \/ \E k \in Keys, p \in People, who \in {"owner", "thief"}, S \in SUBSET Admins : Recover(k, p, who, S)

Spec == Init /\ [][Next]_vars

TypeOK == /\ state \in [Keys -> {"none", "cooling", "active", "revoked"}] /\ whose \in [Keys -> People \cup {"nobody"}]
          /\ maker \in [Keys -> {"none", "owner", "thief"}] /\ stolen \subseteq Keys /\ recovered \subseteq stolen
          /\ revokedUsed \in BOOLEAN /\ thiefMade \in BOOLEAN /\ afterRecovery \in BOOLEAN

\* A stolen key stops at its revocation: no approval is ever taken from a revoked key.
NoRevokedApproval == ~revokedUsed
\* A thief can use the key it stole until it is revoked, but never mints a key of its own that approves: not by endorsing
\* one with the stolen key, and not by an emergency recovery.
NoThiefKeyApproves == ~thiefMade
\* The recovery of a person ends the theft: what was stolen from them approves nothing afterwards.
RecoveryEndsTheft == ~afterRecovery
\* A revoked key stays revoked.
RevokedStaysRevoked == [][\A k \in Keys : state[k] = "revoked" => state'[k] = "revoked"]_vars
\* Removing a key never leaves its person without one that approves; only a veto or a recovery does.
NobodyLocksThemselvesOut == [][\A k \in Keys : (Remove(k) /\ state[k] = "active") =>
                                \E j \in Keys : whose[j] = whose[k] /\ state'[j] = "active"]_vars
=============================================================================
