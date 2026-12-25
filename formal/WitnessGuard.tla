----------------------------- MODULE WitnessGuard -----------------------------
\* What the code counts when a co-signer was revoked, or when two of them contradict each other (P19-005), as pure
\* operators. formal/PurserNotaryQuorum.tla and formal/PurserHeadWitnesses.tla run them; formal/WitnessVectors.tla has
\* TLC print what they decide, and test/formal-witness-conformance.test.ts replays that against the real code.
\*
\* The approval notaries (src/notary/guard.ts countedQuorum):
\*   cos[n]   what notary n's co-signature on record says: "this" (these exact terms), "other" (other terms under the
\*            same request id: it contradicts), "none" (none on record);
\*   gone[n]  "no", or why its key counts for nothing now: "revoked" (a lost-laptop report named the key), "lost" (a
\*            report named only the laptop its key is on), "unattested" (that laptop has no passed attestation).
\* The head log's witnesses (src/witness/verify.ts verifyBatch, revokedCosignatureCounts), times as whole numbers, 0: none:
\*   c        the time the cosignature itself claims (whoever holds the key writes it);
\*   from     from when the witness is revoked (0: it is not);
\*   ind      the batch's independent time (Rekor, or a pinned time-stamp authority).
EXTENDS Naturals, FiniteSets

CountedNotaries(cos, gone, from) == {n \in from : gone[n] = "no" /\ cos[n] = "this"}
NotaryQuorum(cos, gone, from, k) == Cardinality(CountedNotaries(cos, gone, from)) >= k

\* The refusal's code (notaryRefusalDetail): a contradiction by a key that still counts is tampering, not an outage.
NotaryVerdict(cos, gone, from, k) ==
  IF NotaryQuorum(cos, gone, from, k) THEN "none"
  ELSE IF \E n \in from : gone[n] = "no" /\ cos[n] = "other" THEN "notary_tampered" ELSE "notary_unsigned"

\* A revoked witness's cosignature counts only on a batch that an independent party saw before the revocation, and only
\* when it is dated before the revocation and not before that independent time: its own clock is never believed alone.
RevokedCounts(c, from, ind) == ind # 0 /\ ind < from /\ c < from /\ c >= ind
CosignatureCounts(c, from, ind) == from = 0 \/ RevokedCounts(c, from, ind)

\* One company's head at one number, against the receipts at hand: a receipt for another head of the same number is a
\* conflict, whoever cosigned it. `own` and `twin`: the witnesses counted for each ({"absent"}: no such receipt).
Absent == {"absent"}
HeadVerdict(own, twin, q) ==
  CASE twin # Absent -> "conflict"
    [] own = Absent -> "not_witnessed"
    [] Cardinality(own) < q -> "conflict"
    [] OTHER -> "witnessed"
=============================================================================
