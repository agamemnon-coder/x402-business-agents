<div align="center">

<a href="../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="assets/brand/purser-mark-dark.svg"><img src="assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# The MCP approval firewall

**A proxy MCP server in front of another company's finance MCP server: reads pass, money and payee changes wait for the CFO's passkey over their exact terms, then go through once.**

[![Status: built, tested against a fake upstream](https://img.shields.io/badge/status-built%2C_tested_on_a_fake_upstream-46596a?style=flat-square&labelColor=0b1c2c)](#tests)&nbsp;[![Approve: the CFO's passkey only](https://img.shields.io/badge/approve-the_CFO%27s_passkey_only-007f78?style=flat-square&labelColor=0b1c2c)](#what-happens-to-a-call)&nbsp;[![Money: test only](https://img.shields.io/badge/money-test_only-46596a?style=flat-square&labelColor=0b1c2c)](#limits)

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

# A stdio upstream: the firewall starts it. Of this environment it gets PATH, HOME and the like, and only the names
# listed under "env" in the configuration ({ "env": ["BANK_MCP_TOKEN"] }); one of Purser's own keys is refused there.
npm run -s mcp:firewall -- --upstream "npx -y <some-bank-mcp-package>" --config firewall.json
```

A stdio upstream that needs its own token gets it by name, for example `{ "env": ["BANK_MCP_TOKEN"] }` in
`firewall.json` (the name; the value stays in the environment). One of Purser's own names there (`KIT11_*`, `PURSER_*`,
`AIRWALLEX_*`, `ERP_*`, `CLOUDFLARE_*` …) stops the firewall from starting. The names passed on are printed at the start.

Point the AI client at the firewall instead of the upstream, for example in `.mcp.json`:

```json
{ "mcpServers": { "bank-via-purser": { "command": "npm", "args": ["run", "-s", "mcp:firewall", "--", "--upstream", "https://<the upstream>/mcp"],
  "env": { "KIT11_DB": "data/ledger.sqlite" } } } }
```

Held calls are filed in the ledger `KIT11_DB` names, the runner's. The CFO approves them where every proposal is
approved: Face ID on the phone through the relay (the approval page shows the tool, the upstream, the amount, the payee,
the reference, and on its first screen every argument that would be forwarded, nested ones included, as text, from the
signed terms; the page checks those arguments hash to the signed `arguments_sha256` before it lets Face ID sign).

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
  FW->>L: proposal mcp_firewall_call (terms + every argument, canonical, + their SHA-256)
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

1. The arguments are read into terms (below). If that fails, or an argument key at any depth is not recognised, the
   call is blocked, nothing is filed, and the refusal is audited (`mcp_firewall.refused`: the tool, why, the arguments'
   hash).
2. A call is known by SHA-256 of the upstream, the tool and the canonical (RFC 8785) arguments. Asked again while its
   proposal waits, the same proposal is returned; nothing new is filed.
3. Once the proposal is approved, the same call starts the forward: `hashFirst`, then the execution guard
   (`beginExecution`, `src/policy/approvals.ts`) re-checks the terms hash, the stored passkey signature and the window,
   and checks that the stored arguments still hash to the signed `arguments_sha256` and are exactly the signed
   `arguments` the CFO was shown: terms that omit them, or show others, are never forwarded. In the same transaction it
   checks the holds the executors check before paying: the emergency stop, the treasury agent stopped (velocity) or
   paused by the CFO, and a payee the CFO blocked (any name or id the call carries). A hold refuses the forward, is
   audited (`mcp_firewall.held_before_forward`), and keeps the approval: called again once the hold is lifted, the call
   is forwarded once. The call row is marked `FORWARDING` before the upstream is called.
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
| on the configuration's `read` list | **read**: passes | anything the owner lists |
| a read verb first (get, list, search, read, find, show …), no write word, no second action (`and`, `then`), and no money or payee word anywhere (the money and payee words below, and cash, out, send, move, settle, sweep, iban, account, plurals included) | **read**: passes | `get_balance`, `list_invoices`, `get_fx_rate` |
| a read verb first with a money or payee word | **money** or **payee**: held (finding 8, 2 Dec) | `get_cash_out`, `fetch_and_send`, `get_transfer`, `list_beneficiaries`, `get_account` |
| a money word (transfer, payout, payment, pay, wire, remit, disburse, withdraw, refund) | **money**: held | `create_transfer`, `pay_invoice`, `initiate_payment` |
| a payee word (beneficiary, payee, recipient, counterparty, creditor) | **payee**: held | `add_beneficiary`, `update_payee` |
| any other write word (create, update, delete, close, freeze, approve …) | **blocked** | `close_account`, `update_limits` |
| a neutral name with a money or payee word | **money** or **payee**: held, whatever the upstream's annotations say | `cash_out`, `accounts` |
| any other neutral name | read only if the upstream marks it `readOnlyHint`, else **blocked** | `balances` |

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
a decimal (`0.1 + 0.2`), no payee, a payee or reference over 500 characters, arguments over 4,000 characters in
canonical form, nesting deeper than four levels, and any argument key, at any depth, that is neither one of those names
(inside a payee also a payee detail such as `name`, `bic` or `address`; inside an `amount` object its `value`) nor a
path the configuration maps for that tool. The last closes the BLOCKING finding of 2 Dec: a `create_transfer` with
`destination_override: {iban}` or `fx: {sell_amount}` was filed as "EUR 12.00 to ACME GmbH" with the extra keys bound
only by their hash. For a payee change, every argument describes the payee and there is no amount. With a `terms` map
only the mapped paths are read, so an amount, currency or payee under a common name that the map leaves out is refused
too, with that argument named.

The terms (kind `mcp_firewall_call`) the CFO signs:

| Field | What it is |
|---|---|
| `action` | `money_out` or `payee_change` |
| `upstream`, `upstream_sha256` | the upstream's URL without query, or `stdio: <program>`; the hash of the full `--upstream` |
| `tool` | the tool |
| `arguments`, `arguments_sha256` | every argument, canonical JSON (RFC 8785), exactly what is forwarded and shown to the CFO line by line as untrusted text (control, bidirectional and zero-width characters written out); and its SHA-256 |
| `amount`, `currency`, `payee`, `reference` | as read above |
| `expires_at` | one hour after filing (`HELD_TTL_MS`) |

## Limits

- **It guards only calls that go through it.** An AI client (or a person, or a script) that also has the upstream's own
  credentials, or another route to it, is not stopped. Give the AI client the firewall and nothing else.
- **It trusts the upstream to do what its tool names say.** A `get_balance` that moves money is not stopped; nor is a
  neutral name without a money or payee word that the upstream marks read only. List such tools under `block` (or
  `money`) in the configuration. A read whose name carries a money or payee word (`get_transfer`, `list_accounts`) is
  held until the owner lists it under `read`.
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
- **Tools are pinned on first sight (10 Dec, P12-009).** The firewall stores SHA-256 of each upstream tool's description,
  schemas, title and annotations the first time it lists it (`mcp_firewall_tool_pins`). A tool whose definition later
  changes (a rug pull: a read that grows a `destination` argument) is quarantined: not listed, not forwarded, audited
  `mcp_firewall.tool_changed`, until the owner reads the new definition and accepts it: `npm run -s mcp:firewall --
  accept-tool --upstream <id> --tool <name> --by <name> --note "<why>"` asks the upstream now, shows the new definition
  (of the old one only the hash is kept) and has a person type the tool's name at a terminal; exactly the definition
  shown is pinned (`src/mcpFirewall/accept.ts`). A
  description carrying hidden instructions (ignore your instructions, hide this from the user, read a key, invisible
  characters, an `<important>` block) is never passed to the AI client (`mcp_firewall.tool_poisoned`). Every call re-reads
  the upstream's tools first, so a change between listing and call is caught. Pins are per upstream; the first listing
  is trusted, so connect the firewall to an upstream you have checked.
- **The upstream server is pinned too (11 Dec, P12-010).** The name and version the upstream gives in its initialize
  answer are stored on first sight (`mcp_firewall_server_pins`). Another name at the same address (a swapped stdio
  package, a hijacked URL), or none once one was pinned, refuses every call, also one for a tool that server leaves out
  of its listing, audited `mcp_firewall.server_changed`, until the owner checks the server and accepts it
  (`-- accept-server`, with the new name typed the same way); an approval stays kept. The server is asked again just
  before an approved call is forwarded. A new version of the same server is recorded
  (`mcp_firewall.server_version_changed`) and passes: each tool's definition has its own pin. A name is what the server
  says of itself, not a signature: it catches a swap, not a server built to impersonate.
- **A person reviews each upstream every 90 days, and can cut it off (12 Dec, P12-010).** `npm run -s mcp:firewall --
  review --upstream <id> --by <name> --note "<what you checked>"` records who looked, when, why and what they saw (the
  server pin and every tool pin, `mcp_firewall_reviews`). A review is due 90 days after the last one, or after the
  server was first pinned: once overdue, reads still pass but no money or payee call is held or forwarded, audited
  `mcp_firewall.refused`, until the next review. `-- revoke` refuses every call, reads too, until a new review; `--
  status` says where the upstream stands. MCP has no signed server identity yet, so a review is a person's check of
  what answers, not a proof of who (`src/mcpFirewall/review.ts`, `test/mcp-firewall-review.test.ts`). The review and
  the revocation are rows in the runner's ledger, written by a command on the runner's machine: a local process that
  can write the ledger can also record a review, lift a revocation or accept a changed tool. That reopens reads and lets
  money or payee calls be held again; it never pays: every held call still needs the CFO's passkey over its exact terms.
- **A lost answer needs a person.** A generic MCP server offers no look-up by idempotency key, so the firewall cannot
  adopt the outcome itself.
- **Test money only.** Point it at a sandbox upstream.

## Tests

- `test/mcp-firewall.test.ts`: end to end over MCP with the fake upstream: a read passes; a transfer is held and filed
  once; approved, it is forwarded once with identical arguments and the derived key; one changed cent in the call, the
  stored terms or the stored arguments is refused; a replay is refused; a payee change is held; an unknown write tool and
  unreadable terms are blocked; an unrecognised argument key, at the top or nested, is refused, audited, and nothing is
  filed or forwarded; the signed terms carry every argument and the phone shows each, nested ones included; terms that
  omit the arguments or show others are refused by the execution guard and fail the phone's check; an approved call is
  not forwarded while the emergency stop is on, the treasury agent is stopped or paused, or the payee is blocked (each
  refused and recorded, then forwarded once lifted); a lost answer is not
  resent; an upstream refusal uses up the approval; the runner runs nothing for it; the phone shows the exact terms.
- `test/mcp-firewall-policy.test.ts`: the CFO's policy on held calls: four eyes on a payment and a payee change, the
  second key, two people for an unusual amount, the cancel window.
- `test/mcp-firewall-classify.test.ts`: the classes and the terms, the refusals included (`get_cash_out` and
  `fetch_and_send` held; unrecognised keys at any depth refused).
- `test/approve-client-pages.test.ts`: the approval page draws every argument of a held call on its first screen, as
  text, and will not arm Approve for terms that do not carry them.
- `test/mcp-firewall-accept.test.ts`: a changed tool or server is let through only after a person typed its name, with
  exactly what they read pinned; a tool with hidden instructions, and an answer from a pipe, are refused.
- `test/mcp-firewall-cli.test.ts`: the command line, the strict configuration, and that a stdio upstream's process gets
  only the short list and the names the owner lists, never one of Purser's own.
