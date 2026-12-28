# The domain security kit

**The records Purser's own domain publishes, what each is for, and the checker that says whether they are right.**
purseragent.com is in use since 15 December 2026: what is set there, with its mail, is under
[mail through Cloudflare](#purseragentcom-mail-through-cloudflare-15-december-2026) and
[Cloudflare settings](#purseragentcom-cloudflare-settings-15-december-2026). The rest was written on 4 December, before
there was a domain, as the list for the owner ([owner steps](#owner-steps-on-the-day-the-domain-is-bought)). The
hands-on demo still runs on `purser-try.max-31b.workers.dev`, where Cloudflare owns the DNS and the certificates.

Every standard below was opened on 4 December 2026 at rfc-editor.org (and hstspreload.org for HSTS preload); the
section numbers are the ones checked.

## The checker

```sh
npm run domain-check -- <domain> --ca letsencrypt.org --dkim-selector <selector>     # a domain that sends mail
npm run domain-check -- <domain> --ca letsencrypt.org --no-mail                      # a domain that sends none
npm run domain-check -- <domain> --json                                              # the report as JSON
npm run domain-check -- ct <domain> --allow "Let's Encrypt" --out docs/evidence     # the CT watch, with its record
npm run domain-check -- security-txt                                                 # the security.txt to sign
```

It reads public DNS over HTTPS (Cloudflare's resolver, JSON form, with the DNSSEC OK bit) and the domain's own HTTPS
answers, never following a redirect, and writes nothing to the domain. It exits 0 when every check passes (warnings
allowed), 1 when one fails, 2 on a wrong call. An answer it cannot read is a failure, never a pass. Code:
[src/domainCheck/checks.ts](../../src/domainCheck/checks.ts), [ct.ts](../../src/domainCheck/ct.ts),
[securityTxt.ts](../../src/domainCheck/securityTxt.ts), [src/cli/domainCheck.ts](../../src/cli/domainCheck.ts). Tests,
offline on recorded answers ([test/fixtures/domain/](../../test/fixtures/domain/)):
[test/security-program-domain.test.ts](../../test/security-program-domain.test.ts).

| Check | Passes when | Standard |
|---|---|---|
| `dnssec` | a DS record sits at the parent and the validating resolver sets AD on the domain's answer | RFC 4033, 4034, 4035 |
| `caa` | `issue` names only the chosen CA, `issuewild` is `";"` or the same CA, `iodef` reports to `mailto:security@<domain>` | RFC 8659 sections 4.2, 4.3, 4.4 (obsoletes RFC 6844) |
| `mta-sts` | one `_mta-sts` TXT `v=STSv1; id=...`; `https://mta-sts.<domain>/.well-known/mta-sts.txt` answers 200 with `version: STSv1`, `mode: enforce`, `mx:` lines, `max_age` at most 31557600 | RFC 8461 sections 3.1, 3.2, 3.3 |
| `tls-rpt` | exactly one `_smtp._tls` TXT `v=TLSRPTv1; rua=` with `mailto:` or `https:` | RFC 8460 section 3 |
| `dmarc` | one `_dmarc` TXT `v=DMARC1; p=reject` (and `sp=reject` if `sp` is given, no `pct` below 100) | RFC 7489 section 6.3 |
| `spf` | exactly one `v=spf1` record ending in `-all` (`v=spf1 -all` for a domain that sends no mail) | RFC 7208 sections 4.5, 5.1 |
| `dkim` | each named selector publishes a key (`p=` not empty; `k=rsa` or `k=ed25519`) | RFC 6376 section 3.6.1, RFC 8463 |
| `null-mx` | (no-mail domains) exactly one MX `0 .` | RFC 7505 section 3 |
| `hsts` | `Strict-Transport-Security` with `max-age` of at least 31536000, `includeSubDomains`, `preload`; plain http redirects to https on the same host | RFC 6797 section 6.1; hstspreload.org's submission requirements |
| `security-txt` | `/.well-known/security.txt` over https as `text/plain; charset=utf-8`, with Contact, one Expires less than a year away, Canonical naming the URL, an OpenPGP cleartext signature | RFC 9116 sections 2.3, 2.5, 3 |

What it does not check: that every subdomain serves https (hstspreload.org requires it; list them by hand), the
signature on security.txt (it sees that the file is signed; verifying needs the published key:
`gpg --verify security.txt`), and CAA on parent names (RFC 8659's tree climbing stops at the first name with CAA; the
checker looks at the domain itself).

## The records to publish

For a domain `<domain>` whose certificates come from Let's Encrypt and that sends no mail of its own (the likely start:
Purser's mail, if any, would go through a provider, and then the `--dkim-selector` form applies).

| Name | Type | Value | Why |
|---|---|---|---|
| `<domain>` | CAA | `0 issue "letsencrypt.org"` | only the chosen CA may issue (RFC 8659 4.2) |
| `<domain>` | CAA | `0 issuewild ";"` | no wildcard certificates (4.3) |
| `<domain>` | CAA | `0 iodef "mailto:security@<domain>"` | a CA that refuses a request reports it (4.4) |
| `<domain>` | MX | `0 .` | takes no mail (RFC 7505) |
| `<domain>` | TXT | `v=spf1 -all` | sends no mail (RFC 7208) |
| `_dmarc.<domain>` | TXT | `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s; rua=mailto:dmarc-reports@<domain>` | anything claiming to be from it is rejected (RFC 7489) |
| `_mta-sts.<domain>` | TXT | `v=STSv1; id=<yyyymmddhhmmss>` | only once the domain takes mail (RFC 8461) |
| `_smtp._tls.<domain>` | TXT | `v=TLSRPTv1; rua=mailto:tls-reports@<domain>` | only once the domain takes mail (RFC 8460) |

Cloudflare: Universal SSL may use more than one CA, and Cloudflare's own documentation describes how it handles CAA
for the CAs it uses; check it on the day, and if only one CA is wanted, choose it explicitly (Advanced Certificate
Manager or an uploaded certificate). Run the checker after every change: a CAA record that leaves out the CA Cloudflare
renews with breaks renewal.

### purseragent.com: mail through Cloudflare (15 December 2026)

Until 15 December the domain took and sent no mail (`MX 0 .`, `v=spf1 -all`). Since then it does both, through Cloudflare
only, for the pilot desk's notice to the owner (worker/src/pilotMail.ts), since 26 December Purser Cloud's own mails to a
company's people from `notices@purseragent.com` (cloud/src/mailOut.ts), and the owner's own addresses:

| Name | Type | Value | Why |
|---|---|---|---|
| `purseragent.com` | MX | `route1/2/3.mx.cloudflare.net` | Email Routing: `max@`, `pilot@` and the catch-all go to the owner's verified address |
| `purseragent.com` | TXT | `v=spf1 include:_spf.mx.cloudflare.net ~all` | only Cloudflare sends as the domain; `-all` once the DMARC reports are clean |
| `cf2024-1._domainkey`, `cf-bounce._domainkey` | TXT | Cloudflare's DKIM keys | the signature DMARC aligns on |
| `cf-bounce` | MX, TXT | Cloudflare's bounce domain | Email Sending's return path |
| `_dmarc` | TXT | `v=DMARC1; p=reject; sp=reject; adkim=s; aspf=s` | anything else claiming the domain is refused |

Checked with the DKIM selectors, not `--no-mail`:
`npm run domain-check -- purseragent.com --ca letsencrypt.org --ca pki.goog --dkim-selector cf2024-1 --dkim-selector cf-bounce`.
Sending from another mail program as the domain (a mailbox at Google Workspace or Zoho) needs that provider in the SPF
record and its DKIM selector first, or DMARC refuses its mail.

### Measured from outside

`tls-scan.yml` asks Qualys SSL Labs once a month to scan purseragent.com and app.purseragent.com
(`npm run tls-scan -- --domain --check`): TLS 1.2 and 1.3 only, strong suites only, usable revocation information. A person
commits the record it keeps. `pq-tls.yml` asks the same addresses every night for the post-quantum key exchange. An address
that could not be measured is never a pass.

### Reading the reports

Other mail providers report once a day who sent mail in the domain's name (DMARC, XML) and which encrypted deliveries to it
failed (TLS, JSON). Save the attachments as they come, plain, `.gz` or `.zip`, in a folder outside this repository and run

```sh
npm run mail-reports -- <folder> --seen <a file outside the repository>
```

It counts what was ours, what in our name was refused and what was let through, names a sender that was not there last
time, and marks with `LOOK` what needs a person: a stranger who got through, mail with our own signature that was refused,
a failed encrypted delivery. A report is a stranger's file: sizes are capped before and after unpacking, no XML entity is
read, and one that does not read is named. The reports and the list of senders stay with the owner
([src/ops/mailReports.ts](../../src/ops/mailReports.ts), [test/mail-reports.test.ts](../../test/mail-reports.test.ts)).

### purseragent.com: Cloudflare settings (15 December 2026)

Set through Cloudflare's API with a short-lived token of the owner's, each read back after the change. `npm run
cloud:drift` holds the live DNSSEC, HTTPS, TLS, SSL and e-mail settings, the zone's Worker routes, the WAF rule, the rate
limit, the redirect and Access to this table (`src/ops/cloudSettings.ts`, P10-005, P10-024), and a storage bucket that a
config names to having no public address and a lock rule (P10-018). A rule removed, switched off or loosened, one nobody
wrote down, and an answer Cloudflare refuses are each red. The other rows are looked at by hand:

| Setting | Value | Why |
|---|---|---|
| DNSSEC | active | the answers about the domain are signed |
| CAA | `issue`/`issuewild` `letsencrypt.org` and `pki.goog`, `iodef mailto:max@purseragent.com` | only the two CAs that issue the domain's certificates today may issue one |
| Always Use HTTPS | on | http answers 301 to https |
| Minimum TLS | 1.2 (TLS 1.3 on) | no TLS 1.0 or 1.1 |
| SSL mode | Full (strict) | |
| Email obfuscation | off | it would add a script the pages' CSP refuses |
| WAF custom rule | block `/wp-*`, `/.env`, `/.git/`, `*.php`, `phpmyadmin`, `/cgi-bin/` | scanners for software Purser does not run stop at the edge |
| Rate limiting rule | `POST /api/pilot-request`: 10 per 10 s per address, then blocked | in front of the desk's own limits (worker/src/pilotDesk.ts) |
| Redirect rule | `www.purseragent.com` 301 to `purseragent.com`, path and query kept | one address |
| Access | `/inbox` and `/tools/admin-key` (and `www`), one-time PIN or the owner's Cloudflare login, policy "Alleen Max" | the owner's pages ask the owner's e-mail first; kit11's workers.dev address redirects there (worker/src/core.ts). /inbox then opens without its key for an address on `PILOT_OWNER_EMAILS`, and for nobody while that is unset: the Worker checks the Access token itself (RS256 from the team's certs, issuer, audience, expiry) and sets an 8-hour HttpOnly, SameSite=Strict session cookie; the inbox key is added inside the Worker, never sent to the page (worker/src/inboxSession.ts; ACCESS_TEAM_DOMAIN and ACCESS_AUD, both public values) |
| Notifications | HTTP DDoS attack, SSL certificate events, to the owner | |
| TLS-RPT | `_smtp._tls` TXT `v=TLSRPTv1; rua=mailto:max@purseragent.com` | senders report failed TLS to the domain's mail servers |
| MTA-STS | `mta-sts.purseragent.com` (a custom domain of kit11) serves `/.well-known/mta-sts.txt`, mode enforce, Cloudflare's three MX hosts and Google's `smtp.google.com` (19 Dec 2026: the mailbox moves to Google Workspace; Cloudflare's lines go once the MX records name only Google), max_age one week (src/lib/mtaSts.ts); `_mta-sts` TXT `v=STSv1; id=20261219` once that is served (a new id with every policy change) | mail to the domain arrives only over TLS, to Cloudflare's own servers |
| Bot Fight Mode, AI bot blocking, managed robots.txt | off | agents and AI crawlers are welcome; robots.txt is the site's own |
| Web Analytics | off: every page is `no-transform` since 27 December 2026 (src/lib/pageAsMade.ts); switch off the automatic setup in the dashboard too | |

## Certificate Transparency monitoring

Every publicly trusted certificate is logged in Certificate Transparency logs (RFC 6962). `npm run domain-check -- ct`
reads them through crt.sh's JSON search (`https://crt.sh/?q=%.<domain>&output=json`), covering the domain and its
subdomains, and alerts (exit 1, one `ALERT` line per certificate with its crt.sh link) on any certificate whose issuer
organisation is not in `--allow`. Given `--previous <last record>`, it also names the certificates new since then, so an
unexpected certificate from the allowed CA (a takeover of the DNS or the Cloudflare account, which can obtain one) is
seen too. An answer from crt.sh that does not parse is an alert of its own.

The record (`--out <dir>` writes `ct-<domain>-<date>.json`), `purser.ct-watch/v1`:

| Field | Meaning |
|---|---|
| `domain`, `checked_at`, `source` | what was asked, when, and where (the crt.sh URL, or the fixture) |
| `allowed_issuers` | the issuer organisations allowed (as CAA names their CAs) |
| `certificates` | how many distinct certificates crt.sh lists |
| `issuers` | each issuer organisation, its count, and whether it is allowed |
| `unknown_issuer` | each certificate from an issuer not allowed: crt.sh id, issuer, names, not-before. Each is an alert. |
| `new_since_last` | certificate ids not in the previous record (null without one) |
| `seen` | every certificate id, for the next run's `--previous` |
| `verdict` | `ok` or `alert` |

A workflow runs the watch daily for purseragent.com
([ct-watch.yml](../../.github/workflows/ct-watch.yml), [src/ops/ctWatch.ts](../../src/ops/ctWatch.ts)).
The same run holds every name of the domain in public DNS to the list in
[src/domainCheck/names.ts](../../src/domainCheck/names.ts): a name that points at a service that is gone (whoever claims it
there would speak as Purser), a site answered from an address that is not Cloudflare's, a name nobody wrote down (one a
certificate was ever logged for, or a wildcard), and another nameserver, mail server, sender or DMARC policy. A resolver
that does not answer is an error, not a pass. A new name goes on that list in the pull request that makes it
([test/domain-names.test.ts](../../test/domain-names.test.ts)).
crt.sh is a free public service with rate limits. When it gives no list in six tries, the daily run asks SSLMate's Cert
Spotter, which lists every certificate that has not expired; each of those is held to the same issuers. A list cut off
halfway, or one that does not read, is an error and never a pass.

## security.txt

Both Workers already serve `/.well-known/security.txt` (on `workers.dev` today): [src/lib/securityTxt.ts](../../src/lib/securityTxt.ts),
tested by [test/security-txt.test.ts](../../test/security-txt.test.ts), and checked against RFC 9116 by
[test/security-program-domain.test.ts](../../test/security-program-domain.test.ts) (Contact, Expires within a year,
Canonical, Policy, Acknowledgments, Preferred-Languages). It is **not signed**: RFC 9116 section 2.3 recommends an
OpenPGP cleartext signature, and that needs a key only the owner should hold. To sign it, on the day:

1. Make an OpenPGP key for `security@<domain>` on the owner's machine, never in the repository; publish its public key
   (for example at `/.well-known/openpgp-key.txt`, then named in an `Encryption:` field).
2. Add the domain's own URL to `SECURITY_TXT_CANONICAL` in `src/lib/securityTxt.ts`.
3. `npm run domain-check -- security-txt > security.txt`, then `gpg --clearsign --local-user security@<domain> security.txt`.
4. Serve `security.txt.asc`'s content in place of the unsigned text (a change to `src/lib/securityTxt.ts` with a test
   that the served text verifies under the published key), and run `npm run domain-check -- <domain>`.
5. Re-sign whenever `Expires` is renewed (before 1 May 2027 for the current file).

## Owner steps on the day the domain is bought

1. Registrar: registrar lock (transfer lock) on, two-factor sign-in, the contact address on a mailbox the owner reads.
2. DNS at Cloudflare: turn on DNSSEC in the zone and add the DS record at the registrar (`dnssec` passes once it is
   published at the parent).
3. Publish the records above; `--no-mail` until a mail provider is chosen, then that provider's DKIM selectors, MTA-STS
   (the policy file can be served by a Worker route on `mta-sts.<domain>`) and TLS-RPT.
4. Routes: point the relay and Purser Cloud at the domain; send `Strict-Transport-Security: max-age=63072000;
   includeSubDomains; preload` from every hostname, check every subdomain serves https, then submit the domain at
   hstspreload.org. Preloading is hard to undo: it binds every future subdomain to https.
5. Sign security.txt as above.
6. `npm run domain-check -- <domain> --ca letsencrypt.org --no-mail` until it passes; commit its `--json` report under
   `docs/evidence/` as the first record. Start the CT watch with `--out docs/evidence` and keep each record.
7. Add the domain to `docs/security/disclosure-policy.md`'s scope.
