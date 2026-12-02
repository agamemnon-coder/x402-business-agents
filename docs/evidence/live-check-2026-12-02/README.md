# Live check, 2 December 2026 (v1.7.0, main 43a423c8)

Both live hosts at main 43a423c8 (built 2026-12-02T14:41:36Z): the site, https://kit11.max-31b.workers.dev, and Purser
Cloud, https://purser-try.max-31b.workers.dev. Run from a cloud sandbox between 15:00 and 15:20 UTC. Read-only
apart from the walks of /try, which made test companies on the demo's simulated bank (test money only). No key or
secret was used: the Alta testnet RPC URL was left unset, so verify-all's chain checks say "could not run here".

| Record | What it proves |
|---|---|
| [pages.json](pages.json) | 27 public pages (the site's sitemap and `/`; Purser Cloud's `/`, `/try`, `/api`, `/mcp`) at 360, 768 and 1440 px, light and dark (162 visits): all answered 200, with 0 console errors, 0 CSP violations, 0 failed requests and 0 images without alt. 2 visits overflowed sideways: `/api` at 360 px, light and dark (the operationId `postV1AdminTenantsByIdRecoveryByRequestApprove` in running text, 31 px too wide), fixed in cloud/src/discovery.ts on this branch (test/api-reference-wrap.test.ts). Tap targets under 44 px are listed per visit. 474 links fetched once: 451 answered; the 23 that did not are github.com blob pages (503 to the burst) and youtu.be (no answer through the sandbox proxy); all 21 GitHub targets exist at main. |
| [try-walk-1440-light.json](try-walk-1440-light.json), [try-walk-390-dark.json](try-walk-390-dark.json) | /try walked as a visitor with Chromium's virtual passkey (CDP WebAuthn): start, the sample invoice read and checked, the payment proposed, the passkey made, the exact terms signed and paid on the simulated bank, then the same signature with one cent more: refused ("Payment refused. Nothing was paid."). Every /v1 answer 2xx, no console error, no sideways scroll, at both sizes. |
| [../try-timed-2026-12-02.json](../try-timed-2026-12-02.json) | 3 timed runs by scripts/try-timed.ts (fixed on this branch for /try's product frame): 3 paid, 3 one-cent changes refused, each refusal's proof bundle VALID (src/proof/bundle.ts). The product frame offers the paid proof's download only at the finish, so `paid_bundle_valid` is null. |
| [api-smoke.json](api-smoke.json) | `/v1/health` (ok, build 43a423c8, and `security.ok: false`, see below), the site's `/health`, the served OpenAPI 3.1, GET `/mcp` with Accept text/html (the help page), POST `/mcp` tools/list without a token (the tools) and tools/call without one (401 with the OAuth challenge), the A2A agent card (unsigned, and it says so: PURSER_CLOUD_CARD_KEY is not set), http to https 301 on both hosts, HEAD on the icons: 15 of 15 pass. |
| [pq-tls.jsonl](pq-tls.jsonl) | `npm run pq-tls-check -- --json --allow-unmeasured`: both hosts negotiate X25519MLKEM768 in TLS 1.3 (offered alone; Cloudflare's trace says kex=X25519MLKEM768), through the sandbox proxy's CONNECT tunnel, certificate verified against Node's own root store. |
| [observatory.json](observatory.json) | MDN HTTP Observatory, as .github/workflows/observatory.yml runs it: both hosts A+ (135), 12 tests passed, 0 failed. |
| [verification-2026-12-02.md](verification-2026-12-02.md) | `npm run verify-all` without the RPC URL: 138 passed, 5 could not run here, 0 failed (kept here, not in docs/evidence/ where the evidence wall takes the newest report: without the RPC URL it reads no Alta transaction, so it does not replace the fuller 20 Nov report on /proof). Its first run on this day read 4 FAILs that were verify-all's own patterns, not the page: /proof now says "… decisions by Claude in the main run, 0 fallbacks, …", which the old patterns missed; fixed on this branch (src/cli/verifyAllFormat.ts, test/verify-all-format.test.ts). |
| [../fuzz-2026-12-02/fuzzing.md](../fuzz-2026-12-02/fuzzing.md) | `npm run fuzz -- --scale 0.1 --seed 20261202`: 17 properties, 31,535 runs, 17 held, 0 failed. |

## Purser Cloud's `security.ok: false`

`/v1/health` shows `security.ok: false` when any `alarm.raised` row in the platform's security log is younger than 24
hours (cloud/src/securityLog.ts `securityAlarms`), or when the database does not answer. A row is written when, in one
fixed window across all callers, events reach a rule's threshold (src/lib/securityEvents.ts `DEFAULT_ALARM_RULES`):
auth_failures 50 in 10 minutes (401s, passkey and admin failures, bad webhook signatures), access_denied 50 (403s),
rate_limited 200 (429s), and 1 for each tamper.alarm or integrity.alarm. Which rule fired is only in the platform
admin's security log, which this check cannot read.

What the code shows for this release's own traffic:

- The deploy's check reads `/v1/health` only; the http to https redirect, `HEAD` on icons and fonts, the `/mcp` help
  page, the agent card and the OpenAPI answer 2xx or 3xx: no security event. Purser Cloud takes no CSP reports.
  `POST /mcp` without a token answers tools/list publicly and its 401 otherwise is exempt (cloud/src/securityAudit.ts).
- /try's two integrity alarms (a test company's first audit checkpoint; a confirmation with no alert target) stopped
  being alarms in v1.7.0 (test/try-integrity-noise.test.ts). Rows that the release before it wrote stay in the 24-hour
  window: the flag cannot clear before 24 hours after the last of them, whatever this release does.
- One rule was still tripped by the demo's own page: a /try page whose poller outlives its 15-minute session gets one
  401 and renews; each was an auth.failure toward auth_failures, so 50 phones started together at an event raised it a
  quarter of an hour later. Fixed on this branch: such a 401 (a session this cloud signed itself, for a test company)
  is logged with `alarm: "no: a /try test company's own session expired"` and counted toward no alarm; forged tokens
  and a product company's expired session still count (test/try-session-alarm.test.ts).
