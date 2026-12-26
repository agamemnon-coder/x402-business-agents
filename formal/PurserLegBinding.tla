--------------------------- MODULE PurserLegBinding ---------------------------
\* Enrolling the post-quantum leg of an approval passkey against a quantum adversary (P03-034; docs/evidence/
\* formal-model.md; src/passkey/pqLeg.ts). The passkey signs with ES256: once the adversary has a quantum computer it signs
\* as any passkey. It never signs as an ML-DSA leg it does not hold; it has legs of its own, and may hold one the company
\* bound (an insider, InsiderLeg). The rules are HybridGuard.tla MayBind: the passkey and the new leg both sign the binding;
\* the company's first leg needs no more; after that a passkey's leg is replaced only on its own signature, a passkey
\* without one gets it only on another active leg's, and with none left only after a recovery of two people that has
\* cooled off, which the owners watch. An approval counts with both legs.
\* Each Bug* constant removes one rule; each Exp config drops an assumption (scripts/formal.sh).
EXTENDS HybridGuard

CONSTANTS Passkeys,
          InsiderLeg,       \* a passkey whose own leg the adversary holds ("nobody": none)
          FirstLegInTime,   \* the first leg is bound before there is a quantum computer
          OwnersWatch,      \* the owners cancel a recovery they did not ask for while it cools off
          BugPasskeyAlone,  \* a new leg binds on the passkey's signature alone
          BugAnyVouch,      \* a passkey's leg is replaced on any active leg's signature
          BugOpenWhenGone   \* with every leg gone, the next one binds as if it were the first

VARIABLES leg,       \* passkey -> "none" | "owner" | "thief": whose key its active leg is
          required,  \* the company requires the leg (from its first binding on)
          quantum,   \* the adversary signs as any passkey
          recovery,  \* passkey -> "none" | "owner" | "thief": a recovery that cooled off, and who uses it
          bad        \* an approval by the adversary counted

vars == <<leg, required, quantum, recovery, bad>>
Active == {p \in Passkeys : leg[p] # "none"}
\* Whether `who` can sign as p's active leg.
Holds(who, p) == leg[p] = who \/ (who = "thief" /\ p = InsiderLeg /\ leg[p] # "none")

Init == /\ leg = [p \in Passkeys |-> "none"] /\ required = FALSE /\ quantum = FALSE
        /\ recovery = [p \in Passkeys |-> "none"] /\ bad = FALSE

Bind(p, who, vouch) ==
  /\ who = "owner" \/ quantum
  /\ vouch = "own" => Holds(who, p)
  /\ vouch = "other" => \E q \in Active \ {p} : Holds(who, q)
  /\ LET v == [passkey |-> TRUE, leg |-> TRUE, own |-> leg[p] # "none", others |-> Active \ {p} # {}, required |-> required /\ ~BugOpenWhenGone,
               vouch |-> vouch, recovery |-> recovery[p] = who] IN
       MayBind(v) \/ BugPasskeyAlone \/ (BugAnyVouch /\ vouch \in {"own", "other"})
  /\ leg' = [leg EXCEPT ![p] = who] /\ required' = TRUE
  /\ recovery' = [recovery EXCEPT ![p] = "none"]
  /\ UNCHANGED <<quantum, bad>>

QuantumComes == ~quantum /\ (FirstLegInTime => required) /\ quantum' = TRUE /\ UNCHANGED <<leg, required, recovery, bad>>
\* The device with p's leg is gone, or its owner removed it: it signs nothing any more.
Lose(p) == leg[p] = "owner" /\ leg' = [leg EXCEPT ![p] = "none"] /\ UNCHANGED <<required, quantum, recovery, bad>>
\* Two people confirmed and the cooling-off passed. Their confirmations are passkeys: a quantum adversary signs them.
Recover(p, who) ==
  /\ required /\ recovery[p] = "none"
  /\ who = "owner" \/ (quantum /\ ~OwnersWatch)
  /\ recovery' = [recovery EXCEPT ![p] = who] /\ UNCHANGED <<leg, required, quantum, bad>>
\* An approval by the adversary: the passkey's signature it forges, and the leg's.
ThiefApproves(p) ==
  /\ quantum /\ p # InsiderLeg /\ leg[p] = "thief" /\ bad' = TRUE
  /\ UNCHANGED <<leg, required, quantum, recovery>>

Next == \/ \E p \in Passkeys, who \in {"owner", "thief"} : Recover(p, who) \/ \E v \in {"none", "own", "other"} : Bind(p, who, v)
        \/ \E p \in Passkeys : Lose(p) \/ ThiefApproves(p)
        \/ QuantumComes
Spec == Init /\ [][Next]_vars

TypeOK == /\ leg \in [Passkeys -> {"none", "owner", "thief"}] /\ required \in BOOLEAN /\ quantum \in BOOLEAN
          /\ recovery \in [Passkeys -> {"none", "owner", "thief"}] /\ bad \in BOOLEAN
\* Whoever breaks the passkey's signature gets no leg of its own beside anyone's passkey, and so approves nothing.
NoThiefLeg == \A p \in Passkeys \ {InsiderLeg} : leg[p] # "thief"
NoThiefApproval == ~bad
=============================================================================
