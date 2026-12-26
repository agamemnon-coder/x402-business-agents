-------------------------- MODULE PurserPolicyLayers --------------------------
\* The CFO's policy, enforced twice (P19-016; docs/evidence/formal-model.md): by the company's engine, which decides
\* whether a payment waits for the CFO, and by the bank gateway, which holds the bank key and checks each call again with
\* its own code (worker/src/awxProof.ts). The OPA policy and the API say what the engine says; that they do is checked on
\* PolicyGuard.tla's vectors, not here. The rules:
\*   - the engine sends a payment without a signature only when MayGoAlone, and with one only the signed terms;
\*   - the gateway asks, for every call, that it is exactly the terms it is shown, and that these are signed, or within its
\*     own ceiling for one payment and for one company's day; one request id speaks for one approval, for good;
\*   - an engine that was taken over (EngineTaken) sends anything it likes, but it cannot make the CFO's signature.
\* Terms are <<bill, payee, amount>>; a bill has one request id. Each Bug* constant removes one rule and must be caught.
EXTENDS PolicyGuard, FiniteSets

CONSTANTS Bills, Amounts, Limit,   \* the bills, the amounts in play, the company's limit to pay alone
          Most, Day,               \* the gateway's ceiling for one payment and for a day
          EngineTaken,             \* the engine sends whatever it likes
          BugEngineKnowsNoCeiling, \* the engine approves alone by the company's limit only
          BugGatewayTrusts,        \* the gateway takes the engine's word that a payment may go alone
          BugGatewayNotTheTerms,   \* the gateway does not hold the call against the signed terms
          BugRequestReused         \* a request id is taken again for another approval

Payees == {"supplier", "thief"}
Terms == Bills \X Payees \X Amounts
AmountOf(t) == t[3]

VARIABLES signed,   \* the terms the CFO signed
          alone,    \* the terms the engine approved without the CFO
          sent,     \* the calls the gateway let through: <<terms, "signed" | "alone">>
          stuck     \* a payment the engine approved was refused at the gateway

vars == <<signed, alone, sent, stuck>>
RECURSIVE Sum(_)
Sum(S) == IF S = {} THEN 0 ELSE LET t == CHOOSE x \in S : TRUE IN AmountOf(t) + Sum(S \ {t})
SentAlone == {t \in Terms : <<t, "alone">> \in sent}

Init == signed = {} /\ alone = {} /\ sent = {} /\ stuck = FALSE

\* The CFO signs only bills of the supplier it knows; one version of a bill.
CfoSigns(t) ==
  /\ t[2] = "supplier" /\ ~\E s \in signed \cup alone : s[1] = t[1]
  /\ signed' = signed \cup {t} /\ UNCHANGED <<alone, sent, stuck>>

\* The honest engine approves a payment alone: within the company's limit and within what the gateway lets through.
EngineApproves(t) ==
  /\ t[2] = "supplier" /\ ~\E s \in signed \cup alone : s[1] = t[1]
  /\ IF BugEngineKnowsNoCeiling THEN WithinLimit(AmountOf(t), TRUE, Limit)
     ELSE MayGoAlone(AmountOf(t), TRUE, Limit, Sum(alone), Most, Day)
  /\ alone' = alone \cup {t} /\ UNCHANGED <<signed, sent, stuck>>

\* The gateway's answer to a call `t` shown with the terms `shown`, signed or not.
LetsThrough(t, shown, how) ==
  /\ t = shown \/ BugGatewayNotTheTerms
  /\ BugRequestReused \/ ~\E c \in sent : c[1][1] = t[1] /\ c # <<t, how>>
  /\ CASE how = "signed" -> shown \in signed
       [] OTHER -> BugGatewayTrusts \/ <<t, "alone">> \in sent \/ WithinGateway(AmountOf(t), Sum(SentAlone), Most, Day)

Call(t, shown, how) ==
  /\ \/ EngineTaken
     \/ t = shown /\ t \in (IF how = "signed" THEN signed ELSE alone)
  /\ IF LetsThrough(t, shown, how) THEN sent' = sent \cup {<<t, how>>} /\ UNCHANGED stuck
     ELSE UNCHANGED sent /\ stuck' = (stuck \/ (t = shown /\ t \in alone /\ how = "alone"))
  /\ UNCHANGED <<signed, alone>>

Next == \/ \E t \in Terms : CfoSigns(t) \/ EngineApproves(t)
        \/ \E t, shown \in Terms, how \in {"signed", "alone"} : Call(t, shown, how)
Spec == Init /\ [][Next]_vars

TypeOK == signed \subseteq Terms /\ alone \subseteq Terms /\ sent \subseteq (Terms \X {"signed", "alone"}) /\ stuck \in BOOLEAN

\* Money that left as signed is exactly what the CFO signed: this payee, this amount, this bill.
SignedIsWhatTheCfoSigned == \A c \in sent : c[2] = "signed" => c[1] \in signed
\* Without a signature: never more than the gateway's own ceiling, one payment and the day together, whoever sends.
UnsignedStaysUnderTheCeiling == (\A t \in SentAlone : AmountOf(t) <= Most) /\ Sum(SentAlone) <= Day
\* A bill leaves once: one request id, one approval.
OneApprovalPerBill == \A c, d \in sent : c[1][1] = d[1][1] => c = d
\* With an honest engine the two agree: nothing leaves alone above the company's limit, and
UnsignedIsWithinTheLimit == \A t \in SentAlone : AmountOf(t) <= Limit
\* nothing the engine approved alone is then refused at the gateway, where it would wait for nobody.
NothingApprovedIsStuck == ~stuck
=============================================================================
