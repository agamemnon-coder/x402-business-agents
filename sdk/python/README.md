<div align="center">

<a href="../../README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/brand/purser-mark-dark.svg"><img src="../../docs/assets/brand/purser-mark.svg" alt="Purser" width="64" height="64"></picture></a>

# Purser Python client

**List invoices, propose a payment and read its status from Python; standard library only, and no method approves.**

[![python-sdk](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/python-sdk.yml/badge.svg?branch=main)](https://github.com/agamemnon-coder/x402-business-agents/actions/workflows/python-sdk.yml?query=branch%3Amain)&nbsp;[![Python 3.10 to 3.14](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/python-3.10_~E2~80~93_3.14-007f78.svg)](pyproject.toml)&nbsp;[![Dependencies: standard library only](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/dependencies-standard_library_only-007f78.svg)](pyproject.toml)&nbsp;[![PyPI: not published yet](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/PyPI-not_published_yet-46596a.svg)](../../docs/releasing.md#packages)&nbsp;[![Approve: no method; only the CFO's passkey](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/approve-no_method-46596a.svg)](#it-cannot-approve)&nbsp;[![Money: test only](https://raw.githubusercontent.com/agamemnon-coder/x402-business-agents/main/docs/assets/badges/money-test_only-46596a.svg)](#it-cannot-approve)

[Install](#install) · [Quickstart](#quickstart) · [It cannot approve](#it-cannot-approve) · [Notes](#notes)

</div>

<picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/pages/sdk-python-dark.svg"><img src="../../docs/assets/pages/sdk-python-light.svg" alt="Purser's Python client in four steps: list_invoices, propose_payment to PENDING_APPROVAL with terms_sha256, the CFO signs the SHA-256 of the exact terms in Purser Cloud, get_proposal to APPROVED and EXECUTED; no method approves (animated)" width="100%"></picture>

A small client for Purser Cloud's API, standard library only (`urllib`, Python 3.10 or later; CI runs its tests on 3.10
to 3.14). It lists invoices, proposes an invoice's payment for the CFO's approval and reads a proposal's status. It
calls only the operations of [`openapi/purser.yaml`](../../openapi/purser.yaml), under their `operationId`s
(`test/sdk-python.test.ts` checks every one).

## Install

**Not yet published to PyPI**; publishing is the owner's step ([docs/releasing.md](../../docs/releasing.md),
"Packages"). Until then, install it from a clone, or put `sdk/python` on your path:

```sh
python3 -m pip install ./sdk/python       # from a clone; once published: pip install purser-client
```

The import name is `purser_client`, not `purser`: the name `purser` on PyPI is an unrelated project that installs its
own top-level `purser` package, and two packages of one name in one environment overwrite each other.

Status: tested locally, against a local mock (`tests/test_client.py`) and against Purser Cloud in-process. Packaged as
the distribution `purser-client` ([pyproject.toml](pyproject.toml), no runtime dependencies): `test/sdk-packages.test.ts`
builds the wheel, installs it into a fresh virtual environment and imports it.

## Quickstart

```sh
export PURSER_BASE_URL=https://purser.example.com     # your Purser Cloud (PURSER_URL works too)
export PURSER_API_KEY=pck_...                    # an owner makes it: scopes read and propose; never in code
```

```python
from purser_client import Purser, PurserError   # or, in a clone: import sys; sys.path.insert(0, "sdk/python") first

purser = Purser.from_env()

# 1. List invoices (one page; purser.invoices() walks every page)
page = purser.list_invoices(status="ready", limit=20)
for inv in page["items"]:
    print(inv["id"], inv.get("vendor"), inv.get("currency"), inv.get("total"))

# 2. Propose a payment for the CFO's approval (a key with the propose scope)
payable = [i for i in purser.list_payable_invoices() if i["payable"] and not i["proposal"]]
if payable:
    try:
        proposal = purser.propose_payment(payable[0]["id"])["proposal"]
        print(proposal["id"], "waits for the CFO's passkey")      # nothing is paid yet
    except PurserError as e:
        if e.status != 409:
            raise
        print("Purser did not file it:", e)

# 3. Read a proposal's status
print(purser.get_proposal("P-0009")["status"])   # PENDING_APPROVAL, then APPROVED and EXECUTED, or REJECTED or EXPIRED
```

