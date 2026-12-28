# Runbook: a Purser OS laptop or security device is stolen

**Signs:** the laptop is gone; it attests from an unexpected place, or stops attesting; a notary co-signature from
it nobody expected. Purser's defences: the laptop's disk is sealed to its TPM and a PIN; its notary key counts toward
a payment only while its attestation is fresh (`src/notary/deviceFeed.ts`); a signed lost report revokes its keys
and wipes it at next boot (`docs/security/purser-os-hardening.md`, 10). Written 10 December 2026 (P20-025). A phone
or YubiKey: [lost-passkey.md](lost-passkey.md).

| Step | Who | Target | What |
|---|---|---|---|
| 1. Report it lost | the owner | 1 hour | In Purser Cloud, open Laptops (Settings, Security; on your phone too), press "This laptop is lost" and sign with your own device-bound passkey (the page calls `POST /v1/security/devices/lost/challenge`, then `/v1/security/devices/lost`). It revokes the notary and vault keys it names and the device itself; its device-attest keys stop. |
| 2. Stop if in doubt | CFO | 15 minutes | If a payment could have been co-signed from it, pull the emergency stop until step 4. |
| 3. Sessions and keys | the owner | 1 hour | End your sessions (`POST /v1/auth/logout` ends them all) and revoke any API key that was on the laptop (`DELETE /v1/keys/{id}`). |
| 4. Check what it signed | CFO | 1 day | Every co-signature and approval since it was last in hand (`GET /v1/security/devices/revocations`, `npm run audit:report`). |
| 5. Police and insurer | the owner | 1 day | The theft report; the device's serial number from the asset register ([hardware-and-disposal.md](../os/hardware-and-disposal.md)). |

A recovered laptop is not trusted again: it is wiped and enrolled as a new device, and that takes the laptop's own TPM and
two people, or one owner 72 hours after everyone was told ([purser-os-hardening.md](../purser-os-hardening.md), 10). What it does not cover: a thief who
already knows the PIN and the user's password before the report reaches Purser Cloud; the attestation window
(the policy's max age) bounds that time.
