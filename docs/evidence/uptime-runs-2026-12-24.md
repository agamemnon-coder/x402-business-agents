# The scheduled uptime probe: 5 to 24 December 2026

Read by hand on 24 December 2026 from the runs of [uptime-probe.yml](../../.github/workflows/uptime-probe.yml) on
GitHub, scheduled runs only. GitHub decides when a scheduled run starts, so no interval is promised.

| Scheduled runs | Result | What the log says |
|---|---|---|
| First, 5 December 21:49 UTC, to 10 December 08:21 UTC | every run failed | in each: `DOWN: kit11_monitor`, and nothing else down |
| 11 December to the last one read, 24 December 15:33 UTC | every run passed | a run passes only when every address answers and the monitor can alert |

`kit11_monitor` is the Worker's own monitor. The probe calls it down when its last round is older than 15 minutes, when it
has no working alert channel or when it cannot ship its security log. The two public hosts answered in every failed run.

Not shown: what happened between two runs, availability over a month, and whether an alert reached a person.