## Ask and talk (Headless Purser)

An AI asks; the CFO decides with Face ID. A propose key can ask; nothing here approves.

```python
ask = purser.ask("payment", {"invoice_id": "AP-0004"})  # waiting, executed False, signing_link for the CFO
purser.get_ask(ask["id"])                                # status_words, and payment once a person filed it
done = purser.wait_for_ask(ask["id"], timeout=600)       # done["payment"]["paid"], or rejected, expired, cancelled, failed
purser.talk("would €1,250 to a new supplier pass?")      # a dry run: who must act, and why
purser.talk("wat staat er klaar")                        # Dutch too
purser.brief()                                           # the day in a few sentences
```

People decide in between: a person files the ask, then the CFO signs. `wait_for_ask` only reads; past its time it raises
a `PurserError` with code `wait_timeout` and the ask goes on waiting. Give `ask` your own `idempotency_key` (an order id):
the same request sent again within 24 hours answers with the same ask, never a second one.

## Check a webhook

```python
from purser_client import verify_webhook
ok = verify_webhook(raw_body, headers.get("x-purser-signature"), secret)  # the raw body, before json.loads
```

False for a changed byte, a missing header, another secret, or a time more than five minutes off. A webhook only tells:
read the ask or the proposal before you act, and ignore an event you had before.

## It cannot approve

Approving a payment is the CFO's passkey over the exact terms, in Purser Cloud. The API refuses every key there, and
this client has no method for it (the picture at the top shows the flow). Test money only until a company goes live.

## Notes

- `base_url` must be https (http only for localhost). The key is sent as `Authorization: Bearer`, and `repr()` never
  shows it.
- Errors are `PurserError` with `status` and `code`: `forbidden` for a scope the key lacks, `conflict` when Purser
  will not file (held, waiting or paid; the message says why), and `not_found`.
- `invoices()` follows `next_cursor` page by page. If the server sends a cursor it already gave, or the same page
  again, it raises `PurserError` (`repeated_cursor`, `repeated_page`) before yielding that page, instead of reading
  the same invoices for ever.
- Every POST carries an `Idempotency-Key`: a new UUID, or yours (`propose_payment(id, idempotency_key=...)`); Purser
  Cloud answers the same key and request within 24 hours with the first answer.
- A read, or a POST with its key, answered 429 or 5xx is tried again up to `retries` times (2 by default), as
  `Retry-After` says; with `idempotency_keys=False` a POST carries no key and is never tried again.
- Since 1.7.1: `get_payment_dossier(id)` (a payment's authorisation dossier, by its proposal's or invoice's id),
  `run_shadow_mode(csv_text, alone_limit="2000.00")` (shadow mode: nothing is written) and `get_bank_file(id)` (the
  SEPA file an approved payment was executed as; the CFO's own sign-in only, so every key gets 403).
- Key transparency: `get_key_log(from_size=..., credential=...)` returns the company's approver-key log. Check it
  yourself with `purser_client.keylog.check_key_log(answer, log_id, previous=seen, verify_head=...)`: the RFC 9162
  tree, the consistency with the head you kept, and that each entry is yours. Signatures are checked by the function
  you pass in. A reason in the answer is an alarm ([docs/security/key-transparency.md](../../docs/security/key-transparency.md)).
- The approval log: `get_approval_log(after=0, limit=..., proofs=True)` reads every decision on a payment, oldest first,
  with the signed head over them. This client only reads it: the check is in the TypeScript client
  ([docs/security/approval-log.md](../../docs/security/approval-log.md)).
- Tests: `python3 sdk/python/tests/test_client.py`.
