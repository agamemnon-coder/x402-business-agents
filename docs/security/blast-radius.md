# Blast radius: what each credential, tenant or service reaches if it is lost (P01-013)

| If this is compromised | It reaches | It does not reach | Limit / response |
|---|---|---|---|
| One company's session or API key | That company's data, within the key's scopes | Other companies (tenant id on every query, one DO per company); any payment above the limit (needs the CFO's passkey) | Revoke the key; sessions expire; [lost-passkey](runbooks/lost-passkey.md) |
| One approver's passkey | Approvals within that person's limits | Payments above EUR 10,000 alone (four eyes); new keys without cooling-off | Revoke; the PQ leg needed too where bound |
| A connector token (MCP / ChatGPT) | Read-only books, or submit-only invoices | Approve, pay, change policy | Revoke in Settings |
| `SESSION_SECRET` (Cloud) | Forge sessions for any company | Passkey approvals; the execution guard re-checks the signature over the terms | Rotate; every session dies |
| `PURSER_CLOUD_CHECKPOINT_KEY` | Sign a forged checkpoint's Ed25519 half | The ML-DSA half when KMS signs it; the witness's copy | [stolen-checkpoint-key](runbooks/stolen-checkpoint-key.md) |
| `PURSER_ENROLMENT_SEAL_KEY` / `OAUTH_TOKEN_KEY` | Open sealed fields / connector tokens | Approve or pay | Rotate with re-seal (previous slot) |
| `ADMIN_KEYS` holder | Platform admin routes within its scopes, 90 days max | Any company's approvals or payments | Remove the entry; keys expire |
| `RELAY_TOKEN` (kit11) | The relay's owner routes (pilot requests) | Purser Cloud, payments | Rotate |
| Airwallex sandbox keys (kit11 gateway) | The shared sandbox account: test money | Real money; production | Rotate in Airwallex; caps per company and per day |
| The Cloudflare account | Code, secrets, D1 | Signatures already made; the witness and KMS-pinned keys | [cloudflare-takeover](runbooks/cloudflare-takeover.md) |
| The GitHub account | Merging code | A deploy without the clean-tree and code-transparency gate | [compromise-assumptions](compromise-assumptions.md) |
| One notary | Refusing or delaying | Signing alone (quorum) | Remove by signed policy change |
| The Purser OS node | That node's runner and sealed keys | Other nodes; the bank key without the notary quorum | Lost report → TPM clear |

Rail: the sandbox and testnet hold test money only; the blast radius in money is bounded by the caps (EUR 20,000 per
company per day, 200,000 across all).
