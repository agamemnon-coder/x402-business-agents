------------------------------ MODULE PolicyGuard ------------------------------
\* The one question the engine, the OPA policy, the API and the bank gateway each answer about a payment (P19-016): may it
\* go out without the CFO's signature? As pure operators, amounts in hundredths. formal/PurserPolicyLayers.tla runs them;
\* formal/PolicyVectors.tla has TLC print what they decide, and test/formal-policy-conformance.test.ts asks all four.
EXTENDS Naturals

\* The CFO's rule (src/policy/withinLimit.ts aloneDecision; policy/purser.rego pay_alone): a limit is set, the payment is in
\* the limit's own currency, and it is no more than the limit. limit = 0: none is set.
WithinLimit(cents, sameCurrency, limit) == limit > 0 /\ sameCurrency /\ cents <= limit

\* The gateway's own ceiling (src/policy/withinLimit.ts ALONE_MAX, ALONE_DAY; worker/src/awxProof.ts), whatever the
\* company's limit: `used` is what this company sent without a signature today.
WithinGateway(cents, used, most, day) == cents <= most /\ used + cents <= day

\* What the engine may approve alone where the bank is reached through the gateway: both.
MayGoAlone(cents, sameCurrency, limit, used, most, day) ==
  WithinLimit(cents, sameCurrency, limit) /\ WithinGateway(cents, used, most, day)
WhoStops(cents, sameCurrency, limit, used, most, day) ==
  IF ~WithinLimit(cents, sameCurrency, limit) THEN "limit"
  ELSE IF ~WithinGateway(cents, used, most, day) THEN "gateway" ELSE "none"
=============================================================================
