# Runbook: a key may have leaked

**Revoke first, investigate after.** The full procedure per key is [docs/runbook.md](../../docs/runbook.md#a-leaked-key-the-first-hour-added-2-november)
and [docs/security/key-management.md](../../docs/security/key-management.md#compromise); this is the order.

## How you notice

- A secret-scanning alert (gitleaks in CI, GitHub's push protection), a partner's notice, an unknown call in a partner's
  dashboard.
- In Purser Cloud: `auth.failure` or `access.denied` bursts, a key used from an unknown network
  (`GET /v1/admin/security-log`), the command centre's failed passkey attempts.
- Purser Sentinel: a key over its crypto-period (`key-over-age`) is not a leak, but rotate it in the same way.

## The first hour

1. **Pull the emergency stop** if the key can move money or you do not know yet ([docs/runbook.md](../../docs/runbook.md#the-emergency-stop)):
   one Face ID; every agent payment is refused and every agent card goes INACTIVE.
2. **Revoke at the source**: an API key with `DELETE /v1/keys/{id}` (its children go with it); a Worker secret with
   `wrangler secret put` of a new value; a partner credential at the partner (Airwallex, Anthropic, Resend, Twilio); a
   mandate key by revoking its mandate on the testnet.
3. **Rotate the dependent keys** through each key's own command, never by hand-editing: the sealing key with
   `OAUTH_TOKEN_KEY_PREVIOUS` (never only replaced), the checkpoint secret with `PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS`,
   the transparency key with `npm run transparency -- keygen --out <file> --replace`, agent identity keys with
   `npm run principals -- rotate`.
4. **Read where it was used**: the platform's security log, the partner's logs, the audit trail (`npm run verify`).

## What still holds

No key approves: a payment above its limit still needs the CFO's passkey over the exact terms, and the executor
re-checks the hash before any transfer. A leaked Airwallex key is the zero-trust report's `runner-host-with-keys` risk:
the card limits and the mandates bound what it can do.

## Over when

The old key no longer works (a request with it is refused), every dependent key is rotated, the security log shows no
use after the revoke, the emergency stop is lifted by a proposal the CFO signs, and `npm run purser-security` shows no
key finding. Write what happened in `docs/runs/` the same day.
