---------------------------- MODULE PurserBudget ----------------------------
(***************************************************************************)
(* The budgets of Purser's agents and of its bank account (25 December      *)
(* 2026, checklist P19-003): pulls on Alta's chain by two agents and       *)
(* payouts at the bank, made at the same time by several processes on one  *)
(* ledger. A pull draws on its agent's own mandate and on what all agents  *)
(* may pull together; a payout draws on the balance above its floor.       *)
(* src/policy/holds.ts reserveSpend, settleHold, releaseHold and           *)
(* recoverHolds; src/policy/payoutLock.ts.                                 *)
(*                                                                         *)
(* The question: can the money that really left ever pass a pot's limit,   *)
(* whatever the order, a lost answer or a crash? The bank here is honest   *)
(* about what it did and may do it late. Amounts are small whole numbers:  *)
(* what is checked is the counting, not the size.                          *)
(*                                                                         *)
(* 26 December 2026: every payment draws on one pot over all rails         *)
(* together as well, the CFO's limits.all_rails_day                        *)
(* (src/policy/allRails.ts), counted by each rail in its own write. A      *)
(* card is a payment here like the others: Purser holds its amount before  *)
(* it says yes. A card's own limit sits on the card at Airwallex.          *)
(***************************************************************************)
EXTENDS Integers, FiniteSets, TLC

CONSTANTS MaxCrashes, Bug

Pay    == {"pullA", "pullB", "refund", "payoutA", "payoutB"}
Amount == ("pullA" :> 3) @@ ("pullB" :> 2) @@ ("refund" :> 2) @@ ("payoutA" :> 3) @@ ("payoutB" :> 2)
Pot    == {"sourcing", "support", "agents", "balance", "all"}
Limit  == ("sourcing" :> 4) @@ ("support" :> 2) @@ ("agents" :> 4) @@ ("balance" :> 4) @@ ("all" :> 6)
\* Which pots a payment draws on; its own one first.
Own    == ("pullA" :> "sourcing") @@ ("pullB" :> "sourcing") @@ ("refund" :> "support") @@ ("payoutA" :> "balance") @@ ("payoutB" :> "balance")
Draws  == [p \in Pay |-> {"all"} \cup (IF Own[p] = "balance" THEN {"balance"} ELSE {Own[p], "agents"})]
Bank   == {p \in Pay : Own[p] = "balance"}

VARIABLES
  step,    \* idle, checked, held, calling, unsure, known, done, refused
  hold,    \* none, held, settled, released
  ledger,  \* none, paid: what Purser's own books say
  bank,    \* none, paid, closed (it did not pay and no longer can)
  sent,    \* whether the bank was ever asked
  crashes
vars == <<step, hold, ledger, bank, sent, crashes>>

TypeOK ==
  /\ step \in [Pay -> {"idle", "checked", "held", "calling", "unsure", "known", "done", "refused"}]
  /\ hold \in [Pay -> {"none", "held", "settled", "released"}]
  /\ ledger \in [Pay -> {"none", "paid"}]
  /\ bank \in [Pay -> {"none", "paid", "closed"}]
  /\ sent \in [Pay -> BOOLEAN]
  /\ crashes \in 0..MaxCrashes

RECURSIVE Sum(_, _)
Sum(S, f) == IF S = {} THEN 0 ELSE LET x == CHOOSE y \in S : TRUE IN f[x] + Sum(S \ {x}, f)

On(pot) == {p \in Pay : pot \in Draws[p]}
\* What the ledger counts on a pot for a payment p: what is held and what is booked. Between the two a payment counts twice.
Seen(pot, p) == {q \in On(pot) :
    /\ Bug # "own_agent_only" \/ Own[q] = Own[p]
    \* The planted bug: each rail counts on the shared pot only what went over that rail.
    /\ Bug # "own_rail_only" \/ pot # "all" \/ (q \in Bank) = (p \in Bank)}
Counted(pot, p) ==
    Sum({q \in Seen(pot, p) : hold[q] = "held"}, Amount)
  + Sum({q \in Seen(pot, p) : ledger[q] = "paid"}, Amount)
Fits(p) == \A pot \in Draws[p] : Counted(pot, p) + Amount[p] <= Limit[pot]

Init ==
  /\ step = [p \in Pay |-> "idle"] /\ hold = [p \in Pay |-> "none"]
  /\ ledger = [p \in Pay |-> "none"] /\ bank = [p \in Pay |-> "none"] /\ sent = [p \in Pay |-> FALSE] /\ crashes = 0

\* The check and the hold are one transaction (reserveSpend, BEGIN IMMEDIATE).
Reserve(p) ==
  /\ Bug # "check_then_hold" /\ step[p] = "idle"
  /\ IF Fits(p) THEN step' = [step EXCEPT ![p] = "held"] /\ hold' = [hold EXCEPT ![p] = "held"]
                ELSE step' = [step EXCEPT ![p] = "refused"] /\ UNCHANGED hold
  /\ UNCHANGED <<ledger, bank, sent, crashes>>
\* The planted bug: two transactions, and another payment may come between.
Check(p) ==
  /\ Bug = "check_then_hold" /\ step[p] = "idle"
  /\ step' = [step EXCEPT ![p] = IF Fits(p) THEN "checked" ELSE "refused"]
  /\ UNCHANGED <<hold, ledger, bank, sent, crashes>>
Hold(p) ==
  /\ step[p] = "checked"
  /\ step' = [step EXCEPT ![p] = "held"] /\ hold' = [hold EXCEPT ![p] = "held"]
  /\ UNCHANGED <<ledger, bank, sent, crashes>>

Call(p) == step[p] = "held" /\ step' = [step EXCEPT ![p] = "calling"] /\ sent' = [sent EXCEPT ![p] = TRUE] /\ UNCHANGED <<hold, ledger, bank, crashes>>

\* The bank acts once it was called, also after Purser stopped waiting; or it is over there.
BankPays(p)   == sent[p] /\ bank[p] = "none" /\ bank' = [bank EXCEPT ![p] = "paid"] /\ UNCHANGED <<step, hold, ledger, sent, crashes>>
BankCloses(p) == sent[p] /\ bank[p] = "none" /\ bank' = [bank EXCEPT ![p] = "closed"] /\ UNCHANGED <<step, hold, ledger, sent, crashes>>

\* Its answer arrives: paid is booked first and the hold settled after; a refusal lets the money go.
Paid(p) ==
  /\ step[p] \in {"calling", "unsure"} /\ bank[p] = "paid"
  /\ step' = [step EXCEPT ![p] = "known"]
  /\ IF Bug = "settle_before_booking" THEN hold' = [hold EXCEPT ![p] = "settled"] /\ UNCHANGED ledger
                                      ELSE ledger' = [ledger EXCEPT ![p] = "paid"] /\ UNCHANGED hold
  /\ UNCHANGED <<bank, sent, crashes>>
Settle(p) ==
  /\ step[p] = "known"
  /\ step' = [step EXCEPT ![p] = "done"]
  /\ hold' = [hold EXCEPT ![p] = "settled"] /\ ledger' = [ledger EXCEPT ![p] = "paid"]
  /\ UNCHANGED <<bank, sent, crashes>>
Refused(p) ==
  /\ step[p] \in {"calling", "unsure"} /\ bank[p] = "closed"
  /\ step' = [step EXCEPT ![p] = "done"] /\ hold' = [hold EXCEPT ![p] = "released"]
  /\ UNCHANGED <<ledger, bank, sent, crashes>>

\* The answer is lost: the hold stays until a look-up knows. The planted bug lets it go, or believes an empty look-up.
Lost(p) ==
  /\ step[p] = "calling"
  /\ step' = [step EXCEPT ![p] = IF Bug = "release_on_lost_answer" THEN "done" ELSE "unsure"]
  /\ hold' = [hold EXCEPT ![p] = IF Bug = "release_on_lost_answer" THEN "released" ELSE "held"]
  /\ UNCHANGED <<ledger, bank, sent, crashes>>
EmptyLookUp(p) ==
  /\ Bug = "believe_empty_look_up" /\ step[p] = "unsure" /\ bank[p] = "none"
  /\ step' = [step EXCEPT ![p] = "done"] /\ hold' = [hold EXCEPT ![p] = "released"]
  /\ UNCHANGED <<ledger, bank, sent, crashes>>

\* A crash: whoever was calling no longer knows; who only held did not send. recoverHolds decides from the ledger alone.
Crash ==
  /\ crashes < MaxCrashes /\ crashes' = crashes + 1
  /\ step' = [p \in Pay |-> CASE step[p] = "calling" -> (IF Bug = "recover_releases_all" THEN "done" ELSE "unsure")
                              [] step[p] = "held" -> "done" [] step[p] = "checked" -> "idle" [] OTHER -> step[p]]
  /\ hold' = [p \in Pay |-> IF step[p] = "held" \/ (step[p] = "calling" /\ Bug = "recover_releases_all") THEN "released" ELSE hold[p]]
  /\ UNCHANGED <<ledger, bank, sent>>

Next == Crash \/ \E p \in Pay : Reserve(p) \/ Check(p) \/ Hold(p) \/ Call(p) \/ BankPays(p) \/ BankCloses(p)
                              \/ Paid(p) \/ Settle(p) \/ Refused(p) \/ Lost(p) \/ EmptyLookUp(p)

\* Purser goes on with what it started, and the bank answers or is over in the end.
Fairness == \A p \in Pay : WF_vars(Reserve(p)) /\ WF_vars(Call(p)) /\ WF_vars(Paid(p)) /\ WF_vars(Settle(p)) /\ WF_vars(Refused(p)) /\ WF_vars(BankCloses(p))
Spec == Init /\ [][Next]_vars /\ Fairness

\* The money that really left, whatever the books say.
Gone(pot) == Sum({p \in On(pot) : bank[p] = "paid"}, Amount)
NeverOverALimit == \A pot \in Pot : Gone(pot) <= Limit[pot]
\* Nothing the bank paid is missing from the count.
NothingUncounted == \A p \in Pay : bank[p] = "paid" => hold[p] = "held" \/ ledger[p] = "paid"
\* No money is held for ever: each payment ends booked, refused or let go.
EveryHoldEnds == \A p \in Pay : <>(step[p] \in {"done", "refused"})
=============================================================================
