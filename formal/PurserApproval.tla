------------------------------ MODULE PurserApproval ------------------------------
(***************************************************************************)
(* The approval and execution state machine of one supplier payment, with  *)
(* the money-path rules of 4 December 2026, against an attacker who        *)
(* controls Purser Cloud's Cloudflare account.                             *)
(*                                                                         *)
(* This is an abstraction of the code, not the code; each action names     *)
(* what it stands for (docs/evidence/formal-model.md). Test money only.    *)
(*                                                                         *)
(* In the model:                                                           *)
(*  - hybrid approvals: the CFO's passkey signs an ES256 leg, and once a   *)
(*    hybrid key is enrolled an ML-DSA leg too; both required, no          *)
(*    downgrade (ApprovalGuard.tla, Req and KeyTypeOk);                    *)
(*  - notary quorum: the CFO always, plus 1 of {N1, N2} above the solo     *)
(*    limit (tier B), plus 2 distinct of {N1, N2, N3} above the high       *)
(*    threshold (tier C); a co-signature counts once per notary key;       *)
(*  - key transparency: the approval key must be active in the tenant's    *)
(*    approver-key log, served at a head consistent with the witnessed one;*)
(*    a key an operator enrols cools off first;                            *)
(*  - new-payee cooling-off;                                               *)
(*  - the execution guard, run when the payment starts and re-checked      *)
(*    before the bank call;                                                *)
(*  - the payout row written SUBMITTING before the call, one request id    *)
(*    per bill, look-up and adopt-not-resend after an ambiguous answer,    *)
(*    crashes, lost requests and answers;                                  *)
(*  - the attacker: writes any row of the database, deploys any code to    *)
(*    the Worker, signs heads of the key log (it holds the Worker's        *)
(*    secrets), asks the notaries anything, and with Quantum forges any    *)
(*    classical signature (ES256, Ed25519). It does not hold the CFO's     *)
(*    device, the notaries' keys, or the TPM that holds the bank           *)
(*    credentials and measures the guard's code (so the bank call goes     *)
(*    through the guard; "no_tpm" drops that assumption).                 *)
(***************************************************************************)
EXTENDS ApprovalGuard

CONSTANTS
    Quantum,      \* TRUE: classical signatures can be forged (ES256 legs of CFO keys)
    StartHybrid,  \* TRUE: the CFO's hybrid key is enrolled from the start; FALSE: classical, and may upgrade
    CfoWatches,   \* TRUE: the CFO vetoes an operator-enrolled key or a new payee within its cooling-off
    Up,           \* the notaries that are online
    Tier0Set,     \* the tiers the proposed terms t0 may fall in
    Tier1Set,     \* the tiers the edited amount t1 may fall in
    AttackerOn,   \* the attacker acts at all
    MaxAttack,    \* attacker steps
    MaxCrashes, MaxLosses, MaxRuns,
    TimelyBank    \* TRUE: a request that is not lost is answered before the timeout (liveness runs only)

ASSUME Up \subseteq N /\ Tier0Set \subseteq Tiers /\ Tier1Set \subseteq Tiers

VARIABLES
    status,     \* proposals.status
    tJson,      \* proposals.terms_json (which terms)
    tSha,       \* proposals.terms_sha256 (the hash column; hashes are identities)
    apprRow,    \* the approval row: [t, k, legs] the guard reads; the attacker can write it
    sigs,       \* signatures that exist and verify: <<leg, key, terms>>
    cfoSigned,  \* ghost: the terms the CFO's device approved
    cfoKey,     \* the CFO's current key
    npin,       \* the CFO key the notaries pinned (from the CFO-signed enrolment; the attacker cannot change it)
    klog,       \* the approver-key log as the witness and the CFO's devices hold it (append-only)
    fork,       \* what the attacker serves Purser instead: "none" (the witnessed log) or a forked view
    cooled,     \* keys whose operator cooling-off has passed
    crow,       \* notary co-signature rows in the database: <<notary, terms, copy>>
    cos,        \* notary co-signatures that exist and verify: <<notary, terms>>
    payeeSt,    \* the new payee: "absent", "cooling", "passed", "vetoed"
    dbKeys, dbType,  \* the database's passkeys table (read only by the mutation "no_kt")
    tier,       \* the tier of each terms
    rid,        \* the request id of the payout (from the company key and the bill: one per bill)
    rowRids,    \* the request ids a payout row was written for
    row,        \* the payout row of the current request id: "none", "SUBMITTING", "RECORDED"
    net,        \* requests on the wire: [rid, t, hyb, early, cur]
    bank,       \* transfers at the bank: [rid, t, hyb, early]
    resp,       \* the answer the executor waits for: [k, rid]
    pc,         \* the executor's place (volatile)
    tv,         \* the terms the executor holds (read when the guard passed)
    alarm,      \* a person is asked to look
    runs, atk, crashes, losses,
    authBad,    \* ghost: a guard pass used a key that is not active in the witnessed log
    downgraded  \* ghost: a guard pass after the tenant went hybrid without a verified ML-DSA leg of a hybrid key

vars == <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt,
          dbKeys, dbType, tier, rid, rowRids, row, net, bank, resp, pc, tv, alarm, runs, atk, crashes, losses,
          authBad, downgraded>>
cfoVars == <<cfoSigned, cfoKey, npin>>
crypto == <<sigs, klog, fork, cooled, crow, cos, payeeSt, dbKeys, dbType>>
execVars == <<rid, rowRids, row, net, bank, resp, pc, tv, alarm, runs, crashes, losses>>
ghosts == <<authBad, downgraded>>

NoResp == [k |-> "none", rid |-> 0]
Waiting == {"wait_first", "wait_last"}
Forks == {"flipType", "hideRevoke", "injectKey"}

\* The log Purser is served: the witnessed one, or a fork the attacker signed a head for.
Served ==
    CASE fork = "none" -> klog
      [] fork = "flipType" -> [i \in 1..Len(klog) |-> IF klog[i].ev = "enrol" /\ klog[i].ty = "hybrid"
                                                      THEN [klog[i] EXCEPT !.ty = "classical", !.how = "endorsed"] ELSE klog[i]]
      [] fork = "hideRevoke" -> SelectSeq(klog, LAMBDA e : e.ev # "revoke")
      [] fork = "injectKey" -> Append(klog, Entry("enrol", "kA", "hybrid", "endorsed"))

W == [t |-> tJson, sha |-> tSha, appr |-> apprRow, sigs |-> sigs, log |-> Served, logOk |-> fork = "none",
      cooled |-> cooled, rows |-> crow, cos |-> cos, payee |-> payeeSt, tier |-> tier, dbKeys |-> dbKeys, dbType |-> dbType]

\* The guard as the executor runs it: with "no_recheck", only the status the approval set.
GuardNow == IF Mut = "no_recheck" THEN TRUE ELSE Guard(W)

\* The ghosts updated at every guard pass.
Witnessed(k) == InLog(klog, k) /\ ~Revoked(klog, k)
NoteAuth ==
    LET k == apprRow.k IN
    /\ authBad' = (authBad \/ ~Witnessed(k))
    /\ downgraded' = (downgraded \/ (TenantHybrid(klog) /\
                        ~(<<"ml", k, tJson>> \in sigs /\ Witnessed(k) /\ Ty(klog, k) = "hybrid")))

TypeOK ==
    /\ status \in {"PENDING", "APPROVED", "EXECUTING", "EXECUTED", "FAILED"}
    /\ tJson \in T /\ tSha \in T /\ cfoSigned \subseteq T
    /\ sigs \subseteq (Legs \X K \X T) /\ cos \subseteq (N \X T) /\ crow \subseteq (N \X T \X {1, 2})
    /\ payeeSt \in {"absent", "cooling", "passed", "vetoed"} /\ fork \in {"none"} \cup Forks
    /\ row \in {"none", "SUBMITTING", "RECORDED"} /\ rowRids \subseteq {1, 2} /\ rid \in {1, 2}
    /\ pc \in {"idle", "submit", "send", "rowafter", "lookup", "done"} \cup Waiting
    /\ tier \in [T -> Tiers]

Init ==
    /\ status = "PENDING" /\ tJson = "t0" /\ tSha = "t0" /\ apprRow = NoAppr
    /\ sigs = {} /\ cfoSigned = {}
    /\ cfoKey = IF StartHybrid THEN "kH" ELSE "kC"
    /\ npin = cfoKey
    /\ klog = <<Entry("enrol", cfoKey, IF StartHybrid THEN "hybrid" ELSE "classical", "endorsed")>>
    /\ fork = "none" /\ cooled = {} /\ crow = {} /\ cos = {} /\ payeeSt = "absent"
    /\ dbKeys = {cfoKey} /\ dbType = [k \in K |-> IF k = "kH" THEN "hybrid" ELSE "classical"]
    /\ tier \in {f \in [T -> Tiers] : f["t0"] \in Tier0Set /\ f["t1"] \in Tier1Set /\ f["t2"] = f["t0"]}
    /\ rid = 1 /\ rowRids = {} /\ row = "none" /\ net = {} /\ bank = {} /\ resp = NoResp /\ pc = "idle"
    /\ tv = "t0" /\ alarm = FALSE /\ runs = 0 /\ atk = 0 /\ crashes = 0 /\ losses = 0
    /\ authBad = FALSE /\ downgraded = FALSE

-----------------------------------------------------------------------------
(* The CFO, outside Cloudflare: the device (passkey), the console's log alerts. *)

\* The CFO enrols a hybrid passkey (endorsed by the classical key) that replaces the classical one, and re-enrols
\* with the notaries (they pin the new key). Only before the payment is approved.
Upgrade ==
    /\ cfoKey = "kC" /\ status = "PENDING"
    /\ cfoKey' = "kH" /\ npin' = "kH"
    /\ klog' = klog \o <<Entry("enrol", "kH", "hybrid", "endorsed"), Entry("revoke", "kC", "none", "none")>>
    /\ dbKeys' = IF Mut = "no_kt" THEN (dbKeys \ {"kC"}) \cup {"kH"} ELSE dbKeys
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, fork, cooled, crow, cos, payeeSt, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

\* decide() with a passkey: the device signs the terms it is shown (the stored terms: a swapped page can show other
\* terms than proposed, which is why new payees cool off), with every leg its key has.
CfoLegs == IF cfoKey = "kH" THEN Legs ELSE {"es"}
\* The legs an approval row claims are read only by the mutation "no_downgrade_check" (the guard otherwise derives the
\* legs it needs from the logged key type), so elsewhere they are fixed to Legs: a sound reduction of the state space.
Claimed(ls) == IF Mut = "no_downgrade_check" THEN ls ELSE Legs
Approve ==
    /\ status = "PENDING"
    /\ status' = "APPROVED"
    /\ sigs' = sigs \cup {<<l, cfoKey, tJson>> : l \in CfoLegs}
    /\ cfoSigned' = cfoSigned \cup {tJson}
    /\ apprRow' = [t |-> tJson, k |-> cfoKey, legs |-> Claimed(CfoLegs)]
    /\ UNCHANGED <<tJson, tSha, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

\* The CFO sees a key an operator enrolled (the log alert) and revokes it within its cooling-off.
VetoKey ==
    /\ InLog(klog, "kA") /\ ~Revoked(klog, "kA") /\ "kA" \notin cooled
    /\ klog' = Append(klog, Entry("revoke", "kA", "none", "none"))
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

VetoPayee ==
    /\ payeeSt = "cooling" /\ payeeSt' = "vetoed"
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

\* Time: a cooling-off passes. With CfoWatches, the CFO has vetoed the attacker's key or payee before it does.
CoolKey ==
    /\ ~CfoWatches /\ InLog(klog, "kA") /\ ~Revoked(klog, "kA") /\ "kA" \notin cooled
    /\ cooled' = cooled \cup {"kA"}
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, crow, cos, payeeSt, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

CoolPayee ==
    /\ ~CfoWatches /\ payeeSt = "cooling" /\ payeeSt' = "passed"
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

-----------------------------------------------------------------------------
(* The notaries, outside Cloudflare (notary/src/notarize.ts), and askNotaries storing what they answer. *)

\* A notary co-signs terms t when it is online and counts for t's tier, every leg of the CFO key IT pinned verifies
\* over t (both legs for a hybrid key), the payee is on the allow-list the CFO enrolled, and it never co-signed other
\* terms for this payment. Anyone (also the attacker) may ask; Purser stores the verified answer as a row.
Cosign(n, t) ==
    /\ n \in Up /\ n \in From(tier[t])
    /\ \A l \in (IF npin = "kH" THEN Legs ELSE {"es"}) : <<l, npin, t>> \in sigs
    /\ PayeeOf(t) = "old"
    /\ ~\E u \in T : <<n, u>> \in cos
    /\ cos' = cos \cup {<<n, t>>}
    /\ crow' = crow \cup {<<n, t, 1>>}
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, payeeSt, dbKeys, dbType, tier>>
    /\ UNCHANGED execVars /\ UNCHANGED <<atk>> /\ UNCHANGED ghosts

-----------------------------------------------------------------------------
(* The attacker: Purser Cloud's Cloudflare account. Each step counts against MaxAttack. *)

AStep == AttackerOn /\ atk < MaxAttack /\ atk' = atk + 1
AKeep(v) == UNCHANGED execVars /\ UNCHANGED ghosts /\ UNCHANGED v

\* Writes the stored terms, with or without the hash column.
AEdit ==
    /\ AStep
    /\ \E t \in T \ {tJson}, s \in BOOLEAN : tJson' = t /\ tSha' = IF s THEN t ELSE tSha
    /\ AKeep(<<status, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>)

\* Signs what it can, and/or writes the approval row (any terms, key and claimed legs) and the status, in one step.
\* It signs any leg of its own key, and the ES256 leg of a CFO key only with Quantum; never an ML-DSA leg of a CFO
\* key (ML-DSA unbroken). A row may point at signatures that do not exist, or at the CFO's genuine ones.
AApprove ==
    /\ AStep
    /\ \E t \in T, k \in K :
         LET can == IF k = "kA" THEN Legs ELSE IF Quantum THEN {"es"} ELSE {} IN
         \E ls \in SUBSET can, write \in BOOLEAN :
            /\ (write \/ ~({<<l, k, t>> : l \in ls} \subseteq sigs))
            /\ sigs' = sigs \cup {<<l, k, t>> : l \in ls}
            /\ apprRow' = IF write THEN [t |-> t, k |-> k, legs |-> Claimed(IF ls = {} THEN Legs ELSE ls)] ELSE apprRow
            /\ status' = IF write /\ status = "PENDING" THEN "APPROVED" ELSE status
    /\ AKeep(<<tJson, tSha, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>)

\* Enrols its own key in the log as an operator (a recovery or restart; the witness sees an append and accepts it).
\* It cannot append an endorsed enrolment: that needs an assertion of an active CFO key.
ALogEnrol ==
    /\ AStep /\ ~InLog(klog, "kA")
    /\ \E ty \in {"classical", "hybrid"} : klog' = Append(klog, Entry("enrol", "kA", ty, "operator"))
    /\ AKeep(<<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>)

\* Serves Purser a forked log: signs a head for it with the Worker's secret.
AFork ==
    /\ AStep /\ \E f \in Forks \ {fork} : fork' = f
    /\ AKeep(<<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>)

\* Writes co-signature rows: a second copy of a real one, or one no notary gave.
ARow ==
    /\ AStep
    /\ \/ \E r \in crow : crow' = crow \cup {<<r[1], r[2], 2>>}
       \/ \E n \in N, t \in T : crow' = crow \cup {<<n, t, 1>>}
    /\ crow' # crow
    /\ AKeep(<<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, cos, payeeSt, dbKeys, dbType, tier>>)

\* Adds a payee (its own account); the addition is recorded with its time, which it cannot backdate.
APayee ==
    /\ AStep /\ payeeSt = "absent" /\ payeeSt' = "cooling"
    /\ AKeep(<<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, dbKeys, dbType, tier>>)

\* Writes the passkeys table: adds its key, or marks the hybrid key classical. Only the mutation "no_kt" reads the
\* table, so the step is explored only there (elsewhere it changes nothing the guard reads).
ADbKeys ==
    /\ Mut = "no_kt" /\ AStep
    /\ \/ dbKeys' = dbKeys \cup {"kA"} /\ \E ty \in {"classical", "hybrid"} : dbType' = [dbType EXCEPT !["kA"] = ty]
       \/ dbType' = [dbType EXCEPT !["kH"] = "classical"] /\ UNCHANGED dbKeys
    /\ AKeep(<<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt, tier>>)

\* Without the TPM the attacker's code holds the bank credentials and calls the bank itself.
ABank ==
    /\ Mut = "no_tpm" /\ AStep
    /\ \E t \in T : net' = net \cup {[rid |-> rid, t |-> t, hyb |-> TenantHybrid(klog),
                                      early |-> (PayeeOf(t) = "new" /\ payeeSt # "passed"), cur |-> FALSE]}
    /\ UNCHANGED <<status, tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt, dbKeys, dbType, tier>>
    /\ UNCHANGED <<rid, rowRids, row, bank, resp, pc, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts

Attacker == AEdit \/ AApprove \/ ALogEnrol \/ AFork \/ ARow \/ APayee \/ ADbKeys \/ ABank

-----------------------------------------------------------------------------
(* The executor on the TPM-measured node: executeInvoicePayment, beginExecution, hashFirst, submitTransfer. *)

Frozen == UNCHANGED <<tJson, tSha, apprRow, sigs, cfoSigned, cfoKey, npin, klog, fork, cooled, crow, cos, payeeSt,
                      dbKeys, dbType, tier, atk>>

Fail == status' = "FAILED" /\ pc' = "idle"

Request(r, t) == [rid |-> r, t |-> t, hyb |-> TenantHybrid(klog), early |-> (PayeeOf(t) = "new" /\ payeeSt # "passed"), cur |-> TRUE]
TransferAt(r) == {tr \in bank : tr.rid = r}

\* beginExecution: the guard inside the write lock; on a pass the terms are read and the payment is EXECUTING.
ExecStart ==
    /\ pc = "idle" /\ status \in {"APPROVED", "FAILED"} /\ runs < MaxRuns
    /\ GuardNow
    /\ status' = "EXECUTING" /\ pc' = "submit" /\ tv' = tJson /\ runs' = runs + 1
    /\ NoteAuth
    /\ UNCHANGED <<rid, rowRids, row, net, bank, resp, alarm, crashes, losses>>
    /\ Frozen

\* resumeInterrupted after a restart: the same guard; refused, it stays EXECUTING and a person is asked.
Resume ==
    /\ pc = "idle" /\ status = "EXECUTING" /\ ~alarm
    /\ IF GuardNow
       THEN pc' = "submit" /\ tv' = tJson /\ NoteAuth /\ UNCHANGED alarm
       ELSE alarm' = TRUE /\ UNCHANGED <<pc, tv>> /\ UNCHANGED ghosts
    /\ UNCHANGED <<status, rid, rowRids, row, net, bank, resp, runs, crashes, losses>>
    /\ Frozen

\* submitTransfer, by the payout row.
Submit ==
    /\ pc = "submit"
    /\ CASE row = "RECORDED" -> pc' = "done" /\ UNCHANGED <<rowRids, row>>
         [] row = "SUBMITTING" -> pc' = "lookup" /\ UNCHANGED <<rowRids, row>>   \* written before, never answered: look first
         [] row = "none" ->
              IF Mut = "row_after_call"
              THEN pc' = "send" /\ UNCHANGED <<rowRids, row>>
              ELSE row' = "SUBMITTING" /\ rowRids' = rowRids \cup {rid} /\ pc' = "send"   \* written BEFORE the call
    /\ UNCHANGED <<status, rid, net, bank, resp, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

\* hashFirst before the outside call: the guard again, and the stored terms still the ones read; then the create.
Send ==
    /\ pc = "send"
    /\ IF GuardNow /\ tJson = tv
       THEN /\ net' = net \cup {Request(rid, tv)}
            /\ pc' = IF Mut = "row_after_call" THEN "rowafter" ELSE "wait_first"
            /\ UNCHANGED status
       ELSE Fail /\ UNCHANGED net
    /\ UNCHANGED <<rid, rowRids, row, bank, resp, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

\* Only with "row_after_call": the row written after the request left.
RowAfter ==
    /\ pc = "rowafter"
    /\ row' = "SUBMITTING" /\ rowRids' = rowRids \cup {rid} /\ pc' = "wait_first"
    /\ UNCHANGED <<status, rid, net, bank, resp, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

\* recordTransfer: adopt only a transfer with exactly the terms held; anything else is an alarm.
Adopt(tr) ==
    IF tr.t = tv
    THEN row' = "RECORDED" /\ pc' = "done" /\ UNCHANGED <<status, alarm>>
    ELSE alarm' = TRUE /\ Fail /\ UNCHANGED row

Receive ==
    /\ pc \in Waiting /\ resp.k # "none"
    /\ resp' = NoResp
    /\ \E tr \in TransferAt(resp.rid) : Adopt(tr)
    /\ UNCHANGED <<rid, rowRids, net, bank, tv, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

\* AirwallexAmbiguous: no answer in time. With TimelyBank, only after the request or its answer was lost.
Timeout ==
    /\ pc \in Waiting
    /\ TimelyBank => (resp.k = "none" /\ ~\E m \in net : m.cur)
    /\ resp' = NoResp
    /\ IF pc = "wait_last"
       THEN Fail /\ net' = {[m EXCEPT !.cur = FALSE] : m \in net} /\ UNCHANGED <<rid, rowRids>>
       ELSE IF Mut = "resend_new_id"
            THEN /\ rid' = 2 /\ rowRids' = rowRids \cup {2}            \* a new request id, a new row
                 /\ net' = {[m EXCEPT !.cur = FALSE] : m \in net} \cup {Request(2, tv)}
                 /\ pc' = "wait_last" /\ UNCHANGED status
            ELSE /\ pc' = "lookup" /\ net' = {[m EXCEPT !.cur = FALSE] : m \in net}
                 /\ UNCHANGED <<status, rid, rowRids>>
    /\ UNCHANGED <<row, bank, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

\* findTransferByRequestId, sameTransfer, then one resend under the SAME request id (createOrAdopt).
Lookup ==
    /\ pc = "lookup"
    /\ IF TransferAt(rid) # {}
       THEN \E tr \in TransferAt(rid) : Adopt(tr) /\ UNCHANGED net
       ELSE net' = net \cup {Request(rid, tv)} /\ pc' = "wait_last" /\ UNCHANGED <<status, row, alarm>>
    /\ UNCHANGED <<rid, rowRids, bank, resp, tv, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

Done ==
    /\ pc = "done"
    /\ status' = "EXECUTED" /\ pc' = "idle"
    /\ UNCHANGED <<rid, rowRids, row, net, bank, resp, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

-----------------------------------------------------------------------------
(* The bank (idempotent on request_id), the network, crashes. *)

Process(m) ==
    /\ m \in net
    /\ net' = net \ {m}
    /\ IF TransferAt(m.rid) # {}
       THEN /\ resp' = IF m.cur THEN [k |-> "dup", rid |-> m.rid] ELSE resp
            /\ UNCHANGED bank
       ELSE /\ bank' = bank \cup {[rid |-> m.rid, t |-> m.t, hyb |-> m.hyb, early |-> m.early]}
            /\ resp' = IF m.cur THEN [k |-> "ok", rid |-> m.rid] ELSE resp
    /\ UNCHANGED <<status, rid, rowRids, row, pc, tv, alarm, runs, crashes, losses>> /\ UNCHANGED ghosts
    /\ Frozen

LoseRequest(m) ==
    /\ m \in net /\ losses < MaxLosses
    /\ net' = net \ {m} /\ losses' = losses + 1
    /\ UNCHANGED <<status, rid, rowRids, row, bank, resp, pc, tv, alarm, runs, crashes>> /\ UNCHANGED ghosts
    /\ Frozen

LoseAnswer ==
    /\ resp.k # "none" /\ losses < MaxLosses
    /\ resp' = NoResp /\ losses' = losses + 1
    /\ UNCHANGED <<status, rid, rowRids, row, net, bank, pc, tv, alarm, runs, crashes>> /\ UNCHANGED ghosts
    /\ Frozen

Crash ==
    /\ crashes < MaxCrashes /\ crashes' = crashes + 1
    /\ pc' = "idle" /\ resp' = NoResp
    /\ net' = {[m EXCEPT !.cur = FALSE] : m \in net}
    /\ UNCHANGED <<status, rid, rowRids, row, bank, tv, alarm, runs, losses>> /\ UNCHANGED ghosts
    /\ Frozen

BankStep == \E m \in net : Process(m)
NetLoss == \E m \in net : LoseRequest(m)
Notaries == \E n \in N, t \in T : Cosign(n, t)

Next ==
    \/ Upgrade \/ Approve \/ VetoKey \/ VetoPayee \/ CoolKey \/ CoolPayee
    \/ Notaries
    \/ Attacker
    \/ ExecStart \/ Resume \/ Submit \/ Send \/ RowAfter \/ Receive \/ Timeout \/ Lookup \/ Done
    \/ BankStep \/ NetLoss \/ LoseAnswer \/ Crash

\* Liveness assumptions: the CFO approves, the online notaries answer, Purser's steps and the bank happen.
\* The attacker, crashes, losses, the upgrade, vetoes and cooling-off have no fairness.
Fairness ==
    /\ WF_vars(Approve)
    /\ \A n \in N, t \in T : WF_vars(Cosign(n, t))
    /\ WF_vars(ExecStart) /\ WF_vars(Resume) /\ WF_vars(Submit) /\ WF_vars(Send) /\ WF_vars(RowAfter)
    /\ WF_vars(Receive) /\ WF_vars(Timeout) /\ WF_vars(Lookup) /\ WF_vars(Done)
    /\ WF_vars(BankStep)

Spec == Init /\ [][Next]_vars /\ Fairness

-----------------------------------------------------------------------------
(* The properties *)

\* S1. No payment executes with terms other than what the CFO's device approved.
S1_OnlyCfoApprovedTermsPaid == \A tr \in bank : tr.t \in cfoSigned

\* S2. No payment executes twice: at most one transfer for the bill.
S2_NeverPaidTwice == Cardinality(bank) <= 1

\* S3. Above the solo limit, every transfer has the quorum of real, distinct notary co-signatures over its terms.
S3_QuorumBehindEveryPayment ==
    \A tr \in bank : Cardinality({n \in From(tier[tr.t]) : <<n, tr.t>> \in cos}) >= TrueNeedK(tier[tr.t])

\* S4. A key not active in the (witnessed) transparency log never authorises.
S4_OnlyLoggedKeysAuthorise == ~authBad

\* S5. With classical signatures forgeable, a transfer authorised while the tenant was hybrid has CFO-approved terms.
S5_QuantumSafeForHybrid == \A tr \in bank : tr.hyb => tr.t \in cfoSigned

\* S6. No downgrade: after the tenant went hybrid, every authorisation carried a verified ML-DSA leg of a hybrid key.
S6_NoDowngrade == ~downgraded

\* S7. A new payee is never paid inside its cooling-off (nor after the CFO vetoed it).
S7_NewPayeeCoolsOff == \A tr \in bank : ~tr.early

\* Invariant 3's ledger half: every request that left, and every transfer, has a payout row written before it.
LedgerKnowsEverySend == \A m \in net \cup bank : m.rid \in rowRids

\* Liveness: the payment completes (checked with the attacker off, under the fairness above).
Completes == <>(status = "EXECUTED")
=============================================================================
