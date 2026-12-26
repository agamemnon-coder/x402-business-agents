----------------------------- MODULE PolicyVectors -----------------------------
\* Conformance vectors for P19-016: what PolicyGuard.tla decides about one payment, with the real numbers (hundredths):
\* the gateway's ceiling, limits to pay alone below, at and above it, and amounts at each edge and a cent beside it.
\* TLC prints one line per vector; scripts/formal-vectors.ts --model policy turns them into formal/vectors/policy.json,
\* and test/formal-policy-conformance.test.ts asks the engine, the OPA policy, the API and the bank gateway each.
\* pass: it may go out without the CFO's signature; refusal: who stops it first ("limit", "gateway" or "none").
EXTENDS PolicyGuard, TLC

VARIABLE x
Init == x = 0
Next == x' = x

Most == 250000
Day == 1000000
Limits == {0, 50000, 250000, 500000}
Cents == {1, 49999, 50000, 50001, 249999, 250000, 250001, 499999, 500000, 500001}
Views == [cents : Cents, currency : {"EUR", "USD"}, limit : Limits, used : {0}]
         \cup [cents : {1, 249999, 250000, 250001}, currency : {"EUR"}, limit : {250000, 500000}, used : {750000, 750001, 1000000}]

ASSUME \A v \in Views :
  PrintT(<<"VECTOR", "alone", [view |-> v, gateway |-> WithinGateway(v.cents, v.used, Most, Day), rule |-> WithinLimit(v.cents, v.currency = "EUR", v.limit)],
           MayGoAlone(v.cents, v.currency = "EUR", v.limit, v.used, Most, Day),
           WhoStops(v.cents, v.currency = "EUR", v.limit, v.used, Most, Day)>>)
=============================================================================
