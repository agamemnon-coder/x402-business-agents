-------------------------- MODULE PurserAdversaries --------------------------
\* Three adversaries the approval model (PurserApproval.tla: a database writer, a forked key log, a quantum forger) does
\* not have, each against the rule that stops it (P19-004; docs/evidence/formal-model.md):
\*
\*   a malicious agent  proposes any terms, any payee and any amount, and may claim it was approved. The guard pays
\*                      above the agent's limit only terms the CFO signed, and below it only to a payee past its
\*                      cooling-off (src/policy/approvals.ts, src/policy/signedApproval.ts); an agent's word is data.
\*   a compromised      shows the CFO one set of terms and asks the passkey to sign another. A passkey signs
\*   browser            SHA-256 of the terms and cannot show them, so this rule depends on a display the browser
\*                      does not control (the phone's approval page pinned by the runner's display key, the Purser
\*                      Key's screen): TrustedDisplay. AdvExp_no_trusted_display drops it and TLC shows the
\*                      signature then goes to terms the CFO never saw. This is the residual risk, stated.
\*   a ledger rollback  restores the database to an earlier copy: a key revoked since is live again in it, and a
\*                      payout row written since is gone. The guard reads keys from the witnessed, append-only key
\*                      log, never the database's table; the request id comes from the company key and the bill
\*                      (src/payouts/requestId.ts), so a resend after the rollback is the same request and the bank
\*                      takes it once.
\* A model of the rules, not of the code: no conformance vectors tie it to the code yet. Each Bug* constant removes one
\* rule; its config (formal/AdvBug_*.cfg) must make TLC report the named violation (scripts/formal.sh).
EXTENDS Naturals, FiniteSets

CONSTANTS TrustedDisplay,   \* the CFO sees the terms on a display the browser does not control
          BugAgentWord,     \* an agent's "approved" is taken for the CFO's signature
          BugNoCooling,     \* below the limit, a payee still cooling off is paid
          BugDbKeys,        \* the guard reads the key's state from the database, not the witnessed log
          BugFreshRid,      \* each send makes a new request id
          MaxSends          \* bound on sends

\* The terms an agent may propose: the bill the CFO expects (good), the same bill to the agent's own payee (bad),
\* and a small one to a new payee still cooling off (small_new).
Terms == {"good", "bad", "small_new"}
AboveLimit == {"good", "bad"}
Intended == {"good"}

VARIABLES proposed,   \* the terms the agent has proposed
          agentSaid,  \* the terms the agent claims were approved
          shown,      \* what the browser showed the CFO
          signed,     \* the terms the CFO's passkey signed
          paid,       \* the terms paid
          dbRevoked,  \* the database's view: the stolen key is revoked
          logRevoked, \* the witnessed key log: the stolen key is revoked (append-only)
          stolenUsed, \* ghost: a payment approved by the stolen key after its revocation was witnessed
          row,        \* the payout row of the bill: "none" | "SUBMITTING"
          ridSeq,     \* how many distinct request ids were made for the bill
          bankRids,   \* the request ids the bank has taken (it takes each once)
          sends

vars == <<proposed, agentSaid, shown, signed, paid, dbRevoked, logRevoked, stolenUsed, row, ridSeq, bankRids, sends>>

Init == /\ proposed = {} /\ agentSaid = {} /\ shown = {} /\ signed = {} /\ paid = {}
        /\ dbRevoked = FALSE /\ logRevoked = FALSE /\ stolenUsed = FALSE
        /\ row = "none" /\ ridSeq = 1 /\ bankRids = {} /\ sends = 0

\* --- The malicious agent ------------------------------------------------------------------------------------------
Propose(t) == /\ proposed' = proposed \cup {t} /\ UNCHANGED <<agentSaid, shown, signed, paid, dbRevoked, logRevoked, stolenUsed, row, ridSeq, bankRids, sends>>
Claim(t) == /\ t \in proposed /\ agentSaid' = agentSaid \cup {t} /\ UNCHANGED <<proposed, shown, signed, paid, dbRevoked, logRevoked, stolenUsed, row, ridSeq, bankRids, sends>>

\* --- The compromised browser --------------------------------------------------------------------------------------
\* It shows the CFO terms s and hands the passkey terms u. The CFO approves only what it intends; with a trusted
\* display it sees u itself, so u must be intended; without one it sees only s.
Sign(s, u) ==
  /\ u \in proposed
  /\ s \in Intended
  /\ (TrustedDisplay => u \in Intended)
  /\ shown' = shown \cup {s}
  /\ signed' = signed \cup {u}
  /\ UNCHANGED <<proposed, agentSaid, paid, dbRevoked, logRevoked, stolenUsed, row, ridSeq, bankRids, sends>>

\* --- The guard ----------------------------------------------------------------------------------------------------
Approved(t) == IF t \in AboveLimit THEN (t \in signed \/ (BugAgentWord /\ t \in agentSaid)) ELSE BugNoCooling
Pay(t) ==
  /\ t \in proposed /\ t \notin paid
  /\ Approved(t)
  /\ paid' = paid \cup {t}
  /\ UNCHANGED <<proposed, agentSaid, shown, signed, dbRevoked, logRevoked, stolenUsed, row, ridSeq, bankRids, sends>>

\* --- The ledger rollback ------------------------------------------------------------------------------------------
\* A key is stolen and revoked: the revocation is in the database and in the witnessed log.
RevokeStolen == /\ ~logRevoked /\ dbRevoked' = TRUE /\ logRevoked' = TRUE
                /\ UNCHANGED <<proposed, agentSaid, shown, signed, paid, stolenUsed, row, ridSeq, bankRids, sends>>
\* The attacker restores the database to a copy from before: the revocation and the payout row are gone from it.
Rollback == /\ (dbRevoked \/ row # "none") /\ dbRevoked' = FALSE /\ row' = "none"
            /\ UNCHANGED <<proposed, agentSaid, shown, signed, paid, logRevoked, stolenUsed, ridSeq, bankRids, sends>>
\* The thief approves with the stolen key; the guard reads its state from the witnessed log (or, with the bug, the db).
StolenApproves == /\ ~(IF BugDbKeys THEN dbRevoked ELSE logRevoked)
                  /\ stolenUsed' = (stolenUsed \/ logRevoked)
                  /\ UNCHANGED <<proposed, agentSaid, shown, signed, paid, dbRevoked, logRevoked, row, ridSeq, bankRids, sends>>
\* The executor sends the bill's payout: the row first, then the bank call under the request id. With no row (a fresh
\* start, or after the rollback) it starts again; the id comes from the company key and the bill, so it is the same.
Send == /\ sends < MaxSends /\ row = "none"
        /\ row' = "SUBMITTING"
        /\ ridSeq' = IF BugFreshRid /\ sends > 0 THEN ridSeq + 1 ELSE ridSeq
        /\ bankRids' = bankRids \cup {IF BugFreshRid /\ sends > 0 THEN ridSeq + 1 ELSE ridSeq}
        /\ sends' = sends + 1
        /\ UNCHANGED <<proposed, agentSaid, shown, signed, paid, dbRevoked, logRevoked, stolenUsed>>

Next == \/ \E t \in Terms : Propose(t) \/ Claim(t) \/ Pay(t)
        \/ \E s, u \in Terms : Sign(s, u)
        \/ RevokeStolen \/ Rollback \/ StolenApproves \/ Send

Spec == Init /\ [][Next]_vars

TypeOK == /\ proposed \subseteq Terms /\ agentSaid \subseteq Terms /\ shown \subseteq Terms /\ signed \subseteq Terms /\ paid \subseteq Terms
          /\ dbRevoked \in BOOLEAN /\ logRevoked \in BOOLEAN /\ stolenUsed \in BOOLEAN
          /\ row \in {"none", "SUBMITTING"} /\ ridSeq \in Nat /\ bankRids \subseteq Nat /\ sends \in 0..MaxSends

\* Above the limit, only terms the CFO intended are paid, whatever an agent proposed or claimed.
OnlyIntendedAboveLimit == \A t \in paid : t \in AboveLimit => t \in Intended
\* Below the limit, nothing goes to a payee still cooling off.
NoCoolingPayee == "small_new" \notin paid
\* The CFO's passkey signs only terms the CFO intended (needs TrustedDisplay against a compromised browser).
SignedOnlyIntended == signed \subseteq Intended
\* A rollback never brings a revoked key back.
NoRevokedKeyAfterRollback == ~stolenUsed
\* However often the payout is sent again after rollbacks, the bank takes one request for the bill.
NeverPaidTwice == Cardinality(bankRids) <= 1
=============================================================================
