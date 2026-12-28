# Open advisories: what is exploited, and what must be fixed by when

Every package Purser locks, in every lockfile of the repository, held against the known holes, with the exploited ones
first (P17-009, P20-017).

```sh
npm run open-advisories                  # the list for today: rank, reason, day to fix by, and how old the snapshots are
npm run open-advisories -- --check       # fails when the snapshots are old, a lockfile changed since, a day has passed unexplained or a wait has ended
npm run open-advisories -- --update      # takes the snapshots again (network, about 270 MB, kept in memory), pins them, writes the table
```

<!-- open:start (npm run open-advisories -- --write) -->

As of 2026-12-25, from the snapshots of that day: 1 open, 61 held by a statement in [the VEX document](../vex/README.md).

| First to last | Advisory | Package | Where | Exploited (CISA) | EPSS | Fixed in | Fix by |
|---|---|---|---|---|---|---|---|
| high (nobody scored it) | RUSTSEC-2026-0387 | `crypto-bigint` 0.5.5 | `mpctls/Cargo.lock` | no | none | 0.7.6 | 2026-11-22 (passed); waiting, looked at again by 2027-03-05 |

<!-- open:end -->

## The files

| File | What it is | From |
|---|---|---|
| `osv.json` | Each known hole that hits a locked package: its ids, the versions that fix it, the lockfiles it is in. With each lockfile's SHA-256 at that moment, and the day every advisory in the VEX document was published | [OSV](https://osv.dev), its whole database of npm, crates.io and PyPI (CC BY 4.0) |
| `kev.json` | Every CVE known to be exploited, the day CISA listed it and the day CISA sets | [CISA's KEV catalogue](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) (CC0) |
| `epss.json` | The chance of exploitation in the next 30 days, for the CVEs in `osv.json`; `null` when FIRST has no score | [FIRST's EPSS](https://www.first.org/epss/) |
| `pins.json` | The day they were taken, each file's SHA-256, and the address, size and SHA-256 of each source | written by `--update` |
| `waiting.json` | The holes no fix can be chosen for yet: why, what holds until then, the day a person looks again | a person |

The sources are read whole, so nobody is told which packages Purser uses. A file that is not the one in `pins.json` is
refused. So is a source whose own date is more than 14 days back when it is taken, or that has none.

## How it ranks

1. **Exploited**: on CISA's list. Critical, whatever its score. 7 days from the day CISA listed it, or CISA's own day when that is sooner. Never later than the day it had before.
2. **Likely to be exploited**: EPSS of 10% or more. High at least.
3. **The rest**: the advisory's own severity, or what its CVSS 3 score comes to. One nobody has scored counts as high.

The days are those of the [vulnerability policy](../policies/vulnerability-management.md): 7 for critical, 30 for high, 60
for medium, 90 for low. They count from the day the advisory was published, not from the day we saw it.

A [`not_affected` statement](../vex/README.md) takes an advisory off the list, until the ignore beside its lockfile ends. In a
product's lockfile it does so only with such an ignore: it may have been written about another copy. A
statement that says `fixed` does not, while the package is still there. An entry in `waiting.json` does not either: the
advisory stays, with its day passed, and the entry ends after 90 days at most.

## Old snapshots

After 14 days the command, and [Sentinel](../sentinel.md) with a finding of its own, say that the snapshots are old. A
lockfile that changed since is named: what came in with the change was not looked up. No job takes the snapshots by itself;
OSV-Scanner still reads every lockfile daily in CI (`.github/workflows/osv-scanner.yml`), without KEV and EPSS.
