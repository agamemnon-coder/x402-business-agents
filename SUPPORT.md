<div align="center">

<a href="README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/brand/purser-mark-dark.svg"><img src="docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Getting help

**Where to ask about Purser, what to expect back, and what is out of scope.**

[![Bugs and ideas: GitHub issues](https://img.shields.io/badge/bugs_and_ideas-GitHub_issues-007f78?style=flat-square&labelColor=0b1c2c)](https://github.com/agamemnon-coder/x402-business-agents/issues/new/choose)&nbsp;[![Questions: GitHub Discussions](https://img.shields.io/badge/questions-GitHub_Discussions-007f78?style=flat-square&labelColor=0b1c2c)](https://github.com/agamemnon-coder/x402-business-agents/discussions)&nbsp;[![Vulnerabilities: privately](https://img.shields.io/badge/vulnerabilities-privately-46596a?style=flat-square&labelColor=0b1c2c)](SECURITY.md)&nbsp;[![Security and conduct reports: acknowledged within 3 working days](https://img.shields.io/badge/acknowledged-within_3_working_days-007f78?style=flat-square&labelColor=0b1c2c)](#what-to-expect)&nbsp;[![Support: best effort, one maintainer](https://img.shields.io/badge/support-best_effort%2C_one_maintainer-46596a?style=flat-square&labelColor=0b1c2c)](#what-to-expect)&nbsp;[![Money: test only, sandbox and testnet](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](README.md#built-with)

[Read first](#read-first) · [Where to ask](#where-to-ask) · [What to expect](#what-to-expect) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/pages/support-dark.svg"><img src="docs/assets/pages/support-light.svg" alt="Where to ask: a bug or a feature in a GitHub issue, a question in Discussions, best effort; a vulnerability or a conduct problem privately, acknowledged within 3 working days; real money out of scope (animated)" width="100%"></picture>

Purser is a hackathon project with one maintainer. It moves test money only (the Airwallex sandbox and Alta (formerly
Metal) testnet). There is no paid support and no service-level agreement.

## Read first

| In your first five minutes | Read |
|---|---|
| What Purser is, and the 2-minute try | the [README](README.md) |
| Install, run offline with no keys, remove | [docs/install.md](docs/install.md) |
| How the system fits together | [docs/architecture.md](docs/architecture.md) |
| Every document, by topic | [docs/README.md](docs/README.md) |
| For judges: the path, what is real, the limits | [JUDGES.md](JUDGES.md) |

## Where to ask

| You want to | Go to |
|---|---|
| Report a bug | A [GitHub issue](https://github.com/agamemnon-coder/x402-business-agents/issues/new/choose) with the bug template: what you ran, what you expected, what happened, the commit or release |
| Report a problem on a payment rail (Airwallex, Alta, Visa via Airi, T:0, a SEPA file) | An issue with the rail problem form: the rail, where it ran (Purser Cloud, the runner or offline), what happened, the proposal or payout id; never a key, token or real account number |
| Suggest a feature or a change | An issue with the feature template. A larger change (a new money flow, a new partner, the approval rules) starts there, before any code ([GOVERNANCE.md](GOVERNANCE.md#how-a-change-is-proposed-reviewed-and-merged)) |
| Ask how something works, or share how you use it | [GitHub Discussions](https://github.com/agamemnon-coder/x402-business-agents/discussions) |
| Report a vulnerability | **Never in public.** Privately, as [SECURITY.md](SECURITY.md) says |
| Report a conduct problem | **Never in public.** Privately, as the [code of conduct](CODE_OF_CONDUCT.md#reporting-an-issue) says |
| Contribute a fix | [CONTRIBUTING.md](CONTRIBUTING.md) |

## What to expect

- **One maintainer, best effort.** Issues and discussions on GitHub are answered when the maintainer has time;
  no response time is promised. A clear reproduction (the command, the commit, the output) is answered first.
- **A message through the site, the portal or by e-mail** is read by a person, who aims to answer within 3 working days.
  That is an aim, not a guarantee, and there is no phone number.
- **Security and conduct reports** are acknowledged within 3 working days ([SECURITY.md](SECURITY.md),
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md#how-a-report-is-handled)).
- **No help with real money.** Purser has only ever moved test money; running it against live bank accounts or real
  cards is out of scope ([docs/go-live.md](docs/go-live.md) lists what would be needed first).
- Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md).
