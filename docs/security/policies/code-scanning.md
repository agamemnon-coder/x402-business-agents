# Code scanning: what blocks a merge (P16-024)

| Scanner | Runs | Blocks a merge |
|---|---|---|
| Semgrep (CI, SARIF) | every pull request | any finding at ERROR |
| CodeQL (GitHub) | every pull request | any new alert at high or critical (security severity); medium is fixed or answered on the PR |
| The AI security review | pull requests from this repository's branches | advisory; a confirmed finding is fixed before merge |
| osv-scanner, VEX | every pull request and weekly | a known-exploited or critical vulnerability without a VEX `not_affected` |
| The malicious-code scan (`npm run code-scan`) | every pull request | any change from the reviewed baseline not re-reviewed |

A finding may be dismissed only with a written reason on the alert (false positive, or not reachable, with the path
traced). Waivers expire after 90 days.
