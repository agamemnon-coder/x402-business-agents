------------------------------ MODULE KeyVectors ------------------------------
(***************************************************************************)
(* Conformance vectors of the key lifecycle model (P19-006): what the      *)
(* model's recovery rules (KeyRecoveryGuard.tla, the operators             *)
(* PurserKeyRotation.tla runs) decide on a set of confirmations, phases    *)
(* and cancellations. TLC evaluates the ASSUME below and prints one line   *)
(* per vector; scripts/formal-vectors.ts --model key turns them into       *)
(* formal/vectors/key-recovery.json, which                                 *)
(* test/formal-key-conformance.test.ts replays against the real recovery   *)
(* (src/passkey/pqLegRecovery.ts). npm run formal fails while the          *)
(* committed file differs from what TLC prints.                            *)
(*                                                                         *)
(* Each vector: the confirmations in order (each by a key, with its        *)
(* account and name), whether the recovery was cancelled, and the phase    *)
(* asked about (before the cooling-off ends, in the use window, after it). *)
(* pass: whether the recovery binds a new key then; refusal: the verdict   *)
(* on each confirmation.                                                   *)
(***************************************************************************)
EXTENDS KeyRecoveryGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

Need == 2
Max  == [key |-> "kMax",  acct |-> "none",  name |-> "max"]
Max2 == [key |-> "kMax2", acct |-> "none",  name |-> "max"]
Anna == [key |-> "kAnna", acct |-> "none",  name |-> "anna"]
Cy   == [key |-> "kCy",   acct |-> "u_cy",  name |-> "cy"]
Dee  == [key |-> "kDee",  acct |-> "u_cy",  name |-> "dee"]
Eve  == [key |-> "kEve",  acct |-> "u_eve", name |-> "anna"]
Who == {Max, Max2, Anna, Cy, Dee, Eve}

Seqs == {<<a, b>> : a \in Who, b \in Who}
        \cup {<<a, b, c>> : a \in {Max, Anna, Cy}, b \in {Max2, Anna, Dee}, c \in {Anna, Eve, Cy}}

Vectors == {[seq |-> s, cancelled |-> c, phase |-> p] : s \in Seqs, c \in BOOLEAN, p \in {"cooling", "use", "late"}}

ASSUME \A v \in Vectors :
  PrintT(<<"VECTOR", "recovery", v, UsableAt(Taken(<<>>, v.seq, Need), Need, v.cancelled, v.phase), Verdicts(<<>>, v.seq, Need)>>)
=============================================================================
