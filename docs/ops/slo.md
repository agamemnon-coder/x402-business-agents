<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../assets/brand/purser-mark-dark.svg"><img src="../assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Service level objectives

**The objectives for Purser Cloud, their error budgets, the probe that runs, and the paid monitor that does not.**

[![SLOs: 6, targets](https://img.shields.io/badge/SLOs-6%2C_targets-007f78?style=flat-square&labelColor=0b1c2c)](#the-objectives)&nbsp;[![Probe: runs](https://img.shields.io/badge/probe-runs-007f78?style=flat-square&labelColor=0b1c2c)](#the-monitor-that-runs-5-december)&nbsp;[![Test money only](https://img.shields.io/badge/money-test_only-007f78?style=flat-square&labelColor=0b1c2c)](../go-live.md)

[Objectives](#the-objectives) · [Error budget](#error-budget-policy) · [Monitor](#the-external-monitor) · [Record](#record)

</div>

## Document control

| Owner | Version | Written | Review by |
|---|---|---|---|
| The maintainer | 1.1: the probe runs | 30 November 2026; 24 December 2026 | After the first full month measured, and at least on 30 May 2027 |

> [!IMPORTANT]
> **Objectives, not promises.** A probe runs every five minutes, and its results are public as data at
> [purseragent.com/status/uptime.json](https://purseragent.com/status/uptime.json); the page
> [/status](https://purseragent.com/status) shows other checks, once an hour. No full month has been written up here. Purser Cloud's
> public test preview carries no service level agreement and no customer relies on it. These objectives are what the
> owner would watch before a pilot; a contract may promise less ([templates/pilot-agreement.md](../compliance/templates/pilot-agreement.md)
> promises none).

## The objectives

Measured over a rolling 30 days, from outside (the monitor below), for the hosted preview at
`https://purser-try.max-31b.workers.dev` until the product's own deployment has a public host.

| # | Indicator (SLI) | Objective (SLO) | Error budget, 30 days | How it is measured |
|---|---|---|---|---|
| 1 | **Availability of `GET /v1/health`**: share of checks answering 200 within 5 seconds | **99.5%** | 0.5%: about **3 h 36 min** a month | A check every minute from at least two regions; a check fails on a non-200, a timeout or a TLS error |
| 2 | **MCP `initialize` latency**: the time to a complete answer to an MCP `initialize` request on `/mcp` | **p95 under 800 ms** | 5% of checks may be slower; the objective is missed when p95 is above 800 ms over the window | A check every 5 minutes: `POST /mcp` with an `initialize` body and a dedicated read-only key of the demo company |
| 3 | **`/try` latency**: the time to the full HTML of the hands-on demo's page | **p95 under 1,500 ms** | As above, over 1,500 ms | A check every 5 minutes: `GET /try/full` (`/try` itself is a redirect to it since 23 December), no cookie, no key |
| 4 | **Approval correctness**: share of payments executed in the window whose approval signed exactly the SHA-256 of the terms run, and whose stored terms still hash to it | **100%** (every one) | **None**: one miss is a breach, named by its proposal id | `npm run slo:money` ([`moneySli.ts`](../../src/ops/moneySli.ts)) from the ledger |
| 5 | **Reconciliation**: share of reconciliations in the window that found no difference, and the longest gap between them | **100% clean, no gap over 3 hours** | **None**; no run in the window is "not measured", never met | as above |
| 6 | **Pay once**: bills paid more than once (a negotiated invoice counts as its original's bill), counted apart from the ledger's own unique index and trigger | **0** | **None** | as above |

Why 4 to 6 (P20-032): they are what a payment system must get right, so their objective is every one, with no error
budget; `npm run slo:money` reads them from the ledger and exits 1 on a miss, naming the ids. The runner measures them
itself too (12 Dec): an hour after it starts, then daily, recorded as `ops.money_sli` in the audit log; a miss raises
the critical alarm `money_sli_missed` on `/health`, naming the ids, until a later measurement meets every one
(`src/cli/relay.ts` sloTick, `test/money-sli.test.ts`). In Purser Cloud the nightly autopilot measures them for every
company that used its engine (25 Dec): a miss is an alarm in that company's security log the same night, again once a day
while it stands (`cloud/src/edge/autopilot.ts` checkMoneySlo, `test/money-slo-nightly.test.ts`). A night that did
not measure is seen too (26 Dec): `GET /v1/health` answers `money: { ok, measured }`, `measured` false when a company
that used its engine had no measurement for two nights and `ok` false when one missed; a yes or a no, never which company
or how many. No production month is measured yet. Why 1 to 3: `/v1/health` is what the [go-live list](../go-live.md) names for an uptime monitor; `initialize` is
the first thing every AI client connected to Purser's MCP server does; `/try` is the page a prospect opens first.

## Error budget policy

| Budget left this window | What happens |
|---|---|
| More than 50% | Normal work |
| 50% to 0% | Each failure is looked at within a working day; deploys only with a fix or a rollback ready |
| Spent | No feature deploys until the budget recovers: only fixes, and the cause written up as an incident ([incident-response.md](../compliance/incident-response.md)) |

## The monitor that runs (5 December)

Both run (seen on 24 December 2026). The kit11 Worker probes both hosts every five minutes. The GitHub probe is a
second look from outside Cloudflare, on GitHub's schedule; the objectives are judged on the five-minute probe alone
(`src/ops/uptime.ts`, `scripts/uptime-probe.ts`): `/`, the security page, `/health`, `/health/live` and
`/v1/health`. It judges, per host, **objective 1** above (availability 99.5% over 30 days, its error budget, and the
budget's burn over 6 hours above 6x), and per address a p95 latency over 24 hours of **2.5 s** for pages and **5 s**
for APIs, set from what `/status.json` measured from the same Worker over 7 days (pages 0.3 to 1.6 s, APIs 3.0 s at
p95). Objectives 2 and 3 above are not what it measures: `/status.json`'s hourly checks put MCP `initialize`'s 7-day p95
at about 3.4 s and `/try`'s at about 1.5 s on 5 December, so objective 2 as written (800 ms) would be missed today. The
external monitor below stays the owner's option for regions and minute-level checks.

## The external monitor

**Owner action:** pick one of Better Stack, UptimeRobot or Checkly, make the account, and enter the checks below. No
account exists; nothing here is a secret. The MCP check needs a key: make a dedicated **read-only** key of the demo
company for it and keep it in the monitor's own secret store, never in this repository.

```yaml
# The three checks, in a neutral form: each provider's form or config takes the same fields.
checks:
  - name: purser-cloud-health
    request: { method: GET, url: "https://purser-try.max-31b.workers.dev/v1/health" }
    expect: { status: 200, max_response_ms: 5000 }
    every: 1m
    regions: [eu-west, eu-central]     # at least two
    alert_after_failures: 2
    slo: { availability: 99.5, window_days: 30 }
  - name: purser-mcp-initialize
    request:
      method: POST
      url: "https://purser-try.max-31b.workers.dev/mcp"
      headers:
        content-type: application/json
        accept: "application/json, text/event-stream"
        authorization: "Bearer ${MONITOR_DEMO_READ_KEY}"   # the monitor's secret store
      body: '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"uptime-monitor","version":"1"}}}'
    expect: { status: 200, body_contains: '"result"' }
    every: 5m
    slo: { latency_p95_ms: 800, window_days: 30 }
  - name: purser-try-page
    request: { method: GET, url: "https://purser-try.max-31b.workers.dev/try/full" }
    expect: { status: 200, body_contains: "<html" }
    every: 5m
    slo: { latency_p95_ms: 1500, window_days: 30 }
alerts:
  to: [the maintainer's phone (push or SMS), the second person of the break-glass list]
  on: [down, recovered, slo_burn_rate_over_2x_for_1h]
```

Notes for whoever sets it up:

- **Better Stack** and **UptimeRobot**: one HTTP monitor per check; their response-time history gives the p95.
  **Checkly**: the same as API checks (or in its monitoring-as-code form); it computes percentiles itself.
- Keep the monitor's user agent recognisable (`uptime-monitor`), so the Worker's request logs show it apart, and let
  the rate limits allow it: one request a minute is far below them.
- The `initialize` body's `protocolVersion` must be one the server accepts ([cloud/src/claude/mcp.ts](../../cloud/src/claude/mcp.ts));
  a newer client revision sends none.

## Record

| Month | Availability (1) | MCP initialize p95 (2) | `/try` p95 (3) | Budget left | Notes |
|---|---|---|---|---|---|
| December 2026 | *not measured yet* | *not measured yet* | *not measured yet* | | The five-minute probe started this month; a row here takes a whole one |

## See also

- [backup-and-restore.md](backup-and-restore.md): recovery targets and the drill.
- [../go-live.md](../go-live.md): monitoring and alerts, still partly open.
