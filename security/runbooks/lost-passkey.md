# Runbook: an approver's passkey is lost

**A phone lost or stolen, a passkey deleted, Face ID broken.** Every case, with its code and test, is in
[docs/security/approver-continuity.md](../../docs/security/approver-continuity.md#every-case); this is the order to
follow.

## The first hour

1. **Phone stolen?** The thief also needs Face ID or the device passcode (user verification is required everywhere).
   Still: with your **second key** (a security key from the company safe, or a second device), sign in and press
   **Remove (lost)** on the lost key (Purser Cloud, Settings, "If a passkey or a person is lost"). Whatever it signed
   that has not run goes back for a new approval.
2. **No second key?** Another approver signs meanwhile (the deputy). An owner checks the continuity card: `one_key` and
   `one_approver` warnings say what is missing.
3. **The only owner lost their passkey**: owner recovery by two different named platform admins with an out-of-band
   check (`video_call`, `in_person`, `phone_callback`), a one-day recovery key and a cooling-off; every owner is told
   ([docs/runbook.md](../../docs/runbook.md#owner-recovery-the-only-owner-lost-their-passkey)). There are no recovery codes.
4. **Watch the signals**: the command centre's failed passkey attempts for the company; a burst after the loss is
   someone trying the stolen device.

## What still holds

A new approval key cools off 72 hours and needs an active key's endorsement or a second owner; every owner is told; an
approval is over the exact terms and expires in minutes. Nothing a lost key signed later than its removal is accepted.

## Over when

The lost key is removed, the person holds two keys past their cooling-off again, the continuity card shows no warning,
and the failed passkey attempts are back to normal.
