<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Security decisions, written down

**Sessions, browsers, context, connections and logs: what Purser decided, and where the code does it.**

[Sessions](#sessions-side-by-side) · [Browsers](#what-a-browser-must-be-able-to-do) · [Context](#what-counts-besides-who-you-are) · [Connections](#connections-to-other-services) · [Logs](#the-list-of-logs) · [ASVS 5.0](asvs-5.md)

</div>

OWASP ASVS 5.0 asks that some decisions stand on paper and not only in code. These are the ones that had no page of
their own. Each names the code that does it; when the code changes, this page changes with it. Test money only.

## Sessions side by side

- A person may have any number of sessions, one per browser. There is no lower limit, because a second device is how a
  lost one is ended. Each has its own end: 15 minutes idle for an owner or CFO, 30 for the other roles, 8 hours at most
  (`cloud/src/auth.ts` `SESSION_IDLE_MS`, `SESSION_ABSOLUTE_MS`).
- The person sees all of them in Settings and ends any one (`GET /v1/sessions`, `DELETE /v1/sessions/{id}`). Signing
  out ends all of them. Removing or erasing the person ends all of them.
- A session alone changes nothing sensitive: that asks the passkey again (`cloud/src/stepUp.ts`), and each payment is
  its own signature.

## What a browser must be able to do

| Purser needs | Without it |
|---|---|
| Passkeys (WebAuthn) | the page says so; there is no weaker way to sign or approve |
| JavaScript modules and WebCrypto | the page stays empty but for its first line; nothing can be done |
| https with HSTS | the browser refuses to connect |
| Content Security Policy, nosniff, frame-ancestors | the page works, with fewer walls against injected script |
| Trusted Types | not every browser has it; where it is missing, text is still written as text only |

The server decides everything that counts, so an old browser can show less and never allow more.

## What counts besides who you are

| What | Where it decides | What it does |
|---|---|---|
| The address a key is used from | `cloud/src/app.ts`, a key's allowed networks | outside the list the key is refused |
| How fast and how often | limits per address, key and company (`cloud/src/auth.ts` `withinRate`, `worker/src/edgeLimit.ts`) | 429, and a security event |
| How long ago the passkey was used | `cloud/src/stepUp.ts` | a sensitive change asks it again |
| Hours of the company | Sentinel Guard, only when the company gave its hours (`src/guard/detectors.ts` `WORK_HOURS_SETTING`) | an alarm; it holds, it never lets go |
| An unusual amount, account or supplier | the engine's checks and the second signature (`src/policy/fourEyes.ts`) | a person looks, or two sign |

Context only ever makes Purser stricter. Nothing about a place, a time or a device lets a payment pass that the rules
would hold. Purser does not score people: there is no risk score per sign-in, and that is a gap by choice (ASVS V8.2.4).

## Connections to other services

Every address Purser calls is on a list (`cloud/src/egress.ts`, `src/lib/outboundPolicy.ts`). A Worker opens at most six
connections at a time (Cloudflare's own limit); a seventh waits. No connection is kept open between requests.

| Service | Waits at most | When it does not answer |
|---|---|---|
| Airwallex, from the engine | 30 seconds a call (`src/airwallex/client.ts`) | the payout stays SUBMITTING and is looked up under its own request id; never sent again |
| Airwallex, for a page | 12 seconds (`cloud/src/awxLive.ts`) | the page shows the last answer and its time |
| Claude, reading a second time | 120 seconds (`src/ap/secondReader.ts`) | the invoice waits for a person |
| Claude, Ask Purser | 25 seconds (`cloud/src/ask/model.ts`) | the answer comes from the documents alone |
| Workers AI | 20 seconds (`cloud/src/ask/fallback.ts`) | the same |
| Sign-in providers | 10 seconds (`cloud/src/oidc.ts`) | the sign-in stops; the passkey still works |
| Mail, chat and phone alerts | 8 to 10 seconds (`cloud/src/alerts.ts`, `cloud/src/chatHooks.ts`, `cloud/src/alarmPush.ts`) | tried again by the queue, and said in the portal |
| A company's evidence copy | 8 seconds (`cloud/src/evidenceSink.ts`) | tried again; the hash chain stays whole |
| The EU's sanctions list | 120 seconds, once a day, and again three hours after an attempt that got no file (`cloud/src/sanctionsFetch.ts`, `cloud/src/askAgain.ts`) | yesterday's list counts; when it is too old, payments stop |
| The FIDO Alliance's list of unsafe kinds of key | 120 seconds, the same rhythm (`cloud/src/keyModelsFetch.ts`) | the last good list counts; no key stops because the list is late |
| Reading a PDF | stopped at its limit (`src/ap/pdfText.ts` `PDF_MAX_MS`) | the invoice waits for a person |

## The list of logs

| Log | What is in it | Where, how long | Who reads it |
|---|---|---|---|
| Security log, Purser Cloud | sign-ins, refusals, limits, key and role changes, reads of personal and financial data, alarms; addresses cut to their network | D1, append-only, 365 days (`cloud/src/securityLog.ts`) | the company its own part; the platform admin all, with a passkey |
| Security log, the site and relay | the same for the relay | its Durable Object, 90 days at least (`worker/src/core.ts`) | the platform admin |
| Audit log of a company | every decision and payment, each row holding the hash of the one before | the company's engine and D1, as long as its books (`src/audit/log.ts`) | the company; its auditor by link |
| Workers Logs | one JSON line a request or event, without a body, a key or an account number | Cloudflare, as long as Cloudflare keeps them (`cloud/src/log.ts`, `cloud/wrangler.jsonc`) | the platform admin's Cloudflare account |
| A company's own copy | its security events and signed checkpoints | the company's own storage, when it sets one (`cloud/src/evidenceSink.ts`) | the company |

Nothing else is written. A key, a token, a passkey's secret or a whole account number is in none of them
(`src/lib/redact.ts`). All times are UTC.
