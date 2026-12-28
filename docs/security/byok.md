# Your own key: customer-held keys for Purser Cloud's secrets (BYOK and HYOK)

**Status, 4 Dec 2026.** Built and tested in the test world: AWS KMS and Google Cloud KMS are fakes in the tests (no
network, no real key, no real credential). The Worker can reach AWS KMS once the owner sets two secrets (below);
Google Cloud KMS is wired in code and tests, not yet in the Worker. Test money only, as everywhere in Purser.

## What it is

Purser Cloud keeps a few secrets for each company: its OAuth tokens to Airwallex, Moneybird and the accounting systems,
its webhook's signing secret, its alert targets, its chat hooks' URLs and its evidence sink's credentials. Until now all
of them were sealed with AES-256-GCM under subkeys of one Worker secret, `OAUTH_TOKEN_KEY` ([key-management.md](key-management.md),
`cloud/src/sealed.ts`, formats v1 and v2); since 10 December under the company's own data key, wrapped by that Worker secret
(`cloud/src/tenantDek.ts`, format v4; [key-management.md](key-management.md)). Either way Purser holds the key that opens them.

With **Your own key** (Settings, Security; owners only), a company names a key in **its own** AWS KMS or Google Cloud
KMS, and from then on every one of those secrets is sealed in a new format, **v3**, by envelope encryption:

```
v3.<kref>.<wrapped data key>.<iv>.<ciphertext and tag>          base64url each; kref = 8 characters naming the company's key

value  --AES-256-GCM-->  ciphertext      key: a fresh 32-byte data key, one per value
                                         AAD: "purser.envelope/v3|<kref>|<tenant id>|<purpose>|<the v1/v2 additional data:
                                               table, column or provider, field, row>"
data key --KMS wrap--> wrapped data key  under the company's key, in its KMS; bound to {tenant id, purpose}
```

- **Per-value data keys.** Each sealed value gets its own data key: AWS KMS `GenerateDataKey` (KeySpec `AES_256`), or,
  for Cloud KMS, which has no such call, 32 bytes from the platform's CSPRNG wrapped with `cryptoKeys.encrypt`.
- **Bound to the company and the purpose, twice.** At the KMS: AWS's encryption context
  `{"purser:tenant": <tenant id>, "purser:purpose": "oauth" | "fields", "purser:format": "v3"}`, Cloud KMS's additional
  authenticated data `purser.kek/v3|tenant=<id>|purpose=<purpose>`. In the value: the AES-GCM additional data above. A
  wrapped data key copied into another company's row does not unwrap (the KMS refuses the other context); a value
  copied to another row or field does not open (GCM refuses the other AAD).
- **Every KMS answer is checked**: the key it says it used must be the company's (AWS `KeyId` = the ARN; Cloud KMS
  `name` under the configured key), the data key must be exactly 32 bytes, and Cloud KMS's CRC32C checksums must be
  confirmed and must match ([Google's data integrity guidelines](https://docs.cloud.google.com/kms/docs/data-integrity-guidelines)).
- **Purser never holds the company's key.** The data key is imported as a non-extractable WebCrypto key and its bytes
  are zeroed at once (best effort: JavaScript gives no guarantee about copies the runtime made).

Code: `src/crypto/kek/` (the KMS clients: `awsKmsKek.ts`, `gcpKmsKek.ts`, reusing the Signature Version 4 signer and the
CRC32C of the signing providers in `src/crypto/signer/`), `cloud/src/envelope.ts` (the v3 format and the cache),
`cloud/src/tenantKeys.ts` (the setting, the dispatch, the refusals), `cloud/migrations/0019_tenant_keys.sql`.

## BYOK and HYOK

| | BYOK | HYOK |
|---|---|---|
| Where the company's key lives | its KMS | its KMS (pair it with [AWS KMS External Key Store](https://docs.aws.amazon.com/kms/latest/developerguide/keystore-external.html) or [Cloud EKM](https://docs.cloud.google.com/kms/docs/ekm) to keep it outside the cloud provider too) |
| An unwrapped data key in Purser | kept, non-extractable, for at most **60 seconds** (at most 256 at a time), keyed by company, purpose, key id and wrapping: never used for another company or purpose | **never** beyond the request: every read asks the company's KMS |
| A revocation takes effect | within 60 seconds | at the next read |
| KMS calls | one per write; one per read, at most one a minute per value | one per write and one per read |

## Revoking the key: crypto-shredding

The company disables its key, schedules it for deletion, or takes Purser's grant away (AWS `DisabledException`,
`KMSInvalidStateException`, `AccessDeniedException`; Cloud KMS `FAILED_PRECONDITION`, `PERMISSION_DENIED`). Then:

- every v3 value of that company stays sealed: nothing in Purser can open it, and nothing falls back to Purser's key;
- a read gives the company's own answer, never a crash: the alert list shows the target as unreadable, a payment
  connection answers 409 "the company's own key refuses Purser", a new secret is refused with 409
  `customer_key_unavailable` (nothing is stored);
- Purser records `customer_key.unavailable` (once a day) in the company's security events, and Settings shows "refuses
  Purser since"; the kept data keys of that company are dropped;
- other companies are not affected at all;
- when access is restored, **Check my key now** (`POST /v1/security/customer-key/check`) clears the state and the
  values open again. A key that was deleted is gone for good: the secrets are lost, which is the point of shredding.

## No way back, and no downgrade

- Once a company has its own key, `POST /v1/security/customer-key {"mode":"platform"}` is refused with 409
  `byok_downgrade_refused`. Ending it means revoking the key (above) or closing the company.
- Changing to another key is refused (`customer_key_change_refused`): rotate inside the KMS (AWS automatic rotation, a
  new Cloud KMS primary version); the key's name stays and Purser follows, since the KMS finds the version itself.
  Switching between BYOK and HYOK on the same key is allowed.
- On enabling, Purser first makes and unwraps a data key under the key with the company's context (`customer_key_unusable`
  if it cannot: nothing is saved), then seals every existing secret of the company again under it (one value at a time,
  written only if the row still holds what was read), and when none is left under its own key marks the company
  **enforced**. The daily job finishes a move that was interrupted. Its papers (the KYB form, the terms of its asks) have a
  mark of their own, set a day or two later: [key-management.md](key-management.md), "A company's papers".
