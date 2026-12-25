----------------------------- MODULE KeyLifeGuard -----------------------------
\* The rules of an approval key's life as pure operators (P19-015): how a key gets in, who may stop one, and when one
\* approves. formal/PurserKeyLifecycle.tla runs them; formal/KeyLifeVectors.tla has TLC print what they decide, and
\* test/formal-key-life-conformance.test.ts replays that against the engine itself (src/engine/host.ts passkeyFinish,
\* revokeKey and approve).
EXTENDS Naturals

\* How a new key gets in. `there`: the best of the company's other keys ("none": it never had one; "revoked": every one
\* was revoked; "cooling"; "active"). `grant`: what vouches for the new key: "none", "endorsed" (a signature by that best
\* key), "endorsed_revoked" (a signature by a revoked key), "cosigned" (a second owner), "recovered" (two platform admins).
EnrolHow(there, grant) ==
  CASE there = "none" -> "first"
    [] there = "revoked" -> IF grant = "recovered" THEN "recovery" ELSE "restart"
    [] grant = "endorsed" -> IF there = "active" THEN "endorsed" ELSE "refused"
    [] grant = "cosigned" -> "cosigned"
    [] grant = "recovered" -> "recovery"
    [] OTHER -> "refused"
\* Every way in but the company's first key waits before it approves.
CoolsOff(how) == how # "first"

\* Who may stop a key. `own`: it is the caller's own; `trusted`: the caller has another key past its cooling-off.
MayStop(mode, state, own, trusted) ==
  CASE state \notin {"cooling", "active"} -> FALSE
    [] mode = "veto" -> state = "cooling" /\ ~own
    [] OTHER -> own /\ trusted

\* Whether a key's signature approves.
MayApprove(state) == state = "active"
=============================================================================
