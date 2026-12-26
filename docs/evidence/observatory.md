<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Website security grade: Mozilla HTTP Observatory

**Both public test sites grade A+ (135 of 100), 12 of 12 tests passed, 0 failed (30 November 2026).**

[![Mozilla Observatory: kit11](https://img.shields.io/mozilla-observatory/grade/kit11.max-31b.workers.dev?style=flat-square&labelColor=0b1c2c&label=observatory%2C%20kit11)](https://developer.mozilla.org/en-US/observatory/analyze?host=kit11.max-31b.workers.dev)&nbsp;[![Mozilla Observatory: purser-try](https://img.shields.io/mozilla-observatory/grade/purser-try.max-31b.workers.dev?style=flat-square&labelColor=0b1c2c&label=observatory%2C%20purser-try)](https://developer.mozilla.org/en-US/observatory/analyze?host=purser-try.max-31b.workers.dev)&nbsp;[![observatory](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/observatory.yml/badge.svg)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/observatory.yml)

[Results](#results) · [Every test](#every-test) · [Not graded, optional](#not-graded-optional-hardening) · [Every night](#every-night)

</div>

[Mozilla HTTP Observatory](https://developer.mozilla.org/en-US/observatory) fetches a site's front page and grades the
HTTP headers that protect it. It was run through its public v2 API
(`POST https://observatory-api.mdn.mozilla.net/api/v2/scan?host=<host>`) on our own two public test sites only, on 30
November 2026 at 14:40 UTC. Only the host name is sent; the scan is Mozilla's own fetch of a public page. Test money
only.

## Results

| Site | Grade | Score | Tests passed | Tests failed | Public result |
|---|---|---|---|---|---|
| https://kit11.max-31b.workers.dev (the relay Worker: the site, /try/sign) | **A+** | 135 | 12 | 0 | [observatory, kit11](https://developer.mozilla.org/en-US/observatory/analyze?host=kit11.max-31b.workers.dev) |
| https://purser-try.max-31b.workers.dev (Purser Cloud: /try) | **A+** | 135 | 12 | 0 | [observatory, purser-try](https://developer.mozilla.org/en-US/observatory/analyze?host=purser-try.max-31b.workers.dev) |

A+ is Observatory's highest grade; a score above 100 comes from the bonus points below. The README's badge is
shields.io's live reading of the kit11 result, so it changes if the grade does.

## Every test

The same results on both sites (`GET /api/v2/analyze?host=<host>`):

| Test | Pass | Result | Points |
|---|---|---|---|
| Content Security Policy | yes | `csp-implemented-with-no-unsafe-default-src-none` | +10 |
| Cookies | not graded | `cookies-not-found` (the front page sets none) | 0 |
| Cross-Origin-Embedder-Policy | yes | `coep-not-implemented` | 0 |
| Cross-Origin-Opener-Policy | yes | `coop-implemented-with-same-origin` | +10 |
| Cross-origin resource sharing | yes | `cross-origin-resource-sharing-not-implemented` | 0 |
| Redirection | yes | `redirection-all-redirects-preloaded` | 0 |
| Referrer-Policy | yes | `referrer-policy-private` | +5 |
| Strict-Transport-Security | yes | `hsts-preloaded` | +5 |
| Subresource Integrity | not graded | `sri-not-implemented-but-all-scripts-loaded-from-secure-origin` | 0 |
| X-Content-Type-Options | yes | `x-content-type-options-nosniff` | 0 |
| X-Frame-Options | yes | `x-frame-options-implemented-via-csp` (`frame-ancestors 'none'`) | +5 |
| Cross-Origin-Resource-Policy | not graded | `corp-not-implemented` | 0 |

No test failed, so nothing needed a fix for the grade.

## Not graded: optional hardening

Two headers Observatory lists without grading, the same two OWASP ZAP reports as Low
([dast-zap-2026-11-19.md](dast-zap-2026-11-19.md), rule 90004, accepted there with the reason). If they are ever added,
they belong in the Worker's and Purser Cloud's shared response headers (the owners of `worker/src` and `cloud/src`):

- `Cross-Origin-Resource-Policy: same-site` on every response: no other site could load our pages or assets as
  subresources. Nothing of ours is loaded from another origin.
  **Added in the code on 25 December 2026** (`src/lib/resourcePolicy.ts`: `same-origin`, and `cross-origin` for pictures,
  redirects and files any origin may read); the table above is the scan of its day, before that change was deployed.
- `Cross-Origin-Embedder-Policy: require-corp` on the pages: together with the COOP already sent it makes a page
  cross-origin isolated. Safe here because the CSP loads nothing from another origin; no page needs it today.

## Every night

[observatory.yml](../../.github/workflows/observatory.yml) asks for a fresh scan of both sites every night and on demand,
and fails when a site grades below A or fails any test. Read-only; nothing but the host name is sent.
