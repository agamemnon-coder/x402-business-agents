--------------------------- MODULE KeyRecoveryGuard ---------------------------
\* The rules of recovering a lost post-quantum key (src/passkey/pqLegRecovery.ts), as operators: the same ones the key
\* lifecycle model (PurserKeyRotation.tla) runs and the conformance vectors (KeyVectors.tla) print, so the vectors in
\* formal/vectors/key-recovery.json are what the model decides; test/formal-key-conformance.test.ts replays them against
\* requestLegRecovery, confirmLegRecovery, cancelLegRecovery and usableLegRecovery.
\*
\* A confirmer is [key |-> credential, acct |-> the account behind it or "none", name |-> the person's name].
\*   - two confirmations are one person when they share an account or a name (recoveryPersonOf / sameWho);
\*   - a recovery takes confirmations only while it is requested; `need` different people start its cooling-off;
\*   - it is usable only once cooled off and before its use window ends ("cooling" | "use" | "late"), never cancelled.
EXTENDS Naturals, Sequences

SamePerson(a, b) == (a.acct # "none" /\ a.acct = b.acct) \/ a.name = b.name

\* Whether confirmer c is taken, after the confirmations already taken (a sequence).
ConfirmOk(confs, c, need) == Len(confs) < need /\ ~\E i \in 1..Len(confs) : SamePerson(confs[i], c)

\* The state a recovery is in after `confs` were taken.
StateAfter(confs, need) == IF Len(confs) >= need THEN "cooling" ELSE "requested"

\* Whether a recovery binds a new key now (usableLegRecovery).
UsableAt(confs, need, cancelled, phase) == StateAfter(confs, need) = "cooling" /\ ~cancelled /\ phase = "use"

\* The confirmations of `seq`, in order, after `confs`: "ok" or "refused" for each, joined by spaces.
RECURSIVE Verdicts(_, _, _)
Verdicts(confs, seq, need) ==
  IF seq = <<>> THEN ""
  ELSE LET ok == ConfirmOk(confs, Head(seq), need)
           rest == Verdicts(IF ok THEN Append(confs, Head(seq)) ELSE confs, Tail(seq), need)
       IN (IF ok THEN "ok" ELSE "refused") \o (IF rest = "" THEN "" ELSE " " \o rest)

\* The confirmations of `seq` that were taken.
RECURSIVE Taken(_, _, _)
Taken(confs, seq, need) ==
  IF seq = <<>> THEN confs
  ELSE Taken(IF ConfirmOk(confs, Head(seq), need) THEN Append(confs, Head(seq)) ELSE confs, Tail(seq), need)
=============================================================================
