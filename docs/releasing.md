# Releasing: versions, signed tags, attested artefacts, upgrades

How a Purser release is numbered, made, signed and verified, and how to upgrade from one to the next. Written on
19 November 2026. The maintainer makes releases ([GOVERNANCE.md](../GOVERNANCE.md)); the workflow that builds and
attests them is [release.yml](../.github/workflows/release.yml).

## Version numbers: Semantic Versioning from v1.2.0

From `v1.2.0` on, every release is numbered with [Semantic Versioning 2.0.0](https://semver.org/) and tagged
`vMAJOR.MINOR.PATCH`:

- **MAJOR** when a published interface changes in a way that breaks a user: the agent API or an MCP tool's name,
  arguments or answer; the ledger or Cloud database in a way the automatic migration cannot carry; a CLI command's
  arguments; the approval-terms schema (`kit11.approval-terms/vN`) or the proof bundle's format.
- **MINOR** for new functionality that keeps those interfaces working.
- **PATCH** for fixes only, security fixes included.

**In practice (2 December 2026):** a release of fixes and documentation is a PATCH (`v1.6.1`); new functionality waits
for the next MINOR (`v1.7.0`), so the number says what changed.

The two tags before it, `v1.0-submission` (8 November 2026) and `v1.1-submission` (15 November 2026), are milestone tags
of the hackathon submission, not SemVer; they stay as submitted and are never moved or re-released. `package.json` and
`server.json` (the MCP Registry entry) carry the same version as the tag; release.yml refuses to release a tag that is
not `v` followed by `package.json`'s version, or when `server.json` says another.

Two checks hold the published interfaces to that rule (30 November 2026). CI's `static` job compares
`openapi/purser.yaml` with the latest release tag's copy using `oasdiff breaking` (oasdiff 1.41.0, pinned by version
and SHA-256): a breaking change fails it unless `package.json`'s major version is past the tag's, or it is a line of
[`openapi/accepted-breaking.txt`](../openapi/accepted-breaking.txt): a payment check made stricter, or words of the specification that change while no caller stops working, each with its reason. And
`test/mcp-tools-snapshot.test.ts` holds every MCP tool's input and output schema to `fixtures/mcp-tools/schemas.json`
within a major version: any change to them, a tool added or removed included, fails until the major version moves;
only then is the snapshot written again (`UPDATE_MCP_SNAPSHOT=1 npx vitest run test/mcp-tools-snapshot.test.ts`).

## Making a release

1. **Pick the number** from the changes since the last tag (`npm run changelog` lists the merged pull requests).
2. **Write the release notes** in `docs/releases/vX.Y.Z.md`: what changed for a user, what is simulated or not run, any
   upgrade step, and every vulnerability fixed with its advisory or CVE and the reporter's credit
   ([SECURITY.md](../SECURITY.md)).
3. **Set the version** in `package.json` with `npm version X.Y.Z --no-git-tag-version` (it writes `package-lock.json`'s
   too), in `server.json`, `SERVER_VERSION` in `cloud/src/claude/mcp.ts` and `CITATION.cff` (`version`, and
   `date-released` set to the day you will tag) — `test/final-review.test.ts` fails until they all agree — and in the
   clients, `sdk/typescript/package.json` and `__version__` in `sdk/python/purser_client/__init__.py`, when they are
   published with it; regenerate the changelog, and merge that as a pull request with CI green. CI's test suite runs every fuzz property at a low run count (`test/fuzz.test.ts`) and the
   property-based tests (`test/property-*.test.ts`) on every pull request.
4. **Before merging it, run the full fuzzing set** on that pull request's branch, as the dynamic analysis of the release:
   `npm run fuzz` (fast-check, every property at its full run count, no network). Commit the report it writes
   ([docs/evidence/fuzzing.md](evidence/fuzzing.md)) in that pull request, so the tagged commit carries it. A property that fails stops the
   release until it is fixed, or listed as an open finding with its reason in the release notes.
