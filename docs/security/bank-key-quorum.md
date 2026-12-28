# The bank key behind the notary quorum

Closes the first of the ten open gaps in Purser's security plan (gap 1, "the bank key is not behind the notaries", on
the unmerged `security-future` branch, `docs/security/future.md`), for a company that runs it: **no single party holds a
usable Airwallex payout credential, and spending needs the notary quorum at the moment of the transfer**, not only a
check before it. Test money only: the Airwallex sandbox and the Alta testnet.

**Status, 4 December 2026: built and tested with in-process notaries and a stand-in bank, not live.** No notary is
deployed with its keys pinned and no ceremony has sealed a real sandbox key. Everything below that says "does" is what
the code and its tests do (`test/bank-key-quorum.test.ts`, 21 tests); nothing here claims a live run.

## What the banks' APIs let us do

Read on 4 December 2026. Where a page does not say something, this document does not assume it.

### Airwallex

| Feature | What Airwallex documents | What it means here |
|---|---|---|
| Login | `POST /api/v1/authentication/login` with `x-client-id` and `x-api-key` returns a bearer token; "the access token is valid for 30 minutes" and should be reused until it expires ([API access token][awx-login], [Manage API keys][awx-keys]). No endpoint to revoke a token is documented. | The token can only be minted with the key itself. Whoever logs in sees the key. There is no threshold or delegated login, so the notaries cannot release "a token rather than the key": they release shares of the key, and the executor logs in once and wipes the key. |
| Scoped API keys | "Scoped API keys … are the only type of API key you can create"; admin keys are deprecated. Each key has Read or Write per resource; each has its own client ID; keys are created, edited, regenerated and deleted in the web app only (Settings > Developer > API keys); regenerating "will overwrite your old key" ([Manage API keys][awx-keys], [API key scopes][awx-scopes]). | The sealed credential is a scoped key with the payout role's scopes only (`src/airwallex/keyScopes.ts`: Transfers, Beneficiaries, Conversion Write; Balances Read). The read-only key stays where it is: it cannot create a transfer. |
| IP whitelisting | Per API key; "Only IPv4 addresses are supported"; single addresses or CIDR `/24` to `/32`; a request from elsewhere gets HTTP 403 `forbidden`, "Access denied: IP address not whitelisted"; removing every address turns it off ([IP whitelisting][awx-ip], [API key best practices][awx-best]). The page does not say whether the login call is checked separately: "All API requests made using that key are validated against the whitelist." | The key works only from the executors' egress IPv4 addresses. A copy taken anywhere else is useless. Cloudflare Workers have no fixed egress address of a company's own, so the executor is a host with one: the runner (or, later, an attested engine). |
| Transfer approval | Transfers > Transfer approvals; answer Yes to "Require API-initiated transfers to go through the same approval workflow?"; the transfer waits `IN_APPROVAL`, then `SCHEDULED`, `APPROVAL_REJECTED`, `APPROVAL_RECALLED` or `APPROVAL_BLOCKED`; every approval action is described "in the web app"; the submitter should not be an approver ([Manage approvals for transfers][awx-approvals]). No API endpoint to approve or reject a transfer is documented (the transfer API lists create, validate, cancel, list and retrieve). | **The notaries cannot be approvers at Airwallex**: there is no API for them to approve with. A person approving in the web app stays a second lock Purser does not control (`docs/airwallex-approvals.md`). |
| Beneficiary allowlist | No native rule that holds a new beneficiary for approval was found in Airwallex's documentation. | Not assumed. The payee allow-list the CFO enrolled with each notary plays that part: no notary releases its share for a payee outside it. |

### Alta (formerly Metal)

Alta's documentation (`docs.alta.finance`, where `docs.metalntwx.com` now redirects) asks for an access code; it could
not be read on 4 December. What follows rests on Purser's own testnet records, not on Alta's pages:

- Agents pay under a mandate bound on chain; Alta's Mandate Binding refused 4 of 4 payments outside a mandate
  (`docs/runs/2026-11-20-alta-refusals.md`).
