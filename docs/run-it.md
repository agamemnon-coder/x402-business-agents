<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Run it

**The whole story on your own machine: install, test, check the outside systems, run it live and approve each pause.**

[![CI](https://img.shields.io/github/actions/workflow/status/agamemnon-coder/x402-business-agents/ci.yml?branch=main&style=flat-square&labelColor=0b1c2c&color=007f78&label=CI)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/ci.yml?query=branch%3Amain)&nbsp;[![Node ^22.20.0 || >=24.5.0](https://img.shields.io/badge/node-22.20%2B_or_24.5%2B-007f78?style=flat-square&labelColor=0b1c2c)](#requirements)&nbsp;[![5 health checks](https://img.shields.io/badge/health_checks-5-007f78?style=flat-square&labelColor=0b1c2c)](#the-whole-story)&nbsp;[![Only a passkey approves](https://img.shields.io/badge/approvals-passkey_only-007f78?style=flat-square&labelColor=0b1c2c)](#approve-when-it-pauses)&nbsp;[![Money: test only, Airwallex sandbox and Alta testnet](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#requirements)

[Requirements](#requirements) · [The whole story](#the-whole-story) · [Approve](#approve-when-it-pauses) · [Step by step](#step-by-step) · [Keys](#keys)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="assets/pages/run-it-dark.svg"><img src="assets/pages/run-it-light.svg" alt="Run the whole story in six steps: npm install, your keys in .env, npm test, npm run health with five checks, npm run demo:all, and you approve each pause with a passkey, Face ID or Touch ID (animated)" width="100%"></picture>

Moved from the project README. Back to the [README](../README.md).

## Requirements

- Node 22.20+ (or 24.5+): the first releases that bundle OpenSSL 3.5, so outbound TLS can offer post-quantum key exchange.
- An Alta (formerly Metal) testnet RPC endpoint from the [Alta console](https://console-testnet.metalntwx.com).
- Airwallex sandbox API keys.
- Optionally, an Anthropic API key.

Test money only: the Airwallex sandbox and the Alta testnet.

## The whole story

```sh
npm install
cp .env.example .env      # fill in; never commit it. Or export the variables in your shell.
npm test                  # unit and contract tests, no network
npm run health            # Alta RPC, finality, x402 facilitator, Airwallex sandbox, Claude key
npm run demo:all          # the whole story, live; waits for your passkey, then pauses for each approval
```

## Approve when it pauses

Only a passkey approves (Face ID, Touch ID, Windows Hello). `demo:all` first waits until one is enrolled in its ledger,
then pauses at each proposal until you approve it. In a second terminal, with the same `KIT11_DB` and `KIT11_KEYS_DIR`:

```sh
npm run relay -- --local --enrol        # the runner and its approval page, http://localhost:4400; leave it running
npm run passkey -- confirm <fingerprint> # the fingerprint the page shows once you typed the code
```

- **On a laptop with a browser**, open the enrolment link the runner prints, type its code, and approve each proposal on
  the same page. No Cloudflare account is needed.
- **On your phone**, run `npm run relay -- --enrol` with your own deployed relay (`KIT11_RELAY_URL`).
- **On a machine without a browser**, use the phone, or forward the port (`ssh -L 4400:localhost:4400 <machine>`) and
  open the page on the computer in front of you.
- The runner refuses an unencrypted disk and a `.env` that holds secrets in the clear. For a throwaway ledger set
  `PURSER_LEDGER_AT_REST=unencrypted-ok`; put the keys in the environment or with `npm run secrets`.
- With no Slack or Teams channel, `demo:all` asks you once to opt out of the confirmation channel, also with the passkey.
- **To reject** without the passkey: `npm run approvals` (http://127.0.0.1:4200), or `npm run proposals`, then
  `npm run approve -- <id> <first 8 hex> --reject`. Both show who is paid, how much and on which account. Neither approves.

No keys and no passkey: `npm run judge` replays the recorded run and a simulated month.

## Step by step

`npm run bootstrap`, `npm run trade -- 1 40`, `npm run s1:raise`, approve, `npm run s1:resume`,
`npm run s2`, `npm run s3`, approve, `npm run verify`, `npm run audit:export`. Each step is idempotent.

## Keys

Keys (owner keys, mandate keys, credentials) are written to `KIT11_KEYS_DIR`, which must lie outside this repo.
For a fresh demo world, point `KIT11_KEYS_DIR` and `KIT11_DB` at new paths.
