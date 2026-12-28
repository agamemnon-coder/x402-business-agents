<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Code transparency

**The code a page runs is the code that was published: each Worker built twice and identical, each deploy's code manifest signed (Ed25519 + ML-DSA-65) and in a public log, and a client that refuses to sign when the page's scripts are not in it.**

[![Builds: two, identical, file for file](../assets/badges/builds-two~2C_identical_file_for_file-007f78.svg)](#reproducible-builds)&nbsp;[![Manifest: Ed25519 + ML-DSA-65](../assets/badges/manifest-Ed25519_~2B_ML--DSA--65-007f78.svg)](#the-code-manifest)&nbsp;[![Log: Sigstore Rekor](../assets/badges/log-Sigstore_Rekor-007f78.svg)](#the-log-and-the-witness-hand-off)&nbsp;[![Status: owner steps left](../assets/badges/status-owner_steps_left-46596a.svg)](#owner-steps)

[The risk](#the-risk) · [Like Code Verify](#like-code-verify) · [Reproducible builds](#reproducible-builds) · [The code manifest](#the-code-manifest) · [Keys](#keys) · [The log](#the-log-and-the-witness-hand-off) · [The deploy gate](#the-deploy-gate) · [Staged until the key exists](#staged-until-the-key-exists) · [After a deploy](#after-a-deploy) · [The verifier's contract](#the-verifiers-contract) · [Limits](#what-it-does-not-do) · [Owner steps](#owner-steps)

</div>

## The risk

Purser's top open risk ([zero-trust.md](../zero-trust.md#open-risks)): a compromised page, relay or Cloudflare deploy
shows the CFO one proposal and gets the passkey to sign another. The signature is over the exact terms, so the runner
pays only those terms; but they are terms the CFO did not mean. The confirmation after the approval, the cancel window
and the published page hash (`npm run verify-approval-page`) narrowed it; none of them stops a script that is swapped
only for the phone, only for a minute.

Code transparency makes the swap visible, and refusable, at the one moment it matters: before a key signs. Every deploy
publishes, in a public append-only log, a signed list of the exact code it serves; the client that is about to sign (the
Purser PQ Authenticator extension, the TPM key host) checks the scripts its page loaded against that list, and refuses
to sign on any difference.

```mermaid
flowchart LR
  A[commit on main, signed] --> B[build twice<br/>pinned toolchain]
  B -->|identical| C[code manifest<br/>files, routes, SHA-384,<br/>approval pages' scripts]
  C --> D[signed<br/>Ed25519 + ML-DSA-65]
  D --> E[(Rekor<br/>public log)]
  E --> F{deploy gate}
  F -->|all hold| G[deploy + /.well-known/<br/>purser-code-manifest.json]
  G --> H[post-deploy check:<br/>every file and script]
  G --> I[client: verifyPageAgainstManifest<br/>before it signs]
  E --> I
```

## Like Code Verify

Meta's Code Verify does this for WhatsApp Web: "Code Verify expands on the concept of subresource integrity ...
Subresource integrity applies only to single files, but Code Verify checks the resources on the entire webpage", against
"a cryptographic hash source of truth for WhatsApp Web's JavaScript code" held by a third party, Cloudflare
([Meta Engineering, 10 March 2022](https://engineering.fb.com/2022/03/10/security/code-verify/);
[Cloudflare's description of its part](https://blog.cloudflare.com/cloudflare-verifies-code-whatsapp-web-serves-users/):
WhatsApp publishes the hash of each version to Cloudflare's audit endpoint, the extension fetches it over a separate
connection and compares it with what it computed locally). Binary transparency does the same for releases: the hash of
what is shipped goes into an append-only log that anyone can audit, so a version shown to one person only cannot hide.

Purser's version, and where it differs:

| | Code Verify | Purser |
|---|---|---|
| Source of truth | Hashes held by Cloudflare | A manifest signed with Purser's code transparency key, in Sigstore's Rekor (a third party that cannot take an entry back) |
| What is listed | The page's JavaScript | Every file of each Worker's bundle (route, SHA-384, size) and every script of each approval page |
| Built from | WhatsApp's build | A build that came out identical twice, from a signed commit on `main`, its SLSA provenance named |
| Rollback | n/a | A manifest older than the log's newest for the same site is refused |
| On a mismatch | The extension warns | The client refuses to sign (`assertSafeToSign`) |
| Post-quantum | n/a | Ed25519 and ML-DSA-65; both must verify |

## Reproducible builds

What deploys is the bundle `wrangler deploy --dry-run --outdir` writes (scripts/deploy.ts, since 30 November): each
Worker's script and modules, and purser-try's static assets. `npm run deploy` now builds it **twice** and compares the
two builds file by file before anything else happens (`src/codeTransparency/build.ts`):

- **Pinned toolchain.** Node from `.nvmrc` (the build refuses another version), wrangler and esbuild exactly as
  `worker/package-lock.json` pins them, every package from a lockfile (`npm ci`). The manifest records all three.
- **Pinned environment.** The build sees an allow-list (`buildEnv`): `PATH` and `HOME` for the tools, `TZ=UTC`,
  `LC_ALL=C`, `SOURCE_DATE_EPOCH` set to the commit's time, and the two public variables the page build reads,
  `TRY_SIGN_ENABLED` and `KIT11_ORIGIN` (found by tracing every `process.env` read of the page build; recorded in the
  manifest's `build.inputs`). No secret reaches a build.
- **Sorted inputs.** Every folder is read in byte order; the bundle's digest is SHA-256 of its files' canonical JSON,
  sorted by path.
- **No time, no absolute path.** wrangler writes two files beside the bundle that are neither deterministic nor uploaded
  (`--no-bundle` sends the script and its modules only): `README.md`, which names the time of the build, and the source
  maps (`*.map`), whose `sourceRoot` is the absolute output folder. Both are removed (`normaliseBundle`) and named in
  the build report.

**Built again elsewhere** (P17-015). Two builds on one machine do not show a machine that adds something. The nightly
`release-verify` workflow has a job per Worker that takes the manifest the live site serves, checks both signatures and its
place in the log, builds the commit it names from the public source on another machine, and compares every file by SHA-384
with what was signed. Anyone can do the same: `npm run code-transparency -- rebuild --only kit11` in a clone with its
history (`--record <file>` for a manifest you kept). The only files that may differ are in `MAY_DIFFER`
(`src/codeTransparency/build.ts`), each with the reason, and neither is ever uploaded. Before anything is built it refuses
a manifest that is unsigned or not in the log, another site's, a commit that is not on `main`, and an unknown build input.

**What is reproducible now** (4 December, this branch, measured by building both Workers twice in two folders with the
pinned environment): both bundles came out identical, file for file. purser-try: 17 files (`entry.js`, 8,633,171
bytes; two SQL text modules; 13 static assets, `_headers` among them). kit11: 1 file (`index.js`, 8,736,877 bytes).
No file of either holds `/home/`, `/tmp/` or the build folder.

**Residual differences, stated plainly:**

- kit11 is not minified, so esbuild's module comments stay in `index.js`; they name each module by its path from
  `worker/`, `node_modules` included. Any ordinary checkout gives `../node_modules/…` wherever it lives on disk; a
  checkout whose `node_modules` sits elsewhere (a symlink, a hoisted workspace: the agent worktree this was measured in
  gave `../../../../node_modules/…`) builds other bytes. Rebuild from a plain clone.
- macOS against Linux was not compared: the owner builds at home on one, CI on the other. esbuild's output does not
  depend on the platform as far as we know; compare a home build with CI's with
  `npm run code-transparency -- verify <record> --bundle <dir>`.
- The two generators the build runs (`npm run relay:pages`, `npm run cloud:pdfjs`) are part of the build and run in
  both builds; a nondeterministic generator would show up as a difference, which the deploy refuses.

## The code manifest

`src/codeTransparency/manifest.ts`, one per deploy target, no time of its own (two honest builds of a commit give the
same bytes):

| Field | What it holds |
|---|---|
| `schema`, `sig_scheme` | `purser.code-manifest/v1`, `ed25519+ml-dsa-65` |
| `target`, `origin` | `purser-try` or `kit11`, and the `https://` origin it serves |
| `sequence` | The commit's time (`SOURCE_DATE_EPOCH`): rises with every deploy; a client refuses one lower than the log's newest |
| `git` | The full commit, on `refs/heads/main` |
| `build` | `source_date_epoch`, the toolchain, `inputs`, `reproducible: { builds: 2, identical: true }`, `bundle_sha256` |
| `provenance` | `{ predicate_type: "https://slsa.dev/provenance/v1", digest: "sha256:…" }`: the SHA-256 of CI's Sigstore attestation bundle of these files; `null` for a build made at home |
| `files` | Every file of the bundle: its path (`worker/…`, `assets/…`), the URL path it is served at (`null` for a Worker module and for `_headers`), its SHA-384 (base64, as Subresource Integrity writes it) and its size |
| `pages` | The approval pages and every script each runs: an inline script by the SHA-384 of its text, a script from a URL by its path and the SHA-384 of its bytes |

The approval pages (`src/codeTransparency/pages.ts`, rendered from the same code the Worker bundles): on kit11, the
phone's `/approve/*`, `/enrol` and `/policy` (one inline script each, under a CSP of its hash) and the installed app's
`/app` (one script from `/assets/app.js`); on purser-try, the console at `/`, where an owner or CFO approves in the
browser, and the PDF frame `/pdfview` (inline scripts under a per-response nonce: the nonce is an attribute, not part of
the text, so the text's hash is fixed at build).

**Subresource Integrity.** The one script tag with a `src` the Workers serve, `/app`'s `/assets/app.js`, carries
`integrity="sha384-…"` (`src/pwa/appPage.ts`): the browser runs it only when its bytes match, and the manifest lists
the same value. Every other script on the approval pages is inline, where an integrity attribute does not apply; those
stay pinned by their CSP (hash on kit11, nonce on purser-try, both unchanged) and by their SHA-384 in the manifest.
pdf.js is imported by `/pdfview`'s inline module, not by a tag, and is listed under `files`
(`/assets/pdfjs.mjs`). The walk for hidden text it imports beside it (`/assets/pdfhidden.mjs`) is no file: the Worker
writes it from its own code (`cloud/src/ownRead.ts`), so it is covered by the Worker's own hash.

**Served.** Each site serves its current record (the signed manifest with its log entry) at
`/.well-known/purser-code-manifest.json`: purser-try's Worker reads the file the deploy put beside its assets
(`cloud/src/app.ts`); kit11, which has no assets of its own, is deployed with a folder holding only that file and a
`_headers` for it, served at the edge before the Worker (`scripts/deploy.ts` `stageServed`). The bundle that was built
and attested is not touched.

## Keys

| Key | What it signs | Where it lives |
|---|---|---|
| Code transparency key (`PURSER_CODE_TRANSPARENCY_KEY` or `_FILE`) | Each manifest: Ed25519 (pure) over the manifest's canonical JSON (RFC 8785), and ML-DSA-65 (FIPS 204, deterministic, context `purser.code-manifest/v1`) over the same bytes | Owner's machine (0600, outside the repo) and the `code-transparency` environment's secret; public halves committed in `docs/transparency/code/purser-code-transparency.pub.json` |
| Purser transparency key (`PURSER_TRANSPARENCY_KEY`, ECDSA P-256) | The Rekor entry for each manifest (Rekor's hashedrekord takes ECDSA; it takes Ed25519 only pre-hashed) | As for Purser's other Rekor entries ([transparency](../transparency/README.md)) |
| Rekor's key | The log's signed entry timestamps and checkpoints | Sigstore; committed in `docs/transparency/rekor.sigstore.dev.pub` |

The code transparency key is **its own key**, made at random **once**: by `npm run go-live:keys` (ops/go-live step 1,
which makes it with the release key), or by `npm run code-transparency -- keygen --out <file>` for a rotation; never
both for the first key (the second run refuses, since the public file is already in the clone);
it is never derived from another key, and `loadCodeKey` refuses it when it is the same PEM as another Purser key's
variable. Its ML-DSA-65 half is derived from its own seed by the hybrid construction of
[post-quantum.md](post-quantum.md) (`src/audit/pq.ts`), under its own HKDF label `purser/code-manifest/ml-dsa-65/v1`,
so it is never a checkpoint key's ML-DSA key even from the same seed. A manifest verifies only when **both** signatures
do. Rotation, storage and compromise: [key-management.md](key-management.md#inventory).

## The log and the witness hand-off

The log is Sigstore's Rekor, through `src/transparency/`: the signed manifest's canonical JSON is the artifact; its
SHA-256 goes into a hashedrekord v0.0.1 entry signed by Purser's transparency key; Rekor's answer (uuid, log index,
signed entry timestamp, inclusion proof, signed checkpoint) is checked offline before it is kept, and becomes the
record the site serves. A client checks it with no network: the entry holds exactly this signed manifest's digest,
under Purser's pinned key; the SET verifies under Rekor's key; the inclusion proof leads to the root of a checkpoint
Rekor signed.

**Witness.** No witness exists on this base. The hand-off is defined: `WitnessPort.cosigned(checkpoint)` receives the
checkpoint the record's proof ends in (`{ origin, treeSize, rootHash, note }`, the note in the
[signed-note format](https://github.com/transparency-dev/formats/blob/main/log/README.md)) and answers `cosigned`,
`not_cosigned` or `unavailable`; with `requireWitness: true` the verifier refuses anything but `cosigned`
(`not_witnessed`). A witness that cosigns Rekor's checkpoints is what stops the log itself from showing one client a
fork; until one is wired in, a client relies on Rekor's own signature.

## The deploy gate

`src/codeTransparency/gate.ts` `codeGateRefusals`, run by `npm run deploy` before any upload. It refuses, naming every
reason at once:

| Refused | How it is known |
|---|---|
| A dirty tree, a commit not on `origin/main` | `git status`, `git merge-base --is-ancestor` (as before) |
| An unsigned commit | GitHub's verification of the commit (`GET /repos/…/commits/{sha}`), else `git verify-commit` |
| Another toolchain | Node against `.nvmrc`; wrangler and esbuild from `worker/` |
| A build that is not reproducible | The two builds' differences in `build-report.json` (none allowed) |
| A manifest that is missing, not signed by the pinned code key (both halves), not in the log, for another commit, target or origin, or that does not list exactly the bundle's files | `verifyRecord`, `bundleAgainstManifest` |

**At home** (the owner's machine): `npm run deploy` builds twice, signs and publishes each manifest itself (it needs
`PURSER_CODE_TRANSPARENCY_KEY[_FILE]` and `PURSER_TRANSPARENCY_KEY[_FILE]` in the environment, never in the repo),
runs the gate, deploys with the manifest, and checks the live site. **In CI** (`.github/workflows/deploy.yml`, by hand
from `main`): the `build` job builds twice with no secret and fails on a difference, attests the bundles and
`build-report.json`, and hands on its provenance digest; the `code-manifest` job (environment `code-transparency`, the
only job with the two keys) verifies the attestations, signs and publishes the manifests; each deploy job verifies the
attestations and runs `npm run deploy -- --prebuilt … --manifests …`, whose gate checks the records.

## Staged until the key exists

On 4 December 2026 the owner has not yet made the code transparency key, the GitHub environment `code-transparency` or
its secrets ([owner steps](#owner-steps) 1 and 2). Until then no manifest can be signed, so code transparency is
**staged**, and only then. The mode is read from the repository, nothing else: **staged** while
`docs/transparency/code/purser-code-transparency.pub.json` is not committed, **enforced** from the commit that adds it
(`codeTransparencyMode`, `src/codeTransparency/gate.ts`). No flag, variable, input or secret chooses it.

| | Staged (no public key committed) | Enforced (public key committed) |
|---|---|---|
| Clean tree, commit on `origin/main` | Required | Required |
| A signed commit (GitHub's merge commits are signed by GitHub) | Required | Required |
| The pinned toolchain, the double build identical file for file | Required | Required |
| The code manifest signed (both halves), in Rekor, listing exactly the bundle | Not asked: none can exist. Every `npm run deploy` prints a loud `CODE TRANSPARENCY IS STAGED` warning, before the gate and after it | Required; a missing or refused manifest refuses the deploy |
| The manifest served at `/.well-known/purser-code-manifest.json` | Not deployed | Deployed beside the code |
| The live code check (after a deploy, `--check-only`) | "no manifest published yet" is a warning, exit 0 | A failure, exit 1 |
| CI's `code-manifest` job | Skipped; the `build` job says why in a warning, and the deploy jobs run without it | Must succeed (it fails without its secrets); both deploy jobs need it |

So committing the public file is the switch, and it only goes one way in practice: from that commit on, a deploy
without a signed, logged manifest is refused, and taking the file out again is a change to `main` that a person reviews.
The tests: `test/code-transparency.test.ts` ("staged (no key committed)…", "enforced (key committed)…") and
`test/deploy-traceable.test.ts` (the workflow's conditions).

## After a deploy

`src/codeTransparency/live.ts`, run by `npm run deploy` once the live health reports the commit (and by
`npm run deploy -- --check-only` and `npm run code-transparency -- check-live` at any time). It fails loudly on any
difference:

- `/.well-known/purser-code-manifest.json` is the record published (canonical JSON, byte for byte) and verifies;
- every file of the bundle that has a URL answers there with exactly its bytes (SHA-384 and size);
- every approval page answers, every script it runs passes the client's own check (`verifyPageAgainstManifest`), and
  each `<script src>` carries the integrity attribute of the bytes listed.

A Worker's own code is never served, so this alone does not see it change. `src/codeTransparency/liveScript.ts` (`npm run
cloud:drift`, with a read-only Cloudflare token) asks Cloudflare which version answers and what its modules are, and holds
them to the same manifest: one version alone at 100%, stamped with the manifest's commit, every module's SHA-384 as
listed, the commit on `main` and not older than the last deployment GitHub has on record. Both run daily
(`.github/workflows/live-watch.yml`; docs/runbook.md, "Is what runs what we shipped?").

What it proves: what the site serves now, to the machine that checks. A server that answers this check one way and a
phone another is what the client's check is for.

## The verifier's contract

`src/codeTransparency/verify.ts`: no Node import (WebCrypto for SHA-256, SHA-384, Ed25519 and ECDSA P-256; Ed25519 in
WebCrypto needs Chrome 137, Firefox 129 or Safari 17 and later; `@noble/post-quantum` for ML-DSA-65, pure JavaScript),
so the same module runs in the PQ Authenticator extension
(branch `pq-native-passkey`), on the TPM key host (`linux-security-node`), in a Worker and in Node. It never fetches:
the caller hands it everything.

```ts
verifyPageAgainstManifest(origin: string, scripts: LoadedScript[], options: VerifyOptions): Promise<Verdict>
assertSafeToSign(verdict: Verdict): asserts verdict is ok   // throws CodeMismatchError: sign nothing
verifyRecord(options): Promise<Verdict>                      // the record alone, no page

LoadedScript  = { src: string | null; sha384?: string /* base64 */; content?: string | Uint8Array }
VerifyOptions = {
  record: unknown;            // the site's /.well-known/purser-code-manifest.json, or one from the log
  trust: CodeTrust;           // pinned: { codeKey: { ed25519, ml_dsa_65 } (base64url raw), logSignerPem, log: { publicKeyPem, origin } }
  page?: string;              // the page's path, e.g. "/approve/P-0001": its scripts must be that page's, all of them
  logView?: unknown[];        // other records the client knows: a valid newer one for this origin refuses this one
  highWater?: number;         // the highest sequence this client accepted for this origin before
  witness?: WitnessPort; requireWitness?: boolean;
}
Verdict = { ok: true, target, origin, sequence, commit, manifest_sha256, log_index, scripts_checked }
        | { ok: false, reason, details: string[], mismatches?: { src, got, expected, why }[] }
```

| `reason` | Refused when |
|---|---|
| `malformed` | The record is not a code log entry of the expected shape |
| `bad_signature` | Either the Ed25519 or the ML-DSA-65 signature does not verify under the pinned code key, or names another key |
| `not_in_log` | The entry is not a hashedrekord of this signed manifest by Purser's pinned key, its SET or inclusion proof or checkpoint does not verify under the pinned log key |
| `not_witnessed` | `requireWitness` and no witness cosigned the checkpoint |
| `wrong_origin` | The manifest is for another origin than the page's |
| `rolled_back` | A valid record in `logView` for the same origin has a higher sequence, or the sequence is below `highWater` |
| `equivocation` | A valid record in `logView` has the same sequence and other contents |
| `script_mismatch` | A loaded script is not listed (an inline script by its text's hash; a `src` script by its path and bytes; any script from another origin), or one of the page's listed scripts did not load, or the page is not listed |

**How the two clients call it.**

1. Pin `CodeTrust` at build time from the committed files (the code key, `docs/transparency/purser-transparency.pub`,
   `docs/transparency/rekor.sigstore.dev.pub`), never from the site.
2. Fetch the record from the page's origin (`/.well-known/purser-code-manifest.json`); for `logView`, the records the
   client saw before and any it can read from a source that is not the site; keep `highWater` per origin.
3. Collect the scripts: every element of `document.scripts` with an executable type (no type, a JavaScript MIME type
   or `module`; a JSON data block is not a script), inline by its `text`, a `src` script by its URL and the bytes the
   page loaded (`manifest.ts` `scriptsOfHtml` is the same rule on HTML), and modules the page imported.
4. `assertSafeToSign(await verifyPageAgainstManifest(origin, scripts, { record, trust, page, logView, highWater }))`
   before `navigator.credentials.get` or the TPM signature; on `CodeMismatchError`, show `verdict.details` and sign
   nothing. On `ok`, raise `highWater` to `verdict.sequence`.

The extension's and the key host's own code is on their branches; this branch exports the verifier and this contract
only.

## What it does not do

- A phone browser **without** the extension still runs what it is served: the check protects the clients that run it.
  The confirmation after each approval, the cancel window and `npm run verify-approval-page` still stand for the rest.
- A Cloudflare account that is taken over can still deploy; what it cannot do is deploy a bundle with a manifest signed
  by the code key unless that key leaked too, and a deploy without one is refused by every checking client (no record,
  or a record that does not list the new scripts). Whoever holds the code key and Cloudflare can publish a manifest for
  bad code, but only in the open: it is in Rekor for anyone to see.
- The approval pages are listed script by script; other pages are covered only through the bundle's files (the Worker's
  modules), which the post-deploy check fetches when they have a URL. The console's per-response nonce and
  configuration tag are not listed (they are not code).
- No witness cosigns Rekor's checkpoints here yet ([above](#the-log-and-the-witness-hand-off)).
- `/ask/button.js`, the Ask Purser button other sites embed, is served by purser-try and pinned through its bundle;
  embedders' snippets carry no integrity attribute, since it would change with every deploy.

## Check it

| What | Command |
|---|---|
| The verifier's refusals: tampered bundle, bad signature, missing log inclusion, rolled back, the deploy gate's refusals | `npx vitest run test/code-transparency.test.ts` |
| The approval pages' scripts, the app's integrity attribute, purser-try serving the manifest | `npx vitest run test/code-transparency-pages.test.ts` |
| A published record offline, and a bundle against it | `npm run code-transparency -- verify <record.json> --bundle <dir>` |
| Two builds compared (writes `build-report.json`; needs a clean tree on `main`) | `npm run deploy -- --build-only <dir>` |
| The live sites against the manifests they serve | `npm run code-transparency -- check-live` |

## Owner steps

1. Make the key and commit its public halves (this ends the [staged mode](#staged-until-the-key-exists): do steps 1 and 2 together, before the next deploy): `npm run go-live:keys -- --out-dir ~/purser-keys` ([ops/go-live step 1](../../ops/go-live/README.md#1-the-release-key-and-the-code-transparency-key); it makes this key and the release key in one run; do not also run `code-transparency -- keygen`, which is for rotation), then commit `docs/transparency/code/purser-code-transparency.pub.json` on a branch and merge it.
2. Create the GitHub environment `code-transparency` (protection rules: `main` only, a required reviewer) with the secrets `PURSER_CODE_TRANSPARENCY_KEY` (the PEM) and `PURSER_TRANSPARENCY_KEY` (the existing Rekor key's PEM).
3. Sign commits on `main` (or merge through GitHub, whose merge commits GitHub signs): the gate refuses an unsigned one.
4. Run one deploy (Actions, deploy, or `npm run deploy` at home with both keys in the environment). Check that kit11
   serves `/.well-known/purser-code-manifest.json` (the first deploy of kit11 with `--assets`), then
   `npm run code-transparency -- check-live`.
5. Pin the code key's public halves in the PQ Authenticator extension and on the TPM key host, and give them a source
   of newer records for `logView`.
