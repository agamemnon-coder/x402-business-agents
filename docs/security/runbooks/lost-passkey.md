# Runbook: a passkey or security key is lost

**Signs:** the CFO's phone or YubiKey is lost or stolen; an approval nobody remembers. Drill:
`npm run gameday -- lost-passkey` ([src/gameday/lostPasskey.ts](../../../src/gameday/lostPasskey.ts)). The cases and
why there are no recovery codes: [approver-continuity.md](../approver-continuity.md); Purser Cloud's owner recovery:
[docs/runbook.md, Owner recovery](../../runbook.md#owner-recovery-the-only-owner-lost-their-passkey) (needs two platform
admins; there is one today).

| Step | Who | Target | What |
|---|---|---|---|
| 1. Stop if in doubt | CFO | 15 minutes | With a second enrolled key, pull the emergency stop. A phone's passkey needs Face ID; a YubiKey without a PIN may not. |
| 2. Replace at the runner | CFO with the owner | 1 hour | On the runner, in person: open an enrolment window with `replace`, enrol the new key, confirm its fingerprint there. The same step revokes the lost key. |
| 3. Check what was signed | CFO | 1 day | Every approval since the loss (`npm run audit:report`): each names the key that signed it. |
| 4. Re-split if a share went too | owner | 1 week | If a share of a split root was with the lost things, rotate that root and split again ([recovery-keys.md](../recovery-keys.md)). |

What the drill checks: after the replacement is confirmed at the runner, the lost key is revoked and every signature
it makes is refused, the replacement approves the exact terms, two of three shares of the runner's checkpoint key
recover it to its `key_id` with one share missing, and one share alone recovers nothing.

What it does not cover: losing every key of the only approver at once with nobody at the runner (succession:
[approver-continuity.md](../approver-continuity.md#succession-when-nobody-is-left-procedure-not-in-code)).
