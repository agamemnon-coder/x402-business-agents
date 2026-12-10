# Runbook: sign the checkpoint anchors' ML-DSA-65 half in Google Cloud KMS

**What it does:** Purser Cloud's ML-DSA-65 signature over each company's checkpoint anchor is made by a key in Google
Cloud KMS, so the private key is never in the Worker's memory or env (P04-006, X-PLAN-004;
[key-custody.md](../key-custody.md#integration-note)). The Ed25519 half stays each company's derived checkpoint key.
Code: `src/crypto/signer/googleKmsSigner.ts`, `src/crypto/signer/googleServiceAccount.ts`,
`cloud/src/engine/checkpoints.ts`. Tests: `test/kms-mldsa-signer.test.ts` (fakes only).

**Before you start:** a Google Cloud billing account, `gcloud` signed in as an owner of the new project, and `wrangler`
signed in to the Cloudflare account. Replace every `<...>` below with your own value; none is in this repository. Test
money only, as everywhere in Purser.

| Step | What | Command or place |
|---|---|---|
| 1. Project | A project of its own for Purser's signing keys, with the Cloud KMS API on | `gcloud projects create <project-id>`, link billing, then `gcloud services enable cloudkms.googleapis.com --project <project-id>` |
| 2. Key ring, EU | A key ring in an EU location (it can never move) | `gcloud kms keyrings create purser-signing --location europe-west4 --project <project-id>` (or another EU location: `europe-west1`, `europe-west3`, `europe-north1`, the `europe` multi-region) |
| 3. Key, ML-DSA-65 | An asymmetric signing key with the external-mu ML-DSA-65 algorithm (Cloud KMS offers post-quantum keys at the software protection level only) | `gcloud kms keys create checkpoint-anchor-ml-dsa-65 --keyring purser-signing --location europe-west4 --purpose asymmetric-signing --default-algorithm pq-sign-ml-dsa-65-external-mu --protection-level software --project <project-id>`. The REST name of the algorithm is `PQ_SIGN_ML_DSA_65_EXTERNAL_MU`; if your gcloud spells the flag value differently, `gcloud kms keys create --help` lists it. Not `PQ_SIGN_ML_DSA_65` (pure): it signs with an empty context, and Purser's anchors carry the context `purser.checkpoint/v1` |
| 4. Service account, two roles | An account that can only sign with this key and read its public key: no project-wide role | `gcloud iam service-accounts create purser-kms-signer --project <project-id>`, then on the key only: `gcloud kms keys add-iam-policy-binding checkpoint-anchor-ml-dsa-65 --keyring purser-signing --location europe-west4 --member serviceAccount:purser-kms-signer@<project-id>.iam.gserviceaccount.com --role roles/cloudkms.signer --project <project-id>`, and the same with `--role roles/cloudkms.publicKeyViewer` |
| 5. Audit log | Every signature on the record | IAM and Admin, Audit Logs: turn on Data Access logs (Data Read) for Cloud Key Management Service |
| 6. Pin the public key | Fetch it once and pin its SHA-256 in the repository | `GOOGLE_OAUTH_ACCESS_TOKEN=$(gcloud auth print-access-token) npm run kms:pin -- --key-version projects/<project-id>/locations/europe-west4/keyRings/purser-signing/cryptoKeys/checkpoint-anchor-ml-dsa-65/cryptoKeyVersions/1 --write`; review the change to `docs/security/kms-public-keys.json`, open a pull request, merge it, deploy. A key version that is not pinned there is never used |
| 7. The Worker secret | The service account's JSON key as a Worker secret, by name only; the file deleted at once | `gcloud iam service-accounts keys create <tmp>/sa.json --iam-account purser-kms-signer@<project-id>.iam.gserviceaccount.com`, `npx wrangler secret put PURSER_GCP_KMS_CREDENTIALS --config cloud/wrangler.jsonc < <tmp>/sa.json`, then `shred -u <tmp>/sa.json`. If the organisation policy `iam.disableServiceAccountKeyCreation` refuses it, allow it for this project only. A Worker has no Google metadata server, so this key is how it gets its one-hour token |
| 8. Name the key version | The key version the Worker signs with (a name, not a secret) | `npx wrangler secret put PURSER_GCP_KMS_ML_DSA_KEY --config cloud/wrangler.jsonc`, value `projects/<project-id>/locations/europe-west4/keyRings/purser-signing/cryptoKeys/checkpoint-anchor-ml-dsa-65/cryptoKeyVersions/1`. Set both of 7 and 8, or neither: one alone fails closed. Do not also set `PURSER_SIGNER` |
| 9. Check | The anchors are signed in the KMS | After any action on a company: `SELECT signer FROM engine_checkpoint_anchor_sigs` in D1 shows `gcp-kms:projects/.../cryptoKeyVersions/1`; GET `/v1/engine` shows `audit_checkpoints` not broken; the Worker's log has no `engine_anchor_signer_unavailable` or `engine_checkpoints_held`; Cloud Audit Logs show `AsymmetricSign` calls by the service account |

**When it fails, it fails closed.** If Cloud KMS cannot be reached, the token endpoint refuses the service account, or
the KMS publishes a public key other than the pinned one, the company's ledger refuses payments, loosening policy changes
and key enrolments, with the reason; no local key signs in the KMS's place. It takes payments again once the KMS signs
the pending anchor. To go back to the local key on purpose, delete both Worker secrets: anchors the KMS already signed
keep verifying while their key stays pinned in `docs/security/kms-public-keys.json`.

**Rotation (yearly, or at once on suspicion).** The service account's key: create a second key, `wrangler secret put
PURSER_GCP_KMS_CREDENTIALS` with it, then delete the first in IAM. The signing key: `gcloud kms keys versions create`,
pin the new version beside the old one (step 6, a pull request), deploy, then set `PURSER_GCP_KMS_ML_DSA_KEY` to the new
version; once every company has signed an anchor with it, disable the old version, and remove its pin only after that.

**If the service account's key leaks:** delete it in IAM at once (the holder could ask the KMS to sign until then, never
read the private key), check the Data Access logs for `AsymmetricSign` calls you did not make, and set a new key (step 7).
