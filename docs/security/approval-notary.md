<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Approval notaries

**Independent co-signers outside Purser Cloud's Cloudflare account. Above the CFO's solo limit, a payment runs only when enough of them have checked the CFO's passkey signature against keys they pinned themselves, and co-signed exactly those terms.**

[Why](#why) · [How it works](#how-it-works) · [Threat model](#threat-model) · [Availability](#availability-what-stops-when-a-notary-is-down) · [Windows (N1)](#windows-n1-the-vps-in-france) · [Linux (N2)](#linux-n2-the-owners-node) · [Recovery notary (N3)](#the-recovery-notary-n3) · [Enrolment](#enrolment-and-pinning) · [Key backup](#key-backup) · [Monitoring](#monitoring) · [Docker](#docker-an-option) · [Code and tests](#code-and-tests)

</div>

Test money only: the notaries co-sign payments on the Airwallex sandbox and the Alta testnet, like everything else in Purser.

## Why

Before this, every key and the whole execution path lived in one Cloudflare account. Whoever controlled that account, or a
malicious script deployed there, controlled payments up to what the CFO's passkey allowed, and a page served by it could
show the CFO one proposal and ask the passkey to sign another (open risk `relay-serves-another-script` in
[docs/zero-trust.md](../zero-trust.md#open-risks)). An approval notary is a small service on a machine the owner runs
outside Cloudflare, with its own key pair and its own copy of what the CFO enrolled. It does not trust Purser: it
recomputes the terms hash, checks the CFO's passkey signature against the key it pinned, checks the amount and payee
against the policy it holds, refuses anything it already co-signed, and only then co-signs.

## How it works

The CFO's passkey approval (and its post-quantum ML-DSA leg, when the CFO has one) is **always** required and is never one of
the counted notaries. On top of it, by amount (the defaults; each company sets its own):

| Amount (in the policy's currency) | Who must sign |
| --- | --- |
| At or below the CFO's solo limit | The CFO (as before: no notary is asked) |
| Tier B: above the solo limit | The CFO and **any 1** of N1, N2 |
| Tier C: above a higher threshold | The CFO and **2 distinct** of N1, N2, N3 (normally N1 and N2; N3 substitutes when one is down) |

- **N1**: the Windows VPS in France. **N2**: the owner's ThinkPad on Purser OS, which **listens nowhere**: it dials out
  to a hub in N1's process and Purser reaches it through N1 at `https://notary1.<your domain>/peer/n2`
  ([linux-node.md, "Notary N2 on Purser OS"](linux-node.md#notary-n2-on-purser-os-the-outbound-dial-out-link)). N1
  online is enough for tier B; N2 is online while the ThinkPad runs Purser OS.
- **N3**: an offline recovery notary. Its key pair exists only as Shamir shares (`npm run key-split`) and is brought
  online in a recovery ceremony.
- **Partner notaries** (optional): the same notary run by an independent bank or payment partner. Above a partner
  tier's threshold, k distinct partner operators must co-sign too, on top of the tiers above; they see only the terms'
  hash, the amount band and an opaque tenant reference. See [partner-notaries.md](partner-notaries.md).

Each notary has its own hybrid key pair (Ed25519 and ML-DSA-65, made on its own machine at first start, never derived
from any Purser key), pinned in Purser by its key id and both public keys. A co-signature counts once per notary key, however
many a notary gives. A payment's co-signature is both signatures over

    "purser.notary/v1" ‖ 0x00 ‖ terms_sha256 ‖ policy_sha256 ‖ request id ‖ 0x00 ‖ notarized_at

where `policy_sha256` is the hash of the notary policy the notary holds. Before it co-signs (`notarize`,
[notary/src/notarize.ts](../../notary/src/notarize.ts)) a notary checks, itself:

1. the terms are exact canonical JSON (RFC 8785) and hash to the `terms_sha256` sent: it recomputes, it never takes the hash;
2. they are an `invoice_payment` or `supplier_payment` whose signed `transfer_request_id` is the request id it will name;
3. the approval window: not expired, and not longer than the policy allows (`max_window_hours`);
4. its policy snapshot: the currency, the most for one payment, the payee (Airwallex beneficiary id) on the allow-list
   the CFO enrolled (`payees_sha256`); its quorum: it is pinned there and counts for this amount's tier;
5. every passkey leg against the CFO keys **it** pinned: challenge SHA-256("purser/approve/v1" ‖ terms_sha256), the pinned
   origin and RP id, user present and verified; enough different people; and, when an ML-DSA passkey is enrolled, both
   the ML-DSA leg and the ES256 leg. One leg from a key it does not know refuses the whole request;
6. its replay store: it never co-signed these terms or this request id before. The same terms under the same request id
   asked again get the *same* co-signature back (a lost answer), never a new one.

The record of the co-signature is fsynced to its store before the answer leaves.

Purser asks the notaries from `execute()` before the executor runs (`askNotaries`,
[src/notary/client.ts](../../src/notary/client.ts)), but only once the executor's whole `hashFirst` passes, all but the
co-signatures it is about to ask for: the hash, the stored signatures, the canary tripwire, the cancel window and the
payee check. No terms or assertions leave Purser for a payment `hashFirst` would stop, and `execute()` throws that
refusal as the executor would. The request is `purser.notarize/v2` (PAP-1 section 9.3, [docs/spec/pap-1.md](../spec/pap-1.md)):
beside each CFO signature it carries the bound post-quantum leg's ML-DSA signature over the same challenge, and the
company's `hybrid_required`; the notary verifies both legs against the keys it pinned, refuses a v1 request, and the
bank-key release ([bank-key-quorum.md](bank-key-quorum.md)) carries the same two legs (`purser.bank-key.release/v2`). It parses each answer with zod, verifies both halves with that notary's
pinned keys over exactly these terms, request id and policy, and stores it. The execution guard decides from what is
stored, synchronously, inside its write lock, before any transfer: `notaryRefusal`
([src/notary/guard.ts](../../src/notary/guard.ts)) beside `approvalSignatureRefusal` in `beginExecution`
([src/policy/approvals.ts](../../src/policy/approvals.ts)), in `hashFirst` (before any outside call) and for a replacement
payout ([src/executors/replaceFailed.ts](../../src/executors/replaceFailed.ts): above the first tier a replacement is a
person's decision, since the notaries co-signed one request id). Fail closed: unreachable notaries, a refusal, an answer
that does not verify, or fewer distinct notaries than the tier needs, and the payment is refused as unsigned
(`execution.refused_unsigned`); no money moves. A kind the notaries do not co-sign yet (a batch, refunds, a bank file, a
card) runs at or below the first tier as before and is refused above it. Kinds that move no money out (a policy change,
a payee change, the enrolment itself, a conversion between the company's own balances) are not affected.

### The policy cannot be lowered from one place

The notary policy (the CFO's passkeys, the policy snapshot, the notaries and the tiers) is one document, the company's
enrolment, filed in Purser as approval terms of kind `notary_enrolment` and signed by the CFO's passkey like any proposal.
Purser keeps every version it adopted, as a chain, and the execution guard verifies the whole chain at every payment
([src/notary/policyChain.ts](../../src/notary/policyChain.ts)), from a pin the database does not hold:

- **The genesis pin.** The SHA-256 of version 1, set outside the ledger before it is adopted: `PURSER_NOTARY_GENESIS` in
  the runner's environment (one company). In Purser Cloud, the company's own entry of the Worker secret
  `PURSER_NOTARY_GENESIS_BY_TENANT` (`{"<tenant id>": ["<sha256>"]}`), which the engine hands to that company's ledger
  alone (`notaryGenesisFor`, `EngineHost`); an engine ledger never reads `PURSER_NOTARY_GENESIS` from the process's
  environment, which every company in the isolate shares, and a company without an entry has no pin. Version 1 must hash to it, carry the CFO's passkey approval by the keys it pins, and the receipts of every online
  notary it pins.
- **Each later version** must carry the CFO's passkey approval verifying against the CFO keys pinned in the version
  **before** it (with that version's rule: how many people, and both legs when a post-quantum key is pinned), the
  receipts of every online notary of the version before it (with the keys pinned there), the receipts of its own online
  notaries, a higher version and the same company. Each notary records a version and signs its **receipt**
  (`"purser.notary/policy/v1" ‖ policy_sha256 ‖ company ‖ active_from`) only on the CFO keys it pinned; the first
  enrolment only on its own console, a later one over HTTP after a delay (`NOTARY_ENROL_DELAY_HOURS`, 24 by default).
- **Fail closed.** A version in the database without a pin, a pin without a version, or any link that does not verify
  is a policy that does not stand: every payment out is refused (kinds that move no money out, a pause and the
  emergency stop included, still run), nothing is asked of a notary, and no co-signature counts. It never switches the
  notaries off. Each co-signature names the policy hash it was given under, so it counts only under the version in force.
- **Strict documents.** A version is refused when it names a notary twice, pins the same key material twice, carries a
  key id that is not the one its keys give (so a co-signature cannot be relabelled as another notary's), has tiers that
  do not rise strictly, names in a tier a notary it does not pin or the same one twice, or asks a tier for more notaries
  than it names; or when it pins a CFO passkey credential id or public key twice, under one person or two (an
  assertion's id is not signed, so one signature relabelled would otherwise count as two people). The notaries refuse
  such an enrolment too.

So neither a writer of Purser's database (it holds no notary key, no CFO key the previous version pins, and not the pin:
writing a policy of its own, self-issued receipts, a correctly hash-chained `notary.policy_adopted` audit row and its own
notaries' co-signatures is refused, `test/notary-execution.test.ts`) nor a single notary (the other online one must
record a change too) can lower it. Whoever can change the pin itself as well as the ledger can (see the threat model).
Making `notary.policy_adopted` a money event with a signed intent was considered: it would only add detection against a
writer without the checkpoint key, which the pin already stops, so it is not done.

## Threat model

**What it stops**

- A database writer in Cloudflare (D1, a Durable Object's storage, an admin API) approving, inflating or redirecting a
  payment above the solo limit: no notary co-signs terms the CFO did not sign with a key it pinned; a co-signature of
  other terms (one cent), of another request id, or from a key not pinned does not verify; a co-signature counts once.
- A swapped CFO key: a passkey enrolled on Cloudflare's side in the CFO's place approves in Purser, and every notary refuses
  it (not a key it pinned); an enrolment update signed by that key is refused by the notaries too.
- Showing one proposal and getting another approved, above the solo limit: the notaries co-sign only a payee on the
  allow-list the CFO enrolled, at most the policy's amount, within the policy's window. A swapped page can still collect
  the CFO's signature over terms within those bounds (see below).
- Lowering or replacing the notary policy by writing Purser's database (its own notaries, self-issued receipts, a
  hash-chained audit row, its own co-signatures: the chain does not reach the genesis pin), or through one notary (above).
- Asking a notary on behalf of a payment the guard would refuse anyway: nothing leaves Purser for a proposal that is not
  APPROVED (or a FAILED run of one), whose terms no longer hash to the approved hash, or whose approval no signature
  stands behind; nor for a restart's resume.
- A compromised notary alone: it holds no bank key and no CFO key; it can refuse (availability), or co-sign what the CFO
  signed. In tier C it cannot reach the quorum alone.
- Replays: each notary co-signs one payout per terms and one terms per request id; Purser binds the co-signature to the
  request id in the signed terms, and Airwallex keeps one transfer per request id.

**What it does not stop**

- **A malicious deployment that also holds the bank key.** The guard that counts co-signatures is Purser's code, and in
  Purser Cloud it runs in the Cloudflare account. Whoever can deploy arbitrary code there, and so holds the Airwallex API
  key in the Worker's environment, can call Airwallex directly and skip every check in Purser, the notaries included.
  Closing this needs the bank credential out of Cloudflare's reach: the payout key held behind the notaries (a notary, or a
  small egress gate on the notaries' machines, that sends a transfer only with a quorum of co-signatures), or a rail that
  verifies the co-signatures itself (an on-chain account on Alta whose contract checks them). Neither is built; the
  co-signature is designed to be exactly what such a gate would verify. Until then, the notaries stop a compromised
  database, admin key or Worker bug, and a deployment that does not hold the bank key; not a deployment that does.
- **Whoever can change the genesis pin as well as the database.** On the runner the pin is the owner's environment; in
  Purser Cloud it would be a Worker secret, which the Cloudflare account's administrators can change, as they can deploy
  code. The pin stops a writer of the database (D1, a Durable Object's storage, an admin API) alone, not the account.
- **A compromised CFO device.** The notaries verify the CFO's passkey; malware that drives the CFO's own phone, or a CFO
  tricked into signing terms within the policy's bounds, gets co-signatures. The payee allow-list, the per-payment
  maximum, the window, four eyes (`min_people: "2"`) and the cancel window limit what that can pay.
- **Below the solo limit** nothing changes: the CFO's passkey, Purser's own checks and the rail's controls, as before.

**Kinds the notaries do not co-sign.** A payment out of a kind that is neither co-signed (`invoice_payment`,
`supplier_payment`) nor exempt (a policy change, which is how a pause and the emergency stop are made; a payee change or
addition; an agent onboarding; a mandate replacement; an MCP firewall call that changes a payee; the enrolment itself; a
conversion between the company's own balances) is, once a policy is in force: run as before at or below the first tier in
the policy's currency; refused above it, in another currency, or with no amount the guard can read. That covers a task
card, an owners' execute on Alta, a quarantine release, an Airi or ICC purchase, a bank file payment, a dev test, a token
financing, a payment batch, a refund batch, and an MCP firewall call whose signed action is `money_out` (or cannot be
read): it forwards a transfer, so it is tiered by its amount like any payment (`movesNoMoneyOut` in
`src/notary/guard.ts`; `test/notary-guard-edges.test.ts`, with a EUR 500,000.00 firewall transfer refused on the CFO's
passkey alone). A line of a signed batch runs as its own payment and needs
its own co-signatures, which no notary gives without the CFO's signature over that line: batch lines above the first tier
are refused.

**A payout already sent.** A payment that was EXECUTING when a policy was adopted (its payout submitted, the answer lost)
is, on a restart's resume, looked up by its request id and adopted, never refused and never sent again (invariant 3); no
notary is asked for it.

## Availability: what stops when a notary is down

| Down | Tier B (any 1 of N1, N2) | Tier C (2 of N1, N2, N3) | To restore |
| --- | --- | --- | --- |
| Nothing | pays | pays (N1 and N2) | |
| N1 or N2 | pays (the other) | **stops**: only one online notary | Bring it back, or the recovery ceremony brings N3 online: then N1 or N2, and N3, pay tier C |
| N1 and N2 | **stops** | **stops** | N3 alone can never pay tier B (it is not in tier B) nor tier C alone: bring one of N1, N2 back |
| Purser cannot reach any (network) | stops | stops | The same approvals pay once a notary answers: nothing needs signing again (until the terms expire) |

Below the solo limit nothing depends on the notaries. Payments stopped for a notary are refused, recorded
(`execution.refused_unsigned`, `notary.unreachable`) and shown as blocked; they are never paid without the quorum.

## Windows (N1, the VPS in France)

The primary deployment. Everything is in [notary/deploy/windows/install.ps1](../../notary/deploy/windows/install.ps1),
idempotent (run it again to update) and reviewed line by line; it was not run in Purser's CI (no Windows there).

**Choices, and why**

- **Node.js 26.13.1 (LTS), the official zip**, SHA-256 pinned in the script; no installer, no PATH change.
- **WinSW 2.12.0** (the last stable release), SHA-256 pinned, to run Node and Caddy as Windows services: it gives
  restart on failure, size-rolled log files and a clean stop, which `sc.exe` alone cannot give a console program without
  a wrapper of our own. `sc.exe` then sets each service's account and Windows' own failure actions as a second layer.
- **Virtual service accounts** `NT SERVICE\PurserNotary` and `NT SERVICE\PurserCaddy`: per-service, no password exists
  to leak or rotate, no interactive logon, not administrators.
- **Caddy 2.11.4 for Windows**, SHA-256 pinned (its published SHA-512 checked too), as a service, rather than IIS: one
  static binary, automatic certificates (TLS-ALPN-01 on 443, so port 80 stays closed) and the same
  [Caddyfile](../../notary/deploy/Caddyfile) as the Linux node; IIS would need URL Rewrite, ARR and an ACME client, each an
  installer to pin and patch.
- **NTFS ACLs, not DPAPI.** The data folder (`C:\ProgramData\PurserNotary\data`, the key files and the store) has inheritance
  removed and grants only the notary's service account (Modify) and Administrators (Full), checked by SID after it is set
  (a French Windows names Administrators "Administrateurs"). DPAPI is not used: Node has no binding for it, and a native
  module or a decrypting wrapper would add code on the key path; machine-scoped DPAPI protects only a stolen disk, which
  BitLocker protects better. **Turn BitLocker on for the system drive.** On Windows the notary skips its POSIX
  permission check (the ACL is the control) and still refuses half a key pair.
- **Logs**: JSON lines (route, outcome, company, terms hash, request id; never the terms, a signature or a key) to
  `C:\ProgramData\PurserNotary\logs\notary`, rolled by WinSW at 10 MB, 10 files kept, readable only by the service and
  Administrators; the Service Control Manager records each start, stop and crash of both services in the Windows System
  event log.

**Steps** (on the VPS, over Remote Desktop, in an elevated PowerShell; nothing is pasted into a chat or the repository):

1. Point a DNS name at the VPS (for example `notary1.<your domain>`), and turn BitLocker on.
2. Install Git for Windows, then clone this repository (`git clone https://github.com/agamemnon-coder/x402-business-agents`) and
   check out the reviewed commit.
3. Run, with your own address for Remote Desktop:
   `powershell -ExecutionPolicy Bypass -File .\notary\deploy\windows\install.ps1 -Domain notary1.<your domain> -AdminIp <your IP>`
   It downloads and checks the pinned files, builds the notary (`npm ci` checks every dependency against the lockfile),
   installs the two services, sets the ACLs, sets the firewall (inbound blocked by default, TCP 443 open, Remote Desktop
   from `-AdminIp` only; review any other inbound rule Windows or the host added), starts everything, checks
   `http://127.0.0.1:8787/healthz` and prints the notary's public keys.
4. Write the printed `key_id` down on paper; you compare it in Purser at enrolment.
5. Back the key files up now ([Key backup](#key-backup)).
6. Check from outside: `https://notary1.<your domain>/healthz` answers `{"ok":true,"key_id":"..."}`.

In one command from a release tarball pinned by its SHA-256 (it runs this same installer and prints what to pin):
[ops/go-live/n1-windows.ps1](../../ops/go-live/n1-windows.ps1), step 3 of [ops/go-live/README.md](../../ops/go-live/README.md).

To update: pull the reviewed commit and run the script again. To move the VPS: restore the key files into the new data
folder before the first start (the notary refuses half a pair), so the pinned key stays the same.

## Linux (N2, the owner's node)

**On Purser OS (the design in force): no inbound port.** N2 is `purser-notary-n2.service` on the appliance image: it
dials out to N1's hub (TLS 1.3 with X25519MLKEM768 only, both ends pinned) and its unit cannot bind a socket
(`SocketBindDeny=any`); there is no Caddy, no port 443 and no DNS name for it. Its URL in Purser is N1's relay,
`https://notary1.<your domain>/peer/n2`. Install: [appliance/INSTALL.md](../../appliance/INSTALL.md) part D
(`notary-n2 --init`, then `notary-n2 --configure-link <N1's IP> 7443 <N1's key_sha256> @hub_cert.b64`, the certificate
file N1's installer writes) and, for the post-quantum link and a bank-key share, `notary-n2 --configure-features`
([linux-node.md](linux-node.md#notary-n2-on-purser-os-the-outbound-dial-out-link)).

**Only for a separate, always-on Linux server** (not the ThinkPad), the inbound install below still exists:
[notary/deploy/linux/install.sh](../../notary/deploy/linux/install.sh) (root, idempotent): Node 26.13.1 and Caddy 2.11.4
for x86_64 at pinned SHA-256; the notary built with `npm ci`; a system user `purser-notary` with keys and store in
`/var/lib/purser-notary` (0700, files 0600, the notary refuses to start on a key file others can read); the unit
[purser-notary.service](../../notary/deploy/linux/purser-notary.service) (read-only system, no new privileges, no
capabilities, `@system-service` system calls, `Restart=on-failure`, logs to the journal) and Caddy as its own user with
only `CAP_NET_BIND_SERVICE`. Open TCP 443 inbound only (`ufw default deny incoming && ufw allow 443/tcp`), SSH from your
own address only. Run: `sudo notary/deploy/linux/install.sh notary2.<your domain>`, note the `key_id`, back the keys up.
A laptop that sleeps is a notary that is down: tier B still pays through N1 (see [Availability](#availability-what-stops-when-a-notary-is-down)).

## The recovery notary (N3)

N3 runs the same code. Its key pair is made once, in a ceremony on an offline machine: start the notary with
`NOTARY_DATA_DIR` on a temporary folder until it prints its keys, stop it, enrol the company on its console (it must
record every policy version, so the owner repeats this at each change, with `--replace` and the higher version), keep
its receipt, then split both key files
([Key backup](#key-backup)) and delete the folder. In a recovery: recombine the shares on the machine that will serve
it, install it like N2 (or N1), enrol the latest policy bundle on its console, and give Purser its URL:
`npm run notary -- url N3 https://notary3.<your domain>`. When N1 or N2 is back, take N3 offline again
(`npm run notary -- url N3 off`) and delete its key files from that machine; the shares stay.

## Enrolment and pinning

The genesis pin first: after the CFO signed version 1 (step 2 below), set `PURSER_NOTARY_GENESIS=<its terms_sha256>` in
the runner's environment (the bundle prints it), and keep a copy with the key backup; then adopt.

No secret is ever pasted: what moves between machines are public keys, signed bundles and receipts.

1. On each notary's console, `node dist/cli.js keys` (Windows: in `C:\Program Files\PurserNotary\app` with the bundled
   `node.exe`; the default data folder is the service's; the Linux install, as the service's own user, the only one the key files open
   for: `sudo runuser -u purser-notary -- env NOTARY_DATA_DIR=/var/lib/purser-notary /opt/purser-notary/node/bin/node /opt/purser-notary/app/dist/cli.js keys`) prints `{ key_id, ed25519, ml_dsa_65 }`. Copy the three outputs
   into a settings file on the runner, with the company id, the policy (currency, the most for one payment, how many
   people, the payee beneficiary ids, the longest window) and the two thresholds (the CFO's solo limit, the higher one).
2. `npm run notary -- enrol settings.json` files the enrolment; the CFO approves it with the passkey, reading the
   terms (the notaries' key ids, the tiers, the payee hash) on the confirm screen.
3. `npm run notary -- bundle <proposal id> > bundle.json`, and carry `bundle.json` to each notary (it is signed; it holds
   no secret). On each console: `node dist/cli.js enrol bundle.json`. It shows each CFO passkey's fingerprint: compare
   it with the fingerprint the phone showed when the passkey was enrolled, and type `yes` only if they match. It prints
   its receipt; save it as `receipt-N1.json` (and so on). Restart the notary service.
4. On the runner: `npm run notary -- adopt bundle.json receipt-N1.json receipt-N2.json receipt-N3.json --url N1=https://notary1.<your domain> --url N2=https://notary1.<your domain>/peer/n2` (N2 on Purser OS, through N1's relay; `https://notary2.<your domain>` only for a separate inbound server).
   `npm run notary -- show` says whether the policy stands.

A change (a new CFO passkey, another payee, other tiers) is the same with a higher `version`, signed by the CFO; sent to
N1 and N2 over HTTP (`POST /v1/enrol`, which returns the receipt) or on their consoles, it counts after the notaries' delay;
`adopt` takes it with the receipts of the online notaries of the version in force and its own. The genesis pin stays.
Purser Cloud's console does not offer these steps yet; the runner's command line is the way today.

## Key backup

Each notary's key pair is two files in its data folder: `notary-ed25519.pem` and `notary-ml-dsa-65.seed`. Back each up
with the existing Shamir tool, on the owner's own computer, from a copy taken off the notary (USB key, never a chat or a
cloud drive), for example 2 of 3:

    npm run key-split -- split --k 2 --n 3 --in notary-ed25519.pem --out shares-n1-ed25519 --labels owner,cfo,safe
    npm run key-split -- split --k 2 --n 3 --in notary-ml-dsa-65.seed --out shares-n1-ml-dsa --labels owner,cfo,safe

The tool reads the secret from a file only, refuses one others can read and checks the shares recombine before it
reports success; then delete the copy. To restore: `npm run key-split -- combine <share> <share> --out notary-ed25519.pem`
(and the seed), into the data folder, before the notary's first start there. For N3 this is the only copy of its key.

## Monitoring

- **Health**: `GET https://<notary>/healthz` from an outside uptime monitor every minute; alert when it fails, and when the
  `key_id` changes (a notary that made a new key pair is not the pinned one), or when it says `"log":"lost"`: a log line
  could not be written since the start (a full disk, a closed pipe). The notary goes on; its decisions are in its store.
- **The notary's log**: every request is one JSON line. Alert on `outcome: "refused"` with `code` `not_approved`
  (someone sent a signature from a key it does not know: a swapped CFO key), `hash_mismatch`, `replay`, `policy_payee`,
  `policy_amount`, on `enrolment_waiting` (a policy change is pending: it counts in 24 h unless you act), and on any
  start that prints `notary.keys_created`.
- **Purser**: `notary.unreachable`, `notary.refused`, `notary.bad_answer`, `notary.policy_adopted` and
  `execution.refused_unsigned` in the audit log; a payment blocked for want of co-signatures shows as blocked, with the reason.
- **Rate limits**: 30 requests a minute per client address and 300 in total by default (`NOTARY_RATE_PER_CLIENT`,
  `NOTARY_RATE_TOTAL`); bodies over 256 KiB are refused by Caddy and by the notary.

## Docker (an option)

[notary/Dockerfile](../../notary/Dockerfile) (base image `node:26.13.1-bookworm-slim` pinned by digest, runs as the
unprivileged `node` user, the code owned by root) and [notary/deploy/docker/compose.yml](../../notary/deploy/docker/compose.yml)
(read-only root filesystem, all capabilities dropped, no new privileges, the keys and store on a named volume, Caddy
pinned by digest, the notary reachable only on an internal network):
`NOTARY_DOMAIN=notary1.<your domain> docker compose -f notary/deploy/docker/compose.yml up -d`, then
`docker compose ... exec notary node dist/cli.js keys`.

## The link

Since 4 December 2026 each request to a notary and its answer can travel end to end over a post-quantum link. It is
encrypted with X-Wing HPKE and signed inside with Ed25519 and ML-DSA-65, with an id, a time and a binding to the request
it answers. A notary with `NOTARY_LINK_PURSER_KEYS` set takes `POST /v1/link`. With `NOTARY_LINK_REQUIRED=1` it refuses
plaintext requests. The design, the refusals and what is not deployed yet are in
[post-quantum.md](post-quantum.md#the-link-to-the-approval-notaries). Its keys rotate with the rest
([key-rotation.md](key-rotation.md)).

## The trust list

With `NOTARY_TRUST_LIST=1` a notary works only while it holds a recent list of what an owner took back: the laptops
reported lost and the withdrawn measurements (a release, a firmware value, a boot application). `npm run notary --
trust-list <company> --watch` makes it from the records of the ledger it is started on (`KIT11_DB`), signs it with Purser's
link keys (Ed25519 and ML-DSA-65, both needed), and sends it to `POST /v1/trust-list` of every notary with a pinned link key: every
five minutes, and within five seconds of a change. From that list on N1 relays nothing to a laptop that is on it, or that
measured something on it, without waiting for the laptop's next quote.

The laptops are enrolled, reported lost and withdrawn in Purser Cloud. Its engine makes those lines from its own ledger
(`GET /v1/runner/taken-back`), and the runner, connected with `PURSER_CLOUD_URL` and `PURSER_CLOUD_KEY`, asks for them every
half minute, puts its own beside them, signs and sends: the link keys stay on the runner. When Purser Cloud does not answer, or
knows no laptop, no list is sent, and the notary stops within its hour. Without that connection the ledger the command runs on
must itself be the one the laptops are enrolled on, else the command stops: its list would say that nothing was ever taken back.

- **Too old, or none.** A list counts for an hour (`NOTARY_TRUST_LIST_MAX_MINUTES`). After that the notary co-signs
  nothing, releases no bank-key share and relays nothing to a laptop, and its answer says so (`trust_list`). A notary cut
  off from the lists therefore stops by itself.
- **Never back.** Lists are numbered, at least by the clock, so a ledger put back from a backup goes on above what the notary
  took. A lower number, a second list under one number, and a list that leaves out what an
  earlier one withdrew are refused, also after a restart: the last list is kept on disk, and a file there that no longer
  verifies stops the start.
- **It only takes trust away.** Nothing in a list can allow a payment, a key or a laptop.

It needs `NOTARY_LINK_PURSER_KEYS` and `NOTARY_COMPANY`. Off by default; whoever switches it on starts the sender first.

## Code and tests

| What | Where |
| --- | --- |
| The notary service (OS-neutral: the same code on Windows, Linux and Docker) | [notary/src](../../notary/src): `notarize.ts` (the decision), `enrolment.ts` (the policy and quorum), `webauthn.ts` (passkey legs against its own pins), `cosign.ts`, `keys.ts`, `store.ts`, `http.ts`, `main.ts`, `cli.ts` |
| Purser's side | [src/notary](../../src/notary): `guard.ts` (`notaryRefusal`, `adoptNotaryPolicy`), `policyChain.ts` (the chain of versions from the genesis pin, strict documents), `client.ts` (`askNotaries`), `cosignature.ts` (Purser's own verifier), `enrolment.ts`; the hooks in `beginExecution`, `hashFirst`, `replaceFailed` and `execute()`; `npm run notary` |
| Tests, offline (the notaries run in-process, through a fake transport) | [test/notary-execution.test.ts](../../test/notary-execution.test.ts): pays when valid; refused when unreachable, over other terms (one cent), from an unpinned key, replayed for a second payout, with a swapped CFO key, with either half invalid; tier C with N1 only and with two co-signatures from one notary refused, N3 accepted as substitute; a policy change signed on Cloudflare's side only refused (by the notaries, by adoption); a single notary's change refused; a database writer's own policy, self-issued receipts, hash-chained audit row and co-signatures refused at every step of the chain, nothing reaching the rail; below the solo limit unchanged. [test/notary-guard-edges.test.ts](../../test/notary-guard-edges.test.ts): no notary asked for tampered, unsigned or non-runnable proposals, a canary-tripped account or a payment inside the cancel window; each malformed policy document refused; the kinds the notaries do not co-sign; a pause or the stop still runs; a resumed payout adopted, not refused or resent. [test/notary-service.test.ts](../../test/notary-service.test.ts): the canonical hash and both verifiers against each other, the key files, the replay store across a restart, the post-quantum leg, the window, the quorum, the HTTP face |
