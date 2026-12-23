# Runbook: the Cloudflare account is taken over

**Signs:** a Cloudflare login, API token or deploy nobody made; the relay or Purser Cloud serving pages that differ from
`main`; the runner refusing approvals it did not expect (`passkey.refused`, a spike of `bad_signature` or
`unknown_passkey` among the passkey failure alerts, [src/passkey/failures.ts](../../../src/passkey/failures.ts)); an enrolment fingerprint on the runner that differs from the one on
the CFO's phone; a certificate for the domain from the CT watch nobody requested ([domain.md](../domain.md)). Drill:
`npm run gameday -- cloudflare-takeover` ([src/gameday/cloudflareTakeover.ts](../../../src/gameday/cloudflareTakeover.ts)).

The design assumption that makes this survivable: **the relay is untrusted.** The runner verifies every passkey
signature itself against the keys confirmed on the runner, over the exact terms it holds; nothing the relay says
approves anything.

| Step | Who | Target | What |
|---|---|---|---|
| 1. Do not sign | CFO | at once | Sign nothing on a page whose terms you cannot match against the runner's; never confirm an enrolment fingerprint that differs from the phone's. |
| 2. Close enrolment | owner | 15 minutes | Close any open enrolment window on the runner. A key the relay slipped in stays pending and decides nothing. |
| 3. Take the account back | owner | 1 hour | Cloudflare: revoke every API token, sign out every session, rotate the account password and its second factor, review members, audit log, Workers and routes, DNS and certificates. Rotate every Worker secret ([key-management.md](../key-management.md#rotation)): the attacker could read none, but could have set new ones. |
| 4. Redeploy from `main` | owner | 2 hours | Deploy from a clean checkout (`deploy.yml`), compare the served pages with the build. |
| 5. Check the key log | owner | 2 hours | Compare the approval keys Purser Cloud lists with those confirmed on the runner; any key nobody confirmed is revoked. |

What the drill checks: an approval signed with the attacker's key is refused; the CFO's genuine signature replayed
onto terms one cent different is refused; the attacker's key swapped into an enrolment waits unconfirmed, approves
nothing, and the CFO's phone fingerprint does not match it; the key-transparency view flags the unconfirmed key;
nothing was approved, and the CFO's own key still approves.

What it does not cover yet: an approval notary or witness cosigning (being built on other branches): the drill names
it as not on this base and relies on the runner's own checks. Denial of service (the attacker can drop the CFO's
approvals and the emergency stop on the way): payments then wait, since only the passkey approves and it is
bound to the relay's address; nothing typed on the runner approves one. What works at the runner itself, without the
relay: stopping it (`npm run stop -- <world>`, after which it pays nothing) and rejecting
(`npm run approve -- <id> <first 8 hex> --reject`). The emergency stop of [docs/runbook.md](../../runbook.md#the-emergency-stop)
needs a Face ID, so it comes back with the relay.