5. **Tag the merge commit with a signed tag** and push it:

   ```sh
   git switch main && git pull --ff-only
   git tag -s v1.2.0 -m "v1.2.0"         # signed with the maintainer's GPG or SSH signing key
   git tag -v v1.2.0                      # check the signature locally before pushing
   git push origin v1.2.0
   ```

   The maintainer's public signing key is the one on their GitHub account (`https://github.com/agamemnon-coder.gpg`,
   or for an SSH signing key the account's *signing keys*), so GitHub shows the tag as *Verified*.

   A release tagged without the maintainer's key (`v1.6.1`) gets an annotated tag instead, `git tag -a vX.Y.Z -m
   "vX.Y.Z"`, and its notes say the tag is not signed; the release workflow attests its files the same way either way.

   Create a release by pushing a tag (git tag vX.Y.Z && git push origin vX.Y.Z); do not publish it in the GitHub web UI first: with immutable releases on, the workflow can then no longer attach the signed files (this happened to v1.3.0).
6. **The release workflow runs on the pushed tag** ([release.yml](../.github/workflows/release.yml)). Its first job,
   `gate` (since 30 November 2026), refuses the tag unless its commit is on `origin/main` (`git merge-base
   --is-ancestor`) and every required check that runs on main (test, judge, firefox, webkit, security, secrets, formal,
   formal-dafny, reuse; `scripts/release-gate.ts`) passed on that very commit, read from GitHub's check runs with a
   read-only token (`checks: read`). A tag pushed while main's CI still runs waits there up to 40 minutes; so push the
   tag once the merge commit's CI is green, or run the release again by hand when it is, started on the tag itself
   (`gh workflow run release.yml --ref vX.Y.Z -f tag=vX.Y.Z`; the gate refuses a run by hand started on a branch,
   whose SLSA provenance would name the branch, as v1.6.1's and v1.7.0's do). Every job of ours in release.yml, publish.yml (but `pypi`, below) and mcp-publish.yml blocks outbound
   traffic to anything but the hosts it lists (Harden-Runner `egress-policy: block`). Then the job `build`, which may only
   read, makes the source tarball (`git archive` of the tag) and the runtime bill of materials (CycloneDX) and scans the
   tarball for secrets; the job `release`, which holds the signing rights and installs no development package, checks
   both against the tag, writes `SHA256SUMS`, attests them
   through GitHub's artifact attestations (SLSA build provenance and an SBOM attestation, signed with Sigstore through
   the workflow's own OIDC identity) and publishes all of it, with the attestation bundles, on the tag's GitHub
   release. Its next job, `slsa-provenance`, then runs the SLSA project's generic generator
   (`slsa-github-generator`, referenced by its release tag `@v2.1.0` as its README requires; every other action is
   pinned by SHA), which adds SLSA Build Level 3 provenance for the tarball and the bill of materials to the same
   release as `x402-business-agents-<tag>.slsa3.intoto.jsonl`. That job was added after `v1.2.0`: the first release
   with it is the next one. The workflow never creates, moves or deletes a tag.
7. **Paste the release notes** into the GitHub release, and check one download as below.

## What the source tarball contains

The tarball is `git archive` of the tag, so it holds the tracked files minus those marked `export-ignore` in
[`.gitattributes`](../.gitattributes). Since 19 November that leaves out the screenshots, screen recordings and films
under `docs/` that neither the build nor the tests read: they made the tarball 238 MB, almost all of it media. They stay
in git and on GitHub, where the docs show them.

What is kept was found by running the whole test suite on an extracted archive (19 November, 685 test files), then
the files that failed again until none failed for a missing file: the README's images (a test lists
`docs/assets/readme/`), `docs/assets/media/` and `docs/assets/screens/` with the READMEs that describe them, the images
the site's pages embed (`docs/assets/try-walk/`, the built-with logo, the social preview), the submission form's
screenshots, and every image a document links to (the relative-link test checks each one exists). Nothing outside
`docs/` is left out: `src/` keeps its film stills and logos. Three test files cannot pass on any tarball, with or without
this change: two run `git ls-files` (there is no `.git`), and one (`test/cloud-engine-bundle.test.ts`) failed the same
way on the checkout it was compared with.

Measured on a test commit (the commit before this change plus the new `.gitattributes`), 19 November 2026:

| `git archive` of | `git archive HEAD \| wc -c` (tar) | `--format=tar.gz` (as the release ships it) |
|---|---|---|
| `3a5aebdbf` (before) | 282,798,080 bytes | 238,626,713 bytes (238.6 MB) |
| the test commit (after) | 79,421,440 bytes | 45,156,097 bytes (45.2 MB) |

A new image that a test or the code reads, outside the kept folders, needs its own `-export-ignore` line in
`.gitattributes`; otherwise the test fails on the tarball (never in CI, which runs on a checkout).

## Packages

Purser itself is not published to a package registry: it is run from a checkout or this tarball
([install.md](install.md)). The MCP Registry lists it (`server.json`), published by its own workflow
(`mcp-publish.yml`, with the MCP publisher's GitHub OIDC login), which release.yml calls once it has published the
release (a release published with `GITHUB_TOKEN` starts no other workflow, so its `release: published` trigger alone
never fired: the registry stayed at v1.3.0 until this call was added).

Three client packages and Purser Security's two open libraries are made to be published, by
[publish.yml](../.github/workflows/publish.yml):

| Package | Registry | From | Import |
|---|---|---|---|
| `purser-client` | npm | `sdk/typescript` (ESM with type declarations, built with `tsc`) | `import { Purser } from "purser-client"` |
| `n8n-nodes-purser` | npm | `integrations/n8n` (the n8n community node, built with `tsc`) | n8n: Settings, Community Nodes |
| `purser-client` | PyPI | `sdk/python` (standard library only) | `from purser_client import Purser` |
| `purser-pq-webauthn` | npm | `packages/pq-webauthn` (ESM with type declarations; one dependency, `@noble/post-quantum`, pinned) | `import { verifyAssertion } from "purser-pq-webauthn"` |
| `purser-pq-scan` | npm | `packages/pq-scan` (ESM with type declarations and the bin `purser-pq-scan`; no dependencies) | `npx purser-pq-scan .` or `import { analyse } from "purser-pq-scan"` |

**On npm since 1 December 2026:** `purser-client` 1.6.0 and `n8n-nodes-purser` 0.2.0, published by the owner by hand to
reserve the names (step 3 below), so these two versions carry no provenance; later versions come from publish.yml, with
provenance. **PyPI's `purser-client` is not published yet:** its first publish comes with the next release. What is
tested: `test/sdk-packages.test.ts` packs the npm client and imports it from the tarball with plain `node`, and builds
the Python wheel and imports it from a fresh virtual environment; `test/n8n-node.test.ts` runs `npm run check-pack` for the n8n node. The npm name `purser` is an
unrelated project, and so is `purser` on PyPI, which installs its own top-level `purser` package: hence the
distribution name `purser-client` on both and the import name `purser_client` in Python. The two clients carry one
version, the release's (`sdk/typescript/package.json` and `__version__` in `sdk/python/purser_client/__init__.py`); the
n8n node has its own, and so does each of the two libraries (its `package.json` and its `CHANGELOG.md`).

**The two libraries are not on npm yet** (4 December 2026; both names answered 404 that day). They were developed as
`@purser/pq-webauthn` and `@purser/pq-scan`; the `@purser` scope on npm is not the owner's and plain `pq-webauthn` is
taken, hence the unscoped `purser-` names. What is tested: `npm run check-pack` in each (`packages/check-pack.mjs`,
run by each package's tests and by publish.yml) packs it, checks the tarball (only `dist/`, README, CHANGELOG, LICENSE
and package.json; types, `sideEffects: false`, engines, exact pins, no install script, nothing that looks like a
secret, a size budget) and runs the README's example from the tarball in an empty folder outside the checkout, and
`purser-pq-scan`'s bin through the link npm makes for it.

### How publish.yml works

- **Run by hand** (Actions, publish, Run workflow) or **called** by another workflow (`workflow_call`; release.yml
  does not call it yet). Input `dry_run` defaults to `true`: the build job builds the three packages, checks them
  (each installed in an empty place and imported; `npm publish --dry-run`) and keeps them as the run's `packages`
  artifact. Nothing is published.
- With `dry_run` false it publishes only from the tag `vX.Y.Z` of the clients' version, in a run started on that tag
  (`--ref vX.Y.Z`; a run on a branch that names a tag in `ref` is refused since 24 December 2026), whose commit is on
  main with every required check passed (job `gate`, `scripts/release-gate.ts` as in release.yml). Then two jobs publish the build job's files as they are: `npm` (environment `npm`) runs `npm publish
  --provenance` for each tarball, and `pypi` (environment `pypi`) runs `pypa/gh-action-pypi-publish`. A version already
  on a registry is skipped, never replaced.
- Then `installed` (26 December) takes each package from its registry as anyone would: the exact version, byte for byte the
  file the build job made, with provenance (`npm audit signatures`, PyPI's attestation), installed in an empty folder and
  loaded; a version that does not show up within ten minutes is red (`scripts/registry-check.ts`).
- No registry token exists: both registries trust this repository's GitHub OIDC token (trusted publishing), and npm
  signs provenance with it. Every action is pinned by commit SHA and each job starts with Harden-Runner: `build` and
  `npm` block every host they do not list; `pypi` still audits, because `pypa/gh-action-pypi-publish` pulls a container
  image at run time whose hosts no audit log has shown yet. After its first real publish, take the hosts from that
  job's Harden-Runner insights (the link in its log), list them in `allowed-endpoints` and switch it to `block`.
- The Python client supports CPython 3.10 to 3.14 (`requires-python = ">=3.10"`), tested on each by
  [python-sdk.yml](../.github/workflows/python-sdk.yml).
- **PyPI from a called workflow:** PyPI's documentation (Trusted Publishers, Troubleshooting, read 30 November 2026)
  says a reusable workflow cannot currently be the workflow of a trusted publisher. When publish.yml is called from
  release.yml, its `pypi` job says so and publishes nothing; run publish.yml by hand for PyPI. npm checks the
  *calling* workflow's file name in that case, so its trusted publisher needs `release.yml` too (below).

### The owner's one-time setup

Do these once, in this order, signed in as the maintainer with two-factor authentication on:

1. **GitHub environments.** Settings, Environments: create `npm` and `pypi`. For each, add yourself as a required
   reviewer and limit deployment to tags matching `v*` (Deployment branches and tags, Selected, tag rule `v*`). No
   secrets go in them.
2. **Run publish.yml once with `dry_run` on** (the default) and download its `packages` artifact: the first versions,
   built and checked by the workflow.
3. **npm: reserve the two names** (done on 1 December 2026). npm has no pending publishers: a trusted publisher can only be added to a package
   that exists (the "chicken-and-egg" question on GitHub's community forum, July 2026). Publish the first version of
   each by hand from the artifact, from your own computer: `npm publish purser-client-<version>.tgz --access public`
   and `npm publish n8n-nodes-purser-<version>.tgz --access public` (npm asks for your second factor). Check first that
   both names are still free (`npm view purser-client`, `npm view n8n-nodes-purser`: a 404 means free).
4. **npm: trusted publishers.** On npmjs.com, for each of the two packages, Settings, Trusted publisher, GitHub
   Actions: organization or user `agamemnon-coder`, repository `x402-business-agents`, workflow filename
   `publish.yml`, environment `npm`; allow **npm publish** (configurations made after 3 September 2026 allow only
   `npm stage publish` unless you tick it). Add a second one with workflow filename `release.yml`, environment `npm`,
   once release.yml calls publish.yml. Then, under Publishing access, choose "Require two-factor authentication and
   disallow tokens", so only the workflow (and you, with your second factor) can publish.
5. **PyPI: a pending trusted publisher.** On pypi.org, Your account, Publishing, Add a new pending publisher, GitHub:
   PyPI project name `purser-client`, owner `agamemnon-coder`, repository `x402-business-agents`, workflow name
   `publish.yml`, environment name `pypi`. A pending publisher does not hold the name: only the first upload does, and
   that is what creates the project, so run the first publish straight after this step. Check the name is free first (`https://pypi.org/project/purser-client/`
   answers 404).
