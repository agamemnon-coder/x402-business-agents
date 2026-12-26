<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# OWASP ASVS 5.0: a self-assessment of Purser

**All 345 requirements of ASVS 5.0.0 against Purser's code: pass, fail, or not applicable.**

[Summary](#summary) · [What fails](#what-fails) · [Every requirement](#every-requirement) · [ASVS 4.0.3, Level 2](asvs-l2.md) · [Level 3](asvs-l3.md) · [How this was made](#how-this-was-made)

</div>

**A self-assessment, not a certification and not an audit.** Nobody independent has checked Purser against the ASVS. Where a requirement is met only in part, or not shown to be met, it is a **Fail**. Purser moves test money only.

Of the requirements that apply, Purser meets **58 of 59** at Level 1, **203 of 206** at Levels 1 and 2, and **265 of 285** at all three (25 December 2026).

## Summary

| Chapter | Pass | Fail | N/A | Requirements |
|---|---|---|---|---|
| V1 Encoding and Sanitization | 21 | 0 | 9 | 30 |
| V2 Validation and Business Logic | 12 | 1 | 0 | 13 |
| V3 Web Frontend Security | 28 | 3 | 0 | 31 |
| V4 API and Web Service | 10 | 0 | 6 | 16 |
| V5 File Handling | 9 | 0 | 4 | 13 |
| V6 Authentication | 28 | 1 | 18 | 47 |
| V7 Session Management | 19 | 0 | 0 | 19 |
| V8 Authorization | 10 | 3 | 0 | 13 |
| V9 Self-contained Tokens | 7 | 0 | 0 | 7 |
| V10 OAuth and OIDC | 25 | 4 | 7 | 36 |
| V11 Cryptography | 21 | 1 | 2 | 24 |
| V12 Secure Communication | 7 | 4 | 1 | 12 |
| V13 Configuration | 19 | 2 | 0 | 21 |
| V14 Data Protection | 12 | 1 | 0 | 13 |
| V15 Secure Coding and Architecture | 20 | 0 | 1 | 21 |
| V16 Security Logging and Error Handling | 17 | 0 | 0 | 17 |
| V17 WebRTC | 0 | 0 | 12 | 12 |
| **Total** | **265** | **20** | **60** | **345** |

Not applicable is a thing Purser does not have: passwords, one-time codes, WebRTC, GraphQL, WebSockets in its Workers, SAML, refresh tokens.

## What fails

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V12.1.1 | 1 | TLS versions | **Fail** | purseragent.com takes 1.2 and up; the try-it site on workers.dev takes 1.0 and 1.1 and cannot be set |
| V8.2.3 | 2 | Rights per field | **Fail** | who may read an invoice reads all of it; there are no rights per field yet |
| V12.1.2 | 2 | Cipher suites | **Fail** | the same scan (`docs/evidence/tls-scan-2026-12-05.json`); our own domain is not scanned from outside yet |
| V2.4.2 | 3 | Human timing | **Fail** | not enforced: a passkey asks a person for each signature, and nothing measures how fast they come |
| V3.4.7 | 3 | CSP reports | **Fail** | no address takes them yet |
| V3.7.3 | 3 | A word before leaving | **Fail** | links to other sites open without a notice |
| V3.7.4 | 3 | HSTS preload | **Fail** | the owner's choice, not made: it binds every subdomain |
| V6.3.5 | 3 | Told of a strange sign-in | **Fail** | failed ones raise alarms for the operator; the person is not told of a new device |
| V8.2.4 | 3 | Context changes what is allowed | **Fail** | only a key's network list and the guard's holds; no risk score per sign-in |
| V8.4.2 | 3 | Admin behind several layers | **Fail** | a named key and its passkey; no check of the device or of risk |
| V10.3.5 | 3 | Stolen tokens useless to others | **Fail** | an access token is a bearer token; no proof of possession yet |
| V10.4.13 | 3 | Pushed authorization requests | **Fail** | not offered; the clients that connect do not send them |
| V10.4.14 | 3 | Sender-bound access tokens | **Fail** | the same as V10.3.5 |
| V10.4.16 | 3 | Strong client authentication | **Fail** | clients are public, with PKCE |
| V11.7.1 | 3 | Encrypted memory | **Fail** | not offered by Workers; the runner on Purser OS has it only on hardware that does |
| V12.1.4 | 3 | Revocation | **Fail** | Cloudflare's; no scan on record says stapling is on |
| V12.1.5 | 3 | Encrypted Client Hello | **Fail** | Cloudflare's; not checked |
| V13.3.3 | 3 | All signing in a vault | **Fail** | approvals in the person's own secure chip; the Worker's session and sealing keys are in its memory |
| V13.3.4 | 3 | Secrets that end by themselves | **Fail** | admin, sync and API keys do; the relay's and the session secret are changed by hand |
| V14.2.8 | 3 | Metadata in files | **Fail** | an invoice is kept as it came: it is the company's record, and its metadata is not removed or asked about |

## Every requirement

### V1 Encoding and Sanitization

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V1.1.1 | 2 | Input decoded once, before checking | Pass | zod reads every body after one JSON parse; e-invoice XML and mail parts are decoded once (`src/ap/xmlStrict.ts`, `src/lib/eml.ts`) |
| V1.1.2 | 2 | Output encoded last | Pass | pages escape at the point of writing (`escAttr`, `esc`); the console writes text nodes (`cloud/src/console.ts`) |
| V1.2.1 | 1 | Encoding per context | Pass | `cloud/src/console.ts` escAttr and json; the console writes text nodes |
| V1.2.2 | 1 | URLs built from untrusted data | Pass | `encodeURIComponent` on every path part; only https links are drawn (`src/lib/publicUrl.ts`) |
| V1.2.3 | 1 | JSON inside a page | Pass | written with `<` escaped (`cloud/src/console.ts` json) |
| V1.2.4 | 1 | SQL parameters | Pass | every value is bound; table and column names come from fixed lists (`cloud/src/tenant.ts`) |
| V1.2.5 | 1 | No shell from input | Pass | the Workers have none; the runner calls programs with argument lists (`docs/security/code-scan.json`) |
| V1.2.6 | 2 | LDAP | N/A | none used |
| V1.2.7 | 2 | XPath | N/A | none used |
| V1.2.8 | 2 | LaTeX | N/A | none used |
| V1.2.9 | 2 | Text put in a regular expression is escaped | Pass | `escapeRegExp` in `src/workplace/ubl.ts` and `src/lib` |
| V1.2.10 | 3 | CSV formulas | Pass | `src/lib/csv.ts` csvCell quotes and disarms them in every export |
| V1.3.1 | 1 | HTML from an editor | N/A | no input takes HTML |
| V1.3.2 | 1 | No eval | Pass | the page's CSP forbids it; `docs/security/code-scan.json` lists run-time code, `test/code-scan.test.ts` refuses new |
| V1.3.3 | 2 | Input made safe for its use | Pass | supplier text is data: fenced for the model (`src/policy/injection.ts`), text nodes on the page, one line without links in mail (`cloud/src/alertWords.ts`) |
| V1.3.4 | 2 | SVG from users | N/A | not accepted as an upload |
| V1.3.5 | 2 | Markdown or styles from users | N/A | not rendered; a supplier's text is plain text |
| V1.3.6 | 2 | Server-side requests | Pass | own addresses are fixed; a customer's webhook, sink or metadata address passes one list of rules (`src/lib/publicUrl.ts`, `cloud/src/egress.ts`) |
| V1.3.7 | 2 | Templates | Pass | none is built from input |
| V1.3.8 | 2 | JNDI | N/A | no Java |
| V1.3.9 | 2 | Memcache | N/A | none used |
| V1.3.10 | 2 | Format strings | N/A | JavaScript has none that reads memory |
| V1.3.11 | 2 | Mail headers | Pass | subjects and names lose line breaks and links (`cloud/src/alertWords.ts` noLinks, flattened) |
| V1.3.12 | 3 | Slow regular expressions | Pass | size limits before any of them, and tests that time hostile files (`test/slow-files.test.ts`, `test/mail-new-senders.test.ts`) |
| V1.4.1 | 2 | Memory-safe code | Pass | TypeScript; the verified core is Rust compiled to WebAssembly (`docs/security/verified-core.md`) |
| V1.4.2 | 2 | Integer limits | Pass | money is whole cents within safe integers (`src/lib/money.ts`) |
| V1.4.3 | 2 | Memory released | Pass | managed by the runtime |
| V1.5.1 | 1 | XML entities | Pass | a DOCTYPE or an entity is refused unread (`src/ap/xmlStrict.ts`, `src/workplace/ubl.ts`) |
| V1.5.2 | 2 | Deserialisation | Pass | JSON only, through zod |
| V1.5.3 | 3 | One parser per kind | Pass | one XML reader, one URL rule and the platform's JSON; hashes over RFC 8785 text (`src/lib/canonicalJson.ts`) |

### V2 Validation and Business Logic

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V2.1.1 | 1 | Input rules written down | Pass | `docs/cloud.md` and the generated OpenAPI document |
| V2.1.2 | 2 | Rules for combined data | Pass | `src/ap/checkerCore.ts` and `docs/cfo-policy.md`: supplier, account, sum, date and number together |
| V2.1.3 | 2 | Business limits written down | Pass | `docs/cfo-policy.md`, `docs/pilot/sandbox.md` |
| V2.2.1 | 1 | Input checked against what is expected | Pass | strict zod objects on every route; `test/fuzz-untrusted-parsers.test.ts` |
| V2.2.2 | 1 | Checked on the server | Pass | every rule runs in the Worker or the engine |
| V2.2.3 | 2 | Combined data checked | Pass | `src/ap/checkerCore.ts`: totals, VAT, account and supplier against each other |
| V2.3.1 | 1 | Steps in order | Pass | a payment's states allow only their next ones (`src/policy/approvals.ts`), modelled in TLA+ |
| V2.3.2 | 2 | Limits enforced | Pass | the engine checks each limit again at execution (`src/policy/available.ts`) |
| V2.3.3 | 2 | All or nothing | Pass | D1 batches with guards and `money_steps` with a repair for what stops half way (`src/policy/saga.ts`) |
| V2.3.4 | 2 | Locks on scarce things | Pass | one live payout per invoice by a unique index; holds on money (`src/policy/payoutLock.ts`) |
| V2.3.5 | 3 | More than one person | Pass | two people above the company's second limit and for an unusual amount (`src/policy/fourEyes.ts`) |
| V2.4.1 | 2 | Against automation | Pass | limits per address, key and company (`cloud/src/auth.ts` withinRate, `worker/src/edgeLimit.ts`) |
| V2.4.2 | 3 | Human timing | **Fail** | not enforced: a passkey asks a person for each signature, and nothing measures how fast they come |

### V3 Web Frontend Security

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V3.1.1 | 3 | Browser features written down | Pass | `docs/security/documented-decisions.md`, what a browser must be able to do |
| V3.2.1 | 1 | Answers shown in the wrong context | Pass | API answers are attachments with nosniff and a CSP that loads nothing; files open in a sandboxed frame |
| V3.2.2 | 1 | Text as text | Pass | `textContent` everywhere; Trusted Types on the console |
| V3.2.3 | 3 | DOM clobbering | Pass | module scripts, no named globals read from the page; no user HTML |
| V3.3.1 | 1 | Secure cookies | Pass | `__Host-` and Secure on the relay's cookie; Purser Cloud sets none |
| V3.3.2 | 2 | SameSite | Pass | Strict on the relay's cookie |
| V3.3.3 | 2 | __Host- prefix | Pass | yes; `test/relay-security-log.test.ts` |
| V3.3.4 | 2 | HttpOnly | Pass | yes on the session cookie |
| V3.3.5 | 3 | Cookie size | Pass | one short token |
| V3.4.1 | 1 | HSTS for a year | Pass | `cloud/src/baseHeaders.ts`, `worker/src/core.ts` COMMON_HEADERS |
| V3.4.2 | 1 | CORS fixed | Pass | no origin is echoed; only the public files allow any |
| V3.4.3 | 2 | Content Security Policy | Pass | every page has its own, with nonces or hashes (`cloud/src/baseHeaders.ts`, `worker/src/core.ts`) |
| V3.4.4 | 2 | nosniff | Pass | on every answer |
| V3.4.5 | 2 | Referrer policy | Pass | no-referrer on the console, strict on the site |
| V3.4.6 | 2 | No framing | Pass | frame-ancestors 'none' on every answer |
| V3.4.7 | 3 | CSP reports | **Fail** | no address takes them yet |
| V3.4.8 | 3 | Cross-Origin-Opener-Policy | Pass | same-origin (`cloud/src/baseHeaders.ts`) |
| V3.5.1 | 1 | Cross-site requests | Pass | the session travels in a header, which no other site can send; the relay checks the origin |
| V3.5.2 | 1 | Not without a preflight | Pass | JSON only, 415 for anything else (`test/cloud-content-type.test.ts`) |
| V3.5.3 | 1 | No change by GET | Pass | the route table says each method (`cloud/src/app.ts`) |
| V3.5.4 | 2 | Own host per application | Pass | site, Purser Cloud and the try-it deployment each have one |
| V3.5.5 | 2 | Messages between windows | Pass | origin and shape checked where one is used (the PDF frame) |
| V3.5.6 | 3 | No JSONP | Pass | none |
| V3.5.7 | 3 | No private data in scripts | Pass | scripts hold words and code only |
| V3.5.8 | 3 | Private files embedded elsewhere | Pass | bearer token needed, Cross-Origin-Resource-Policy same-origin |
| V3.6.1 | 3 | Outside scripts | Pass | none: every script, style and font is our own file |
| V3.7.1 | 2 | Supported technology | Pass | no plug-ins |
| V3.7.2 | 2 | Redirects elsewhere | Pass | only to addresses on a fixed list, or a client's own registered one |
| V3.7.3 | 3 | A word before leaving | **Fail** | links to other sites open without a notice |
| V3.7.4 | 3 | HSTS preload | **Fail** | the owner's choice, not made: it binds every subdomain |
| V3.7.5 | 3 | Old browsers | Pass | without passkeys the page says so and offers no weaker way to sign |

### V4 API and Web Service

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V4.1.1 | 1 | Content type and charset | Pass | on every answer |
| V4.1.2 | 2 | Redirect to https for pages only | Pass | the API answers over https only; Cloudflare redirects the pages' host |
| V4.1.3 | 2 | Headers set by the proxy | Pass | the address is Cloudflare's cf-connecting-ip, which a client cannot set |
| V4.1.4 | 3 | Only supported methods | Pass | 405 for any other (`cloud/src/app.ts`) |
| V4.1.5 | 3 | Signed messages | Pass | syncs signed with Ed25519 and ML-DSA-65 (`cloud/src/syncChannel.ts`); webhooks by HMAC |
| V4.2.1 | 2 | Message boundaries | Pass | Cloudflare's; no own HTTP parser |
| V4.2.2 | 3 | Content-Length | Pass | set by the platform |
| V4.2.3 | 3 | Connection headers in HTTP/2 | Pass | the platform's |
| V4.2.4 | 3 | CR and LF in headers | Pass | refused by the platform's Headers |
| V4.2.5 | 3 | Overlong addresses | Pass | path and query lengths limited before a request is made |
| V4.3.1 | 2 | GraphQL cost | N/A | no GraphQL |
| V4.3.2 | 2 | GraphQL introspection | N/A | no GraphQL |
| V4.4.1 | 1 | WebSocket over TLS | N/A | the Workers serve none |
| V4.4.2 | 2 | WebSocket origin | N/A | none |
| V4.4.3 | 2 | WebSocket tokens | N/A | none |
| V4.4.4 | 2 | WebSocket session | N/A | none |

### V5 File Handling

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V5.1.1 | 2 | File rules written down | Pass | `docs/pilot/sandbox.md` and the generated OpenAPI document: kinds and sizes |
| V5.2.1 | 1 | File size | Pass | 15 MB a document, 8 MB an e-invoice (`src/ap/inbox.ts`) |
| V5.2.2 | 1 | Type by content | Pass | the file's own first bytes decide (`src/lib/fileScan.ts`) |
| V5.2.3 | 2 | Archives | N/A | none is unpacked |
| V5.2.4 | 3 | Storage limit | Pass | per company (`cloud/src/storageQuota.ts`) |
| V5.2.5 | 3 | Links in archives | N/A | none is unpacked |
| V5.2.6 | 3 | Pixel floods | N/A | no image is taken as an invoice or drawn on the server |
| V5.3.1 | 1 | Uploads never run | Pass | stored under a hash, served as attachments |
| V5.3.2 | 1 | Paths | Pass | made by the code from hashes |
| V5.3.3 | 3 | Unpacking paths | N/A | none is unpacked |
| V5.4.1 | 2 | Names sent by users | Pass | a name with a path is refused or cleaned; the answer sets its own |
| V5.4.2 | 2 | Names in headers | Pass | plain ASCII names made by the code |
| V5.4.3 | 2 | Malware scan | Pass | own checks on every file, ClamAV where the company runs one (`src/ap/avScanner.ts`), refused files kept apart |

### V6 Authentication

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V6.1.1 | 1 | Defences written down | Pass | `docs/cloud.md`, Sessions and limits |
| V6.1.2 | 2 | Words not in passwords | N/A | no passwords |
| V6.1.3 | 2 | Every way in, written down | Pass | `docs/cloud.md` and `docs/security/roles.md` |
| V6.2.1 | 1 | Password length | N/A | no passwords |
| V6.2.2 | 1 | Password change | N/A | no passwords |
| V6.2.3 | 1 | Old password asked | N/A | no passwords |
| V6.2.4 | 1 | Common passwords | N/A | no passwords |
| V6.2.5 | 1 | Password make-up | N/A | no passwords |
| V6.2.6 | 1 | Password field | N/A | no passwords |
| V6.2.7 | 1 | Password managers | N/A | no passwords |
| V6.2.8 | 1 | Password as typed | N/A | no passwords |
| V6.2.9 | 2 | Long passwords | N/A | no passwords |
| V6.2.10 | 2 | Password rotation | N/A | no passwords |
| V6.2.11 | 2 | Context words | N/A | no passwords |
| V6.2.12 | 2 | Breached passwords | N/A | no passwords |
| V6.3.1 | 1 | Brute force | Pass | passkeys have nothing to guess; keys are 256 bits; limits per address |
| V6.3.2 | 1 | No default accounts | Pass | a platform admin is a named person with a passkey; the demo's public token reads made-up data only |
| V6.3.3 | 2 | More than one factor, hardware backed | Pass | a passkey with user verification for every signature and every change |
| V6.3.4 | 2 | No weaker side door | Pass | a provider sign-in reads only; money needs the passkey (`test/cloud-oidc.test.ts`) |
| V6.3.5 | 3 | Told of a strange sign-in | **Fail** | failed ones raise alarms for the operator; the person is not told of a new device |
| V6.3.6 | 3 | E-mail is no factor | Pass | a mailed link never signs in by itself |
| V6.3.7 | 3 | Told of changed sign-in details | Pass | owners hear of every new or removed passkey and key (`cloud/src/ownerNotice.ts`) |
| V6.3.8 | 3 | Who exists is not told | Pass | one answer for an unknown company, person or key (`test/cloud-auth.test.ts`) |
| V6.4.1 | 1 | First codes | Pass | random, once, and they end (invites, pilot keys) |
| V6.4.2 | 1 | No secret questions | Pass | none |
| V6.4.3 | 2 | Forgotten password | N/A | no passwords |
| V6.4.4 | 2 | A lost factor | Pass | two owners or a waiting time with notices (`cloud/src/recovery.ts`, `docs/security/approver-continuity.md`) |
| V6.4.5 | 3 | Warned before a key ends | Pass | 14 and 3 days before (`cloud/src/keyExpiry.ts`) |
| V6.4.6 | 3 | An admin cannot choose a person's factor | Pass | the operator can invite, never enrol for someone |
| V6.5.1 | 2 | Codes good once | Pass | invites, sign-in tickets and export links |
| V6.5.2 | 2 | Codes kept as hashes | Pass | yes, with 256 bits of chance |
| V6.5.3 | 2 | Codes from a secure source | Pass | `crypto.getRandomValues` |
| V6.5.4 | 2 | Enough chance | Pass | far above 20 bits |
| V6.5.5 | 2 | Codes end | Pass | minutes for sign-in, days for an invite |
| V6.5.6 | 3 | A factor can be ended | Pass | any passkey or key, by its owner or an owner |
| V6.5.7 | 3 | Face or finger only beside a device | Pass | the passkey on the device is the first factor |
| V6.5.8 | 3 | Time codes | N/A | none used |
| V6.6.1 | 2 | Codes by phone | N/A | none used |
| V6.6.2 | 2 | Bound to its request | Pass | the state and nonce of each sign-in |
| V6.6.3 | 2 | Guessing codes | Pass | limits, and codes too long to guess |
| V6.6.4 | 3 | Push approvals | N/A | a push only says that something waits; the approval is a passkey signature |
| V6.7.1 | 3 | Public keys kept safe | Pass | a passkey row in the engine carries a seal, and a changed one is refused (`cloud/src/integrityKeys.ts`; `src/passkey/seal.ts`) |
| V6.7.2 | 3 | Challenge length | Pass | 256 bits |
| V6.8.1 | 2 | Two providers, one person | Pass | the account is the provider with its subject, never the e-mail address |
| V6.8.2 | 2 | Signatures on assertions | Pass | always checked against the provider's own keys (`cloud/src/oidc.ts`) |
| V6.8.3 | 2 | SAML | N/A | none used |
| V6.8.4 | 2 | How strong the provider's check was | Pass | not trusted for anything but reading; `max_age` asked |

### V7 Session Management

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V7.1.1 | 2 | Session times written down | Pass | `docs/cloud.md`, Sessions: 15 or 30 minutes idle, 8 hours at most |
| V7.1.2 | 2 | Sessions side by side written down | Pass | `docs/security/documented-decisions.md`: any number, each with its own end, seen and ended by the person |
| V7.1.3 | 2 | Federated sessions written down | Pass | `docs/cloud.md`: Purser's session is its own |
| V7.2.1 | 1 | Checked on the server | Pass | every request (`cloud/src/auth.ts`) |
| V7.2.2 | 1 | No fixed session keys | Pass | each sign-in makes its own |
| V7.2.3 | 1 | Enough chance | Pass | 256 bits |
| V7.2.4 | 1 | New at each sign-in | Pass | yes |
| V7.3.1 | 2 | Idle end | Pass | `SESSION_IDLE_MS` |
| V7.3.2 | 2 | Longest life | Pass | `SESSION_ABSOLUTE_MS` |
| V7.4.1 | 1 | Sign-out ends it | Pass | the server refuses the token at once |
| V7.4.2 | 1 | Ended with the person | Pass | a removed or erased person's sessions stop |
| V7.4.3 | 2 | Others ended after a factor changes | Pass | removing a passkey ends that person's sessions and keys |
| V7.4.4 | 2 | Sign-out in sight | Pass | in the menu on every page |
| V7.4.5 | 2 | An admin can end sessions | Pass | an owner for a person; the operator by the platform freeze |
| V7.5.1 | 2 | Check again before account changes | Pass | a fresh passkey check (`cloud/src/stepUp.ts`) |
| V7.5.2 | 2 | See and end one's sessions | Pass | Settings, `GET /v1/sessions` |
| V7.5.3 | 3 | Check again for the sensitive | Pass | each payment is its own signature |
| V7.6.1 | 2 | Lifetime beside the provider's | Pass | Purser's own, never longer than 8 hours |
| V7.6.2 | 2 | No session without an act | Pass | a click and the provider's or the passkey's own prompt |

### V8 Authorization

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V8.1.1 | 1 | Rules written down | Pass | `docs/security/roles.md`, with every route |
| V8.1.2 | 2 | Rules per field | Pass | `docs/security/data-classification.md` says per field what it is; the rights are per function (V8.2.3) |
| V8.1.3 | 3 | Context in decisions written down | Pass | `docs/security/documented-decisions.md`, what counts besides who you are |
| V8.1.4 | 3 | How context decides, written down | Pass | `docs/security/documented-decisions.md`: context only makes it stricter |
| V8.2.1 | 1 | Rights per function | Pass | one route table with the right each needs (`cloud/src/app.ts`) |
| V8.2.2 | 1 | Rights per item | Pass | the tenant's id in every query; `test/cloud-tenancy-matrix.test.ts` |
| V8.2.3 | 2 | Rights per field | **Fail** | who may read an invoice reads all of it; there are no rights per field yet |
| V8.2.4 | 3 | Context changes what is allowed | **Fail** | only a key's network list and the guard's holds; no risk score per sign-in |
| V8.3.1 | 1 | Decided on the server | Pass | always |
| V8.3.2 | 3 | Changed rights count at once | Pass | roles are read on every request |
| V8.3.3 | 3 | The person's own rights | Pass | an agent or key never has more than whoever made it |
| V8.4.1 | 2 | Companies apart | Pass | `cloud/src/tenant.ts`, one Durable Object each |
| V8.4.2 | 3 | Admin behind several layers | **Fail** | a named key and its passkey; no check of the device or of risk |

### V9 Self-contained Tokens

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V9.1.1 | 1 | Tokens checked before they are read | Pass | HMAC or signature first (`cloud/src/crypto.ts`, `cloud/src/oidc.ts`) |
| V9.1.2 | 1 | Allowed algorithms only | Pass | one fixed algorithm per kind of token; "none" and others refused |
| V9.1.3 | 1 | Keys from known places | Pass | the provider's own published keys at a fixed address; never one named in the token |
| V9.2.1 | 1 | Times in the token | Pass | expiry and issue time checked |
| V9.2.2 | 2 | The right kind of token | Pass | each kind has its own tag and shape |
| V9.2.3 | 2 | For this service | Pass | audience checked |
| V9.2.4 | 2 | One key, several audiences | Pass | each token names its audience |

### V10 OAuth and OIDC

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V10.1.1 | 2 | Tokens go only where needed | Pass | provider tokens stay in the Worker, sealed (`cloud/src/connect.ts`) |
| V10.1.2 | 2 | Answers belong to the flow that asked | Pass | state and nonce, good once |
| V10.2.1 | 2 | Cross-site protection in the code flow | Pass | state, and PKCE where the provider has it |
| V10.2.2 | 2 | Mix-up of providers | Pass | one state per provider, and its issuer checked |
| V10.2.3 | 3 | Only the scopes needed | Pass | openid and e-mail for a sign-in; reading rights for a connection |
| V10.3.1 | 2 | Token meant for this API | Pass | an access token names Purser's own resource (`cloud/src/claude/oauth.ts`) |
| V10.3.2 | 2 | Rights from the token | Pass | the connector key it names decides; it can only read or propose |
| V10.3.3 | 2 | Who the token is for | Pass | the key and its company |
| V10.3.4 | 2 | Strength the action needs | Pass | money needs the passkey, whatever the token |
| V10.3.5 | 3 | Stolen tokens useless to others | **Fail** | an access token is a bearer token; no proof of possession yet |
| V10.4.1 | 1 | Redirect addresses exact | Pass | compared as text with the registered ones |
| V10.4.2 | 1 | Code good once | Pass | deleted as it is used |
| V10.4.3 | 1 | Code short-lived | Pass | one minute since 25 December 2026 |
| V10.4.4 | 1 | Only the grants needed | Pass | authorization code only |
| V10.4.5 | 1 | Refresh token replay | N/A | no refresh tokens are given |
| V10.4.6 | 2 | PKCE required | Pass | S256 only |
| V10.4.7 | 2 | Open registration | Pass | addresses checked, the client's name shown with its address, and limits per address |
| V10.4.8 | 2 | Refresh tokens end | N/A | none are given |
| V10.4.9 | 2 | Revoked by the person | Pass | ending the connector key ends every token of it |
| V10.4.10 | 2 | Confidential clients | N/A | public clients only |
| V10.4.11 | 2 | Only the scopes needed | Pass | one scope, bounded by the key |
| V10.4.12 | 3 | Response mode | Pass | query only |
| V10.4.13 | 3 | Pushed authorization requests | **Fail** | not offered; the clients that connect do not send them |
| V10.4.14 | 3 | Sender-bound access tokens | **Fail** | the same as V10.3.5 |
| V10.4.15 | 3 | Authorization details | N/A | not used |
| V10.4.16 | 3 | Strong client authentication | **Fail** | clients are public, with PKCE |
| V10.5.1 | 2 | ID token replay | Pass | nonce checked and used once |
| V10.5.2 | 2 | Person by sub | Pass | the provider with its subject |
| V10.5.3 | 2 | Issuer cannot be swapped | Pass | the issuers are fixed in the code |
| V10.5.4 | 2 | Audience of the ID token | Pass | checked against the client's id |
| V10.5.5 | 2 | Back-channel sign-out | N/A | not used |
| V10.6.1 | 2 | OpenID provider modes | N/A | Purser is no OpenID provider |
| V10.6.2 | 2 | OpenID provider sign-out | N/A | Purser is no OpenID provider |
| V10.7.1 | 2 | Consent each time | Pass | the consent page asks for a connector key every time |
| V10.7.2 | 2 | Clear consent | Pass | the client's name, its address and what it may do |
| V10.7.3 | 2 | See and take back | Pass | Settings, Connect your AI |

### V11 Cryptography

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V11.1.1 | 2 | Key policy | Pass | `docs/security/key-management.md` |
| V11.1.2 | 2 | Inventory of keys and algorithms | Pass | `docs/security/cbom.cdx.json`, `docs/security/key-management.md` |
| V11.1.3 | 3 | Finding cryptography | Pass | `scripts/cbom.ts` finds every use; a new one fails the test |
| V11.1.4 | 3 | Plan to post-quantum | Pass | `docs/security/post-quantum.md`, `docs/evidence/pq-readiness.json` |
| V11.2.1 | 2 | Known implementations | Pass | WebCrypto, Node's crypto, noble and libcrux; the hybrid combiner and Purser's own formats are small, open and tested |
| V11.2.2 | 2 | Algorithms can change | Pass | `src/config/cryptoAgility.ts`, `test/crypto-agility.test.ts` |
| V11.2.3 | 2 | 128 bits at least | Pass | P-256, Ed25519, AES-256, ML-DSA-65, SHA-256 |
| V11.2.4 | 3 | Constant time | Pass | `docs/security/timing-review.md` |
| V11.2.5 | 3 | Fails closed | Pass | `docs/security/crypto-error-handling.md` |
| V11.3.1 | 1 | No weak modes | Pass | none |
| V11.3.2 | 1 | Approved ciphers | Pass | AES-256-GCM |
| V11.3.3 | 2 | Sealed data cannot be changed unseen | Pass | authenticated encryption, with its place bound in |
| V11.3.4 | 3 | Nonces once | Pass | random 96 bits, a fresh data key where many are made |
| V11.3.5 | 3 | Encrypt then MAC | N/A | authenticated modes only |
| V11.4.1 | 1 | Hashes | Pass | SHA-256 and up |
| V11.4.2 | 2 | Password hashing | N/A | no passwords |
| V11.4.3 | 2 | Hashes in signatures | Pass | 256 bits and up |
| V11.4.4 | 2 | Keys from a passphrase | Pass | scrypt for the runner's vault (`src/vault`) |
| V11.5.1 | 2 | Secure chance | Pass | `test/randomness.test.ts` |
| V11.5.2 | 3 | Chance under load | Pass | the platform's generator |
| V11.6.1 | 2 | Approved key making and signing | Pass | ES256, Ed25519, ML-DSA |
| V11.6.2 | 3 | Key exchange | Pass | X25519 with ML-KEM-768, in our own channels |
| V11.7.1 | 3 | Encrypted memory | **Fail** | not offered by Workers; the runner on Purser OS has it only on hardware that does |
| V11.7.2 | 3 | Little in the open | Pass | a file is opened for one request and never written back unsealed |

### V12 Secure Communication

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V12.1.1 | 1 | TLS versions | **Fail** | purseragent.com takes 1.2 and up; the try-it site on workers.dev takes 1.0 and 1.1 and cannot be set |
| V12.1.2 | 2 | Cipher suites | **Fail** | the same scan (`docs/evidence/tls-scan-2026-12-05.json`); our own domain is not scanned from outside yet |
| V12.1.3 | 2 | Client certificates | N/A | none taken |
| V12.1.4 | 3 | Revocation | **Fail** | Cloudflare's; no scan on record says stapling is on |
| V12.1.5 | 3 | Encrypted Client Hello | **Fail** | Cloudflare's; not checked |
| V12.2.1 | 1 | TLS everywhere outside | Pass | https only |
| V12.2.2 | 1 | Publicly trusted certificates | Pass | Cloudflare's |
| V12.3.1 | 2 | TLS on every connection | Pass | in and out; an http address is refused (`src/lib/outboundPolicy.ts`) |
| V12.3.2 | 2 | Certificates checked | Pass | by the platform; failures logged (`src/lib/tlsFailures.ts`) |
| V12.3.3 | 2 | Between own services | Pass | https or Cloudflare's service bindings |
| V12.3.4 | 2 | Trusted certificates inside | Pass | the notaries' keys are pinned besides TLS |
| V12.3.5 | 3 | Services know each other | Pass | signed requests and pinned keys |

### V13 Configuration

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V13.1.1 | 2 | Connections written down | Pass | `docs/security/data-flows.md`, `docs/compliance/third-parties.md` |
| V13.1.2 | 3 | Connection limits written down | Pass | `docs/security/documented-decisions.md`, connections: six at a time, and what waits |
| V13.1.3 | 3 | Resources per service written down | Pass | `docs/security/documented-decisions.md`: the longest wait per service and what happens after it |
| V13.1.4 | 3 | Secrets with their period | Pass | `docs/security/key-management.md`, the inventory's crypto-period |
| V13.2.1 | 2 | Service to service | Pass | signed requests, short tokens at Airwallex |
| V13.2.2 | 2 | Least right | Pass | a key per role at the bank (`test/airwallex-key-scopes.test.ts`) |
| V13.2.3 | 2 | No default service keys | Pass | none |
| V13.2.4 | 2 | Allowed outside addresses | Pass | `cloud/src/egress.ts`, `src/lib/outboundPolicy.ts` |
| V13.2.5 | 2 | The server's own list | Pass | the same list, in the Worker and the runner |
| V13.2.6 | 3 | As documented per connection | Pass | the same page names the code of each limit |
| V13.3.1 | 2 | Secrets in a store | Pass | Cloudflare's secrets and the owner's keychain or KMS |
| V13.3.2 | 2 | Who can reach a secret | Pass | per Worker, and one person today |
| V13.3.3 | 3 | All signing in a vault | **Fail** | approvals in the person's own secure chip; the Worker's session and sealing keys are in its memory |
| V13.3.4 | 3 | Secrets that end by themselves | **Fail** | admin, sync and API keys do; the relay's and the session secret are changed by hand |
| V13.4.1 | 1 | No source control files served | Pass | the bundle holds none; `test/cloud-worker-first.test.ts` |
| V13.4.2 | 2 | No debug mode | Pass | none exists |
| V13.4.3 | 2 | No directory listing | Pass | none |
| V13.4.4 | 2 | No TRACE | Pass | 405 |
| V13.4.5 | 2 | Papers and monitors meant to be public | Pass | the OpenAPI document is public on purpose; the rest needs a right |
| V13.4.6 | 3 | Version details | Pass | only our own commit in the health answer, on purpose |
| V13.4.7 | 3 | Only known files served | Pass | a list of assets |

### V14 Data Protection

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V14.1.1 | 2 | Data classified | Pass | `docs/security/data-classification.md` |
| V14.1.2 | 2 | What each class needs | Pass | the same page |
| V14.2.1 | 1 | Nothing sensitive in an address | Pass | export links carry a one-time token; account numbers never |
| V14.2.2 | 2 | Not cached on servers | Pass | no-store |
| V14.2.3 | 2 | Not sent to strangers | Pass | no trackers; the model gets an invoice only where the company allows it |
| V14.2.4 | 2 | Protections as written | Pass | sealing, retention, logs and rights per class |
| V14.2.5 | 3 | Caches hold only public files | Pass | the site's pages and assets |
| V14.2.6 | 3 | As little as needed | Pass | the last four digits of an account, unless the task needs all |
| V14.2.7 | 3 | Deleted on time | Pass | `docs/privacy/retention.md`, a daily job |
| V14.2.8 | 3 | Metadata in files | **Fail** | an invoice is kept as it came: it is the company's record, and its metadata is not removed or asked about |
| V14.3.1 | 1 | Cleared at sign-out | Pass | browser storage emptied, and the answer tells the browser to drop its cache since 25 December 2026 |
| V14.3.2 | 2 | Not cached in the browser | Pass | no-store |
| V14.3.3 | 2 | Nothing sensitive in browser storage | Pass | `test/cloud-console-storage.test.ts` |

### V15 Secure Coding and Architecture

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V15.1.1 | 1 | Times to fix known holes | Pass | `docs/security/policies/vulnerability-management.md` |
| V15.1.2 | 2 | List of parts | Pass | `docs/security/sbom.cdx.json` |
| V15.1.3 | 2 | Heavy work written down | Pass | `docs/cloud.md`: reading, exports and the daily jobs |
| V15.1.4 | 3 | Risky parts named | Pass | `docs/security/tcb.md` |
| V15.1.5 | 3 | Dangerous functions named | Pass | `docs/security/code-scan.json` |
| V15.2.1 | 1 | Within those times | Pass | OSV and npm audit on every pull request |
| V15.2.2 | 2 | Against heavy work | Pass | budgets per company and per day; queues |
| V15.2.3 | 2 | Only what is needed | Pass | no samples or test routes in production (`cloud/src/worker.ts` noSamples) |
| V15.2.4 | 3 | Parts from where we think | Pass | lockfile hashes, one registry (`docs/security/policies/package-threats.md`) |
| V15.2.5 | 3 | Extra walls round the dangerous | Pass | PDF drawing in a sandboxed frame, the model without rights |
| V15.3.1 | 1 | Only the fields needed | Pass | each answer names its fields |
| V15.3.2 | 2 | Redirects not followed | Pass | manual on every outbound call that takes an address |
| V15.3.3 | 2 | No extra fields | Pass | strict zod objects |
| V15.3.4 | 2 | The caller's address | Pass | Cloudflare's own header |
| V15.3.5 | 2 | Types and equality | Pass | TypeScript strict and === |
| V15.3.6 | 2 | Prototype pollution | Pass | Maps, own keys only, null-prototype objects (`cloud/src/claude/awxCodemode.ts`) |
| V15.3.7 | 2 | The same field twice | Pass | refused in e-invoices; the first in a query is the one used |
| V15.4.1 | 3 | Shared memory between threads | N/A | none |
| V15.4.2 | 3 | Check and act as one | Pass | guards in the same commit (`cloud/src/tenant.ts`) |
| V15.4.3 | 3 | Locks that end | Pass | short leases with an end |
| V15.4.4 | 3 | Fair shares | Pass | limits per company and for strangers |

### V16 Security Logging and Error Handling

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V16.1.1 | 2 | List of logs | Pass | `docs/security/documented-decisions.md`, the list of logs |
| V16.2.1 | 2 | When, where, who, what | Pass | `cloud/src/log.ts`, `cloud/src/securityLog.ts` |
| V16.2.2 | 2 | One time | Pass | UTC everywhere |
| V16.2.3 | 2 | Logs only where listed | Pass | that list is all of them |
| V16.2.4 | 2 | One format | Pass | JSON lines |
| V16.2.5 | 2 | Sensitive data in logs | Pass | redacted (`src/lib/redact.ts`); addresses cut to their network |
| V16.3.1 | 2 | Sign-ins logged | Pass | good and failed |
| V16.3.2 | 2 | Refusals and data access logged | Pass | `data.access` for personal and financial reads |
| V16.3.3 | 2 | Attempts to get round | Pass | refusals, planted keys and limits, with alarms |
| V16.3.4 | 2 | Unexpected errors | Pass | and TLS failures |
| V16.4.1 | 2 | No forged lines | Pass | JSON encoding; control characters cut |
| V16.4.2 | 2 | Logs kept from change | Pass | append-only by triggers, and a hash chain per company |
| V16.4.3 | 2 | A copy elsewhere | Pass | `cloud/src/evidenceSink.ts`, where the company sets one |
| V16.5.1 | 2 | Plain errors | Pass | a reference number, never the inside |
| V16.5.2 | 2 | Works on when others fail | Pass | holds and retries; the code's plan when the model is away |
| V16.5.3 | 2 | Fails closed | Pass | a check that cannot run refuses the payment |
| V16.5.4 | 3 | Last handler | Pass | every request, job and queue message |

### V17 WebRTC

| Requirement | Level | What it is about | Verdict | What it rests on |
|---|---|---|---|---|
| V17.1.1 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.1.2 | 3 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.1 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.2 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.3 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.4 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.5 | 3 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.6 | 3 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.7 | 3 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.2.8 | 3 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.3.1 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |
| V17.3.2 | 2 | WebRTC | N/A | Purser has no calls, video or WebRTC |

## How this was made

The 345 ids and their levels are those of OWASP's own list (`OWASP_Application_Security_Verification_Standard_5.0.0_en.csv`, SHA-256 `98c8fe911b9edb403af8ee05d3ce8201ecac2659e313b053890a62847cdcf680`). The requirement texts are OWASP's (CC BY-SA 4.0) and are not copied: each row says in our words what it is about; read the full text in the standard. Claude (an AI model) decided each verdict on 25 December 2026 by reading this repository, with no penetration test. The page is written by `npm run asvs5` from [asvs5.json](asvs5.json); `test/asvs5.test.ts` checks that every id is there once at its level, that the counts add up and that every file named exists. Have it checked by someone independent before relying on it.