- Once enforced, a value under Purser's own key (v1, v2, or v4 under a data key it wraps), or a plain one, in that company's rows is **refused when
  read** (`CustomerKeyDowngrade`): someone with write access to the database cannot put back a value Purser's own key
  opens and have it used.

## What it protects, and what it does not

It protects the company's secrets against a copy of Purser's database together with Purser's Worker secrets: without
the company's KMS, the v3 values do not open. It lets the company see every use (each `Decrypt` is in its CloudTrail or
Cloud Audit Logs, with the tenant id in the context) and end all use at once.

It does **not** make Purser blind while access is granted: the Worker unwraps a data key to use a secret (to call a
bank, to sign a webhook), so code running in Purser's Worker at that moment sees the secret. BYOK is not end-to-end
encryption. It covers the sealed secrets listed above, since 24 December the company's KYB form and the terms of its asks, and, since 22 December, the company's files: documents, received
mail, the archive, staged exports and the documents its engine keeps (each file's key is wrapped again under the company's
key, up to 100 at once and the rest by the daily job; from then on one under Purser's key is refused). An engine works with
the key it fetched for a minute under BYOK; under HYOK it asks for every action and forgets it after. It does not cover the
bookkeeping rows in D1 or the engine's ledger (those stay encrypted at rest by Cloudflare, under Cloudflare's keys). OAuth PKCE
verifiers already in flight when a company is enforced (ten minutes at most) stay under Purser's key and are refused:
the owner starts that connection again.

## Setting it up

**The company (its own KMS):**

- AWS: a symmetric key (`SYMMETRIC_DEFAULT`), named by its ARN, not an alias. Its key policy allows Purser's principal
  `kms:GenerateDataKey` and `kms:Decrypt` **only with a `kms:EncryptionContext:purser:tenant` condition that names the
  company's own tenant id**, on both actions. This is required, not advice: Purser's principal is one for every company,
  so without the condition the key would also serve any other company that named it, and its owner could not tell their
  own use from another's in CloudTrail.

  ```json
  {
    "Sid": "PurserCloudForThisCompanyOnly",
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::<Purser's account>:user/purser-byok" },
    "Action": ["kms:GenerateDataKey", "kms:Decrypt"],
    "Resource": "*",
    "Condition": { "StringEquals": { "kms:EncryptionContext:purser:tenant": "<the company's tenant id>" } }
  }
  ```

  **Purser checks it** when the key is set: after the round trip under the company's own context, it asks
  `GenerateDataKey` and `Decrypt` under a made-up tenant id (`purser-probe:<random>`), and both must be refused as
  `AccessDeniedException` (KMS evaluates the key policy before any cryptography). A key that makes a data key for the
  made-up tenant, or whose `Decrypt` gets as far as the ciphertext (`InvalidCiphertextException`: the policy let the call
  through), is refused with 409 `customer_key_context_not_enforced`, naming the condition to add; any other answer is
  refused as `customer_key_unusable`. Nothing is saved. The two probes show in the company's CloudTrail as denied calls.
  (`tenantContextEnforced` in `cloud/src/tenantKeys.ts`.)