6. **Publish:** push the release tag as before, then Actions, publish, Run workflow on that tag with `dry_run` off, and
   approve the `npm` and `pypi` jobs when GitHub asks.

### Purser Security's two libraries: purser-pq-webauthn and purser-pq-scan

Once, signed in on npmjs.com as `purseragent` with two-factor authentication on, after steps 1 and 2 above (the `npm`
environment exists, and a dry run of publish.yml has built and checked both tarballs):

1. **Check both names are still free.** Each answers `npm error 404` while it is:

   ```sh
   npm view purser-pq-webauthn
   npm view purser-pq-scan
   ```

2. **Publish 0.1.0 of each by hand, from the dry run's tarballs.** On your own computer, with npm 10.9 or later
   (`npm --version`; publish.yml uses npm 11):

   ```sh
   gh workflow run publish.yml -R agamemnon-coder/x402-business-agents --ref main -f dry_run=true     # once this branch is merged
   gh run list -R agamemnon-coder/x402-business-agents -w publish.yml -L 1                           # its run id, once it is green
   gh run download <run-id> -R agamemnon-coder/x402-business-agents -n packages -D purser-packages   # the dry run's artifact
   cd purser-packages/npm
   tar -tzf purser-pq-webauthn-0.1.0.tgz && tar -tzf purser-pq-scan-0.1.0.tgz                      # look before you publish
   npm login                                                                                         # as purseragent
   npm whoami                                                                                        # must print purseragent
   npm publish purser-pq-webauthn-0.1.0.tgz --access public --provenance=false
   npm publish purser-pq-scan-0.1.0.tgz --access public --provenance=false
   ```

   npm asks for your second factor at each publish. `--provenance=false` is needed for this hand publish only: the
   packages' `publishConfig` asks for provenance, which npm can generate only inside a CI run such as publish.yml's
   (npm 10.9 and later let the command-line flag override `publishConfig`). So 0.1.0 of each carries no provenance;
   every later version comes from publish.yml, with it. Check each page: `https://www.npmjs.com/package/purser-pq-webauthn`
   and `https://www.npmjs.com/package/purser-pq-scan`.

   Then put `npm install purser-pq-webauthn` and `npm install --save-dev purser-pq-scan` back in the two READMEs, and take
   the two names off the list in `test/sdk-packages.test.ts`: until then that test refuses a page that tells people to
   install a name we do not hold.

