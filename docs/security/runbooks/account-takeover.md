# Runbook: an account taken over (a session, an API key or a person's sign-in)

**Signs:** a sign-in or a key used from a network nobody knows; settings changed that no owner changed; a new passkey
or a new person nobody added; Sentinel Guard alerts (`GET /v1/security/signals`). Purser's defences: money moves only
on the CFO's passkey over the exact terms, so a stolen session or key alone pays nothing above the limit; loosening a
setting needs a fresh passkey and the CFO's signature; a new approval key cools off and another owner can veto it
(`POST /v1/engine/passkeys/{credential}/revoke`). Written 10 December 2026 (P20-025).

| Step | Who | Target | What |
|---|---|---|---|
| 1. Cut access | an owner | 15 minutes | End the person's sessions (`DELETE /v1/sessions/{id}`) (or the person signs out everywhere, `POST /v1/auth/logout`) and revoke the API keys involved (`DELETE /v1/keys/{id}`). Pull the emergency stop if a payment is in doubt. |
| 2. Remove what was added | an owner | 1 hour | A passkey added in cooling-off: veto it. A person added: remove them. A key made: revoke it. A change proposed by a key: refuse it (`POST /v1/changes/{id}/reject`). |
| 3. Check | CFO | 1 day | The security events for that person or key (`GET /v1/security/events`), every approval and policy change since the first sign; tightenings stay, anything else is undone through the signed path. |
| 4. Re-secure the person | the person, with an owner | 1 day | New passkey (device-bound), the identity provider's own reset if OIDC was used, then a fresh sign-in. |
| 5. Tell | owner | 72 hours | A personal-data breach goes to the authority within 72 hours ([breach register](../../compliance/breach-register.md)). |

What it does not cover: the CFO's own passkey device taken together with its unlock (Face ID or PIN); then the
emergency stop and a second key are the defence ([lost-passkey.md](lost-passkey.md)).
