<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The MCP approval firewall

**A proxy MCP server in front of another company's finance MCP server: reads pass, money and payee changes wait for the CFO's passkey over their exact terms, then go through once.**

[![Status: built, tested against a fake upstream](https://img.shields.io/badge/status-built%2C_tested_on_a_fake_upstream-475569?style=flat-square&labelColor=1f2937)](#tests)&nbsp;[![Approve: the CFO's passkey only](https://img.shields.io/badge/approve-the_CFO%27s_passkey_only-15803d?style=flat-square&labelColor=1f2937)](#what-happens-to-a-call)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-d97706?style=flat-square&labelColor=1f2937)](#limits)

[Run it](#run-it) · [What happens to a call](#what-happens-to-a-call) · [Which tools are held](#which-tools-are-held) · [Terms](#how-a-call-becomes-terms) · [Limits](#limits) · [Tests](#tests)

</div>

Banks and spend platforms publish their own MCP servers, and an AI client connected to one can move money with a tool
call. The firewall sits between the AI client and that server. It is itself an MCP server on stdio; it starts or
connects to the other one (the **upstream**) and forwards only what it may:

- a **read** passes through unchanged;
- a tool that **moves money or changes a payee** is not forwarded: its arguments become Purser terms (amount, currency,
  payee, reference, and the SHA-256 of the full arguments), filed as a proposal in the runner's ledger, which the CFO
  approves with a passkey over SHA-256 of those exact terms, as every Purser payment;
- after that approval, the **same call** (identical arguments) is forwarded **once**, with an idempotency key derived from
  the terms hash; a second forward is refused;
- an **unknown write-looking tool** is blocked, and so is a held call whose terms cannot be read for certain.

Status: built and tested in this repository against a fake upstream MCP server (`test/fakes/financeMcp.ts`), test
money. It has not been run against any bank's or platform's real MCP server. Code: `src/mcpFirewall/` and
`src/cli/mcpFirewall.ts`.

## Run it

```sh
# A Streamable HTTP upstream; a bearer token, if it needs one, from the environment (never on the command line).
PURSER_FIREWALL_UPSTREAM_TOKEN=<the upstream's sandbox token> KIT11_DB=data/ledger.sqlite \
  npm run -s mcp:firewall -- --upstream https://<the upstream>/mcp

# A stdio upstream: the firewall starts it, with this environment minus Purser's own keys (KIT11_*, PURSER_*, AIRWALLEX_* …).
npm run -s mcp:firewall -- --upstream "npx -y <some-bank-mcp-package>" --config firewall.json
```

Point the AI client at the firewall instead of the upstream, for example in `.mcp.json`:

```json
{ "mcpServers": { "bank-via-purser": { "command": "npm", "args": ["run", "-s", "mcp:firewall", "--", "--upstream", "https://<the upstream>/mcp"],
  "env": { "KIT11_DB": "data/ledger.sqlite" } } } }
```

Held calls are filed in the ledger `KIT11_DB` names, the runner's. The CFO approves them where every proposal is
approved: Face ID on the phone through the relay (the approval page shows the tool, the upstream, the amount, the payee,
the reference and the arguments' SHA-256).

## What happens to a call

```mermaid
sequenceDiagram
  participant AI as AI client
  participant FW as Purser firewall
  participant L as Ledger (KIT11_DB)
  participant CFO as CFO (passkey)
  participant UP as Upstream MCP server
  AI->>FW: get_balance
  FW->>UP: get_balance (unchanged)
  UP-->>AI: the answer
  AI->>FW: create_transfer {amount, currency, beneficiary, reference}
  FW->>L: proposal mcp_firewall_call (terms + SHA-256 of the arguments)
  FW-->>AI: not forwarded: held as P-0001 for the CFO
  CFO->>L: passkey over SHA-256 of the exact terms
  AI->>FW: create_transfer (same arguments)
  FW->>L: hash, signature, window checked; call marked FORWARDING
  FW->>UP: create_transfer (identical arguments, _meta idempotency key)
  UP-->>AI: the answer; P-0001 EXECUTED
  AI->>FW: create_transfer (same arguments again)
  FW-->>AI: refused: already forwarded once
```

In order, for a held call (`src/mcpFirewall/firewall.ts`):

1. The arguments are read into terms (below). If that fails, the call is blocked and nothing is filed.
2. A call is known by SHA-256 of the upstream, the tool and the canonical (RFC 8785) arguments. Asked again while its
   proposal waits, the same proposal is returned; nothing new is filed.
3. Once the proposal is approved, the same call starts the forward: `hashFirst`, then the execution guard
   (`beginExecution`, `src/policy/approvals.ts`) re-checks the terms hash, the stored passkey signature and the window,
   and checks that the stored arguments still hash to the signed `arguments_sha256`. The call row is marked `FORWARDING`
   before the upstream is called.
4. The upstream gets the stored arguments, which are the client's, unchanged, and `_meta` with
   `purser/idempotency_key` (a UUID derived from the terms hash, `forwardKey`) and `purser/terms_sha256`.
5. An answer: the proposal ends `EXECUTED`. An `isError` answer (the upstream refused): `NEEDS_REAPPROVAL`, so it is
   never forwarded again on that approval; asking again files new terms. A lost answer (the connection failed): the call
   stays `FORWARDING` and the proposal `EXECUTING`; it is never resent, and a person checks the upstream for the key.

One cent changed in the call is a different call: it is filed as new terms and the approved one is not used. One cent
changed in the stored terms or the stored arguments after the signature is refused before any outside call. The runner's
own executor (a relay approval, a restart) runs nothing for this kind (`src/executors/index.ts`): only the firewall holds
the upstream and the arguments.

## Which tools are held

By name, unless the configuration says otherwise (`src/mcpFirewall/classify.ts`):

| The name | Class | Examples |
|---|---|---|
| a read verb first (get, list, search, read, find, show …), no write word, no second action (`and`, `then`) and no money verb (pay, wire …) after it | **read**: passes | `get_balance`, `list_payments`, `list_beneficiaries` |
| a money word (transfer, payout, payment, pay, wire, remit, disburse, withdraw, refund) | **money**: held | `create_transfer`, `pay_invoice`, `initiate_payment` |
| a payee word (beneficiary, payee, recipient, counterparty, creditor) | **payee**: held | `add_beneficiary`, `update_payee` |
| any other write word (create, update, delete, close, freeze, approve …) | **blocked** | `close_account`, `update_limits` |
| a neutral name | read only if the upstream marks it `readOnlyHint`, else **blocked** | `balances` |

The upstream's annotations come from the server being guarded, so they only make a read stricter (`readOnlyHint: false`
or `destructiveHint: true` blocks a read-named tool); they never make a money or payee tool a read. Blocked tools are
left out of the tool list; held tools are listed with a note saying so, without their output schema.

The configuration (`--config`, JSON, parsed strictly) decides first: `block`, then `money` and `payee`, then `read`:

```json
{ "read": ["balances"], "money": ["sweep_funds"], "block": ["close_account"],
  "terms": { "sweep_funds": { "amount": "qty", "amount_unit": "minor", "currency": "ccy", "payee": "dest", "reference": "memo" } } }
```

## How a call becomes terms

`src/mcpFirewall/terms.ts` reads the arguments by common names at any depth (`amount`, `transfer_amount`, an `amount`
object's `value`, `amount_minor`/`amount_cents` as cents; `currency`, `source_currency` …; `beneficiary_id`,
`recipient`, `iban` …; `reference`, `memo`, `description` …), or by the paths `terms` gives for that tool. It refuses
rather than guesses: no amount, two different amounts or currencies, more than two decimals, a float that is not exactly
a decimal (`0.1 + 0.2`), no payee, a payee or reference over 500 characters. For a payee change, every argument
describes the payee and there is no amount.

The terms (kind `mcp_firewall_call`) the CFO signs:

| Field | What it is |
|---|---|
| `action` | `money_out` or `payee_change` |
| `upstream`, `upstream_sha256` | the upstream's URL without query, or `stdio: <program>`; the hash of the full `--upstream` |
| `tool`, `arguments_sha256` | the tool, and SHA-256 of its canonical arguments: whatever the terms do not show still cannot change |
| `amount`, `currency`, `payee`, `reference` | as read above |
| `expires_at` | one hour after filing (`HELD_TTL_MS`) |

## Limits

- **It guards only calls that go through it.** An AI client (or a person, or a script) that also has the upstream's own
  credentials, or another route to it, is not stopped. Give the AI client the firewall and nothing else.
- **It trusts the upstream to do what its tool names say.** A `get_balance` that moves money is not stopped; nor is a
  neutral name the upstream marks read only. List such tools under `block` (or `money`) in the configuration.
- **The idempotency key is a request, not a guarantee from the upstream.** It travels in `_meta`; an upstream that does
  not read it will not deduplicate on it. Purser's own guarantee is its ledger: it forwards an approved call once and
  never resends a lost one.
- **Reading terms is by name.** An upstream whose arguments do not use the common names needs a `terms` map; until then
  its calls are blocked, not filed on a guess. A tool that moves money under a neutral name needs to be listed as
  `money` (until then it is blocked, unless the upstream marks it read only).
- **Runner ledger only.** Held calls go to the runner's ledger (`KIT11_DB`); Purser Cloud does not take them yet (planned).
  Every held call needs the CFO's passkey, at any amount, and the CFO's policy asks of it what it asks of the same money
  filed directly (2 Dec): a held payment, by the amount, currency and payee the call shows, meets the four-eyes
  threshold (in EUR by its amount; in any other currency always), the second key and two people for an amount far above
  what that payee on that upstream is usually paid; a held payee change needs two people as a `payee_change` does; and
  an approved call waits out the CFO's cancel window, which the CFO can cancel it in, before it is forwarded. The
  confirmation channel and the pay-alone limit do not apply to this kind.
- **A lost answer needs a person.** A generic MCP server offers no look-up by idempotency key, so the firewall cannot
  adopt the outcome itself.
- **Test money only.** Point it at a sandbox upstream.

## Tests

- `test/mcp-firewall.test.ts`: end to end over MCP with the fake upstream: a read passes; a transfer is held and filed
  once; approved, it is forwarded once with identical arguments and the derived key; one changed cent in the call, the
  stored terms or the stored arguments is refused; a replay is refused; a payee change is held; an unknown write tool and
  unreadable terms are blocked; a lost answer is not resent; an upstream refusal uses up the approval; the runner runs
  nothing for it; the phone shows the exact terms.
- `test/mcp-firewall-policy.test.ts`: the CFO's policy on held calls: four eyes on a payment and a payee change, the
  second key, two people for an unusual amount, the cancel window.
- `test/mcp-firewall-classify.test.ts`: the classes and the terms, the refusals included.
- `test/mcp-firewall-cli.test.ts`: the command line, the strict configuration, and that Purser's own keys never reach a
  stdio upstream's process.