3. **Add the trusted publisher**, on npmjs.com, for each of the two packages: the package, Settings, Trusted
   publisher, GitHub Actions: organization or user `agamemnon-coder`, repository `x402-business-agents`, workflow
   filename `publish.yml`, environment `npm`; allow **npm publish**. (Add a second one with `release.yml` once
   release.yml calls publish.yml, as for the other two packages.)

4. **Lock publishing to the workflow and your second factor**: for each package, Settings, Publishing access,
   **Require two-factor authentication and disallow tokens**, then Update package settings.

5. **Later versions:** raise the version in the package's `package.json` (and `TOOL.version` in
   `packages/pq-scan/src/cbom.ts` for the scanner), add its section to the package's `CHANGELOG.md`, merge, push the
   release tag, and run publish.yml on that tag with `dry_run` off. publish.yml publishes every npm tarball whose
   version is not on npm yet and skips the rest, so a release that leaves a library's version unchanged leaves it
   alone.

To have each release publish them: add a job to release.yml that calls `./.github/workflows/publish.yml` with
`dry_run: false` and `ref: <the tag>`, with `id-token: write` and `contents: read` granted to the calling job (npm
needs the permission on both the caller and the called workflow), and add the `release.yml` trusted publisher on npm
(step 4). PyPI still needs the run by hand until PyPI accepts reusable workflows.