- A MetalAccount takes ERC-7913 signers with weights and one threshold ([ERC-7913][erc7913];
  `src/metal/fourEyes.ts`, run `docs/runs/2026-10-30-four-eyes.md`): every call the account makes itself (bind,
  replace or revoke a mandate, any payment it sends) needs signatures reaching the threshold.
- There is no API key: the credentials are on-chain keys (the agents' mandate keys, the owners' passkeys).

## The three designs, per rail

| Design | Airwallex | Alta |
|---|---|---|
| (a) Quorum-released credential | **Chosen.** The only way to put the key behind a quorum that Airwallex's API allows. | Not needed for what moves the account's money: the chain checks its own signers (b). |
| (b) Bank-side controls | **Chosen, alongside (a)**: a scoped key with payout scopes only, IP-allowlisted to the executors, and Airwallex's transfer approval by a person. Notaries as Airwallex approvers: **not possible** (no approval API). | **The strongest design, recommended, not built here**: the notaries as weighted ERC-7913 signers of the MetalAccount, so a mandate bind, replace or revoke, or a payment from the account, needs k notaries' signatures checked by the chain itself, on top of the owners' passkeys. It needs a signing key on each notary the chain can verify (secp256k1 or P-256; the notaries' Ed25519 and ML-DSA keys are not verifiable on chain), the notary's check of the Execute digest against the terms, and a new account (the signers are fixed at creation in the recorded runs). Agent payments stay bounded by each mandate on chain, whoever holds the mandate key. |
| (c) A notary-side proxy that holds the key | **Rejected**: one proxy holding the key is one party holding it. A proxy is acceptable only as an executor that holds nothing at rest, which is what (a) makes of the runner. | Not applicable. |

## How it works (Airwallex)

```
ceremony (offline, the owner)           each notary's console               Purser's ledger
  credential ──split 2 of 3──► share x ──sealed (X-Wing) to notary x──► installed + manifest     manifest only
  credential wiped; deleted from every host; regenerated at Airwallex if it was ever stored

per payout (execute(), src/executors/index.ts)
  askNotaries: the tier's co-signatures (as before)
  releaseBankKey: one-use X-Wing key + nonce, signed by both of the executor's pinned keys (Ed25519 + ML-DSA-65)
      ──► N1, N2, … each: manifest, executor, terms + hash, window, policy, CFO passkeys, co-signature quorum,
          no live share of it out ──► its share sealed to the one-use key, bound to the payment, nonce and not-after;
          release signed (Ed25519 + ML-DSA-65) and appended to its hash-chained log before it answers
  ◄── k shares: verified, opened, rebuilt (commitment checked), wiped; release recorded for the guard
  one login with the key ──► key wiped ──► payout on the token (SUBMITTING first, derived request id) ──► token forgotten
```

- **Sealing** (`src/bankkey/wire.ts`, `notary/src/bankKey.ts`): RFC 9180 HPKE base mode, one message, X-Wing
  (ML-KEM-768 + X25519, KEM id 0x647a), HKDF-SHA256, AES-256-GCM. The binding (company, manifest hash, terms hash,
  request id, nonce, not-after, notary key id, executor key id) is both the HPKE info and the AEAD's additional data: a
  share released for anything else does not open. The two sides are written apart and held to the same bytes by the
  test.
- **Shares** are binary (`PBKS` ‖ set id ‖ k ‖ n ‖ x ‖ commitment ‖ y), so every copy is a buffer that is wiped; the
  field arithmetic and the commitment are `src/crypto/shamir.ts`'s. A rebuild from shares of another set, or that does
  not match the commitment, is refused, never returned.
- **The manifest** (`src/bankkey/vault.ts`) names the set, k of n, which notary holds share x (its signing key id, pinned
  in the notary policy, and its X-Wing key id), the executors that may receive a release (each with an Ed25519 and an
  ML-DSA-65 identity key), the window (60, 120 or 300 s) and `alone_day_max`. It is installed on each notary's console only, never over the network,
  so Cloudflare cannot add an executor of its own.
