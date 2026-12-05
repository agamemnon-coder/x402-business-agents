# Uptime probe: 2026-12-05

Written by `scripts/uptime-probe.ts` (record format `purser-uptime-record/v1`), from a Claude Code cloud session (a Linux container; outbound through its HTTPS proxy), by hand, not the scheduled workflow, at 2026-12-05T09:43:34.519Z, code `3db598ce4abf`. The machine-readable record is beside this file. A probe asks each address once and asks a failed one again 30 s later; an address is down when it fails both times.

**DOWN: kit11_monitor** Alerting: not ok: no alert channel is set: set at least one of UPTIME_EMAIL_WEBHOOK_URL, UPTIME_NTFY_URL, UPTIME_SLACK_WEBHOOK_URL.

| Address | Result | HTTP | Time | Note |
|---|---|---|---|---|
| kit11 / | pass | 200 | 503 ms |  |
| kit11 /security | pass | 200 | 31 ms |  |
| kit11 /health | pass | 200 | 83 ms |  |
| kit11 API health (/health/live) | pass | 503 | 52 ms |  |
| purser-try / | pass | 200 | 1205 ms |  |
| purser-try /.well-known/security.txt | pass | 200 | 188 ms |  |
| purser-try API health (/v1/health) | pass | 200 | 2369 ms |  |
| kit11 uptime monitor (/status/uptime.json) | FAIL | 404 | 40 ms | unexpected answer (expected 200, the monitor's JSON: a round within 15 minutes and alerting.ok true) |

Asked again after 30 s:

| Address | Result | HTTP | Time | Note |
|---|---|---|---|---|
| kit11 uptime monitor (/status/uptime.json) | FAIL | 404 | 133 ms | unexpected answer (expected 200, the monitor's JSON: a round within 15 minutes and alerting.ok true) |

What each address must answer: kit11 /: 200, an HTML page; kit11 /security: 200, an HTML page; kit11 /health: 200 or 503 (the runner's alarm), /health's JSON: a status and a list of alerts; kit11 API health (/health/live): 200, or 503 while the runner is off or alarmed, with JSON naming its status and alerts; purser-try /: 200, an HTML page; purser-try /.well-known/security.txt: 200, text/plain with a Contact: line; purser-try API health (/v1/health): 200, JSON whose ok is true (its database and document store answer); kit11 uptime monitor (/status/uptime.json): 200, the monitor's JSON: a round within 15 minutes and alerting.ok true.