OpenSSF Scorecard's Packaging check recognises a fixed list of publishing steps, among them `npm publish` after
`actions/setup-node` with the npm registry and the PyPI publish action, and needs a successful run of that workflow
(read in Scorecard's `checks/fileparser/github_workflow.go` on 19 November 2026). publish.yml has both steps; until a
run of it has published, the check stays as it was.

## Verifying a release

Two independent signatures, each with a documented way to check it:

- **The artefacts** (tarball, bill of materials, `SHA256SUMS`) are signed with Sigstore by the release workflow. The
  signing key is short-lived and bound in its certificate to this repository's `release.yml` and the tag's commit; it
  is never stored on GitHub's release pages, where the files are downloaded from. Check with the GitHub CLI, pinning
  the signer to `release.yml`, the build to the tag and the runner to a GitHub-hosted one:

  ```sh
  gh attestation verify x402-business-agents-<tag>.tar.gz -R agamemnon-coder/x402-business-agents \
    --signer-workflow agamemnon-coder/x402-business-agents/.github/workflows/release.yml \
    --source-ref refs/tags/<tag> --deny-self-hosted-runners
  sha256sum -c SHA256SUMS
  ```

  (A release built again by hand with `workflow_dispatch` ran on the ref it was started from: the tag since 3 December;
  `refs/heads/main` for v1.6.1 and v1.7.0, [release-verification.md](security/release-verification.md#a-release-built-by-hand).) From the release after `v1.2.0` on, the SLSA Build Level 3 provenance too:
  `slsa-verifier verify-artifact x402-business-agents-<tag>.tar.gz --provenance-path
  x402-business-agents-<tag>.slsa3.intoto.jsonl --source-uri github.com/agamemnon-coder/x402-business-agents
  --source-tag <tag>`. Every step, offline bundles included: [security/README.md](security/README.md#verify-a-release).
- **The release as published** (immutable releases): GitHub signs a release attestation over the tag and the files
  when the release is published, so neither can change afterwards unnoticed. `gh release verify <tag> -R
  agamemnon-coder/x402-business-agents` checks it, and `gh release verify-asset <tag> <file> -R
  agamemnon-coder/x402-business-agents` checks that a downloaded file is one of the release's files (with a GitHub CLI
  that has the commands, as 2.89.0 does; a release published before immutable releases were on has no release
  attestation).
- **`SHA256SUMS`, post-quantum** (from 4 December 2026, once the maintainer's key is set; no release has it yet):
  `SHA256SUMS.slh-dsa.sig`, an SLH-DSA-SHA2-192s (FIPS 205) signature by the maintainer's key, made by release.yml's
  `release` job with the secret `PQ_RELEASE_SIGNING_KEY` (environment `release`); without the secret the release is
  made without it. Check with `npm run pq-release-verify -- SHA256SUMS SHA256SUMS.slh-dsa.sig --key
  docs/security/pq-release-key.pub`. The one-time key setup (key pair on the maintainer's own computer, the secret in
  the `release` environment, the public key committed before the tag):
  [post-quantum.md](security/post-quantum.md#release-signature-slh-dsa).
- **The tag**: `v1.4.0` is the first signed tag, an annotated tag signed with the maintainer's SSH key. Check it with
  `git fetch --tags && git tag -v v1.4.0` and an allowed-signers file holding the maintainer's public SSH key
  (`git config gpg.ssh.allowedSignersFile <file>`; the key is the signing key on the maintainer's GitHub account). The
  private key stays on the maintainer's machine. The earlier release tags, `v1.2.0` to `v1.3.2`, are lightweight tags
  (a name for a commit, no tag object), so they carry no signature. Signed with the maintainer's SSH key: `v1.4.0`,
  `v1.6.0` and `v1.7.0` (2 December 2026, signed on the maintainer's own machine). Annotated tags without a signature: `v1.5.0` to `v1.5.4`, and `v1.6.1` (2 December 2026), which was tagged
  without the maintainer's key (`git tag -a`); its release notes say so. For every unsigned tag, the Sigstore
  attestation and the SLSA provenance above are what bind the release to its commit; `git tag -v` has nothing to check.

## Supported versions and upgrading

Only `main` and the latest release get fixes ([SECURITY.md](../SECURITY.md)). The upgrade path from any earlier
version is to the latest release:

1. Stop the runner and copy the ledger file (`KIT11_DB`) and the keys directory (`KIT11_KEYS_DIR`) somewhere safe.
2. Check out the new tag and install from its lockfile: `git fetch --tags && git checkout vX.Y.Z && npm ci`.
3. Start as before. The ledger's schema migrates in place when it is opened (`src/db/migrate.ts`): each step checks the
   table's shape first, refuses to migrate a table it does not recognise, and checks the foreign keys afterwards.
4. Purser Cloud's database migrates with its numbered migrations (`cloud/migrations/`):
   `npx wrangler d1 migrations apply purser-cloud --remote -c cloud/wrangler.jsonc` ([cloud.md](cloud.md)).
5. Read the release notes for any step they name. A MAJOR release lists every interface that changed and what to do
   for each.

### Deprecating an interface

What holds today (3 December 2026), and what does not yet:

- A published interface (the agent API in `openapi/purser.yaml`, an MCP tool's schema, a CLI command's arguments, the
  approval-terms schema, the proof bundle's format) is removed or narrowed only in a MAJOR release. Two checks enforce
  it for the API and the MCP tools ([version numbers](#version-numbers-semantic-versioning-from-v120)); the others are
  held to it in review.
- A new version of a signed format sits beside the old one rather than replacing it: `v1.7.0` added approval terms v2,
  and v1 terms and receipts still verify unchanged ([v1.7.0.md](releases/v1.7.0.md)).
- **Not yet promised:** a minimum time, or a number of MINOR releases, between marking an interface deprecated and
  removing it, and a machine-readable signal for it (an HTTP `Deprecation` or `Sunset` header, a `deprecated: true` in
  the OpenAPI document or an MCP tool's description). Until the maintainer sets one, a removal is announced in the
  release notes of the MAJOR release that makes it.

## Nightly runs and the browser checks

[nightly-evidence.yml](../.github/workflows/nightly-evidence.yml) runs every night: the money chaos suite, the fuzz
properties and the API red team with a new seed each night (each suite keeps its seed beside its reports), and, since
30 November 2026, `browser-extended`, the browser checks in `test/browser/` that no pull request runs, one job per
check. When any of it fails, its `report` job opens an issue labelled `nightly-failure` (or adds a comment to the one
still open) naming each failed suite, its seed, the commands that replay it and the run's link
(`scripts/nightly-issue.ts`); it is the only job there with a write permission, `issues: write`.

Since 26 December its job `figures` collects two things by itself: how many tests are flaky, over the runs of CI whose
reports GitHub still holds (3 days; `scripts/test-trend.ts`), and how the security findings stand (`npm run
security-metrics`, from the full history). Both are kept as the artifact `nightly-figures`; a test that is flaky since last
night, or a security figure that rose, turns the job red and is named in the same issue (`scripts/nightly-figures.ts`).

The browser checks, by where they run (30 November 2026; 36 in all):

- **On every pull request** (ci.yml: judge, try-walk, webkit, firefox): pages, trace, trysign, trysign-webkit,
  approve-design, console, awx-proof, awx-live, try-passkey, try-nav, try-rail, judge-try, connector, partner-live,
  try, proof, and since 25 December 2026 trusted-types.
- **Nightly** (`browser-extended`), each passing locally on 30 November: agent-cards, ask, awx-act, headers,
  partner-rails, partner-strips, proof-chain, proof-wall, readme-demo, stage, test-controller.
- **Not run in CI, and why:**
  - `approve` and `dryrun` are tools for the owner's own machine, not checks CI can run: `approve` reads a rehearsal
    ledger outside the repository (`../rewardssystem/...`, or `KIT11_CHECK_LEDGER`), and `dryrun` refuses to start
    without a throwaway world's `KIT11_DB` and `KIT11_KEYS_DIR`.
  - `negotiate`: had gone stale on the proof file (it now also carries the agreement, the agents' keys and the offers'
    hashes; fixed to check the fields it names). What still fails locally is "a thinking row right after the click"
    under 1 s: 2.1 s on a loaded 4-core machine. Add it to the nightly list once it passes on a runner.
  - `present`: a selector had gone stale (two primary buttons on the work screen; fixed to the visible one). The
    invoice step's scroll at 1920×1080 (1,135 px) is fixed (30 Nov: tighter sample rows in recording mode), and a
    second stale selector (the paid step's heading, which recording mode words as its own) is fixed too; the check now
    reaches the end and finds two more steps that scroll at 1080p: paid (1,494 px) and refused (1,140 px). Open.
  - `try-meter`: passes locally on 30 November. "Show the code" no longer squeezes at 360 px; the heading the check
    found "outside its box" was the one kept for screen readers under the caption (clipped to 1 px), which the check
    now leaves out as text that is not drawn.
  - `try-review`: expects "Due 30 Nov 2026" on the sample and a main column over 900 px at 1440 px; the page shows
    neither now. The page's owner decides which is right.
  - `pwa`: passes locally on 30 November. Its three 404s were the phone pages' font, asked for beside the page
    (`/approve/inter.woff2`, `/inter.woff2`) by the inlined stylesheet; it now names `/assets/inter.woff2`.
  - `redesign` (waits for `main figure.hf`) and `root` (waits for a Dashboard tab in `#dtabs`): the pages no longer
    have them; the checks need rewriting against the pages as they are.