- **What a notary checks before it releases** (`notary/src/bankKey.ts releaseShare`): the installed manifest; a pinned
  executor's two signatures, Ed25519 and ML-DSA-65 (FIPS 204 context `purser.bank-key/executor-key/v3`), over the same
  bytes (`executorKeyMessageV3`: the version, the company, the manifest hash, the terms hash, the request id, the nonce,
  the executor's name, the one-use key's id and the time), both verifying with the keys the manifest pins, sent within
  120 s. This is the release request `purser.bank-key.release/v3`; a manifest that pins an ML-DSA-65 key answers only
  v3, so an Ed25519-only (v2) request, a request whose ML-DSA-65 half is missing or another key's, or one whose Ed25519
  half is, is refused. A manifest sealed before executors had an ML-DSA-65 key is no longer sealed, installed or
  adopted; one already installed is still asked with v2 until the owner seals again; every check it makes before co-signing
  (`paymentChecks`, the same code as `notarize`); above the first tier, the CFO's passkeys against the keys it pinned and
  k distinct pinned notaries' co-signatures over exactly these terms, request id and enrolment, both halves verified;
  at or below the first tier (code approved within the CFO's limit, no passkey), at most `alone_day_max` a UTC day per
  notary, each payment counted once; never a used nonce, and never for another payment under a request id it released for
  (another payee, amount or currency), these terms under another request id, or another executor. For exactly the same
  payment and request id it releases again, five times at most, once its last share no longer opens: on the same
  approval, or on a new one the CFO signed after that ran out ("A payment that waits", below).
- **What Purser checks of each answer** (`src/bankkey/release.ts`): zod first; every bound field; the release signature
  against the notary's keys pinned in the notary policy; that the share opens and is that notary's share of this set.
- **The execution guard** (`src/policy/approvals.ts beginExecution` calls `bankKeyRefusal`): with the quorum on, an
  Airwallex payout begins only on a release for exactly its terms hash, at most five minutes old, used once, and never once the
  payout began on a released key and its row is written (`bankKeyUsedRefusal`). A path that
  skips `execute()` (a CLI) cannot begin a payout without one, and a restart's resume of a payout under the quorum is
  refused (`bankKeyResumeRefusal`): it would run on the host's own key; the reconciliation adopts it by request id. A batch of payouts is refused while it is on
  (pay its lines). Other rails hold other credentials and are not changed by the setting: a bank file holds none,
  Alta's are on-chain keys, the agents' cards use the issuing key.
- **Login and wipe**: the rebuilt key is a `HeldBankKey`, used once for `POST /authentication/login`, then zeroed; the
  payout runs on the token (`quorumAccessToken`), which `execute()` forgets when the payment ends. JavaScript strings
  cannot be wiped: the client id and key exist as strings only inside that one call.

### The invariants

1. **Above its limit, the CFO's passkey over the exact terms**: each releasing notary verifies it itself, against keys
   it pinned; Purser's guard still verifies it too.
2. **One cent changed is refused**: the notary recomputes the hash from the canonical terms (`hash_mismatch`), and the
   CFO's signature no longer verifies over a recomputed one (`not_approved`); Purser asks no notary for tampered terms.
3. **Never pay twice**: unchanged. The executor writes SUBMITTING before the call and uses the derived request id; a lost
   answer is looked up by request id on the same token and adopted. Once that row is written on a released key, no notary
   is asked for the payout again and the guard refuses it, so a later run cannot resend: a payout left open is settled by the reconciliation's look-up by request id, which only reads
   (`src/payouts/reconcileOpen.ts`, two GETs; a read-scoped key without Transfers Write can make it), never by a resend.
7. **No key in code, tests, docs, logs or the ledger**: the ledger holds the manifest; the audit, Purser's release log
   and the notaries' logs hold hashes and ids. The test scans the ledger, the audit, the notaries' log lines and their
   data files for the key in plain, hex and base64.

**If the notaries are down, payments wait**: `BankKeyWaiting`, recorded (`bank_key.waiting`), not marked blocked; the
same approval pays once they answer, or a new one when it ran out ("A payment that waits"). There is no path to a key the host holds. **The emergency stop and a pause** move
no money: they need neither the notaries nor the key.

### A payment that waits

Until 24 December 2026 a notary released once per request id, for good. A notary that was off just after another had
released, or a login that failed at the bank after the shares came, left the bill without a key for ever: a new approval
of the same bill keeps its request id. Now:

- **Run it again.** The message names from when: the last share's window (60, 120 or 300 s) and a minute for the clocks.
  A notary that released already is not asked while too few others can release, so waiting for one uses nothing up.
- **The approval ran out** (20 minutes): plan the bill again and the CFO signs again. Payee, amount and currency must be
  the same; the request id is.
- **"A released key was used for this payout already"**: its transfer may be at the bank. Nobody sends it again. The
  reconciliation looks it up by its request id (`npm run reconcile`); when the bank holds nothing under it,
  `npm run reconcile -- --close-unsent <request id>` closes it, and the bill's next plan gets a new request id.
- **Five releases are used up, or the bill changed after a release** (`already_released`): no notary releases for that
  request id again. A person looks at Airwallex that no transfer stands under it, then pays the bill from the company's
  own bank (a bank file needs no bank key), and not a second time by the Airwallex rail.

**Every release is recorded three times**: Purser's hash-chained audit log (`bank_key.release_asked`, `.released`,
`.rebuilt`, `.release_used`, `.wiped`, `.refused`, `.unreachable`, `.waiting`), the company's release log (RFC 9162
leaves, `bank_key_release_log`; each audit row carries the index and the root, `npm run bank-key -- show`), and each
notary's own append-only, hash-chained `bankkey-releases.jsonl`, fsynced before the share leaves, whose sequence number
and head Purser records beside its own.

