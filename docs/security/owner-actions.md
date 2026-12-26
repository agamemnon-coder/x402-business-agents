# What the owner sets up by hand (security, 19 November)

The keys, machines and domain that turn Purser Security's layers on (the release and code transparency keys, the
notaries N1 to N3, the genesis pin, the appliance, the domain), in order with a check for each:
[ops/go-live/README.md](../../ops/go-live/README.md); `npm run go-live:status` says which are on.

Steps only the owner can take, in the Airwallex web app and in Cloudflare. No key or secret goes into a file, a chat
or a commit; each is typed into the place named below. What the code does with them:
[2026-11-19-hardening.md](2026-11-19-hardening.md).

## Scoped Airwallex keys, one per role

Purser can use a separate Airwallex API key for each of its roles (`src/airwallex/keyScopes.ts`). Each is read from
its own variable, with the same `AIRWALLEX_CLIENT_ID`, and falls back to `AIRWALLEX_API_KEY` while it is unset, so
nothing changes until a key is set. With a role key set, Purser refuses, before sending anything, any call outside that
role's scopes, and a runner whose code would make such a call refuses to start.

In the Airwallex web app, where API keys are managed, create one scoped key per row (scope labels as the web app
shows them; Read lets a key call a resource's GET endpoints, Write its GET and POST endpoints, per
[Airwallex's scope reference](https://www.airwallex.com/docs/developer-tools/api/api-key-scopes.md)):

| Variable | Role | Write | Read | Used by |
|---|---|---|---|---|
| `AIRWALLEX_API_KEY_READ` | reads only | none | Balances, Deposits, Global Accounts, Transfers, Beneficiaries, Conversion, Financial Transactions, Bills, Vendors, Authorizations and Transactions, Cards | reconciliation (`src/finance/sources.ts`), the check after each payout, `npm run reconcile`, `npm run verify`, `npm run health` |
| `AIRWALLEX_API_KEY_PAYOUT` | the payout executors | Transfers, Beneficiaries, Conversion, Simulations (sandbox only) | Balances | the payout rail (`src/airwallex/adapter.ts` via `airwallexFromEnv`), the one Airwallex batch transfer, the sandbox's card-charge simulation |
| `AIRWALLEX_API_KEY_ISSUING` | the agents' cards | Cards, Cardholders | Authorizations and Transactions, Transaction Disputes | the card rail (`issuingFromEnv`): issue, limits, freeze, the card transactions |
| `AIRWALLEX_API_KEY_SPEND` | bills and vendors | Bills, Vendors, Upload Files | none | reserved: the bills sync (`AIRWALLEX_BILLS=on`) still uses the general key until it is wired to this role |

Then, on the runner host (never in git), each key into the environment the runner reads, beside the existing
`AIRWALLEX_CLIENT_ID`:

```bash
AIRWALLEX_API_KEY_READ=…      # typed into the host's secret store, not on a command line
AIRWALLEX_API_KEY_PAYOUT=…
AIRWALLEX_API_KEY_ISSUING=…
```

Notes:

- **What still uses `AIRWALLEX_API_KEY`.** Calls made without a role keep the general key: setup (global accounts,
  webhooks, beneficiaries created from the CLIs), the payee name check, the platform's connected accounts, payment
  acceptance, the demo and sweep CLIs. Once every role key is set, the general key can be a restricted key that holds
  only what those still need, or be unset on a runner that runs none of them.
- **Simulations is a payout scope.** In the sandbox the card-charge simulation runs on the payout key, not the issuing
  key; in production there is no simulation and Simulations is not granted.
- **A company's own OAuth connection** (`AIRWALLEX_OAUTH=on`) is not an API key: these roles do not apply to it.
- **Check after setting them:** start the runner; it stops at once with `a scoped Airwallex key would be used outside its
  scopes` if a key's role does not cover a call Purser makes with it. Then `npm run health` reads the balances with the
  read key.
- **What scoping does not change:** anyone with the Airwallex web app, or a key with Issuing write, can still change a
  card's limit at Airwallex directly (see the hardening note, section 2). Keep web-app access to people who need it,
  and add Airwallex's IP allowlist for each key in production.

## Cloudflare Turnstile on the /try start

The steps are in [cloud.md](../cloud.md#cloudflare-turnstile-before-a-start-19-nov-off-by-default): add the widget in
the Cloudflare dashboard, `worker/node_modules/.bin/wrangler secret put TURNSTILE_SECRET -c cloud/wrangler.try.jsonc`,
then the switch `turnstile` on. Not before the /try page renders the widget: until then the switch refuses every start
from the page.

---

# What only the owner can click

Settings that no workflow or commit can change: they are in the repository's settings on GitHub or on
bestpractices.dev, and need an owner with admin rights. Written on 19 November 2026 (in Dutch; translated and brought up
to date on 30 November 2026). The buttons are named as GitHub shows them. See also
[repo-settings.md](../repo-settings.md) (About, social preview, releases).

| Step | Status (30 November 2026) |
|---|---|
| 1. Dependabot security updates and private vulnerability reporting | **Partly done.** Private vulnerability reporting is on (GitHub's API answers `enabled: true`). Dependabot alerts and security updates: **open**, to check (this session could not read that setting) |
| 2. The OpenSSF Best Practices badge | **Done**: silver, project 16923, 19 November 2026 ([openssf-silver.md](openssf-silver.md)) |
| 3. A ruleset on `main` | **Done** on 19 November 2026 (ruleset id 27665711). Open: a required review once there is a second maintainer |

## 1. Dependabot security updates and private vulnerability reporting

Touches no CI job and no site: it only turns on alerts and pull requests.

1. Go to the repository → **Settings** → in the left column under *Security*: **Code security** (on some accounts still
   called *Code security and analysis*).
2. **Dependabot alerts**: click **Enable**.
3. **Dependabot security updates**: click **Enable**. Dependabot then opens a pull request by itself as soon as a
   dependency has a known vulnerability with a fix, apart from the weekly updates in
   [`.github/dependabot.yml`](../../.github/dependabot.yml).
4. **Grouped security updates** (if that line is there): **Enable**, for one pull request per ecosystem instead of one
   per package.
5. **Private vulnerability reporting**: click **Enable**. **Done**: it is on. [SECURITY.md](../../SECURITY.md) asks
   reporters for *Security → Advisories → Report a vulnerability*; that button exists only while this is on.
6. Check: the **Security** tab shows *Dependabot alerts* and *Private vulnerability reporting: enabled*.

## 2. The OpenSSF Best Practices badge (done, 19 November)

**Done**: the project has the silver badge (project 16923, passing earlier the same day), from its own answers on
bestpractices.dev; the README shows it. The answers and evidence for silver are in [openssf-silver.md](openssf-silver.md),
for gold in [openssf-gold.md](openssf-gold.md). How it was requested, kept for the record:

1. Go to <https://www.bestpractices.dev>, click **Get Your Badge Now!** and log in with GitHub (**Log in with GitHub**).
2. Choose **Add new project**, enter the URL `https://github.com/agamemnon-coder/x402-business-agents` and click
   **Submit GitHub Repository**. The site fills part of it in by itself.
3. Go through the *Passing* form. For each criterion choose **Met**, **Unmet** or **N/A** and paste a URL as evidence
   (paths in this repository; on the site paste the full GitHub URL,
   `https://github.com/agamemnon-coder/x402-business-agents/blob/main/<path>`).
4. **Save** (the site saves along the way; after the last criterion the badge code appears).

### The passing criteria and their evidence

| Criterion | Evidence |
|---|---|
| `description_good`, `interact` | [README.md](../../README.md): what it is, how to try it and verify it |
| `contribution`, `contribution_requirements` | [CONTRIBUTING.md](../../CONTRIBUTING.md) (the process, the rules, the checks before a pull request), the [pull request template](../../.github/pull_request_template.md) |
| `floss_license`, `floss_license_osi`, `license_location` | [LICENSE](../../LICENSE) (MIT), [NOTICE](../../NOTICE) |
| `documentation_basics` | [docs/README.md](../README.md), [docs/run-it.md](../run-it.md) |
| `documentation_interface` | [docs/agent-api.md](../agent-api.md), [docs/connect-claude.md](../connect-claude.md) |
| `sites_https`, `repo_public`, `repo_track`, `repo_interim`, `repo_distributed` | GitHub (https, public, git, every commit visible) |
| `discussion`, `report_process`, `report_tracker`, `report_archive` | GitHub Issues, with [templates](../../.github/ISSUE_TEMPLATE/bug_report.yml) |
| `english` | all documentation is in English |
| `maintained` | commits and pull requests in November 2026 ([CHANGELOG.md](../../CHANGELOG.md)) |
| `version_unique`, `version_tags` | git tags (`v1.0-submission`, then SemVer from `v1.2.0`), releases through [release.yml](../../.github/workflows/release.yml) |
| `release_notes` | [CHANGELOG.md](../../CHANGELOG.md), [docs/releases/](../releases/) |
| `vulnerability_report_process`, `vulnerability_report_private`, `vulnerability_report_response` | [SECURITY.md](../../SECURITY.md): report privately through a security advisory (step 1.5), an answer within 3 working days |
| `build`, `build_common_tools`, `build_floss_tools` | npm scripts and TypeScript ([package.json](../../package.json)) |
| `test`, `test_invocation`, `test_most`, `test_continuous_integration` | `npm test` (vitest), CI on every push and pull request ([ci.yml](../../.github/workflows/ci.yml)), coverage per area with a floor of 90% ([test/coverage-areas.ts](../../test/coverage-areas.ts)) |
| `test_policy`, `tests_are_added`, `tests_documented_added` | [CONTRIBUTING.md](../../CONTRIBUTING.md) ("a test checks it"); the pull request template asks which tests ran |
| `warnings`, `warnings_fixed`, `warnings_strict` | `tsc` with `strict` ([tsconfig.json](../../tsconfig.json)) and eslint ([eslint.config.js](../../eslint.config.js)), both blocking in CI |
| `know_secure_design`, `know_common_errors` | the threat model [docs/security.md](../security.md), [docs/zero-trust.md](../zero-trust.md), [docs/assurance.md](../assurance.md) |
| `delivery_mitm`, `delivery_unsigned` | everything over https (GitHub, npm with integrity hashes in the lockfile); releases with SHA256SUMS and attestations ([README.md](README.md#verify-a-release)) |
| `vulnerabilities_fixed_60_days`, `vulnerabilities_critical_fixed` | `npm audit`: 0 in the root and `worker/` (19 November); CI fails on any advisory that is not accepted ([README.md](README.md)) |
| `no_leaked_credentials` | gitleaks on every push and over the whole history (CI job `secrets`, [SECURITY.md](../../SECURITY.md)) |
| `static_analysis`, `static_analysis_common_vulnerabilities`, `static_analysis_fixed`, `static_analysis_often` | Semgrep (OWASP Top Ten, blocking, CI job `security`) and CodeQL (GitHub code scanning) |
| `dynamic_analysis`, `dynamic_analysis_fixed` | the property tests (`test/property-*.test.ts`), the red team ([docs/redteam/report.json](../redteam/report.json)) and the zero-trust matrix |

### What was checked by hand before choosing **Met**

- `crypto_*`: the code uses SHA-256, ES256/P-256 (WebAuthn, through `@simplewebauthn/server`) and AES-256-GCM, all from
  Node's `crypto` or published libraries; a search on 19 November found no MD5 or SHA-1 through `createHash`.
  `Math.random` appears only in stand-ins and in a database lock's wait, never for keys or nonces.
  `crypto_password_storage`: Purser stores no passwords (passkeys), so **N/A**.
- `release_notes_vulns`: release notes name each vulnerability fixed, with its advisory or CVE where one was filed; when
  none was, **N/A**.
- `version_semver`: the tags `v1.0-submission` and `v1.1-submission` are not strict SemVer; from `v1.2.0` every release
  is ([releasing.md](../releasing.md)).
- `report_responses`, `enhancement_responses`: how quickly issues were answered over the last 2 to 12 months; check the
  list of issues when the answers are renewed.

## 3. A ruleset on `main` (done, 19 November)

**Done.** The ruleset *main protection* (id 27665711) has been active since 19 November 2026 (last changed 20 November),
read back from GitHub's API on 30 November, and its required checks again on 2 December 2026:

- **Target**: the default branch. **Enforcement**: active. **Bypass list**: empty (nobody, the owner included, can
  bypass it).
- **Restrict deletions** and **Block force pushes**.
- **Require a pull request before merging**, with **Required approvals** `0` while the maintainer is alone (a review of
  your own pull request does not count).
- **Require status checks to pass**, 14 checks (read on 11 December 2026): `test`, `judge`, `firefox`, `webkit`, `security`, `secrets`, `formal`,
  `formal-dafny`, `reuse`, `sign-off`, `threat-model`, `change-ticket` (change-ticket.yml), `Dependency review` (dependency-review.yml) and `verify-windows`
  (windows.yml). `sign-off` ([dco.yml](../../.github/workflows/dco.yml)) is
  advisory: it must run, but it never fails while `BLOCKING` is `"false"` ([GOVERNANCE.md](../../GOVERNANCE.md#legal-the-developer-certificate-of-origin)
  says why).
- Not set: *Require branches to be up to date before merging*, *Require conversation resolution before merging*, and
  code scanning results as a requirement.

`tap-interop` stays outside the required checks: it runs only when certain paths change, and a required check that does
not run holds the pull request.

**Still open**, when a second maintainer joins ([GOVERNANCE.md](../../GOVERNANCE.md#how-a-second-maintainer-joins)):
Settings → **Rules** → **Rulesets** → *main protection* → **Required approvals** `1` with **Require review from Code
Owners** ([CODEOWNERS](../../.github/CODEOWNERS)), and **Require conversation resolution before merging** on.
Check: a `git push --force` to `main` is refused, and a pull request merges only once the required checks are green.

## The audit checkpoint secret for Purser Cloud's engine (30 November)

Purser Cloud's hosted engine signs audit checkpoints per company once this Worker secret is set. **Since 5 December
2026 (controls L1) it fails closed without it**: every company's engine refuses payments, loosening policy changes and
key enrolments, and `GET /v1/engine` says `audit_checkpoints.state: "broken"` with "PURSER_CLOUD_CHECKPOINT_KEY is not
set" ([security.md](../security.md#in-purser-clouds-hosted-engine-30-november)). **Set it before deploying this
change**, on each deployment that runs the engine, /try included.
On your own computer, once per deployment (the value goes straight from `openssl` to Cloudflare, never to a file or a chat):

```bash
openssl rand -base64 32 | worker/node_modules/.bin/wrangler secret put PURSER_CLOUD_CHECKPOINT_KEY -c cloud/wrangler.jsonc
openssl rand -base64 32 | worker/node_modules/.bin/wrangler secret put PURSER_CLOUD_CHECKPOINT_KEY -c cloud/wrangler.try.jsonc
```

Each deployment gets its own value. The secret cannot be read back from Cloudflare: a lost one means every company's
checkpoints start afresh by hand, so rotate it only as [key-management.md](key-management.md#rotation) says
(`PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS`), never by setting a new value alone. After the next request to a company's
engine, check that `GET /v1/engine` shows `audit_checkpoints.state: "ok"`.

## Four eyes is on by default: add a second approver (5 December, controls A2)

Since this change every real company in Purser Cloud starts, or at its engine's next start gets, four eyes above EUR
10,000.00: such a payment needs the passkeys of two different people (one account, or one name, is one person). **A
company with a single approver cannot pay above EUR 10,000.00 until it adds a second one** (an owner adds a person with
the CFO role, or a second approver, who enrols their own approval passkey), or the CFO raises or clears the threshold
(`approval.four_eyes_eur`) with Face ID, which is a loosening and is recorded. The console says so in Settings,
Security. Tell each such company before deploying.

## Purser's anchor key in AWS KMS, optional (5 December, controls B4)

The software key stays the default: each company's checkpoint key (from `PURSER_CLOUD_CHECKPOINT_KEY`) signs its
anchors. To have Purser's own anchor key in AWS KMS sign them instead, create two asymmetric keys in AWS KMS (key spec
`ECC_NIST_EDWARDS25519` and `ML_DSA_65`, usage `SIGN_VERIFY`) and an IAM user whose policy allows only
`kms:GetPublicKey` and `kms:Sign` on those two key ARNs, then (no value in a file or a chat):

```bash
cd ~/x402-business-agents
worker/node_modules/.bin/wrangler secret put PURSER_SIGNER_AWS_ACCESS_KEY_ID -c cloud/wrangler.jsonc
worker/node_modules/.bin/wrangler secret put PURSER_SIGNER_AWS_SECRET_ACCESS_KEY -c cloud/wrangler.jsonc
```

and set the vars `PURSER_SIGNER=aws-kms`, `PURSER_SIGNER_ED25519_KEY=<the Ed25519 key's ARN>` and
`PURSER_SIGNER_ML_DSA_KEY=<the ML-DSA-65 key's ARN>` (optionally `PURSER_SIGNER_ED25519_SHA256` and
`PURSER_SIGNER_ML_DSA_SHA256`, the SHA-256 of each raw public key, to pin them). A KMS that cannot be used makes every
company's engine fail closed, as a missing checkpoint secret does. For the runner's audit-pack manifests, the same three
variables with `gcp-kms` or `pkcs11` (a module at `PURSER_PKCS11_MODULE` exporting `openSession(uri)`), in the runner's
environment; AWS KMS cannot sign a manifest (its Ed25519 limit is 4,096 bytes).

## The sealing key `OAUTH_TOKEN_KEY` for Purser Cloud (30 November)

Since 30 November the same Worker secret that seals the OAuth tokens also seals each company's webhook signing secret,
alert targets and chat hooks; without it Purser Cloud stores none of them (it answers 409 and names the secret).

Since 22 December every company's files are encrypted under it too
([key-management.md](key-management.md#the-companys-files)):

1. **It is already set** on `purser-cloud` and on `purser-try` (names checked on 22 December, never values). **Do not set a
   new one**: every company's data keys are wrapped by it, and under another value its files, tokens and alert targets do not
   open. A Worker given another value by mistake makes no new data key and encrypts nothing until the right one is back, and raises
   the alarm `sealing_key_mismatch`; put the old value back.
2. Look whether a copy of its value exists offline (the password manager, a sealed envelope: [recovery-keys.md](recovery-keys.md)).
   Compare nothing by setting it. **If there is no copy**: change nothing. Cloudflare does not show it again, so never overwrite or
   delete the secret, and never delete or recreate the Worker; then no company's file would open again. The way to a new key, one
   you do keep: `npm run sealing-key`, then `OAUTH_TOKEN_KEY_NEXT` and `OAUTH_TOKEN_KEY_NEXT_ID` beside the old one, and
   the Worker moves everything ([key-management.md](key-management.md#changing-the-sealing-key-without-its-old-value)). Overwrite
   the old one only when `GET /v1/admin/sealing-keys` says `may_go_now`.
3. Rotate it only with the old value at hand: `OAUTH_TOKEN_KEY_PREVIOUS` first (the old value), then `OAUTH_TOKEN_KEY` (the new
   one), and keep the new one offline ([key-management.md](key-management.md#rotation)).
4. If it is lost for good: `PURSER_SEALING_KEYS_LOST`, an act of its own with what it gives up
   ([key-management.md](key-management.md#the-sealing-key-set-and-left-alone)). It is for a lost key, never for a leaked one (that one is rotated). From the moment it is used, the new
   `OAUTH_TOKEN_KEY` must be kept offline too: put it there first.

### Deploying the version that encrypts files

On each of the two deployments (`purser-cloud`, `purser-try`), in this order. The whole deploy, step by step:
[runbook.md](../runbook.md#the-first-deploy-after-97ed0785-the-exact-order-22-december).

1. **The secret alone, nothing deployed.** `SELECT DISTINCT kek_id FROM tenant_deks` must give one id, the current key's.
   Two ids: a rotation is not finished, wait for the daily job. One id alone does not prove that the Worker holds the right secret, so
   **in every case see a value sealed before today open** (a connected account that still syncs, an alert that arrives). None opens: stop.
   **Empty while older sealed values exist** (OAuth tokens, a webhook secret, alert targets): let the daily job of the present
   version seal them under data keys first. No sealed value at all: nothing can be lost yet, go on.
2. **A bookmark, then the migrations.** Note what `npm run cloud:time-travel -- info --database <name>` prints: it is the way back if
   a migration goes wrong (the restore also works while the three key tables are missing). Then the pending migrations (`0040` and later), before the Worker that uses them. `npm run deploy -- --only <name>`
   does both: it prints the bookmark, applies the pending migrations, then deploys. Copy the bookmark from its output.
3. **100 percent at once**, no gradual rollout, in a quiet hour, not near the daily job (03:17 UTC on `purser-cloud`; `purser-try`'s job
   runs every hour at 17 minutes past).
4. **No sealing by hand** (no job started, no key rotated or set) until the old version is gone.
5. **The next day**, look for `sealed.downgrade_refused` and `sealing_key_mismatch` in the security events and logs. There should be none.
   Have refused files sent again: the same file is then filed anew.
6. **Never roll back to a version from before**: it reads an encrypted file as if it were the invoice, stores plain ones, and does
   not know a person's stop. Go forward with a repair instead. `npm run deploy` never puts either of the two back, and says so.
7. **`PURSER_PLAIN_FILES_REFUSED` to `1`** only when, in `file_seal_state`, every company has `plain_refused_at` set and
   `engine_plain_left` is 0 (empty: that engine has not counted yet).

The step, with what happens without it, is in the privacy checklist:
[owner-checklist.md](../privacy/owner-checklist.md#on-each-purser-cloud-deployment-purser-cloud-purser-try), step 8.

## A second platform admin key, for owner recoveries (20 November)

An owner recovery in Purser Cloud now takes two platform admins: one named admin key asks, a different one approves
(`cloud/src/recovery.ts`, [roles.md](roles.md)). Until a second key with the `recovery` scope exists, no recovery can
be issued at all, and the sign-in page says so (since 22 December). It must be a second **person**. Once there is one,
change `cs.lost.platform` and `cs.cont.w.one_approver` in `src/ui/i18n.ts` and the sentence in `cloud/src/continuity.ts`. On the second person's own computer:

```bash
npm run cloud:admin-key -- --id <second-holder>-<quarter> --scopes recovery --days 90
```

The key is printed once, to that terminal; the holder keeps it in their password manager. Add the printed entry (no
secret in it) to `ADMIN_KEYS` beside the first one and set the secret again
(`npx wrangler secret put ADMIN_KEYS -c cloud/wrangler.jsonc`, and `-c cloud/wrangler.try.jsonc`). The legacy
`ADMIN_TOKEN_SHA256` takes no part in a recovery.

Optionally set the Worker var `APPROVAL_KEY_COOLING_HOURS` (default 72; the deployed Worker never takes less than 24)
for how long a new or recovered approval key waits before it approves.

## The security programme (4 December)

What only the owner can do for the programme of 4 December ([disclosure-policy.md](disclosure-policy.md),
[recovery-keys.md](recovery-keys.md), [domain.md](domain.md), [gamedays.md](gamedays.md)):

1. **Recovery keys.** Split each root [recovery-keys.md](recovery-keys.md) lists (`npm run key-split`), write down each
   fingerprint (`npm run recovery-drill -- fingerprint`), place the shares by category (owner's safe, bank vault,
   trusted second person; names and places only in the offline custody register), run the first drill
   (`npm run recovery-drill -- drill ... --out docs/evidence`) and commit its record. Then once a year.
2. **Game days with people.** Run one scenario a quarter with the people who would respond, following its runbook by
   hand, and add their times to the record (`npm run gameday -- <scenario>`).
3. **The domain.** DNSSEC, CAA and the mail records are set on purseragent.com since 15 December, and the CT watch is
   scheduled daily ([domain.md](domain.md)). The rest of that page's owner steps, with the
   registrar's settings, HSTS preload and a signed security.txt (an OpenPGP key for `security@<domain>`), are on its list.
4. **Disclosure.** Read the safe harbour in [disclosure-policy.md](disclosure-policy.md) and, before real money, have a
   lawyer review it; keep the private vulnerability reporting switch on.
5. **Scheduled runs (optional).** A monthly workflow that runs `npm run gameday -- all --no-write`: it adds a CI job, so the
   pinned-action and Harden-Runner counts in [SECURITY-MAPPING.md](SECURITY-MAPPING.md) and [README.md](README.md) move with it.

## Monitoring, alerting, backups and log shipping (5 December)

Built and tested; each needs a secret only the owner sets, and each fails visibly until it is set
([runbook.md](../runbook.md#uptime-and-slo-alerts-added-5-december)). Never commit a value: every one below is a secret.

1. **Alert channels**, at least one, on the kit11 Worker (from `worker/`: `npx wrangler secret put <NAME>`) and as
   GitHub repository secrets of the same names: `UPTIME_EMAIL_WEBHOOK_URL` (an e-mail service's send webhook, https)
   with `UPTIME_EMAIL_WEBHOOK_TOKEN`, `UPTIME_NTFY_URL` (an ntfy topic URL) with `UPTIME_NTFY_TOKEN`,
   `UPTIME_SLACK_WEBHOOK_URL` (a Slack-compatible incoming webhook). A channel host other than ntfy.sh or
   hooks.slack.com goes in the repository variable `UPTIME_ALERT_EGRESS` (`host:443`, space-separated).
2. **The log sink**, on both Workers (`worker/` and, for Purser Cloud, `cloud/` with `-c wrangler.try.jsonc` or the
   production config): `LOG_SINK_URL` (a Logpush-compatible https endpoint) and `LOG_SINK_TOKEN`.
3. **Deploy kit11** with the five-minute cron (`worker/wrangler.jsonc`), then check
   `https://kit11.max-31b.workers.dev/status/uptime.json`: `alerting.ok` and `log_shipping.ok` true.
4. **Off-site backups.** Make the recipient key pair outside the repository (`npm run export-sealed -- keygen --out
   <dir>`), keep `<name>.key` offline, and set the GitHub secrets `PURSER_BACKUP_RECIPIENT` (the `.pub` file's text),
   `PURSER_BACKUP_DEST` (an https base that takes PUT and GET, in another account than Cloudflare's) with
   `PURSER_BACKUP_DEST_TOKEN`, `CLOUDFLARE_API_TOKEN` (D1 access) and `CLOUDFLARE_ACCOUNT_ID`; its host in the
   repository variable `PURSER_BACKUP_EGRESS`; and the backup-signing key (`npm run backup:offsite -- signing-keygen --out <dir>`):
   its seed as the secret `PURSER_BACKUP_SIGNING_KEY`, its `.pub.json` pinned where restores run (`PURSER_BACKUP_SIGNER_PUB`). On the runner, schedule `npm run backup:offsite -- ledger --to <name>.pub`
   nightly with the same `PURSER_BACKUP_DEST`.
5. **Drills.** Once: `npm run cloud:time-travel -- drill --database purser-drill --record <file>` on a scratch D1
   database (`npx wrangler d1 create purser-drill --location weur` from `worker/`); then quarterly a restore of the
   latest real backup with `npm run backup:offsite -- restore`, its result committed under `docs/evidence/`.
6. **Pilot requests to your phone** (10 December): on the kit11 Worker (from `worker/`), `npx wrangler secret put
   PILOT_NTFY_URL` (an ntfy topic's https URL; pick a topic name nobody can guess, or a reserved topic) and, if the topic
   needs one, `PILOT_NTFY_TOKEN`. Unset, the uptime monitor's `UPTIME_NTFY_URL` topic gets them (the owner's choice, 10
   December: the same topic), so nothing is needed when that is set. Each request stored from /business then sends one notice with its reference and the
   link to /inbox, nothing of the person (worker/src/pilotDesk.ts). Unset, requests are stored and answered all the same; read them
   at `/inbox`.
7. **Who may open `/inbox`** (22 December): before the next deploy of the kit11 Worker, from `worker/`, `npx wrangler secret
   put PILOT_OWNER_EMAILS` with your own address (more than one: commas between them). From that deploy on, nobody can sign
   in through Cloudflare Access while it is unset; the typed inbox key still opens the desk. Check: open `/inbox`, sign in,
   and *How this desk is set up* says "Only the addresses in PILOT_OWNER_EMAILS".
