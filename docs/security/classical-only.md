<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Still classical: which signatures, and who moves first

**Every signature and key of ours that still rests on an elliptic curve or RSA alone, and whose move it is.**

[Ours to move](#ours-to-move) · [Others move first](#others-move-first) · [Signed twice already](#signed-twice-already) · [Post-quantum](post-quantum.md)

</div>

A large quantum computer would forge Ed25519, ECDSA and RSA signatures. For a signature that is checked at once and then
forgotten, that matters from the day such a computer exists. For a record kept for years it matters sooner: it must
still prove who signed it then. "Post-quantum" on this page means one thing: an ML-DSA signature (FIPS 204), or for a few
long-lived files SLH-DSA (FIPS 205), stands beside the classical one, and the check asks for both. Keys that only two
sides share (HMAC, AES-256) are not in this table: known quantum attacks do not break them.

As of 25 December 2026. `test/classical-only-table.test.ts` reads the code of the engine, Purser Cloud and the relay: a
file that makes a classical signature and is not named on this page fails it.

## Ours to move

Both ends are ours, so nobody has to go first. None of these approves or sends a payment.

| What it signs | Now | What a forger could do | Where |
|---|---|---|---|
| What the runner shows on the phone, through the relay | ECDSA P-256 | Show the CFO other words than the runner sent. The passkey still signs the exact terms, and the runner checks that hash | `src/relay/sign.ts` |
| The runner's own key for its syncs to the relay and its answers about card charges, where the owner gave it one | Ed25519, beside the relay token's HMAC-SHA256, which stays required and which a quantum computer does not break | Nothing without the relay token as well. With both: what a runner without a key of its own allows already | `src/relay/runnerKey.ts` |
| The notice on a second device that a payment waits | Ed25519 | Show a false notice. The answer is bound to the terms the CFO signed | `src/policy/secondChannel.ts` |
| A company's binding to its own Airwallex account, from Purser Cloud to its runner | Ed25519 | Claim another account for a company; the runner's key at the bank still decides what it may do | `cloud/src/awxPlatform.ts` |
| The list of outside witnesses | Ed25519, the signers named in the version before | Name false witnesses; the ledgers' heads themselves carry two signatures | `src/witness/membership.ts` |
| An agent's requests, offers and mandates made with an old key | Ed25519. A key made now is hybrid; an old one counts only where the company still allows that suite | Speak as that agent: it can ask and never approve | `src/policy/agentIdentity.ts`, `src/negotiate/offers.ts`, `src/ap2/sign.ts` |
| Threshold signing (FROST), not in use for a live record | Ed25519 | Needs the ML-DSA half beside it | `src/crypto/frost/frost.ts` |

## Others move first

Here the other side reads one format, or makes the key. A signature of our own choosing would be one nobody checks.

| What | Now | Who moves first | Until then | Where |
|---|---|---|---|---|
| The passkey (Face ID, Touch ID, Windows Hello) | ECDSA P-256 in the device | Apple, Google, Microsoft and the makers of security keys | It stays required for every approval. A post-quantum signature (ML-DSA) stands beside it: on every approval by default, and on [large payments](post-quantum.md) also where a company switched that off, from its first post-quantum key on | `src/passkey/webauthn.ts` |
| The certificates of our sites, and of every partner's | ECDSA or RSA | The certificate authorities and the browsers | The key exchange is hybrid where the other side can; our own channels to the notaries and the runner add ML-DSA inside | [pq-certificates.md](pq-certificates.md) |
| Entries in Sigstore's public log (Rekor) | ECDSA P-256 | Sigstore | A second signature with ML-DSA-87 beside the entry, once the owner's key for it is set | `src/transparency/transparency.ts`, `src/codeTransparency/sign.ts`, `src/witness/publish.ts` |
| The outside witnesses' cosignatures | Ed25519 or ML-DSA-44, as each witness chose | Each witness | The log's own head carries ML-DSA-87 where its second key is set | `src/witness/tlog.ts` |
| Signing in with Google, Microsoft, GitHub or Apple | RSA or ECDSA | Those four | A sign-in moves no money | `cloud/src/oidc.ts` |
| A Google service account | RSA | Google | Reads and signs only what its key policy allows | `src/crypto/signer/googleServiceAccount.ts` |
| Apple Wallet passes | RSA, a certificate from Apple | Apple | A pass approves nothing | `cloud/src/walletPass.ts` |
| Notices to the browser (Web Push) | ECDSA P-256 | The browsers | A notice says only that something waits | `worker/src/webPush.ts` |
| The requests our status check signs (Web Bot Auth) | Ed25519 | The IETF: its list has no ML-DSA yet | They read public pages | `worker/src/webBotAuth.ts` |
| Card payments by an agent (Visa's Trusted Agent Protocol and Intelligent Commerce) | Ed25519 and RSA | Visa | Test cards only; the channel to Visa is hybrid | `src/visa/tapSig.ts`, `src/icc/auth.ts` |
| The Alta testnet: wallets, owners' passkeys, the compliance key | ECDSA (secp256k1, P-256) | The chain | Test money; our own record of each payment carries both signatures | `src/compliance/screening.ts`, `src/cli/compliancePolicy.ts` |
| Admin access over SSH, and release tags signed with SSH | Ed25519 | OpenSSH and GitHub | The key exchange is hybrid; a release can carry a detached ML-DSA and SLH-DSA attestation | [post-quantum.md](post-quantum.md#admin-ssh) |

## Signed twice already

Records that need a classical **and** a post-quantum signature to pass: audit checkpoints and each money row's intent
(`src/audit/checkpoint.ts`), audit packs and compliance evidence (`src/audit/pack.ts`), payment dossiers
(`src/dossier/signature.ts`), dispute packs (`src/evidence/disputePack.ts`), proof bundles (`src/proof/bundleSignature.ts`),
the approval keys' log (`src/keylog/head.ts`), key rotations and their log (`src/crypto/rotation/event.ts`,
`src/crypto/rotation/log.ts`), the notaries' messages (`src/notary/link.ts`) and the list of what was taken back that notary N1 asks for (`src/notary/trustList.ts`), the bank-key release request
(`src/bankkey/release.ts`), the engine's image manifest (`src/attest/engineManifest.ts`), Purser Cloud's ledger anchors
(`cloud/src/engine/checkpoints.ts`), exports and security checkpoints (`src/crypto/compositeSig.ts`), its agent card
(`cloud/src/cardSignature.ts`), the runner's sync requests (`src/crypto/pqChannelRequest.ts`), transparency statements
(`src/transparency/hybridCosign.ts`), the anchor seal (`src/anchor/rootSeal.ts`), records signed in a KMS
(`src/crypto/signer/fromConfig.ts`, `src/crypto/signer/local.ts`), the experimental encrypted limit check
(`src/fhe/envelope.ts`), and since 25 December 2026 the nightly agent run (`src/nightly/agentsNight.ts`) and, where its
second key is set, the head log (`src/witness/tlog.ts`).

Two of these still have one secret behind both signatures: Purser Cloud derives a company's two keys from one Worker
secret, and a runner key made before 25 December 2026 gives its ML-DSA key too. Whoever breaks Ed25519 from outside
does not get that secret; whoever reads it gets both keys ([key-custody.md](key-custody.md)).