## The setting, and the migration

`bank_key.quorum` (`src/bankkey/rule.ts`), one of the CFO's policy settings:

| Value | Meaning |
|---|---|
| `auto` (default) | On once the company has a notary policy and a sealed bank key (a manifest) on record. |
| `on` | On; with no manifest, every payout waits. |
| `off` | Off: payouts run on the key the host holds, as before. |

Tightness runs `off` < `auto` < `on`; anything looser, or unreadable, is a loosening (`src/policy/loosens.ts`): the CFO
signs it with the passkey. A **pin outside the ledger** (`PURSER_BANK_KEY_PIN`, the manifest's hash) keeps it on
whatever the ledger says: a database writer who deletes the manifest gets a wait, not a fallback.

A new company that adopts notaries runs the ceremony with the enrolment, so `auto` is on from its first payout. An
existing company with notaries but no manifest pays as before until it migrates:

1. **At Airwallex** (web app, Settings > Developer > API keys): create a new scoped key with the payout scopes only;
   on its IP whitelist tab, add the executor's egress IPv4 address(es) only; delete the admin key and any key with
   Transfers Write that is stored on a host or as a Worker secret (regenerating a key overwrites the old one).
2. **On each executor host**: `npm run bank-key -- executor-key --out <file>` (it writes the Ed25519 key at `<file>` and
   the ML-DSA-65 seed at `<file>.ml-dsa-65`, both mode 0600, and prints both public keys); set
   `PURSER_BANK_KEY_EXECUTOR`, `PURSER_BANK_KEY_IDENTITY` and `PURSER_BANK_KEY_IDENTITY_PQ`.
3. **On each notary**: set `NOTARY_BANK_KEY=1`, restart, and run `node dist/cli.js bank-key-pub` on its console.
4. **The ceremony**, offline: write the client id and the new key to a file (mode 0600); `npm run bank-key -- seal
   --company <id> --k 2 --notary N1=<key_id>:<x_wing> --notary N2=… --notary N3=… --executor runner=<ed25519>:<ml_dsa_65> --in <file>
   --out <dir>`; delete the file.
5. **Install** each `share-<notary>.json` on its notary's console (`node dist/cli.js bank-key-install <file>`), compare
   what it shows, restart the notary.
6. **Adopt** the manifest in the ledger (`npm run bank-key -- adopt <dir>/manifest.json`) and set the pin it prints.
7. **Remove** `AIRWALLEX_API_KEY_PAYOUT` (and `AIRWALLEX_API_KEY` if it carries Transfers Write) from every host and from
   the Workers' secrets. Keep the read key, and a key for payee changes and conversions without Transfers.
8. **Keep Airwallex's transfer approval on** for API-initiated transfers, with a person who is not the submitter as
   approver.

Rotating the key is the same ceremony with a new key (regenerated at Airwallex) and `--replace` on each console.

## The notary link in production

Since 4 December 2026 (`src/notary/linkSetup.ts`, `src/notary/client.ts useNotaryLinkFromEnv`) the runner
(`npm run relay`) and the engine (`EngineHost`, wherever it is an executor:
`PURSER_BANK_KEY_EXECUTOR`) install the link transport at start when the host configures it:
`PURSER_NOTARY_LINK_SEED` (a 0600 file holding Purser's 32-byte link seed as 64 hex characters) and
`PURSER_NOTARY_LINK_PINS` (a JSON file `{ "<notary base URL>": { ed25519, ml_dsa_65, key_id, kem_public_key } }`,
each notary's co-signing keys and key id from its `notary.public_keys` line and its `kem_public_key` from its
`notary.link_key` line). Then every request to a notary, the
co-signature asks and the release alike, goes sealed and signed to `<base>/v1/link`, never in plaintext; a notary
base without a pin gets nothing, unless `PURSER_NOTARY_LINK_PLAINTEXT` names it (a notary not moved to the link yet).
**Fail closed:** one of the two without the other, either set but empty (`PURSER_NOTARY_LINK_SEED=` is a
misconfiguration, not "no link"), a seed readable by others or not 32 bytes of hex, pins that do not parse or whose
`key_id` is not their keys': every notary call is refused and recorded as unreachable, and the payment waits
(`BankKeyWaiting`); nothing goes in plaintext instead. Neither set: the notaries are reached over HTTPS, as before.
**Enforced at the point of use** (`src/notary/client.ts notaryTransportOf`, used by `askNotaries` and `releaseBankKey`):
an entry point that installed nothing (the autopilot, the approvals page, a switch-on) gets the link from the
environment the first time it asks a notary, so no path through `execute()` reaches plaintext while the link is
configured. The runner prints which at start (`notaries over the post-quantum link` or `over HTTPS`).
**Changing a link key, with an overlap (25 Dec 2026).** For Purser's own seed: give each notary
`NOTARY_LINK_PURSER_KEYS` as a list of two, `[<the keys in use>, <the next>]`, restart it, then put the new seed on the
executor, then take the first set out again. For a notary's link key: give its base a list of two in the pins file, the
one in use and the next; the next is asked only when the notary says the first is no longer its own, which it says
before it reads or signs anything. No step leaves a payment without its notaries.
**Owner steps:** make the seed (`openssl rand -hex 32 > notary-link.seed && chmod 600 notary-link.seed`) on each
executor; `npm run notary -- link-keys` prints `NOTARY_LINK_PURSER_KEYS` for each notary (public keys only); set it on
each notary, restart it, copy its keys into the pins file; restart the runner; once a payment has
gone over the link, set `NOTARY_LINK_REQUIRED=1` on each notary. Tests (test/bank-key-quorum.test.ts, "in
production"): with a link configured, the co-signature ask and the releases go to `/v1/link` only, to notaries that
require it, and it pays; without one, the release goes in plaintext as before; each misconfiguration sends nothing and
the payment waits; an unpinned base gets nothing unless named; the engine installs it from its environment; with the
link set in the environment and nothing installed, `execute()` goes over the link or sends nothing (an empty seed or
pins file name included), to notaries that would have taken plaintext.

## What stays open

- **A legacy vault** (installed before executors had an ML-DSA-65 key) still releases on a v2 request, signed with the
  executor's Ed25519 key alone; the notary logs a warning (`released_legacy_executor_key`) at every such release
  until the owner seals the bank key again with both keys.
- **The executor sees the key for one login.** A host taken over at the moment of a genuine release can keep the key.
  Airwallex offers no per-payment or threshold credential and no token revocation, so what makes such a copy useless is
  the IP whitelist (only the executors' addresses), and what catches its use is Airwallex's transfer approval and the
  reconciliation. Releasing only to an attested engine (`src/attest/engineRelease.ts`, a key made inside a confidential
  VM) would close more of it once one runs; no confidential VM is rented.
- **Owner steps no code can check**: that the key was removed from every host, regenerated at Airwallex, IP-allowlisted.
- **Purser Cloud's engine is not an executor** unless the owner pins one: its payouts under the quorum wait. That is the
  intended default (Cloudflare holds no key), and it means Cloud payouts need a runner or an attested engine to run.
- **Alta**: the notaries as on-chain signers is designed above, not built.
- **Below the first tier** a release needs no passkey (code approved the payment within the CFO's limit): the notaries
  bound it by the payee allow-list, the most per payment and `alone_day_max` per notary per day.
- **A release is not a transfer**: a notary cannot see whether the bank got the payment, so for the same payment it may
  release again while the first is there. What holds then is the one request id: the bank makes one transfer under it.
- **Notaries first, then Purser**: a notary that runs the older code still releases once only, and does not read a
  release log written by the newer one (its lines name the payment, `payment_sha256`).
- **No live run**: no notary deployed with keys pinned, no ceremony on a sandbox key.

## Files and tests

- `src/bankkey/rule.ts` (the setting and what loosens it), `src/bankkey/wire.ts` (sealing, bindings, shares, combine),
  `src/bankkey/vault.ts` (ceremony, manifest, setting, the execution guard's check), `src/bankkey/release.ts` (the
  release client, the held key, the login and the token), `src/cli/bankKey.ts` (`npm run bank-key`).
- `notary/src/bankKey.ts` (the notary's KEM key, store, install and release), `notary/src/http.ts`
  (`POST /v1/bank-key/release`, also carried sealed over the notary link and refused in plaintext where the link is
  required, `notary/src/http.ts LINKED_ROUTES`; `GET /v1/bank-key/key`), `notary/src/notarize.ts` (`paymentChecks`, shared with
  `notarize`), `notary/src/main.ts`, `notary/src/cli.ts`.
- `src/executors/index.ts` (`execute` asks for the release; `BankKeyDeps`), `src/policy/approvals.ts`
  (`bankKeyRefusal` in the guard), `src/policy/loosens.ts`, `src/policy/rules.ts`, `src/zerotrust/model.ts`.
- `test/bank-key-quorum.test.ts`, with `test/fakes/airwallexAuth.ts` (Airwallex's login and tokens, stand-in).

[awx-login]: https://www.airwallex.com/docs/api/authentication/api_access_token/login
[awx-keys]: https://www.airwallex.com/docs/developer-tools/api/manage-api-keys
[awx-scopes]: https://www.airwallex.com/docs/developer-tools/api/api-key-scopes
[awx-ip]: https://www.airwallex.com/docs/developer-tools/api/ip-whitelisting
[awx-best]: https://www.airwallex.com/docs/developer-tools/api/api-key-best-practices
[awx-approvals]: https://www.airwallex.com/docs/payouts/transfers/manage-transfers/manage-approvals-for-transfers
[erc7913]: https://eips.ethereum.org/EIPS/eip-7913
