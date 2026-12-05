# Owner accounts: phishing-proof sign-in

Purser's controls stop a payment that was not signed, or was changed after it was signed. They do not stop someone who
signs in as the owner: whoever holds the GitHub account can change the code that checks the signature, whoever holds
Cloudflare can serve another page to the CFO's phone, whoever holds the domain can take the passkeys' relying party, and
whoever holds the email can reset most of the rest. A model now writes a convincing "your account will be suspended"
email in seconds, and proxies that relay a password and a one-time code in real time are sold as kits. So every account
below signs in **only with a passkey or a hardware security key**, which a relayed page cannot use (WebAuthn binds the
signature to the real site's origin).

Related: [owner-actions.md](owner-actions.md) (what only the owner can do), [key-custody.md](key-custody.md),
[recovery-keys.md](recovery-keys.md), and the fraud controls this protects: [fraud-defense.md](fraud-defense.md).

## The rules, for every account

1. **Passkeys or hardware security keys only.** At least two, kept apart (one on the phone or laptop, one hardware key
   in a safe), so losing one never means falling back to something weaker.
2. **No SMS and no voice codes**, as a factor or for recovery: a SIM swap or a social-engineered carrier moves them.
   Remove the phone number from the account's security settings where the provider allows it.
3. **No authenticator-app codes where a passkey is offered** (a relayed page captures a code; it cannot capture a
   passkey). Where the provider offers nothing better, an app code, never SMS.
4. **Recovery codes printed or written, stored offline** (the safe with the second key), never in the password manager
   that the same account can reset, never in email or a cloud drive.
5. **The recovery email is itself hardened** (this list, the email provider row) and is not an address on the domain the
   account protects (a lost domain must not mean a lost recovery).
6. **API tokens are scoped and short-lived**, kept in the platform's secret store, never in the repository (invariant 7).
   Publishing from CI uses OIDC (trusted publishing), not a stored token.
7. **Review sessions and authorised apps** each quarter; revoke what is not recognised.

## Checklist per account

| Account | What it controls | Phishing-proof sign-in | Also |
|---|---|---|---|
| **GitHub** (owner of `agamemnon-coder/x402-business-agents`) | the code, the Actions that build and release, branch rulesets | Settings → Password and authentication: passkeys and security keys; remove SMS; download recovery codes, store offline | fine-grained tokens only, with an expiry; SSH keys signed or on hardware; ruleset requires a pull request on `main` (already) |
| **Cloudflare** | Purser Cloud's Workers, DNS, the relay's page the CFO's phone loads | My Profile → Authentication: security keys; remove the phone; recovery codes offline | API tokens scoped per zone/Worker, with expiry; audit log reviewed; no Global API Key in use |
| **npm** (`purseragent`) | `purser-client`, `n8n-nodes-purser` | Account → 2FA with a security key, "Authorization and writes" (not "authorization only"); package setting "require 2FA and disallow tokens" (`npm access set mfa=publish`) | publish from CI with trusted publishing (OIDC) and provenance; no automation token left |
| **Email provider** | password resets of every other account | passkeys or security keys; enrol the provider's advanced protection where it exists; remove SMS recovery | forwarding rules and app passwords reviewed (a silent forward is how an inbox is read) |
| **Airwallex** | the company's money (sandbox today; live later) | the strongest second factor it offers for the owner and every user who can approve; no SMS | users and roles least-privilege; API keys per environment, IP-restricted where offered, rotated |
| **Anthropic** (Console / API) | the models the agents run on, the API keys | SSO with a passkey-protected identity provider, or the console's passkey/security-key option where offered | keys per workspace, spend limits set, keys rotated; no key in code, logs or prompts (invariant 7) |
| **Domain registrar** | the domain, so the passkeys' relying party and every TLS certificate | security keys on the account; registrar lock and, where offered, registry lock | DNSSEC on; contact email not on the same domain |
| **VPS provider** (the witness and notary hosts) | the notaries' and witnesses' machines | security keys on the account | SSH keys only (no passwords), on hardware where possible; console access needs the same factor |

## What can be checked from outside, and what cannot

`npx tsx scripts/owner-account-check.ts` ([src/ops/ownerAccounts.ts](../../src/ops/ownerAccounts.ts), tested with a fake
fetch in [owner-account-check.test.ts](../../test/owner-account-check.test.ts)) runs only reads. What it can and cannot
tell:

| Account | Possible by API | How | Not possible |
|---|---|---|---|
| GitHub | the owner's kind; for an organisation, whether it requires 2FA; for a personal account, its own 2FA on or off | `GET /repos/{repo}` (public); `GET /orgs/{org}` `two_factor_requirement_enabled` (an org owner's token only); `GET /user` `two_factor_authentication` (that user's own token, `GITHUB_TOKEN`, sent to api.github.com only and never printed) | whether the 2FA is a passkey or security key rather than an app or SMS: no API says |
| npm | each package's visibility, who may publish it, and whether its latest version came from trusted publishing with provenance | public registry: `/-/package/{p}/visibility` (as `npm access get status`), `/-/package/{p}/collaborators`, the packument's `_npmUser` and `dist.attestations` | whether the account requires 2FA, of which kind, and the package's `mfa` setting: not readable without the account's own token |
| Cloudflare | the user's own 2FA, each account's "enforce 2FA" setting, and every member's 2FA | with `CLOUDFLARE_API_TOKEN` (read only: User Details, Account Settings, Account Members): `GET /user`, `GET /accounts` (`settings.enforce_twofactor`), `GET /accounts/{id}/members` | the kind of factor (security key or app code) |
| npm (the account) | whether 2FA guards sign-in **and every write** | with `NPM_TOKEN` (a read-only token): `GET /-/npm/v1/user` (`tfa.mode` must be `auth-and-writes`) | the kind of factor |
| Email (an Entra ID / Microsoft 365 mailbox) | **passkey-only sign-in, by the kind of each method**: at least two FIDO2 passkeys (or Windows Hello for Business) and no phone, e-mail, app-code, Authenticator push or temporary access pass | with `MS_GRAPH_TOKEN` (`UserAuthenticationMethod.Read`): `GET /me/authentication/methods` | a personal mailbox (Outlook.com, Gmail): no such API |
| Airwallex, Anthropic, registrar, VPS | none | | everything: checked by hand against the table above |

Since 5 December 2026 the checker reads every account where an API allows it (each token read only, sent to its own
API only, never printed): `CLOUDFLARE_API_TOKEN=... NPM_TOKEN=... MS_GRAPH_TOKEN=... GITHUB_TOKEN=... npx tsx
scripts/owner-account-check.ts`. Only Microsoft Graph names the kind of each sign-in method, so only there can the
checker say "passkey-only"; elsewhere it says whether a second factor is required, and the kind stays a check by hand.
Making the tokens and running it is the owner's (an agent holds none of them).

**Run on 4 December 2026** (public checks, no token):

- GitHub: the repository's owner `agamemnon-coder` is a **personal account** (read through the repository endpoint),
  so organisation-wide 2FA enforcement does not apply; its own 2FA can be read only with its own token, which the run
  did not have. From this session's sandbox the script's direct call to `api.github.com` was refused (403 by the
  session's proxy), so the script reported an error for GitHub here; run it on the owner's machine.
- npm: `purser-client` and `n8n-nodes-purser` are public and only `purseragent` may publish them. `purser-client`
  1.7.1 was published by **trusted publishing from GitHub Actions (OIDC) with provenance attestations**.
  `n8n-nodes-purser` 0.2.0 was published **from `purseragent`'s own token, without provenance**: needs attention (move
  it to trusted publishing, then remove the token and set `mfa=publish`).
- Everything else: not possible by API; the checklist above, by hand.