- Google Cloud: a symmetric key (`ENCRYPT_DECRYPT`), named `projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k>`
  (no version), **for this one company**; Purser's service account gets `roles/cloudkms.cryptoKeyEncrypterDecrypter`
  on that key only. Cloud KMS has no counterpart of the encryption-context condition (an IAM condition cannot name the
  additional authenticated data), so **Purser cannot check it there**: the binding to the tenant is the AAD alone (a
  wrapping made for one company does not unwrap for another), and a key shared between companies would serve both.

Then an owner opens Settings, Security, **Your own key**, picks the KMS, BYOK or HYOK, pastes the key's name and
confirms with the passkey. API: `GET`/`POST /v1/security/customer-key`, `POST /v1/security/customer-key/check`
([openapi/purser.yaml](../../openapi/purser.yaml)). Setting it is a signed-in owner's act with a fresh passkey
assertion, never an API key; every owner is told.

**Purser's operator (owner steps):**

1. AWS: create an IAM user (or a role) `purser-byok` in Purser's account allowed only `kms:GenerateDataKey` and
   `kms:Decrypt` on `arn:aws:kms:*:*:key/*`, conditioned on `kms:EncryptionContext:purser:format` = `v3`; it can do
   nothing with a key whose policy does not name it. Then `npx wrangler secret put BYOK_AWS_ACCESS_KEY_ID -c cloud/wrangler.jsonc`
   and `BYOK_AWS_SECRET_ACCESS_KEY`. Unset, Settings does not offer AWS KMS.
2. Google Cloud: not wired in the Worker yet. The client takes an access token of Purser's service account
   (`gcpKmsKek({ accessToken })`); getting one from a Worker needs a service-account key or workload identity
   federation, a separate change.

## Where it hooks in

`cloud/src/sealedFields.ts` (`sealField`, `openField`, the daily `resealAll`, `moveToCustomerKey`) and the token
sealing in `cloud/src/connect.ts` call `sealForTenant` / `openForTenant` (`cloud/src/tenantKeys.ts`), which use v3 for
a company with its own key and the existing v1/v2 code otherwise. `cloud/src/sealed.ts` changed at one point only:
`sealedKeyId` names a v3 value (`v3:<kref>`), and `unsealWith` refuses one with a pointer to `openForTenant`, at the end
of its format checks, apart from the parse point where the kill-switch check of branch `pq-hardening-2` goes. v1 and
v2 values read and write as before.

Every query on the setting goes through `TenantDb` with the caller's tenant id (`tenant_keys` is in its allowlist), so
it is in the company's export and purged with it.

## Tests

- `test/kek-envelope.test.ts`: round trips with fake AWS KMS (SigV4 checked) and Cloud KMS; a revoked key (disabled,
  pending deletion, access removed) refused as unavailable; tenant A's wrapped key under tenant B's context refused,
  with the cache warm too; a KMS answering a 16-byte data key, another key or a bad CRC32C refused; BYOK keeps a key a
  minute and drops it on revocation, HYOK asks every time; v3 beside v2 in `sealed.ts`.
- `test/cloud-customer-key.test.ts`: only a signed-in owner with a fresh passkey sets it (an API key, a CFO and a
  session without step-up are refused); an AWS key whose policy has no tenant condition, conditions `GenerateDataKey`
  but leaves `Decrypt` open, or names another company is refused with nothing saved; an unusable key, an alias and an
  unreachable provider are refused with nothing
  saved; existing secrets move to v3 and still open, another company's stay v2; a v3 value in another company's row
  does not open; the way back, another key, and a platform-sealed or plain value planted after enforcement are refused;
  a revoked key: secrets unreadable, a new one refused, one security event, other companies unaffected, and it works
  again once access is restored.

## Sources (read 4 Dec 2026)

- AWS KMS: [envelope encryption](https://docs.aws.amazon.com/kms/latest/developerguide/kms-cryptography.html#enveloping),
  [GenerateDataKey](https://docs.aws.amazon.com/kms/latest/APIReference/API_GenerateDataKey.html),
  [Decrypt](https://docs.aws.amazon.com/kms/latest/APIReference/API_Decrypt.html),
  [encryption context](https://docs.aws.amazon.com/kms/latest/developerguide/encrypt_context.html),
  [key states](https://docs.aws.amazon.com/kms/latest/developerguide/key-state.html).
- Google Cloud KMS: [envelope encryption](https://docs.cloud.google.com/kms/docs/envelope-encryption),
  [cryptoKeys.encrypt](https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/encrypt),
  [cryptoKeys.decrypt](https://docs.cloud.google.com/kms/docs/reference/rest/v1/projects.locations.keyRings.cryptoKeys/decrypt),
  [data integrity guidelines](https://docs.cloud.google.com/kms/docs/data-integrity-guidelines).
