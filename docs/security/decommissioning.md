# Secure decommissioning: keys, devices, notaries and companies (P01-024)

| What ends | Steps | Proof |
|---|---|---|
| An approver leaves | Owner revokes their approval keys (passkey), the PQ leg goes with them; open approvals they signed are re-signed by another approver; sessions and invites revoked | Key log rows `revoked`; audit `passkey.revoked` |
| A device is retired (phone, laptop, Purser Key) | Revoke its keys first, then factory reset; a Purser OS node: `purser-lost-wipe` (TPM clear) | Key log; the node's wipe record |
| A notary or witness is retired | Remove it from the quorum by a signed policy change; keep its public key for verifying old receipts | Signed `policy.changed`; the notary key list keeps the retired key as verify-only |
| A Worker secret is retired | Rotate (new value first), confirm nothing reads the old one, delete it in Cloudflare | [key-management](key-management.md) rotation row |
| A company leaves Purser Cloud | Export (Settings → Export), offboarding (`POST /v1/offboarding`, owner with passkey), erasure within 30 days; backups age out ([retention](../compliance/retention.md)) | Offboarding audit row, erasure log |
| A KMS key version | Disable, keep its public key pinned for old anchors, destroy after the retention window | `docs/security/kms-public-keys.json` keeps the pin |

Nothing is destroyed that an old signature, receipt or anchor still needs to be verified against: public halves stay.

## Ownership transfer of a device (P05-019)

A Purser OS node or Purser Key changes hands only through a wipe: the old owner revokes its keys (key log), runs the
lost/retire wipe (`purser-lost-wipe`: TPM clear, the sealed keys gone), and the new owner provisions it from scratch
with the first-boot ceremony, enrolling their own keys. No key, seal or enrolment carries over; the old owner's
public keys stay in the key log as revoked, so their past signatures still verify.
